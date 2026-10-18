// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

vi.mock("server-only", () => ({}));
const {
  WORK_BROWSER_APPROVAL_TTL_MS,
  decideWorkBrowserApproval,
  listWorkBrowserApprovals,
  requestWorkBrowserApproval,
  resetWorkBrowserApprovalStateForTests,
} = await import("./work-browser-approvals");

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "work-browser-approval-"));
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("WORK_BROWSER_APPROVALS_TEST_ROOT", root);
});
afterEach(async () => {
  vi.useRealTimers();
  await resetWorkBrowserApprovalStateForTests();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

function request(overrides: Partial<{ requestId: string; origin: string; agentId: string; agentName: string; reason: string; details: string }> = {}) {
  return requestWorkBrowserApproval({
    origin: "https://example.com/login",
    agentId: "agent-a",
    agentName: "Luma",
    reason: "查看订单",
    scope: "login",
    ...overrides,
  });
}

describe("work browser approval state", () => {
  it("deduplicates pending requests and isolates exact origin and Agent identity", async () => {
    const first = await request({ details: "读取订单状态" });
    const duplicate = await request({ origin: "https://example.com/account", details: "新的说明" });
    const otherAgent = await request({ agentId: "agent-b", agentName: "Other" });
    const otherOrigin = await request({ origin: "http://example.com/login" });

    expect(first.status).toBe("needs-approval");
    expect(duplicate).toMatchObject({ status: "needs-approval", approval: { id: first.approval.id, origin: "https://example.com" } });
    expect(otherAgent.approval.id).not.toBe(first.approval.id);
    expect(otherOrigin.approval.id).not.toBe(first.approval.id);
    expect((await listWorkBrowserApprovals()).filter((item) => item.status === "pending")).toHaveLength(3);
  });

  it("records one decision, makes repeated decisions idempotent, and persists only the exact always grant", async () => {
    const pending = await request();
    const allowed = await decideWorkBrowserApproval(pending.approval.id, "always");
    const repeated = await decideWorkBrowserApproval(pending.approval.id, "deny");
    const checked = await request({ requestId: pending.approval.id, details: "轮询授权状态" });
    const automaticallyAllowed = await request({ details: "再次查看订单" });

    expect(allowed).toMatchObject({ status: "approved", approval: { decision: "always", status: "approved" } });
    expect(repeated).toEqual(allowed);
    expect(checked).toEqual(allowed);
    expect(automaticallyAllowed).toMatchObject({ status: "approved", approval: { decision: "always", status: "approved", origin: "https://example.com" } });
    const raw = await readFile(path.join(root, "always.json"), "utf8");
    expect(JSON.parse(raw)).toMatchObject({ version: 1, grants: [{ origin: "https://example.com", agentId: "agent-a" }] });
    expect(raw).not.toMatch(/password|secret|查看订单/);
  });

  it("does not let an Agent poll another Agent or origin's approval", async () => {
    const pending = await request();
    await expect(request({ requestId: pending.approval.id, agentId: "agent-b", agentName: "Other" })).rejects.toMatchObject({ code: "BROWSER_APPROVAL_NOT_FOUND" });
    await expect(request({ requestId: pending.approval.id, origin: "https://other.example" })).rejects.toMatchObject({ code: "BROWSER_APPROVAL_NOT_FOUND" });
    expect((await request({ requestId: pending.approval.id })).status).toBe("needs-approval");
  });

  it("keeps denial and expiration explicit, including after a repeated decision", async () => {
    const denied = await request({ origin: "https://denied.example" });
    const deniedResult = await decideWorkBrowserApproval(denied.approval.id, "deny");
    expect(deniedResult).toMatchObject({ status: "denied", approval: { status: "denied", decision: "deny" } });
    expect(await decideWorkBrowserApproval(denied.approval.id, "allow")).toEqual(deniedResult);

    const expiring = await request({ origin: "https://expired.example" });
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + WORK_BROWSER_APPROVAL_TTL_MS + 1);
    const expired = await decideWorkBrowserApproval(expiring.approval.id, "allow");
    expect(expired).toMatchObject({ status: "expired", approval: { status: "expired" } });
    expect(await decideWorkBrowserApproval(expiring.approval.id, "deny")).toEqual(expired);
  });

  it("rejects credential-like fields before creating a request", async () => {
    await expect(requestWorkBrowserApproval({
      origin: "https://example.com", agentId: "agent-a", agentName: "Luma", reason: "登录", scope: "login", password: "do-not-accept",
    } as never)).rejects.toThrow();
    expect(await listWorkBrowserApprovals()).toHaveLength(0);
  });
});
