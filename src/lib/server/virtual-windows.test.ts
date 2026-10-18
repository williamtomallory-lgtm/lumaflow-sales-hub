// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
vi.mock("server-only", () => ({}));
const { executeVirtualWindows, getVirtualWindowsStatus, virtualWindowsActionSchema } = await import("./virtual-windows");
let folder: string;
const sessionId = "a".repeat(32);
beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), "work-windows-test-"));
  vi.stubEnv("VIRTUAL_WINDOWS_TEST_ROOT", folder);
});
afterEach(async () => { vi.unstubAllEnvs(); await rm(folder, { recursive: true, force: true }); });
it("rejects host paths, traversal and non-web browser URLs", () => {
  for (const input of [
    { action: "read_file", path: "C:\\Windows\\secret" }, { action: "write_file", path: "../outside", content: "x" },
    { action: "read_file", path: "\\\\host\\share" }, { action: "browser_open", url: "file:///C:/Windows" },
    { action: "browser_open", url: "javascript:alert(1)" }, { action: "key", key: "arbitrary" },
  ]) expect(virtualWindowsActionSchema.safeParse(input).success).toBe(false);
  expect(virtualWindowsActionSchema.safeParse({ action: "write_file", path: "reports/test.md", content: "x" }).success).toBe(true);
  expect(virtualWindowsActionSchema.safeParse({ action: "type", text: "clipboard text", defaultClipboard: true }).success).toBe(true);
  for (const key of ["CTRL+C", "CTRL+V", "ARROWUP", "ARROWDOWN", "ARROWLEFT", "ARROWRIGHT", "DELETE"]) expect(virtualWindowsActionSchema.safeParse({ action: "key", key }).success).toBe(true);
});
it("never treats a stale guest heartbeat as a running computer", async () => {
  if (process.platform !== "win32") return;
  const bridge = path.join(folder, "sessions", sessionId, "bridge");
  await mkdir(bridge, { recursive: true });
  await writeFile(path.join(folder, "session.json"), JSON.stringify({ sessionId, startedAt: new Date().toISOString(), workspace: "work", pid: process.pid }));
  await writeFile(path.join(bridge, "heartbeat.json"), JSON.stringify({ lastSeen: new Date(Date.now() - 60000).toISOString() }));
  expect((await getVirtualWindowsStatus()).state).toBe("starting");
  await expect(executeVirtualWindows({ action: "browser_snapshot" })).rejects.toThrow("等待虚拟机");
});
it("requires a matching live guest response for an action result", async () => {
  if (process.platform !== "win32") return;
  const bridge = path.join(folder, "sessions", sessionId, "bridge");
  await mkdir(path.join(bridge, "inbox"), { recursive: true }); await mkdir(path.join(bridge, "outbox"));
  await writeFile(path.join(folder, "session.json"), JSON.stringify({ sessionId, startedAt: new Date().toISOString(), workspace: "work", pid: process.pid }));
  await writeFile(path.join(bridge, "heartbeat.json"), JSON.stringify({ lastSeen: new Date().toISOString(), screen: { width: 1280, height: 720 } }));
  await writeFile(path.join(bridge, "screen.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0, 0]));
  const waiting = executeVirtualWindows({ action: "browser_snapshot" });
  let names: string[] = [];
  for (let count = 0; count < 50 && !names.length; count++) { names = (await readdir(path.join(bridge, "inbox"))).filter((name) => name.endsWith(".json")); if (!names.length) await new Promise((resolve) => setTimeout(resolve, 20)); }
  expect(names).toHaveLength(1);
  const request = JSON.parse(await readFile(path.join(bridge, "inbox", names[0]), "utf8"));
  expect(Date.parse(request.expiresAt)).toBeGreaterThan(Date.now());
  await writeFile(path.join(bridge, "outbox", names[0]), JSON.stringify({ id: names[0].slice(0, -5), action: "browser_snapshot", ok: true, output: { title: "Guest page" }, computer: "GUEST" }));
  expect(await waiting).toMatchObject({ ok: true, computer: "GUEST", output: { title: "Guest page" } });
});
it("waits through a brief heartbeat replacement gap instead of reporting a running guest as stopped", async () => {
  if (process.platform !== "win32") return;
  const bridge = path.join(folder, "sessions", sessionId, "bridge");
  await mkdir(bridge, { recursive: true });
  await writeFile(path.join(folder, "session.json"), JSON.stringify({ sessionId, startedAt: new Date(Date.now() - 300000).toISOString(), workspace: "work", pid: process.pid }));
  await writeFile(path.join(bridge, "screen.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0, 0]));
  const pulse = new Promise<void>((resolve, reject) => setTimeout(() => { writeFile(path.join(bridge, "heartbeat.json"), JSON.stringify({ lastSeen: new Date().toISOString(), screen: { width: 1280, height: 720 } })).then(() => resolve(), reject); }, 30));
  const status = await getVirtualWindowsStatus();
  await pulse;
  expect(status.state).toBe("running");
});
it("keeps an existing Windows process unavailable when its screen cannot be confirmed", async () => {
  if (process.platform !== "win32") return;
  await writeFile(path.join(folder, "session.json"), JSON.stringify({ sessionId, startedAt: new Date(Date.now() - 300000).toISOString(), workspace: "work", pid: process.pid }));
  expect(await getVirtualWindowsStatus()).toMatchObject({ state: "unavailable", message: expect.stringContaining("进程仍在运行") });
});
it("waits for a complete guest reply without replaying the action", async () => {
  if (process.platform !== "win32") return;
  const bridge = path.join(folder, "sessions", sessionId, "bridge");
  await mkdir(path.join(bridge, "inbox"), { recursive: true }); await mkdir(path.join(bridge, "outbox"));
  await writeFile(path.join(folder, "session.json"), JSON.stringify({ sessionId, startedAt: new Date().toISOString(), workspace: "work", pid: process.pid }));
  await writeFile(path.join(bridge, "heartbeat.json"), JSON.stringify({ lastSeen: new Date().toISOString(), screen: { width: 1280, height: 720 } }));
  await writeFile(path.join(bridge, "screen.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0, 0]));
  const waiting = executeVirtualWindows({ action: "browser_snapshot" });
  let names: string[] = [];
  for (let count = 0; count < 50 && !names.length; count++) { names = (await readdir(path.join(bridge, "inbox"))).filter((name) => name.endsWith(".json")); if (!names.length) await new Promise((resolve) => setTimeout(resolve, 20)); }
  expect(names).toHaveLength(1);
  const reply = path.join(bridge, "outbox", names[0]);
  await writeFile(reply, '{"id":"');
  const complete = new Promise<void>((resolve, reject) => setTimeout(() => { writeFile(reply, JSON.stringify({ id: names[0].slice(0, -5), action: "browser_snapshot", ok: true, output: { title: "Guest page" }, computer: "GUEST" })).then(() => resolve(), reject); }, 400));
  expect(await waiting).toMatchObject({ ok: true, output: { title: "Guest page" } });
  await complete;
  expect((await readdir(path.join(bridge, "inbox"))).filter((name) => name.endsWith(".json"))).toHaveLength(1);
});
it("preserves Chinese and surrogate pairs when an existing PowerShell 5.1 guest reads its inbox", async () => {
  if (process.platform !== "win32") return;
  const bridge = path.join(folder, "sessions", sessionId, "bridge");
  await mkdir(path.join(bridge, "inbox"), { recursive: true }); await mkdir(path.join(bridge, "outbox"));
  await writeFile(path.join(folder, "session.json"), JSON.stringify({ sessionId, startedAt: new Date().toISOString(), workspace: "work", pid: process.pid }));
  await writeFile(path.join(bridge, "heartbeat.json"), JSON.stringify({ lastSeen: new Date().toISOString(), screen: { width: 1280, height: 720 } }));
  await writeFile(path.join(bridge, "screen.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0, 0]));
  const text = "剪贴板中文🧪";
  const waiting = executeVirtualWindows({ action: "type", text, defaultClipboard: true });
  let names: string[] = [];
  for (let count = 0; count < 50 && !names.length; count++) { names = (await readdir(path.join(bridge, "inbox"))).filter((name) => name.endsWith(".json")); if (!names.length) await new Promise((resolve) => setTimeout(resolve, 20)); }
  expect(names).toHaveLength(1);
  const inbox = path.join(bridge, "inbox", names[0]);
  expect(await readFile(inbox, "utf8")).toMatch(/^[\x00-\x7f]+$/);
  const decoded = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "$r=Get-Content -Raw -LiteralPath $env:WORK_TEST_INBOX | ConvertFrom-Json; [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($r.text))"], { env: { ...process.env, WORK_TEST_INBOX: inbox }, encoding: "utf8", windowsHide: true, timeout: 10000 }).trim();
  expect(Buffer.from(decoded, "base64").toString("utf8")).toBe(text);
  await writeFile(path.join(bridge, "outbox", names[0]), JSON.stringify({ id: names[0].slice(0, -5), action: "type", ok: true, output: { typed: true }, computer: "GUEST" }));
  expect(await waiting).toMatchObject({ ok: true, action: "type" });
});
