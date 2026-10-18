// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
vi.mock("server-only", () => ({}));
const { setVirtualWindowsControl, assertVirtualWindowsControl, getVirtualWindowsActivity, recordVirtualWindowsActivity } = await import("./virtual-windows-control");
let folder: string;
beforeEach(async () => { folder = await mkdtemp(path.join(os.tmpdir(), "computer-control-")); vi.stubEnv("VIRTUAL_WINDOWS_TEST_ROOT", folder); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(folder, { recursive: true, force: true }); });
it("stops new AI mutations after takeover and mirrors the state into the live guest bridge", async () => {
  const id = "b".repeat(32);
  await mkdir(path.join(folder, "sessions", id, "bridge"), { recursive: true });
  await writeFile(path.join(folder, "session.json"), JSON.stringify({ sessionId: id }));
  await setVirtualWindowsControl("user");
  expect(JSON.parse(await readFile(path.join(folder, "sessions", id, "bridge", "control.json"), "utf8")).mode).toBe("user");
  await expect(assertVirtualWindowsControl("click", "agent")).rejects.toThrow("接管");
  await expect(assertVirtualWindowsControl("browser_open", "agent")).rejects.toThrow("接管");
  await expect(assertVirtualWindowsControl("click", "user")).resolves.toBeUndefined();
  await expect(assertVirtualWindowsControl("browser_snapshot", "agent")).resolves.toBeUndefined();
  await setVirtualWindowsControl("paused");
  await expect(assertVirtualWindowsControl("write_file", "agent")).rejects.toThrow("暂停");
  await expect(assertVirtualWindowsControl("click", "user")).rejects.toThrow("接管");
  await setVirtualWindowsControl("agent");
  await expect(assertVirtualWindowsControl("click", "agent")).resolves.toBeUndefined();
});
it("never publishes URL credentials, queries or fragments in activity metadata", async () => {
  await recordVirtualWindowsActivity({ phase: "completed", action: "browser_snapshot", detail: "已读取页面", url: "https://secret:password@example.com/register?token=private#secret" });
  expect((await getVirtualWindowsActivity()).url).toBe("https://example.com/register");
});
