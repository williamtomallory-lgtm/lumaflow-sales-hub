"""Create a real, reproducible KDE map from a CSV and county GeoJSON."""
import argparse
import csv
import hashlib
import json
import math
from pathlib import Path
import urllib.request

import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib import font_manager, patheffects
from matplotlib.patches import Patch, Rectangle
from matplotlib.lines import Line2D
from matplotlib.ticker import FuncFormatter
from pyproj import Transformer, Geod
from shapely.geometry import shape
from shapely.ops import transform, unary_union
from shapely import contains_xy


def gcj_to_wgs(lon, lat):
    """Iterative inverse of the standard GCJ offset; mainland China only."""
    def delta(lng, latitude):
        x, y = lng - 105, latitude - 35
        dlat = -100 + 2*x + 3*y + .2*y*y + .1*x*y + .2*math.sqrt(abs(x))
        dlat += (20*math.sin(6*x*math.pi)+20*math.sin(2*x*math.pi))*2/3
        dlat += (20*math.sin(y*math.pi)+40*math.sin(y/3*math.pi))*2/3
        dlat += (160*math.sin(y/12*math.pi)+320*math.sin(y*math.pi/30))*2/3
        dlon = 300+x+2*y+.1*x*x+.1*x*y+.1*math.sqrt(abs(x))
        dlon += (20*math.sin(6*x*math.pi)+20*math.sin(2*x*math.pi))*2/3
        dlon += (20*math.sin(x*math.pi)+40*math.sin(x/3*math.pi))*2/3
        dlon += (150*math.sin(x/12*math.pi)+300*math.sin(x/30*math.pi))*2/3
        rad = math.radians(latitude); magic = 1-.006693421622965943*math.sin(rad)**2
        dlat = dlat*180/((6378245*(1-.006693421622965943))/(magic*math.sqrt(magic))*math.pi)
        dlon = dlon*180/(6378245/math.sqrt(magic)*math.cos(rad)*math.pi)
        return dlon, dlat
    x, y = lon, lat
    for _ in range(5):
        dx, dy = delta(x, y); x, y = lon-dx, lat-dy
    return x, y


def convert_coords(coords):
    if isinstance(coords[0], (int, float)):
        return list(gcj_to_wgs(coords[0], coords[1]))
    return [convert_coords(value) for value in coords]


def kde(xy, samples, bandwidth):
    result = np.zeros(len(xy), dtype=float)
    # Summing all rows preserves repeated observations and their weight.
    for sample in samples:
        result += np.exp(-np.sum((xy-sample)**2, axis=1)/(2*bandwidth**2))
    return result/(2*math.pi*bandwidth**2)*1_000_000


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--points', required=True)
    p.add_argument('--title', default='点位核密度分布')
    p.add_argument('--boundary', default='counties_gcj02.geojson')
    p.add_argument('--boundary-url', required=True)
    p.add_argument('--bandwidth-km', type=float, default=5)
    p.add_argument('--point-crs', choices=['wgs84', 'gcj02'], required=True)
    p.add_argument('--crs-confirmed', action='store_true')
    p.add_argument('--output', default='kernel_density')
    args = p.parse_args()
    assert .1 <= args.bandwidth_km <= 100
    rows = list(csv.DictReader(Path(args.points).open(encoding='utf-8-sig', newline='')))
    coordinates = np.array([[float(row['lon']), float(row['lat'])] for row in rows])
    assert len(rows) > 0 and np.isfinite(coordinates).all()
    assert np.all(np.abs(coordinates[:,0]) <= 180) and np.all(np.abs(coordinates[:,1]) <= 90)
    if args.point_crs == 'gcj02':
        coordinates = np.array([gcj_to_wgs(*point) for point in coordinates])
    boundary = Path(args.boundary)
    if not boundary.exists():
        request = urllib.request.Request(args.boundary_url, headers={'User-Agent':'LumaFlow KDE analysis/1.0'})
        boundary.write_bytes(urllib.request.urlopen(request, timeout=45).read())
    geo = json.loads(boundary.read_text(encoding='utf-8-sig'))
    assert geo['type'] == 'FeatureCollection' and len(geo['features']) > 0
    zone = int((float(coordinates[:,0].mean())+180)//6)+1
    epsg = (32600 if coordinates[:,1].mean() >= 0 else 32700)+zone
    project = Transformer.from_crs(4326, epsg, always_xy=True)
    unproject = Transformer.from_crs(epsg, 4326, always_xy=True)
    counties = []
    for feature in geo['features']:
        geometry = dict(feature['geometry'])
        geometry['coordinates'] = convert_coords(geometry['coordinates'])
        polygon = transform(project.transform, shape(geometry))
        if not polygon.is_valid: polygon = polygon.buffer(0)
        counties.append((feature['properties']['name'], polygon))
    city = unary_union([polygon for _,polygon in counties])
    samples = np.column_stack(project.transform(coordinates[:,0],coordinates[:,1]))
    x0,y0,x1,y1 = city.bounds
    cell = 500.0
    xs = np.arange(x0-cell/2,x1+cell,cell); ys = np.arange(y0-cell/2,y1+cell,cell)
    xx,yy = np.meshgrid(xs,ys); grid = np.column_stack([xx.ravel(),yy.ravel()])
    density = kde(grid,samples,args.bandwidth_km*1000).reshape(xx.shape)
    inside = contains_xy(city,xx,yy)
    masked = np.ma.masked_where(~inside,density)
    fonts = ['C:/Windows/Fonts/msyh.ttc','C:/Windows/Fonts/simhei.ttf']
    for candidate in fonts:
        if Path(candidate).exists():
            font_manager.fontManager.addfont(candidate)
            plt.rcParams['font.family'] = font_manager.FontProperties(fname=candidate).get_name();break
    plt.rcParams.update({'axes.unicode_minus':False,'pdf.fonttype':42,'svg.fonttype':'none'})
    fig = plt.figure(figsize=(11.8,11.6),facecolor='white')
    ax = fig.add_axes([.075,.17,.70,.71]); ax.set_facecolor('#edf2ef')
    for _,polygon in counties:
        for part in (list(polygon.geoms) if polygon.geom_type=='MultiPolygon' else [polygon]):
            px,py = part.exterior.xy; ax.fill(px,py,color='#fbf9f0',zorder=1)
    image = ax.imshow(masked,extent=[xs[0]-cell/2,xs[-1]+cell/2,ys[0]-cell/2,ys[-1]+cell/2],origin='lower',cmap='YlOrBr',vmin=0,vmax=float(masked.max()),interpolation='nearest',zorder=2)
    for name,polygon in counties:
        for part in (list(polygon.geoms) if polygon.geom_type=='MultiPolygon' else [polygon]):
            px,py = part.exterior.xy; ax.plot(px,py,color='#505c55',linewidth=.8,zorder=4)
            for ring in part.interiors:
                hx,hy=ring.xy;ax.fill(hx,hy,color='#edf2ef',zorder=3)
        label = polygon.representative_point()
        text = ax.text(label.x,label.y,name,ha='center',va='center',fontsize=11,color='#172a20',zorder=6)
        text.set_path_effects([patheffects.withStroke(linewidth=3,foreground='white',alpha=.95)])
    unique, counts = np.unique(samples,axis=0,return_counts=True)
    ax.scatter(unique[:,0],unique[:,1],s=9+counts*4,facecolors='#223b48',edgecolors='white',linewidths=.45,zorder=5,label='输入点位（圆点大小表示重合数量）')
    outside = ~contains_xy(city,samples[:,0],samples[:,1])
    outside_unique = unique[~contains_xy(city,unique[:,0],unique[:,1])]
    if len(outside_unique):
        ax.scatter(outside_unique[:,0],outside_unique[:,1],s=45,marker='^',facecolors='white',edgecolors='#223b48',linewidths=1,zorder=6)
    pad = .045*max(x1-x0,y1-y0);ax.set_xlim(x0-pad,x1+pad);ax.set_ylim(y0-pad,y1+pad);ax.set_aspect('equal')
    ax.tick_params(labelsize=8,colors='#5b6c61');ax.set_xlabel('投影东距（km）',fontsize=9);ax.set_ylabel('投影北距（km）',fontsize=9)
    ax.xaxis.set_major_formatter(FuncFormatter(lambda value,_:f'{value/1000:.0f}'))
    ax.yaxis.set_major_formatter(FuncFormatter(lambda value,_:f'{value/1000:.0f}'))
    # Arrow follows true geodetic north at its position.
    nx,ny=x0+.09*(x1-x0),y1-.19*(y1-y0)
    lon,lat=unproject.transform(nx,ny);lon2,lat2,_=Geod(ellps='WGS84').fwd(lon,lat,0,13000)
    ex,ey=project.transform(lon2,lat2)
    ax.annotate('',xy=(ex,ey),xytext=(nx,ny),arrowprops={'facecolor':'#213f32','width':3,'headwidth':11},zorder=7)
    ax.text(ex,ey+3500,'N',ha='center',fontsize=16,fontweight='bold',color='#213f32')
    # A metric scale bar remains valid when the PDF or PNG is resized.
    bx,by=x0+.055*(x1-x0),y0+.065*(y1-y0)
    for i,color in enumerate(['#243e33','white']):
        ax.add_patch(Rectangle((bx+i*10000,by),10000,1200,facecolor=color,edgecolor='#243e33',linewidth=.8,zorder=7))
    for i,label in enumerate(['0','10','20 km']):ax.text(bx+i*10000,by-2600,label,ha='center',va='top',fontsize=9,zorder=7)
    cbax=fig.add_axes([.825,.41,.018,.32]);cb=fig.colorbar(image,cax=cbax);cb.ax.tick_params(labelsize=9)
    cb.set_label('核密度（条记录 / km²）',fontsize=10,labelpad=12)
    fig.text(.825,.76,'图例',fontsize=12,fontweight='bold',color='#213f32')
    handles=[Patch(facecolor='white',edgecolor='#505c55',label='县级行政区边界'),Line2D([0],[0],marker='o',color='none',markerfacecolor='#223b48',markeredgecolor='white',markersize=6,label='输入点位')]
    if len(outside_unique): handles.append(Line2D([0],[0],marker='^',color='none',markerfacecolor='white',markeredgecolor='#223b48',markersize=6,label='所用市界外点位'))
    fig.legend(handles=handles,bbox_to_anchor=(.79,.32),loc='upper left',frameon=False,fontsize=8.5)
    fig.text(.802,.228,'圆点大小表示重合条数',fontsize=7.8,color='#52665b')
    fig.text(.075,.935,args.title,fontsize=23,fontweight='bold',color='#203e30')
    fig.text(.075,.9,f'{len(rows)} 条输入记录 · {len(unique)} 个不同位置 · 高斯核带宽 {args.bandwidth_km:g} km · 500 m 网格',fontsize=11,color='#52665b')
    fig.text(.075,.108,'数据：用户提供坐标，重复记录保留。底图：DataV / 高德（2021.5 版，GCJ-02 转 WGS84）。',fontsize=8,color='#52665b')
    fig.text(.075,.086,f'坐标按 {args.point_crs.upper()} 解释；投影 EPSG:{epsg}。带宽为探索性设置；裁剪至市域，未作边界效应校正。',fontsize=8,color='#52665b')
    fig.text(.075,.064,f'按所用边界，{int(outside.sum())} 条记录位于市域外，仍保留参与计算；边界与原始坐标系差异可能影响归属。',fontsize=8,color='#52665b')
    coordinate_note = f'用户已确认原始坐标系为 {args.point_crs.upper()}。' if args.crs_confirmed else '原始坐标系尚未确认，本图按所标坐标系预览；若来自高德或腾讯地图，应核对 GCJ-02。'
    fig.text(.075,.042,coordinate_note,fontsize=8,color='#6b776f')
    out=Path(args.output)
    fig.savefig(str(out)+'.png',dpi=260)
    fig.savefig(str(out)+'_preview.png',dpi=130)
    fig.savefig(str(out)+'.pdf',dpi=260)
    plt.close(fig)
    metadata={'records':len(rows),'uniqueLocations':len(unique),'duplicatesPreserved':len(rows)-len(unique),'counties':[name for name,_ in counties],'pointCrsAssumption':args.point_crs,'boundaryCrs':'GCJ-02 converted to WGS84','projectionEpsg':epsg,'bandwidthKm':args.bandwidth_km,'cellSizeM':cell,'kernel':'isotropic Gaussian intensity, sum of all observations / (2*pi*h^2)','densityUnit':'observations/km2','outsideCity':int((~contains_xy(city,samples[:,0],samples[:,1])).sum()),'boundaryDataVersion':'2021.5','boundarySource':args.boundary_url,'boundarySha256':hashlib.sha256(boundary.read_bytes()).hexdigest(),'maxDensity':float(masked.max()),'files':[]}
    metadata['pointCrsStatus']='user-confirmed' if args.crs_confirmed else 'assumed'
    metadata['outsideRows']=[{'row':int(i)+1,'lat':float(coordinates[i,1]),'lon':float(coordinates[i,0])} for i in np.flatnonzero(outside)]
    for extension in ['pdf','png']:
        file=Path(str(out)+'.'+extension)
        metadata['files'].append({'path':str(file.resolve()),'bytes':file.stat().st_size,'sha256':hashlib.sha256(file.read_bytes()).hexdigest()})
    Path(str(out)+'.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2),encoding='utf8')
    print(json.dumps(metadata,ensure_ascii=False))

if __name__ == '__main__':main()
