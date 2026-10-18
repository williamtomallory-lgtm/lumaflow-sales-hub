// @vitest-environment node
import { expect, it, vi } from "vitest";
import { z } from "zod";
vi.mock("server-only", () => ({}));
vi.mock("../server/cowagent-client", () => ({ getCowAgentProfile: vi.fn() }));
vi.mock("../server/work-browser-approvals", () => ({ requestWorkBrowserApproval: vi.fn(async () => ({ status: "needs-approval", approval: { status: "pending" } })) }));
const { virtualWindowsTools } = await import("./virtual-windows-tools");
const { getCowAgentProfile } = await import("../server/cowagent-client");
const { requestWorkBrowserApproval } = await import("../server/work-browser-approvals");
const write = { read: true, create: true, modify: true, delete: false, tools: false };
it("offers browser and file actions without granting guest command permission", () => {
  const schema = virtualWindowsTools("writer", write).virtualWindows.inputSchema as z.ZodType;
  expect(schema.safeParse({ action: "browser_open", url: "https://example.com" }).success).toBe(true);
  expect(schema.safeParse({ action: "write_file", path: "report.txt", content: "result" }).success).toBe(true);
  expect(schema.safeParse({ action: "command", command: "Get-Date" }).success).toBe(false);
  const full = virtualWindowsTools("full", { ...write, delete: true, tools: true }).virtualWindows.inputSchema as z.ZodType;
  expect(full.safeParse({ action: "command", command: "Get-Date" }).success).toBe(true);
});

it("exposes a server-backed login approval tool only for full local Agents", async () => {
  vi.mocked(getCowAgentProfile).mockResolvedValue({
    id: "full", name: "Luma", enabled: true, type: "local", workspace: "C:/Work", knowledgeMode: "shared",
    permissions: { read: true, create: true, modify: true, delete: true, tools: true },
  });
  const tools = virtualWindowsTools("full", { read: true, create: true, modify: true, delete: true, tools: true });
  expect(tools).toHaveProperty("request_login_approval");
  const inputSchema = (tools.request_login_approval as unknown as { inputSchema: z.ZodType }).inputSchema;
  expect(inputSchema.safeParse({ origin: "https://example.com", reason: "登录", scope: "login", requestId: "11111111-1111-4111-8111-111111111111" }).success).toBe(true);
  expect(inputSchema.safeParse({ origin: "https://example.com", reason: "登录", scope: "login", password: "secret" }).success).toBe(false);
  const execute = (tools.request_login_approval as unknown as { execute?: (input: unknown) => Promise<unknown> }).execute;
  if (!execute) throw new Error("request_login_approval execute function is missing");
  const result = await execute({ origin: "https://example.com/login", reason: "登录后查看订单", scope: "login" });
  expect(result).toMatchObject({ status: "needs-approval", loginCompleted: false });
  expect(requestWorkBrowserApproval).toHaveBeenCalledWith({ origin: "https://example.com/login", reason: "登录后查看订单", scope: "login", agentId: "full", agentName: "Luma" });
  expect(Object.keys(virtualWindowsTools("writer", write))).not.toContain("request_login_approval");
});
