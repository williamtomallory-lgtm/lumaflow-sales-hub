import "server-only";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { ApiHttpError } from "./api-security";
import { assertVirtualWindowsControl, getVirtualWindowsActivity, getVirtualWindowsControl, recordVirtualWindowsActivity, setVirtualWindowsControl, type ComputerActor, type ComputerControl, type ComputerActivity } from "./virtual-windows-control";

const execute = promisify(execFile);
const sessionPattern = /^[a-f0-9]{32}$/;
const root = () => process.env.NODE_ENV === "test" && process.env.VIRTUAL_WINDOWS_TEST_ROOT || path.join(process.cwd(), ".local-data", "virtual-windows");
const configurationPath = () => path.join(root(), "session.json");
const sessionSchema = z.object({ sessionId: z.string().regex(sessionPattern), startedAt: z.string().datetime(), workspace: z.string().min(1), pid: z.number().int().positive() });
const browserFrameSchema = z.object({ lastSeen: z.string().datetime({ offset: true }), tabId: z.string().min(1).max(160), width: z.number().int().positive().max(16000), height: z.number().int().positive().max(16000), url: z.string().url(), title: z.string().max(2000) });
type BrowserFrame = z.infer<typeof browserFrameSchema>;
type Session = z.infer<typeof sessionSchema>;
export type VirtualWindowsStatus = {
  provider: "windows-sandbox"; state: "not-installed" | "restart-required" | "stopped" | "starting" | "running" | "unavailable";
  message: string; sessionId?: string; workspace?: string; lastSeen?: string; screen?: { width: number; height: number };
  persistentFiles: true; persistentSystem: false;
  control?: ComputerControl; activity?: ComputerActivity;
  browser?: BrowserFrame;
};
const base = { provider: "windows-sandbox", persistentFiles: true, persistentSystem: false } as const;
const filePath = z.string().max(500).refine((value) => !/[:\x00]|^[\\/]|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(value), "请使用工作文件夹中的相对路径。");
export const virtualWindowsActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("click"), x: z.number().int().min(0).max(16000), y: z.number().int().min(0).max(16000), surface: z.literal("browser").optional(), tabId: z.string().min(1).max(160).optional() }).strict(),
  z.object({ action: z.literal("type"), text: z.string().min(1).max(8000), defaultClipboard: z.literal(true).optional(), surface: z.literal("browser").optional(), tabId: z.string().min(1).max(160).optional() }).strict(),
  z.object({ action: z.literal("key"), key: z.enum(["ENTER", "TAB", "ESC", "CTRL+L", "CTRL+A", "CTRL+C", "CTRL+V", "BACKSPACE", "ARROWUP", "ARROWDOWN", "ARROWLEFT", "ARROWRIGHT", "DELETE"]), surface: z.literal("browser").optional(), tabId: z.string().min(1).max(160).optional() }).strict(),
  z.object({ action: z.literal("scroll"), deltaX: z.number().finite().min(-3000).max(3000), deltaY: z.number().finite().min(-3000).max(3000), surface: z.literal("browser"), tabId: z.string().min(1).max(160).optional() }).strict(),
  z.object({ action: z.literal("browser_open"), url: z.string().url().max(4000).refine((value) => ["http:", "https:"].includes(new URL(value).protocol)) }).strict(),
  z.object({ action: z.literal("browser_snapshot") }).strict(),
  z.object({ action: z.literal("read_file"), path: filePath }).strict(),
  z.object({ action: z.literal("write_file"), path: filePath, content: z.string().max(100000) }).strict(),
  z.object({ action: z.literal("list_files"), path: filePath.default(".") }).strict(),
  z.object({ action: z.literal("command"), command: z.string().min(1).max(16000) }).strict(),
]);
export type VirtualWindowsAction = z.infer<typeof virtualWindowsActionSchema>;
type GuestReply = { id: string; ok: boolean; action: string; output?: unknown; error?: string; computer?: string };

function assertLocalRuntime() {
  if (process.env.VERCEL === "1" || process.platform !== "win32") throw new ApiHttpError(503, "WINDOWS_HOST_REQUIRED", "独立 Windows 电脑需要在 Windows 本机启动。");
}
async function session(): Promise<Session | null> {
  try {
    return sessionSchema.parse(JSON.parse(await readFile(configurationPath(), "utf8")));
  } catch { return null; }
}
async function atomicJson(target: string, value: unknown) {
  const temporary = `${target}.${randomUUID().replaceAll("-", "")}.tmp`;
  // Windows PowerShell 5.1 in an existing guest may read BOM-less JSON as
  // the system code page. ASCII JSON escapes preserve all Unicode there.
  const json = JSON.stringify(value).replace(/[^\x00-\x7f]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`);
  await writeFile(temporary, json, { flag: "wx" });
  try { await rename(temporary, target); } catch (error) { await unlink(temporary).catch(() => undefined); throw error; }
}
let capabilities: { expires: number; value: { available: boolean; restartRequired: boolean } } | undefined;
async function hostCapabilities() {
  if (capabilities && capabilities.expires > Date.now()) return capabilities.value;
  const { stdout } = await execute("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(process.cwd(), "scripts", "start-work-windows.ps1"), "-Action", "status"], { windowsHide: true, timeout: 40000, maxBuffer: 500000 });
  const value = JSON.parse(stdout.trim().replace(/^\uFEFF/, ""));
  capabilities = { expires: Date.now() + 10000, value }; return value;
}
async function readVirtualWindowsStatus(): Promise<VirtualWindowsStatus> {
  if (process.env.VERCEL === "1" || process.platform !== "win32") return { ...base, state: "unavailable", message: "请在 Windows 电脑上的本机 Work 中打开。" };
  const current = await session();
  if (current) {
    // A mapped guest folder may briefly hide the destination during replacement.
    // Re-read that gap before interpreting it as a disconnected computer.
    for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const beat = JSON.parse(await readFile(path.join(root(), "sessions", current.sessionId, "bridge", "heartbeat.json"), "utf8"));
      const age = Date.now() - Date.parse(beat.lastSeen);
      const frame = await readFile(path.join(root(), "sessions", current.sessionId, "bridge", "screen.jpg"));
      const validScreen = Number.isInteger(beat.screen?.width) && beat.screen.width > 0 && beat.screen.width <= 16000 && Number.isInteger(beat.screen?.height) && beat.screen.height > 0 && beat.screen.height <= 16000;
      if (age >= 0 && age < 40000 && validScreen && frame.length > 4 && frame[0] === 0xff && frame[1] === 0xd8) return { ...base, sessionId: current.sessionId, workspace: "C:\\WorkFiles", state: "running", lastSeen: beat.lastSeen, screen: beat.screen, message: "独立 Windows 电脑已连接。" };
      break;
    } catch { if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 50)); }
    }
    let alive = false;
    try { process.kill(current.pid, 0); alive = true; } catch { /* The launcher has exited. */ }
    if (alive && Date.now() - Date.parse(current.startedAt) < 120000) return { ...base, sessionId: current.sessionId, workspace: "C:\\WorkFiles", state: "starting", message: "Windows 电脑正在启动，等待虚拟机回传画面。" };
    if (alive) return { ...base, sessionId: current.sessionId, workspace: "C:\\WorkFiles", state: "unavailable", message: "Windows 电脑进程仍在运行，暂未收到新画面，正在重新检查连接。" };
  }
  try {
    const host = await hostCapabilities();
    if (host.restartRequired) return { ...base, state: "restart-required", message: "Windows 沙盒已启用，需要重启这台 Windows 主机后才能启动虚拟电脑。" };
    if (!host.available) return { ...base, state: "not-installed", message: "这台主机尚未启用 Windows 沙盒。先完成 Windows 功能安装，再启动独立电脑。" };
    return { ...base, state: "stopped", message: "Windows 电脑尚未启动。工作文件会保留在专用文件夹。" };
  } catch { return { ...base, state: "unavailable", message: "暂时无法检查 Windows 沙盒，请检查本机服务权限和启动日志。" }; }
}
export async function getVirtualWindowsStatus(): Promise<VirtualWindowsStatus> {
  const [status, control, activity] = await Promise.all([readVirtualWindowsStatus(), getVirtualWindowsControl(), getVirtualWindowsActivity()]);
  const browser = status.sessionId && status.state === "running" ? await readBrowserFrame(status.sessionId).catch(() => undefined) : undefined;
  return { ...status, control, activity, ...(browser ? { browser } : {}) };
}
async function readBrowserFrame(sessionId: string): Promise<BrowserFrame> {
  const frame = browserFrameSchema.parse(JSON.parse(await readFile(path.join(root(), "sessions", sessionId, "bridge", "browser.json"), "utf8")));
  const age = Date.now() - Date.parse(frame.lastSeen);
  if (age < 0 || age > 10000 || !["http:", "https:"].includes(new URL(frame.url).protocol)) throw new Error("Browser frame is stale");
  // Metadata is displayed in the address bar; credentials and URL tokens are omitted.
  const url = new URL(frame.url);
  return { ...frame, url: url.origin + url.pathname };
}
let launching: Promise<VirtualWindowsStatus> | undefined;
export async function startVirtualWindows(actor: ComputerActor = "agent"): Promise<VirtualWindowsStatus> {
  assertLocalRuntime();
  await assertVirtualWindowsControl("start", actor);
  if (launching) return launching;
  launching = (async () => {
    const status = await getVirtualWindowsStatus();
    if (status.state === "running" || status.state === "starting") return status;
    if (status.state !== "stopped") throw new ApiHttpError(409, "WINDOWS_COMPUTER_NOT_READY", status.message);
    const sessionId = randomUUID().replaceAll("-", "");
    const { stdout } = await execute("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(process.cwd(), "scripts", "start-work-windows.ps1"), "-Action", "start", "-SessionId", sessionId], { windowsHide: true, timeout: 45000, maxBuffer: 500000 });
    const created = JSON.parse(stdout.trim().replace(/^\uFEFF/, ""));
    if (created.sessionId !== sessionId) throw new Error("Unexpected Windows session identity");
    await mkdir(root(), { recursive: true }); await atomicJson(configurationPath(), created);
    await setVirtualWindowsControl((await getVirtualWindowsControl()).mode);
    return getVirtualWindowsStatus();
  })();
  try { return await launching; } finally { launching = undefined; }
}
export async function virtualWindowsScreen() {
  const status = await getVirtualWindowsStatus();
  if (status.state !== "running" || !status.sessionId) throw new ApiHttpError(409, "WINDOWS_COMPUTER_OFFLINE", status.message);
  return readFile(path.join(root(), "sessions", status.sessionId, "bridge", "screen.jpg"));
}
export async function executeVirtualWindows(input: VirtualWindowsAction, actor: ComputerActor = "agent"): Promise<GuestReply> {
  const action = virtualWindowsActionSchema.parse(input);
  await assertVirtualWindowsControl(action.action, actor);
  const status = await getVirtualWindowsStatus();
  if (status.state !== "running" || !status.sessionId) throw new ApiHttpError(409, "WINDOWS_COMPUTER_OFFLINE", status.message);
  if ("surface" in action && action.surface === "browser") {
    const beat = JSON.parse(await readFile(path.join(root(), "sessions", status.sessionId, "bridge", "heartbeat.json"), "utf8"));
    if (beat.protocolVersion !== 3) throw new ApiHttpError(409, "BROWSER_SURFACE_UNAVAILABLE", "当前电脑连接需要更新后才能接管浏览器。请保留工作文件并重新连接。");
    if (!status.browser || action.tabId && action.tabId !== status.browser.tabId) throw new ApiHttpError(409, "BROWSER_TAB_CHANGED", "浏览器页面已变化，请等待当前画面后重试。");
  }
  if (action.action === "key" && !action.surface) {
    const addedKeys: Record<string, string> = { "CTRL+C": "^c", "CTRL+V": "^v", ARROWUP: "{UP}", ARROWDOWN: "{DOWN}", ARROWLEFT: "{LEFT}", ARROWRIGHT: "{RIGHT}", DELETE: "{DELETE}" };
    const key = addedKeys[action.key];
    const beat = JSON.parse(await readFile(path.join(root(), "sessions", status.sessionId, "bridge", "heartbeat.json"), "utf8"));
    if (key && beat.protocolVersion !== 2) {
      // Existing interactive sessions can receive the new fixed shortcuts without being closed.
      // Values come only from this closed table; this does not expose arbitrary command input.
      const result = await executeVirtualWindows({ action: "command", command: `Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.SendKeys]::SendWait('${key}'); [Console]::Out.Write('KEY_SENT')` }, actor);
      if ((result.output as { exitCode?: number })?.exitCode !== 0) throw new ApiHttpError(422, "WINDOWS_KEY_FAILED", "虚拟电脑未能发送这个按键。");
      return { ...result, action: "key", output: { pressed: true, key: action.key } };
    }
  }
  const id = randomUUID().replaceAll("-", "");
  const bridge = path.join(root(), "sessions", status.sessionId, "bridge");
  const requestFile = path.join(bridge, "inbox", `${id}.json`), replyFile = path.join(bridge, "outbox", `${id}.json`);
  await recordVirtualWindowsActivity({ phase: "working", action: action.action, detail: "正在操作独立 Windows 电脑" });
  await atomicJson(requestFile, { ...action, ...("surface" in action && action.surface === "browser" ? { tabId: status.browser!.tabId } : {}), actor, expiresAt: new Date(Date.now() + 35000).toISOString() });
  const deadline = Date.now() + 40000;
  while (Date.now() < deadline) {
    try {
      const value = JSON.parse(await readFile(replyFile, "utf8")) as GuestReply;
      if (value.id !== id || value.action !== action.action) throw new Error("Unexpected guest response identity");
      await unlink(replyFile).catch(() => undefined);
      if (!value.ok) throw new ApiHttpError(422, "WINDOWS_ACTION_FAILED", value.error || "虚拟电脑未能完成操作。");
      const output = value.output && typeof value.output === "object" ? value.output as Record<string, unknown> : {};
      await recordVirtualWindowsActivity({ phase: "completed", action: action.action, detail: action.action === "browser_open" ? "已打开网页" : action.action === "browser_snapshot" ? "已读取浏览器页面" : "操作已返回结果", ...(typeof output.url === "string" ? { url: output.url } : {}) });
      return { ...value, ...(["read_file", "write_file"].includes(action.action) && "path" in action ? { hostPath: path.resolve(root(), "workspace", action.path) } : {}) };
    } catch (error) { if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") { await recordVirtualWindowsActivity({ phase: "failed", action: action.action, detail: "操作未完成，请检查页面状态" }); throw error; } }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  // An expired request must not silently execute if the guest reconnects later.
  await unlink(requestFile).catch(() => undefined);
  await recordVirtualWindowsActivity({ phase: "failed", action: action.action, detail: "操作等待超时，请检查实际结果" });
  throw new ApiHttpError(504, "WINDOWS_ACTION_TIMEOUT", "虚拟电脑操作等待超时。请先查看画面和实际结果，再决定是否重试。");
}
