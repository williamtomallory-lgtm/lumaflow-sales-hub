import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VirtualWindowsComputer } from "./virtual-windows-computer";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });
it("keeps the embedded desktop clear and reveals manual tools without sending a guest action", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ data: { provider: "windows-sandbox", state: "running", message: "独立 Windows 电脑已连接。", screen: { width: 1280, height: 720 }, control: { mode: "user" }, persistentFiles: true, persistentSystem: false } }));
  vi.stubGlobal("fetch", fetch);
  render(<VirtualWindowsComputer embedded />);
  await screen.findByAltText("Windows 电脑屏幕");
  expect(screen.queryByRole("textbox", { name: "打开网址" })).not.toBeInTheDocument();
  const tools = screen.getByRole("button", { name: "网址、文件与键盘" });
  fireEvent.click(tools);
  expect(tools).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("textbox", { name: "打开网址" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "选择文件" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "发送 Ctrl+V" })).toBeEnabled();
  fireEvent.click(tools);
  expect(screen.queryByRole("textbox", { name: "打开网址" })).not.toBeInTheDocument();
  expect(fetch.mock.calls.every(([, init]) => !init || init.method !== "POST")).toBe(true);
});
it.each(["stopped", "failed"] as const)("recovers a live guest after an initial %s status without reloading the page", async (initial) => {
  vi.useFakeTimers();
  const fetch = vi.fn();
  if (initial === "failed") fetch.mockRejectedValueOnce(new Error("Temporary connection failure"));
  else fetch.mockResolvedValueOnce(Response.json({ data: { provider: "windows-sandbox", state: "stopped", message: "Windows 电脑尚未启动。", persistentFiles: true, persistentSystem: false } }));
  fetch.mockResolvedValue(Response.json({ data: { provider: "windows-sandbox", state: "running", message: "独立 Windows 电脑已连接。", screen: { width: 1280, height: 720 }, control: { mode: "user" }, persistentFiles: true, persistentSystem: false } }));
  vi.stubGlobal("fetch", fetch);
  render(<VirtualWindowsComputer />);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.queryByAltText("Windows 电脑屏幕")).not.toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(screen.getByAltText("Windows 电脑屏幕")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "打开网址" })).toBeEnabled();
});
it("does not offer a start action while Windows still requires a host restart", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ data: { provider: "windows-sandbox", state: "restart-required", message: "需要重启运行 Work 的远程主机。", persistentFiles: true, persistentSystem: false } }));
  vi.stubGlobal("fetch", fetch);
  render(<VirtualWindowsComputer />);
  const button = await screen.findByRole("button", { name: "等待主机重启" });
  await waitFor(() => expect(button).toBeDisabled());
  fireEvent.click(button);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("textbox", { name: "打开网址" })).toBeDisabled();
  expect(screen.queryByAltText("Windows 电脑屏幕")).not.toBeInTheDocument();
});

it("keeps the real screen read-only while the agent owns browser control", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ data: { provider: "windows-sandbox", state: "running", message: "独立 Windows 电脑已连接。", sessionId: "a".repeat(32), screen: { width: 1280, height: 720 }, control: { mode: "agent", updatedAt: "2026-10-15T12:00:00.000Z" }, persistentFiles: true, persistentSystem: false } }));
  vi.stubGlobal("fetch", fetch);
  render(<VirtualWindowsComputer />);
  const image = await screen.findByAltText("Windows 电脑屏幕");
  Object.defineProperty(image, "getBoundingClientRect", { value: () => ({ left: 0, top: 0, width: 1280, height: 720 }) });
  expect(screen.getByText("AI 正在操作")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "接管浏览器" })).toBeEnabled();
  expect(screen.getByRole("textbox", { name: "打开网址" })).toBeDisabled();
  expect(screen.getByRole("textbox", { name: "输入文字" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "选择文件" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "发送 Ctrl+A" })).toBeDisabled();
  fireEvent.click(image);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("allows screen input after the user takes control and can hand control back", async () => {
  const running = { data: { provider: "windows-sandbox", state: "running", message: "独立 Windows 电脑已连接。", sessionId: "b".repeat(32), screen: { width: 1280, height: 720 }, control: { mode: "user", updatedAt: "2026-10-15T12:00:00.000Z" }, persistentFiles: true, persistentSystem: false } };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(running)).mockResolvedValueOnce(Response.json({ data: { control: { mode: "agent", updatedAt: "2026-10-15T12:01:00.000Z" } } })).mockResolvedValue(Response.json({ data: { ok: true, action: "click" } }));
  vi.stubGlobal("fetch", fetch);
  render(<VirtualWindowsComputer />);
  const image = await screen.findByAltText("Windows 电脑屏幕");
  Object.defineProperty(image, "getBoundingClientRect", { value: () => ({ left: 0, top: 0, width: 1280, height: 720 }) });
  expect(screen.getByText("你正在操作")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "打开网址" })).toBeEnabled();
  fireEvent.click(image, { clientX: 100, clientY: 60 });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch.mock.calls[1]?.[0]).toBe("/api/v1/work/windows/actions");
  expect(JSON.parse(fetch.mock.calls[1]?.[1]?.body)).toMatchObject({ action: "click", x: 100, y: 60 });
  fireEvent.click(screen.getByRole("button", { name: "交还 AI" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  expect(fetch.mock.calls[2]?.[0]).toBe("/api/v1/work/windows/control");
  expect(JSON.parse(fetch.mock.calls[2]?.[1]?.body)).toEqual({ mode: "agent" });
});

it("renders an honest browser activity card without claiming a guest exists", async () => {
  const { WorkBrowserActivity } = await import("./virtual-windows-computer");
  const open = vi.fn();
  render(<WorkBrowserActivity title="选择商品" action="Selecting option" state="working" onOpenBrowser={open} />);
  expect(screen.getByRole("article", { name: "浏览器任务：选择商品" })).toBeInTheDocument();
  expect(screen.getByText("等待浏览器画面")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open browser" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Open browser" }));
  expect(open).toHaveBeenCalledTimes(1);
});

it("surfaces the server activity with a real screen preview only while the guest is running", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ data: { provider: "windows-sandbox", state: "running", message: "独立 Windows 电脑已连接。", sessionId: "c".repeat(32), screen: { width: 1280, height: 720 }, activity: { phase: "working", action: "Selecting option", detail: "打开商品页面", url: "https://example.com", updatedAt: "2026-10-15T12:00:00.000Z" }, persistentFiles: true, persistentSystem: false } }));
  vi.stubGlobal("fetch", fetch);
  render(<VirtualWindowsComputer />);
  const card = await screen.findByRole("article", { name: "浏览器任务：Selecting option" });
  expect(card).toHaveTextContent("打开商品页面");
  expect(card).toHaveTextContent("Working");
  expect(card.querySelector("img")).toHaveAttribute("src", expect.stringContaining("/api/v1/work/windows/screen"));
});

it("normalizes a scheme-less URL before sending it and rejects URL credentials", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ data: { provider: "windows-sandbox", state: "running", message: "独立 Windows 电脑已连接。", control: { mode: "user" }, screen: { width: 1280, height: 720 }, persistentFiles: true, persistentSystem: false } }))
    .mockResolvedValueOnce(Response.json({ data: { ok: true } }));
  vi.stubGlobal("fetch", fetch);
  render(<VirtualWindowsComputer />);
  const input = await screen.findByRole("textbox", { name: "打开网址" });
  await waitFor(() => expect(input).toBeEnabled());
  fireEvent.change(input, { target: { value: "www.google.com" } });
  fireEvent.submit(input.closest("form") as HTMLFormElement);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(JSON.parse(fetch.mock.calls[1]?.[1]?.body)).toEqual({ action: "browser_open", url: "https://www.google.com" });

  fireEvent.change(input, { target: { value: "https://user:password@example.com" } });
  fireEvent.submit(input.closest("form") as HTMLFormElement);
  expect(await screen.findByRole("alert")).toHaveTextContent("账号或密码");
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("uploads selected files as multipart data and renders the guest paths returned by the server", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ data: { provider: "windows-sandbox", state: "running", message: "独立 Windows 电脑已连接。", control: { mode: "user" }, screen: { width: 1280, height: 720 }, persistentFiles: true, persistentSystem: false } }))
    .mockResolvedValueOnce(Response.json({ data: { files: [{ name: "report.txt", path: "C:\\WorkFiles\\uploads\\batch-1\\report.txt", bytes: 5 }] } }));
  vi.stubGlobal("fetch", fetch);
  render(<VirtualWindowsComputer />);
  const file = new File(["hello"], "report.txt", { type: "text/plain" });
  const fileInput = await screen.findByLabelText("选择要发送的文件");
  await waitFor(() => expect(fileInput).toBeEnabled());
  fireEvent.change(fileInput, { target: { files: [file] } });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  const request = fetch.mock.calls[1]?.[1] as RequestInit;
  expect(request.method).toBe("POST");
  expect(request.headers).toEqual({ Accept: "application/json" });
  expect(request.body).toBeInstanceOf(FormData);
  expect((request.body as FormData).getAll("files")).toHaveLength(1);
  expect((request.body as FormData).get("files")).toMatchObject({ name: "report.txt" });
  expect(await screen.findByText("C:\\WorkFiles\\uploads\\batch-1\\report.txt")).toBeInTheDocument();
});

it("sends text through the guest clipboard action without using the host clipboard", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ data: { provider: "windows-sandbox", state: "running", message: "独立 Windows 电脑已连接。", control: { mode: "user" }, screen: { width: 1280, height: 720 }, persistentFiles: true, persistentSystem: false } }))
    .mockResolvedValueOnce(Response.json({ data: { ok: true } }));
  vi.stubGlobal("fetch", fetch);
  render(<VirtualWindowsComputer />);
  const input = await screen.findByRole("textbox", { name: "输入文字" });
  await waitFor(() => expect(input).toBeEnabled());
  fireEvent.change(input, { target: { value: "hello from Work" } });
  fireEvent.submit(input.closest("form") as HTMLFormElement);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(JSON.parse(fetch.mock.calls[1]?.[1]?.body)).toEqual({ action: "type", text: "hello from Work", defaultClipboard: true });
  expect(screen.getByRole("button", { name: "通过剪贴板发送文字" })).toBeInTheDocument();
});

it("maps keyboard shortcut buttons to the guest key action", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ data: { provider: "windows-sandbox", state: "running", message: "独立 Windows 电脑已连接。", control: { mode: "user" }, screen: { width: 1280, height: 720 }, persistentFiles: true, persistentSystem: false } }))
    .mockResolvedValue(Response.json({ data: { ok: true } }));
  vi.stubGlobal("fetch", fetch);
  render(<VirtualWindowsComputer />);
  await screen.findByRole("button", { name: "发送回车键" });
  const shortcuts = [
    ["发送回车键", "ENTER"],
    ["发送 Ctrl+A", "CTRL+A"],
    ["发送上方向键 ArrowUp", "ARROWUP"],
    ["发送 Delete 键", "DELETE"],
  ] as const;
  for (const [label, key] of shortcuts) {
    fireEvent.click(screen.getByRole("button", { name: label }));
    await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(1));
    const actionCall = fetch.mock.calls[fetch.mock.calls.length - 1];
    expect(actionCall?.[0]).toBe("/api/v1/work/windows/actions");
    expect(JSON.parse(actionCall?.[1]?.body)).toEqual({ action: "key", key });
    await waitFor(() => expect(screen.getByRole("button", { name: label })).toBeEnabled());
  }
});
