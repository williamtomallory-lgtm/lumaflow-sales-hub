import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ApiHttpError } from "./api-security";

export const computerControlSchema = z.object({ mode: z.enum(["agent", "user", "paused"]), updatedAt: z.string().datetime() });
export type ComputerControl = z.infer<typeof computerControlSchema>;
export type ComputerActor = "agent" | "user";
const activitySchema = z.object({ phase: z.enum(["idle", "working", "completed", "failed"]), action: z.string().max(80), detail: z.string().max(240), url: z.string().url().optional(), updatedAt: z.string().datetime() });
export type ComputerActivity = z.infer<typeof activitySchema>;
export const virtualWindowsRoot = () => process.env.NODE_ENV === "test" && process.env.VIRTUAL_WINDOWS_TEST_ROOT || path.join(process.cwd(), ".local-data", "virtual-windows");
const epoch = new Date(0).toISOString();
async function save(target: string, value: unknown) {
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(value), { flag: "wx" });
  await rename(temporary, target);
}
export async function getVirtualWindowsControl(): Promise<ComputerControl> {
  try { return computerControlSchema.parse(JSON.parse(await readFile(path.join(virtualWindowsRoot(), "control.json"), "utf8"))); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { mode: "agent", updatedAt: epoch }; throw new ApiHttpError(503, "COMPUTER_CONTROL_UNAVAILABLE", "暂时无法核对电脑控制状态，请刷新后再试。"); }
}
export async function setVirtualWindowsControl(mode: ComputerControl["mode"]) {
  const control = computerControlSchema.parse({ mode, updatedAt: new Date().toISOString() });
  await save(path.join(virtualWindowsRoot(), "control.json"), control);
  try {
    const session = z.object({ sessionId: z.string().regex(/^[a-f0-9]{32}$/) }).parse(JSON.parse(await readFile(path.join(virtualWindowsRoot(), "session.json"), "utf8")));
    await save(path.join(virtualWindowsRoot(), "sessions", session.sessionId, "bridge", "control.json"), control);
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  return control;
}
export async function assertVirtualWindowsControl(action: string, actor: ComputerActor) {
  if (["status", "browser_snapshot", "read_file", "list_files"].includes(action)) return;
  const control = await getVirtualWindowsControl();
  if (actor === "agent" && control.mode !== "agent") throw new ApiHttpError(409, "COMPUTER_TAKEN_OVER", control.mode === "paused" ? "电脑任务已暂停，等待用户继续。" : "用户正在接管浏览器，等待用户交还控制。");
  if (actor === "user" && action !== "start" && control.mode !== "user") throw new ApiHttpError(409, "COMPUTER_USER_CONTROL_REQUIRED", "请先点击接管浏览器，再进行操作。");
}
export async function getVirtualWindowsActivity(): Promise<ComputerActivity> {
  try { return activitySchema.parse(JSON.parse(await readFile(path.join(virtualWindowsRoot(), "activity.json"), "utf8"))); }
  catch { return { phase: "idle", action: "", detail: "等待浏览器任务", updatedAt: epoch }; }
}
export async function recordVirtualWindowsActivity(input: Omit<ComputerActivity, "updatedAt">) {
  let url: string | undefined;
  try { if (input.url) { const parsed = new URL(input.url); if (["http:", "https:"].includes(parsed.protocol)) url = parsed.origin + parsed.pathname; } } catch { /* Untrusted page URLs are never rendered as commands. */ }
  await save(path.join(virtualWindowsRoot(), "activity.json"), activitySchema.parse({ ...input, url, updatedAt: new Date().toISOString() }));
}
