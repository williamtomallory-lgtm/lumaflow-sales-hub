// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai/local-model-runtime", () => ({ leaseLocalModel: async () => () => {}, releaseRuntimeWhenResponseEnds: (response: Response) => response }));
vi.mock("@/lib/server/cowagent-client", () => ({
  getCowAgentProfile: async () => ({ id: "public-work", name: "Luma", enabled: true, type: "local", workspace: "C:/Work", knowledgeMode: "own" }),
  getCowAgentRoster: async () => ({ defaultAgentId: "public-work", agents: [], revision: "1" }),
}));
vi.mock("@/lib/ai/knowledge-context", () => ({ buildKnowledgeContext: async () => ({ text: "", coverage: [] }) }));
vi.mock("@/lib/server/data-repository", () => ({ getDataSnapshot: vi.fn(() => { throw new Error("Public query must not read private data"); }) }));
const query = "肇庆市第一批非物质文化遗产";
const sourceUrl = "https://www.zhaoqing.gov.cn/fixture/heritage";
let directory: string;
function completion(text: string) {
  const base = { id: "test", object: "chat.completion.chunk", created: 1, model: "muse-glimmer-30b-iq2-xxs" };
  return new Response([
    { ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
  ].map((item) => `data: ${JSON.stringify(item)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
}
function request(experience: "chat" | "work", chatId: string, signal?: AbortSignal) {
  return new Request("http://localhost:3000/api/v1/assistant/chat", { method: "POST", signal, headers: { origin: "http://localhost:3000", "content-type": "application/json" }, body: JSON.stringify({
    messages: [{ id: "q", role: "user", parts: [{ type: "text", text: query }] }], experience, mode: "light", modelProfileId: "configured", currentChatId: chatId, teamMode: "single", ...(experience === "work" ? { agentId: "public-work" } : {}),
  }) });
}
function searchResult() {
  return Response.json({ id: 1, result: { content: [{ type: "text", text: `Title: 肇庆市政府非遗公告\nURL: ${sourceUrl}\nText:\n测试检索实际返回：此公告节选介绍当地非遗项目，但未给出完整第一批名单。` }] } });
}
beforeEach(async () => {
  vi.resetModules();
  directory = await mkdtemp(path.join(tmpdir(), "lumaflow-web-evidence-"));
  vi.stubEnv("LUMAFLOW_WORK_RUNS_DIR", directory); vi.stubEnv("VERCEL", ""); vi.stubEnv("LOCAL_MODEL_SWITCHING", "false");
  vi.stubEnv("LLM_BASE_URL", "http://127.0.0.1:8082/v1"); vi.stubEnv("LLM_MODEL", "muse-glimmer-30b-iq2-xxs"); vi.stubEnv("LLM_BACKEND", "openai-compatible"); vi.stubEnv("LLM_API_KEY", "local"); vi.stubEnv("LLM_CONTEXT_TOKENS", "8192"); vi.stubEnv("LLM_MAX_OUTPUT_TOKENS", "1024");
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); await rm(directory, { recursive: true, force: true }); });
describe("public query prefetch in Chat and Work", () => {
  it.each(["chat", "work"] as const)("answers the exact query with real linked excerpts when Muse Light is empty in %s", async (experience) => {
    const modelCalls: Array<Record<string, unknown>> = []; let searches = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url) === "https://mcp.exa.ai/mcp") { searches++; expect(String(init?.body)).toContain(query); return searchResult(); }
      expect(String(url)).toBe("http://127.0.0.1:8082/v1/chat/completions");
      modelCalls.push(JSON.parse(String(init?.body))); return completion("");
    }));
    const chatId = randomUUID(); const { POST } = await import("../../app/api/v1/assistant/chat/route");
    const response = await POST(request(experience, chatId)); const raw = await response.text();
    expect(response.status).toBe(200); expect(response.headers.get("x-answer-source")).toBe("web");
    expect(searches).toBe(1); expect(modelCalls).toHaveLength(1); expect(modelCalls[0].tools ?? []).toEqual([]);
    expect(raw).toContain(sourceUrl); expect(raw).toContain("测试检索实际返回"); expect(raw).toContain("尚未逐页核对完整原文");
    expect(raw).toContain('"finishReason":"stop"'); expect(raw).not.toContain("模型完成了查询但没有生成答复");
    if (experience === "work") {
      const { previousWorkRun } = await import("./work-run"); const run = await previousWorkRun(chatId, "public-work", null);
      expect(run?.receipts).toHaveLength(1); expect(run?.receipts[0]).toMatchObject({ tool: "webSearch", state: "succeeded", facts: [{ kind: "web-source", url: sourceUrl }] });
      expect(run?.outcome?.verdict).toBe("uncertain"); expect(run?.state).toBe("needs-review");
    }
  });
  it.each(["chat", "work"] as const)("keeps retrieved sources available after a model inference error in %s", async (experience) => {
    let searches = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL) => String(url) === "https://mcp.exa.ai/mcp" ? (searches++, searchResult()) : new Response("bad model response", { status: 400 })));
    const { POST } = await import("../../app/api/v1/assistant/chat/route"); const response = await POST(request(experience, randomUUID())); const raw = await response.text();
    expect(searches).toBe(1); expect(raw).toContain(sourceUrl); expect(raw).toContain("测试检索实际返回"); expect(raw).toContain('"finishReason":"stop"');
  });
  it("keeps the synthesis deadline separate from user cancellation", async () => {
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      if (ms !== 35_000) return originalTimeout(ms);
      const timeout = new AbortController(); timeout.abort(new DOMException("Synthesis deadline", "TimeoutError")); return timeout.signal;
    });
    const controller = new AbortController(); const chatId = randomUUID();
    vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL) => String(url) === "https://mcp.exa.ai/mcp" ? searchResult() : completion("")));
    const { POST } = await import("../../app/api/v1/assistant/chat/route"); const response = await POST(request("work", chatId, controller.signal)); const raw = await response.text();
    expect(controller.signal.aborted).toBe(false); expect(raw).toContain("测试检索实际返回"); expect(raw).toContain('"finishReason":"stop"');
    const { previousWorkRun } = await import("./work-run"); expect((await previousWorkRun(chatId, "public-work", null))?.state).toBe("needs-review");
  });
  it.each(["chat", "work"] as const)("does not turn a user cancellation into a completed source-backed answer in %s", async (experience) => {
    const controller = new AbortController(); const chatId = randomUUID();
    vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL) => {
      if (String(url) === "https://mcp.exa.ai/mcp") return searchResult();
      controller.abort(new DOMException("Cancelled by user", "AbortError")); throw controller.signal.reason;
    }));
    const { POST } = await import("../../app/api/v1/assistant/chat/route"); const response = await POST(request(experience, chatId, controller.signal)); const raw = await response.text();
    const { previousWorkRun } = await import("./work-run");
    if (experience === "work") expect((await previousWorkRun(chatId, "public-work", null))?.state).toBe("interrupted");
    expect(raw).not.toContain('"finishReason":"stop"'); expect(raw).not.toContain("本次模型未完成可靠总结");
  });
});
