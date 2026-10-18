import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { currentWorkRun } from "./work-run";
import { isDensityMapGoal, parseDensityCoordinates, resolveMapRegion, type MapRegion } from "./density-map-input";
import { canRunWorkPython, type WorkPermissions } from "./work-permissions";
import { executeCowAgentComputer, getCowAgentProfile } from "../server/cowagent-client";
import { inspectWorkFile } from "../server/work-artifacts";

export async function createDensityMap(agentId: string | undefined, permissions: WorkPermissions | undefined,
  input: { regionName: string; pointCrs: "wgs84" | "gcj02"; bandwidthKm: number }) {
  const run = currentWorkRun();
  if (!run || !agentId || run.agentId !== agentId || !isDensityMapGoal(run.goal)) throw new Error("此工具只用于当前 Work 用户明确请求的核密度地图。");
  if (permissions && !canRunWorkPython(permissions)) throw new Error("核密度制图需要读取、创建、修改和运行工具权限。");
  const profile = await getCowAgentProfile(agentId);
  if (profile.type !== "local" || !canRunWorkPython(profile.permissions)) throw new Error("核密度制图需要本地 Agent 的 Python 执行权限。");
  const points = parseDensityCoordinates(run.goal);
  const explicitWgs84 = /\bWGS[\s-]*84\b/i.test(run.goal) && !/\bGCJ[\s-]*02\b/i.test(run.goal);
  const explicitGcj02 = /\bGCJ[\s-]*02\b/i.test(run.goal) && !/\bWGS[\s-]*84\b/i.test(run.goal);
  const pointCrs = explicitWgs84 ? "wgs84" : explicitGcj02 ? "gcj02" : input.pointCrs;
  const response = await fetch("https://geo.datav.aliyun.com/areas_v3/bound/all.json", { signal: AbortSignal.timeout(25_000), cache: "no-store" });
  if (!response.ok) throw new Error("行政区目录下载失败，尚未生成地图。");
  const regions: unknown = await response.json();
  if (!Array.isArray(regions)) throw new Error("行政区目录格式错误。");
  const region = resolveMapRegion(run.goal, input.regionName, regions.filter((r): r is MapRegion => r && typeof r.name === "string" && typeof r.adcode === "number" && typeof r.level === "string"));
  const source = await readFile(path.join(process.cwd(), "scripts", "generate-density-map.py"), "utf8");
  const outputDir = `density-map-${run.id}`;
  const parameters = { points, outputDir, title: `${region.name}点位核密度分布`, pointCrs, bandwidthKm: input.bandwidthKm,
    boundaryUrl: `https://geo.datav.aliyun.com/areas_v3/bound/${region.adcode}_full.json` };
  // Model arguments cannot change the original rows, execute code, choose a URL, or escape the workspace.
  const setup = `import csv,json,os,sys\nfrom pathlib import Path\npayload=json.loads(${JSON.stringify(JSON.stringify(parameters))})\nout=Path(payload['outputDir']);out.mkdir(exist_ok=True);os.chdir(out)\nwith open('input-points.csv','w',encoding='utf8',newline='') as f:\n w=csv.DictWriter(f,fieldnames=['lat','lon']);w.writeheader();w.writerows(payload['points'])\nsys.argv=['generate-density-map.py','--points','input-points.csv','--boundary-url',payload['boundaryUrl'],'--title',payload['title'],'--point-crs',payload['pointCrs'],'--bandwidth-km',str(payload['bandwidthKm'])]\n`;
  const confirmation = explicitWgs84 || explicitGcj02 ? "sys.argv.append('--crs-confirmed')\n" : "";
  const receipt = await executeCowAgentComputer(agentId, { action: "python", script: setup + confirmation + source, timeoutSeconds: 180 }) as Record<string, unknown>;
  if (receipt.exitCode !== 0 || receipt.timedOut) return { source: "Work KDE", receipt };
  const metadata = JSON.parse(String(receipt.stdout).trim());
  const uniqueLocations = new Set(points.map((point) => `${point.lat},${point.lon}`)).size;
  if (metadata.records !== points.length || metadata.uniqueLocations !== uniqueLocations || metadata.duplicatesPreserved !== points.length - uniqueLocations
    || !Array.isArray(metadata.files) || metadata.files.length !== 2) throw new Error("地图输出未通过输入数量及附件校验。");
  const files = [];
  for (const name of ["kernel_density.pdf", "kernel_density.png", "kernel_density.json", "input-points.csv"]) {
    const file = await inspectWorkFile(agentId, `${outputDir}/${name}`);
    if (/\.(pdf|png)$/.test(name) && !metadata.files.some((generated: { sha256?: string; bytes?: number }) => generated.sha256 === file.fileSha256 && generated.bytes === file.size)) throw new Error("地图附件与本次绘图输出的摘要不一致。");
    files.push({ action: "write_file", path: file.path, bytes: file.size, fileSha256: file.fileSha256 });
  }
  return { source: "Work KDE / DataV", receipt: { ...receipt, stdout: JSON.stringify(metadata) }, metadata, files,
    next: "地图已实际计算并保存。请对 files 中四个输出（PDF、PNG、JSON、CSV）分别调用 publishWorkFile 读回并交付，确保全部文件都有后续核验记录；最终说明记录数、带宽、坐标系确认状态和界外点位。" };
}
