// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("../server/virtual-windows", () => ({ getVirtualWindowsStatus: vi.fn() }));
const { getVirtualWindowsStatus } = await import("../server/virtual-windows");
const { virtualWindowsBlocker } = await import("./virtual-windows-preflight");
beforeEach(() => vi.mocked(getVirtualWindowsStatus).mockReset());
const base = { provider: "windows-sandbox", persistentFiles: true, persistentSystem: false } as const;
it("explains the real prerequisite for the supplied screenshot request", async () => {
  vi.mocked(getVirtualWindowsStatus).mockResolvedValue({ ...base, state: "restart-required", message: "Windows 沙盒已启用，需要重启主机。" });
  const result = await virtualWindowsBlocker("帮我在你的电脑里面查看最近你那里的天气");
  expect(result?.text).toContain("重启的是运行 Work 的这台远程 Windows 主机");
  expect(result?.text).toContain("当前任务尚未在虚拟电脑中执行");
  expect(result?.missing).toHaveLength(1);
});
it("keeps an available or stopped guest available for normal execution and automatic start", async () => {
  for (const state of ["running", "stopped"] as const) {
    vi.mocked(getVirtualWindowsStatus).mockResolvedValue({ ...base, state, message: "ready" });
    expect(await virtualWindowsBlocker("请打开独立电脑里的浏览器")).toBeUndefined();
  }
});
it("does not inspect the virtual machine for ordinary weather questions, explanations or the user's host computer", async () => {
  for (const request of ["今天北京的天气如何？", "怎么启用 Windows 沙盒？", "请在我的电脑里保存报告"]) expect(await virtualWindowsBlocker(request)).toBeUndefined();
  expect(getVirtualWindowsStatus).not.toHaveBeenCalled();
});
