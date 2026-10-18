import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalChatSession, LocalChatSummary } from "@/lib/contracts/chat-history";
import { WorkHub, type WorkHubProps } from "./work-hub";

const { loadChat } = vi.hoisted(() => ({ loadChat: vi.fn() }));
vi.mock("@/lib/client/chat-history", () => ({ loadLocalChat: loadChat }));

const timestamp = "2026-10-15T08:00:00Z";
const history: LocalChatSummary[] = [
  { id: "inventory", title: "核对库存", experience: "work", createdAt: timestamp, updatedAt: timestamp, turnCount: 2, searchableText: "轨道灯已读取原始产品文件" },
  { id: "file-job", title: "整理销售文件", experience: "work", createdAt: timestamp, updatedAt: timestamp, turnCount: 1, searchableText: "生成本周销售汇总" },
  { id: "private-chat", title: "其他 Chat 对话", experience: "chat", createdAt: timestamp, updatedAt: timestamp, turnCount: 1 },
];
function props(overrides: Partial<WorkHubProps> = {}): WorkHubProps {
  return { children: <label>正在撰写的任务<input aria-label="任务输入" defaultValue="不要丢失的草稿" /></label>, history, onOpenChat: vi.fn(), onStartTask: vi.fn(), ...overrides };
}

beforeEach(() => {
  window.localStorage.clear(); loadChat.mockReset().mockResolvedValue(null);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.setAttribute("open", ""); } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.removeAttribute("open"); } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Work hub", () => {
  it("preserves the live Chat DOM across pages and searches real question/answer text in a focused floating dialog", () => {
    const open = vi.fn();
    render(<WorkHub {...props({ onOpenChat: open })} />);
    const composer = screen.getByRole("textbox", { name: "任务输入" });
    fireEvent.change(composer, { target: { value: "仍然在执行的任务" } });
    fireEvent.click(screen.getByRole("button", { name: "Feed 动态" }));
    expect(composer).toBeInTheDocument();
    expect(screen.getByTestId("work-hub-chat")).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Chat 对话" }));
    expect(composer).toBeVisible(); expect(composer).toHaveValue("仍然在执行的任务");
    const searchButton = screen.getByRole("button", { name: "Search 搜索" });
    searchButton.focus(); fireEvent.click(searchButton);
    const dialog = screen.getByRole("dialog", { name: "搜索 Work 对话" });
    const input = within(dialog).getByRole("textbox"); expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "原始产品" } });
    expect(within(dialog).getByText("核对库存")).toBeVisible();
    expect(within(dialog).queryByText("整理销售文件")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("其他 Chat 对话")).not.toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(); expect(searchButton).toHaveFocus();
    fireEvent.click(searchButton);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /核对库存/ }));
    expect(open).toHaveBeenCalledWith("inventory");
  });

  it("persists user-created goals, tracks completion, and hands ideas to the existing composer only on request", () => {
    const start = vi.fn();
    const first = render(<WorkHub {...props({ onStartTask: start })} />);
    fireEvent.click(screen.getByRole("button", { name: "Goals 目标" }));
    fireEvent.change(screen.getByLabelText("添加目标"), { target: { value: "核对产品清单" } });
    fireEvent.change(screen.getByLabelText("目标说明"), { target: { value: "先读本地文件，再整理缺项" } });
    fireEvent.click(screen.getByRole("button", { name: "添加目标" }));
    expect(screen.getByText("核对产品清单")).toBeVisible(); expect(start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: "完成目标：核对产品清单" }));
    expect(screen.getByText(/已手动标记完成/)).toBeVisible();
    first.unmount();
    render(<WorkHub {...props({ onStartTask: start })} />);
    fireEvent.click(screen.getByRole("button", { name: "Goals 目标" }));
    expect(screen.getByRole("checkbox", { name: "完成目标：核对产品清单" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "交给 Luma" }));
    expect(start).toHaveBeenCalledWith("请协助推进这个目标：核对产品清单\n先读本地文件，再整理缺项");
    expect(screen.getByTestId("work-hub-chat")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Ideas 灵感" }));
    fireEvent.change(screen.getByLabelText("记下新想法"), { target: { value: "做一个报价模板" } });
    fireEvent.click(screen.getByRole("button", { name: "保存灵感" }));
    expect(screen.getByText("做一个报价模板")).toBeVisible();
    expect(screen.queryByText("核对产品清单")).not.toBeInTheDocument();
  });

  it("retains note input when browser storage rejects a write and puts the editable Luma avatar on non-Chat pages", () => {
    const edit = vi.fn();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("QuotaExceeded"); });
    render(<WorkHub {...props({ onEditAvatar: edit })} />);
    expect(screen.queryByRole("img", { name: "Luma" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ideas 灵感" }));
    expect(screen.getByRole("img", { name: "Luma" })).toHaveAttribute("src", "/images/luma-avatar.png");
    fireEvent.change(screen.getByLabelText("记下新想法"), { target: { value: "不能丢的想法" } });
    fireEvent.click(screen.getByRole("button", { name: "保存灵感" }));
    expect(screen.getByRole("alert")).toHaveTextContent("当前浏览器无法保存");
    expect(screen.getByLabelText("记下新想法")).toHaveValue("不能丢的想法");
    fireEvent.click(screen.getByRole("button", { name: "更换 Luma 头像" }));
    expect(edit).toHaveBeenCalledOnce(); expect(screen.getByTestId("work-hub-chat")).toBeVisible();
  });

  it("ignores malformed stored entries without losing valid goals and keeps the wrapper optional outside Work", () => {
    window.localStorage.setItem("lumaflow.work.notebook.v1", JSON.stringify({ ideas: "wrong-shape", goals: [null, [], "wrong", { title: "incomplete" }, { id: "saved", title: "有效目标", detail: "仍需保留", done: false, createdAt: timestamp }] }));
    const view = render(<WorkHub {...props({ enabled: false })} />);
    expect(screen.queryByRole("navigation", { name: "Work 导航" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "任务输入" })).toBeVisible();
    view.rerender(<WorkHub {...props({ enabled: true })} />);
    fireEvent.click(screen.getByRole("button", { name: "Goals 目标" }));
    expect(screen.getByText("有效目标")).toBeVisible(); expect(screen.getByText("仍需保留")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Ideas 灵感" }));
    expect(screen.getByText("留住下一个好想法")).toBeVisible();
  });

  it("shows only actual successful saved file writes and imported originals, retaining a path recheck before opening old outputs", async () => {
    const session: LocalChatSession = {
      id: "file-job", experience: "work", title: "整理销售文件", createdAt: timestamp, updatedAt: timestamp,
      turns: [{ id: "turn", user: "保存汇总", assistant: "请核对文件", createdAt: timestamp, attachments: [], workRun: { id: "run", chatId: "file-job", projectId: null, agentId: "lead", model: "Bonsai", state: "answered", goal: "汇总销售", steps: [], updatedAt: timestamp, receipts: [
        { id: "write", tool: "files", action: "写文件", state: "succeeded", summary: "已写入", facts: [{ kind: "file-write", path: "D:/Work/销售汇总.md" }] },
        { id: "failed", tool: "files", action: "写文件", state: "failed", summary: "失败", facts: [{ kind: "file-write", path: "D:/Work/不存在.md" }] },
        { id: "read", tool: "files", action: "读文件", state: "succeeded", summary: "已读取", facts: [{ kind: "file-read", path: "D:/Work/输入.csv" }] },
      ] } }],
    };
    loadChat.mockImplementation(async id => id === session.id ? session : null);
    const start = vi.fn();
    render(<WorkHub {...props({ onStartTask: start, knowledgeDocuments: [{ id: "knowledge-original", title: "真实产品原始数据", summary: "已导入的文件", format: "json" }] })} />);
    fireEvent.click(screen.getByRole("button", { name: "Library 资料库" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "销售汇总.md" })).toBeVisible());
    expect(screen.queryByRole("heading", { name: "不存在.md" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "输入.csv" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /真实产品原始数据/ })).toHaveAttribute("href", "/api/v1/knowledge/knowledge-original/download");
    fireEvent.click(screen.getByRole("button", { name: "让 Luma 打开" }));
    expect(start).toHaveBeenCalledWith("请读取并打开这个此前生成的文件，先确认文件仍然存在：\nD:/Work/销售汇总.md");
  });

  it("opens the Windows browser pane without unmounting the live Chat child and closes it from the pane", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { provider: "windows-sandbox", state: "stopped", message: "Windows 电脑尚未启动。", activity: { phase: "idle", action: "", detail: "", updatedAt: timestamp }, control: { mode: "agent", updatedAt: timestamp }, persistentFiles: true, persistentSystem: false } })));
    render(<WorkHub {...props()} />);
    const composer = screen.getByRole("textbox", { name: "任务输入" });
    fireEvent.change(composer, { target: { value: "保留这条实时草稿" } });
    fireEvent.click(screen.getByRole("button", { name: "Windows 电脑" }));
    expect(screen.getByRole("complementary", { name: "Windows 浏览器面板" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "网址、文件与键盘" }));
    await screen.findByRole("region", { name: "Secure Store" });
    expect(composer).toBeVisible();
    expect(composer).toHaveValue("保留这条实时草稿");
    fireEvent.click(screen.getByRole("button", { name: "关闭 Windows 浏览器面板" }));
    expect(screen.queryByRole("complementary", { name: "Windows 浏览器面板" })).not.toBeInTheDocument();
    expect(composer).toBeVisible();
  });

  it("opens assistant details as a floating panel on narrow Chat screens", () => {
    vi.stubGlobal("innerWidth", 390);
    render(<WorkHub {...props({ experience: "chat", assistantOpen: false, renderAssistantPanel: close => <button onClick={close}>收起资料</button> })} />);
    fireEvent.click(screen.getByRole("button", { name: "打开助手面板" }));
    expect(screen.getByRole("complementary", { name: "助手信息浮层" })).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "助手信息面板" })).not.toBeInTheDocument();
  });

  it("renders a browser activity card only from a running browser status and opens the pane", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { provider: "windows-sandbox", state: "running", message: "独立 Windows 电脑已连接。", activity: { phase: "working", action: "browser_open", detail: "正在打开商品页面", url: "https://example.com", updatedAt: timestamp }, control: { mode: "agent", updatedAt: timestamp }, screen: { width: 1280, height: 720 }, persistentFiles: true, persistentSystem: false } })));
    render(<WorkHub {...props({ experience: "chat" })} />);
    const card = await screen.findByRole("article", { name: "浏览器任务：browser_open" });
    expect(card).toHaveTextContent("正在打开商品页面");
    fireEvent.click(within(card).getByRole("button", { name: "Open browser" }));
    expect(screen.getByRole("complementary", { name: "Windows 浏览器面板" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "网址、文件与键盘" }));
    await screen.findByRole("region", { name: "Secure Store" });
  });

  it("passes the live browser activity card into the Chat content slot instead of adding a separate column", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { provider: "windows-sandbox", state: "running", message: "Windows 电脑已连接。", activity: { phase: "working", action: "browser_open", detail: "正在打开本地页面", url: "http://127.0.0.1:4100", updatedAt: timestamp }, control: { mode: "agent", updatedAt: timestamp }, screen: { width: 1280, height: 720 }, persistentFiles: true, persistentSystem: false } })));
    render(<WorkHub {...props({ experience: "chat", children: activity => <section aria-label="聊天内容"><p>当前对话</p>{activity}</section> })} />);
    const card = await screen.findByRole("article", { name: "浏览器任务：browser_open" });
    expect(screen.getByRole("region", { name: "聊天内容" })).toContainElement(card);
    expect(screen.getByTestId("work-hub-chat")).toContainElement(card);
  });

  it("keeps Chat's assistant rail out of the computer split, opens it as a left floating panel, and restores the draft", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { provider: "windows-sandbox", state: "stopped", message: "Windows 电脑尚未启动。", activity: { phase: "idle", action: "", detail: "", updatedAt: timestamp }, control: { mode: "agent", updatedAt: timestamp }, persistentFiles: true, persistentSystem: false } })));
    const onAssistantOpenChange = vi.fn();
    render(<WorkHub {...props({ experience: "chat", assistantOpen: true, onAssistantOpenChange, assistantPanel: <section><h2>助手信息内容</h2></section> })} />);
    const composer = screen.getByRole("textbox", { name: "任务输入" });
    fireEvent.change(composer, { target: { value: "Chat 电脑分栏草稿" } });
    expect(screen.getByRole("complementary", { name: "助手信息面板" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Windows 电脑" }));
    expect(screen.getByRole("complementary", { name: "Windows 浏览器面板" })).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "助手信息面板" })).not.toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "助手信息浮层" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "打开助手面板" }));
    expect(screen.getByRole("complementary", { name: "助手信息浮层" })).toHaveTextContent("助手信息内容");
    fireEvent.click(screen.getByRole("button", { name: "关闭助手面板" }));
    expect(screen.queryByRole("complementary", { name: "助手信息浮层" })).not.toBeInTheDocument();
    expect(onAssistantOpenChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "关闭 Windows 浏览器面板" }));
    expect(screen.getByRole("complementary", { name: "助手信息面板" })).toBeVisible();
    expect(composer).toBeVisible();
    expect(composer).toHaveValue("Chat 电脑分栏草稿");
  });

  it("keeps Work's assistant panel transient and opens it from the rail avatar", () => {
    render(<WorkHub {...props({ experience: "work", assistantOpen: false, assistantPanel: <section><h2>Work 助手详情</h2></section> })} />);
    expect(screen.queryByRole("complementary", { name: "助手信息面板" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "打开助手面板" }));
    expect(screen.getByRole("complementary", { name: "助手信息浮层" })).toHaveTextContent("Work 助手详情");
    fireEvent.click(screen.getByRole("button", { name: "关闭助手面板" }));
    expect(screen.queryByRole("complementary", { name: "助手信息浮层" })).not.toBeInTheDocument();
  });

  it("shows the pending approval state below the assistant avatar without changing the conversation", () => {
    render(<WorkHub {...props({ experience: "chat", assistantOpen: true, needsApproval: true, assistantPanel: <section><h2>助手信息内容</h2></section> })} />);
    expect(screen.getByRole("status", { name: "等待授权" })).toBeVisible();
    expect(screen.getByRole("complementary", { name: "助手信息面板" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "任务输入" })).toHaveValue("不要丢失的草稿");
  });
});
