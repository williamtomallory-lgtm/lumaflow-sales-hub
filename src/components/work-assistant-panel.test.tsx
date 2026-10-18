import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkRun } from "@/lib/contracts/work-run";
import { WorkAssistantPanel, type WorkAssistantPanelProps } from "./work-assistant-panel";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const base: WorkAssistantPanelProps = {
  agentId: "lead", agentName: "Luma", modelName: "Bonsai", connection: "connected", busy: false,
  progress: [], outputs: [], sources: [], recentTasks: [], queuedTasks: [],
  onClose: vi.fn(), onRefreshConnection: vi.fn(), onAddSource: vi.fn(), onCreateOutput: vi.fn(),
};
function run(overrides: Partial<WorkRun> = {}): WorkRun {
  return { id: "run", chatId: "chat", projectId: null, agentId: "lead", model: "Bonsai", goal: "整理文件", state: "answered", steps: [], receipts: [], updatedAt: "2026-10-15T00:00:00Z", ...overrides };
}

describe("Work assistant panel", () => {
  it("keeps an unverified answer and successful tool receipt distinct from task completion", () => {
    render(<WorkAssistantPanel {...base} run={run({ receipts: [{ id: "receipt", tool: "readLocalFiles", action: "读取来源文件", state: "succeeded", summary: "已读取资料，但尚未核对交付要求" }] })} />);
    expect(screen.getByText("已回复 · 待核验")).toBeInTheDocument();
    expect(screen.queryByText("结果已核验")).not.toBeInTheDocument();
    expect(screen.getByText("操作已返回")).toBeInTheDocument();
    fireEvent.click(screen.getByText("读取来源文件"));
    expect(screen.getByText("已读取资料，但尚未核对交付要求")).toBeVisible();
  });

  it("does not leave a disconnected saved run or member looking active", () => {
    render(<WorkAssistantPanel {...base} connection="unavailable" run={run({ state: "running" })} progress={[{ agentId: "lead", name: "主助手", round: 1, state: "completed" }, { agentId: "review", name: "核验员", round: 1, state: "running" }]} />);
    expect(screen.getByText("Disconnected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "任务" }));
    expect(screen.getByText("执行已中断 · 待核验")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(screen.getByText("连接已结束 · 待核验")).toBeInTheDocument();
    expect(screen.queryByText("主助手")).not.toBeInTheDocument();
    expect(screen.queryByText(/1 运行中/)).not.toBeInTheDocument();
  });

  it("opens real saved tasks and artifacts, adds sources, and supports keyboard tabs", () => {
    const openTask = vi.fn(), openOutput = vi.fn(), add = vi.fn();
    render(<WorkAssistantPanel {...base} recentTasks={[{ id: "saved", title: "已保存的任务", updatedAt: "2026-10-15T00:00:00Z", onOpen: openTask }]} outputs={[{ id: "file", name: "实际报告.docx", onOpen: openOutput }]} onAddSource={add} sources={[{ id: "source", name: "产品原始资料" }]} />);
    fireEvent.click(screen.getByRole("button", { name: /已保存的任务/ })); expect(openTask).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("tab", { name: /成果/ }));
    fireEvent.click(screen.getByRole("button", { name: "实际报告.docx" })); expect(openOutput).toHaveBeenCalledOnce();
    fireEvent.keyDown(screen.getByRole("tab", { name: /成果/ }), { key: "Home" });
    expect(screen.getByRole("tab", { name: "Activity" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("产品原始资料")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "添加引用来源" })); expect(add).toHaveBeenCalledOnce();
  });
  it("shows true connection and permissions without inventing approvals", () => {
    render(<WorkAssistantPanel {...base} permissions={{ read: true, create: true, modify: false, delete: false, tools: false }} />);
    expect(screen.getByRole("heading", { name: "Luma" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Luma 头像" })).toHaveAttribute("src", "/images/luma-avatar.png");
    expect(screen.getByText("Connected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Approval" }));
    expect(screen.getByText("网站授权在对话中确认")).toBeInTheDocument();
    expect(screen.getAllByText("已允许")).toHaveLength(2);
    expect(screen.getAllByText("未授权")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "批准" })).not.toBeInTheDocument();
  });

  it("validates avatar upload, reports failed persistence, and only closes after successful save", async () => {
    vi.stubGlobal("URL", class extends URL { static createObjectURL = vi.fn(() => "blob:avatar-preview"); static revokeObjectURL = vi.fn(); });
    const save = vi.fn().mockRejectedValueOnce(new Error("头像保存失败")).mockResolvedValueOnce(undefined);
    render(<WorkAssistantPanel {...base} onSaveAvatar={save} />);
    fireEvent.click(screen.getByRole("button", { name: "更换头像" }));
    const input = screen.getByLabelText("选择头像文件");
    fireEvent.change(input, { target: { files: [new File(["bad"], "bad.svg", { type: "image/svg+xml" })] } });
    expect(screen.getByRole("alert")).toHaveTextContent("不超过 2 MB");
    expect(save).not.toHaveBeenCalled();
    const file = new File(["png"], "avatar.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "保存头像" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("头像保存失败"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存头像" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(save).toHaveBeenLastCalledWith(file);
    expect(screen.getByRole("button", { name: "更换头像" })).toHaveFocus();
    vi.unstubAllGlobals();
  });

});
