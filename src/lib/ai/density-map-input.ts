export function isDensityMapGoal(goal: string): boolean {
  return /核密度.{0,8}图|kernel\s+density\s+map/i.test(goal);
}

export function hasInlineDensityCoordinates(goal: string): boolean {
  if (!isDensityMapGoal(goal)) return false;
  try { parseDensityCoordinates(goal); return true; } catch { return false; }
}

/** Parse the user's rows, never a model's transcription. Repeated rows are observations. */
export function parseDensityCoordinates(goal: string): Array<{ lat: number; lon: number }> {
  const header = goal.match(/(?:纬度|latitude|经度|longitude)[^\n]{0,40}(?:纬度|latitude|经度|longitude)/i)?.[0] ?? "";
  if (!header) throw new Error("坐标需要注明列顺序，例如“纬度 经度”。");
  const longitudeFirst = /^(经度|longitude)/i.test(header);
  const rows = goal.replace(/\\\s*(?:\r?\n)?/g, "\n").split(/\r?\n/);
  const points: Array<{ lat: number; lon: number }> = [];
  for (const line of rows) {
    const match = line.trim().match(/^\|?\s*([-+]?\d+(?:\.\d+)?)\s*(?:[,，\t|]|\s+)\s*([-+]?\d+(?:\.\d+)?)\s*\|?$/);
    if (!match) continue;
    const first = Number(match[1]); const second = Number(match[2]);
    const point = longitudeFirst ? { lon: first, lat: second } : { lat: first, lon: second };
    if (Math.abs(point.lat) > 90 || Math.abs(point.lon) > 180) throw new Error("坐标超出经纬度范围；请核对列顺序。");
    points.push(point);
  }
  if (points.length < 2 || points.length > 5000) throw new Error("核密度地图需要 2 至 5000 行有效坐标。");
  return points;
}

export type MapRegion = { adcode: number; name: string; level: string };
export function resolveMapRegion(goal: string, requestedName: string, regions: MapRegion[]): MapRegion {
  const name = requestedName.trim();
  const shortName = name.replace(/[市县区]$/, "");
  if (shortName.length < 2 || !goal.includes(shortName)) throw new Error("底图地区必须是用户任务中明确指定的地区。");
  const exact = regions.filter((region) => region.name === name);
  const matches = exact.length ? exact : regions.filter((region) => region.name.replace(/[市县区]$/, "") === shortName);
  if (matches.length !== 1 || !["city", "province"].includes(matches[0].level)) throw new Error("无法唯一确定市级底图；请提供完整市名或省名。");
  if (!/^\d{6}$/.test(String(matches[0].adcode))) throw new Error("行政区编码无效。");
  return matches[0];
}
