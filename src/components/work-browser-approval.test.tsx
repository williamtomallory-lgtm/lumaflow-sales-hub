import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkBrowserApprovalCard } from "./work-browser-approval";
import type { WorkBrowserApprovalRecord } from "@/lib/contracts/work-browser-approval";

const time = "2026-10-15T19:00:00.000Z";
const later = "2026-10-15T19:05:00.000Z";
let records: WorkBrowserApprovalRecord[];

function pendingRecord(id = "11111111-1111-4111-8111-111111111111"): WorkBrowserApprovalRecord {
  return {
    id, origin: "https://example.com", siteName: "example.com", agentId: "agent-a", agentName: "Luma",
    reason: "查看订单", details: "需要先登录后读取订单状态", scope: "login", status: "pending",
    createdAt: time, expiresAt: "2026-10-15T19:05:00.000Z",
  };
}

beforeEach(() => {
  records = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { requestId: string; decision: "allow" | "always" | "deny" };
      const current = records.find((record) => record.id === body.requestId);
      if (!current) return Response.json({ error: { message: "not found" } }, { status: 404 });
      const next = { ...current, status: body.decision === "deny" ? "denied" as const : "approved" as const, decision: body.decision, resolvedAt: later };
      records = records.map((record) => record.id === current.id ? next : record);
      return Response.json({ data: { status: next.status, approval: next } });
    }
    return Response.json({ data: { approvals: records } });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("renders only a real pending request, exposes details and reports pending state", async () => {
  records = [pendingRecord()];
  const onPendingChange = vi.fn();
  render(<WorkBrowserApprovalCard pollIntervalMs={60_000} onPendingChange={onPendingChange} />);
  const region = await screen.findByRole("region", { name: "网站登录授权" });
  expect(within(region).getByText("https://example.com")).toBeInTheDocument();
  expect(within(region).getByText("允许 Luma 使用浏览器登录 example.com？")).toBeInTheDocument();
  expect(within(region).getByRole("button", { name: "Allow" })).toBeInTheDocument();
  expect(within(region).getByRole("button", { name: "Always allow this site" })).toBeInTheDocument();
  expect(within(region).getByRole("button", { name: "Deny" })).toBeInTheDocument();
  fireEvent.click(within(region).getByText("查看详情"));
  expect(within(region).getByText("需要先登录后读取订单状态")).toBeInTheDocument();
  await waitFor(() => expect(onPendingChange).toHaveBeenLastCalledWith(true));
  expect(JSON.stringify(vi.mocked(fetch).mock.calls)).not.toMatch(/password|secret/i);
});

it("records Allow and Always allow this site decisions through the API", async () => {
  records = [pendingRecord("22222222-2222-4222-8222-222222222222")];
  render(<WorkBrowserApprovalCard pollIntervalMs={60_000} />);
  const region = await screen.findByRole("region", { name: "网站登录授权" });
  fireEvent.click(within(region).getByRole("button", { name: "Always allow this site" }));
  await waitFor(() => expect(within(region).getByText("已允许")).toBeInTheDocument());
  const post = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "POST");
  expect(post).toBeDefined();
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({ action: "decision", requestId: "22222222-2222-4222-8222-222222222222", decision: "always" });
  expect(within(region).queryByRole("button", { name: "Deny" })).not.toBeInTheDocument();
});

it("does not render a fabricated card when there are no requests", async () => {
  const onPendingChange = vi.fn();
  render(<WorkBrowserApprovalCard pollIntervalMs={60_000} onPendingChange={onPendingChange} />);
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(screen.queryByRole("region", { name: "网站登录授权" })).not.toBeInTheDocument();
  expect(onPendingChange).toHaveBeenLastCalledWith(false);
});

it("keeps historical resolved approvals out of a freshly opened composer", async () => {
  records = [{ ...pendingRecord(), status: "approved", decision: "allow", resolvedAt: time }];
  const onPendingChange = vi.fn();
  render(<WorkBrowserApprovalCard pollIntervalMs={60_000} onPendingChange={onPendingChange} />);
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(screen.queryByRole("region", { name: "网站登录授权" })).not.toBeInTheDocument();
  expect(onPendingChange).toHaveBeenLastCalledWith(false);
});
