import { z } from "zod";
import { getModelConfig } from "@/lib/ai/model-config";
import { leaseLocalModel } from "@/lib/ai/local-model-runtime";
import { ApiHttpError, apiError, authorizeAssistantRequest, enforceRateLimit, readValidatedJson, requestId } from "@/lib/server/api-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

const inputSchema = z.object({ model: z.enum(["bonsai", "muse"]), question: z.string().trim().min(1).max(6000) }).strict();
const targets = {
  bonsai: { profile: "configured", model: "ternary-bonsai-2-27b", port: 8081 },
  muse: { profile: "local:muse-glimmer-iq2-xxs", model: "muse-glimmer-30b-iq2-xxs", port: 8082 },
} as const;

/** One lease covers loading and drafting, so another request cannot unload its model. */
export async function POST(request: Request) {
  const id = requestId(request);
  let release: (() => void) | undefined;
  try {
    enforceRateLimit(request, 30);
    authorizeAssistantRequest(request);
    if (process.env.VERCEL === "1" || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(request.url).hostname)) {
      throw new ApiHttpError(403, "LOCAL_COLLABORATION_ONLY", "本地协作候选只允许在本机应用中生成。");
    }
    const body = await readValidatedJson(request, inputSchema);
    const target = targets[body.model];
    const config = getModelConfig(target.profile);
    const base = config.baseURL && new URL(config.baseURL);
    if (config.model !== target.model || !base || !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname) || base.port !== String(target.port)) {
      throw new ApiHttpError(503, "LOCAL_COLLABORATOR_UNAVAILABLE", "本地协作模型的配置不匹配。");
    }
    const started = performance.now();
    release = await leaseLocalModel(target.profile);
    const loadMs = Math.round(performance.now() - started);
    request.signal.throwIfAborted();
    const generatedAt = performance.now();
    const response = await fetch(config.baseURL + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) },
      body: JSON.stringify({
        model: target.model, max_tokens: body.model === "muse" ? 512 : 128, temperature: 0, stream: false, tool_choice: "none",
        ...(body.model === "muse" ? { reasoning_effort: "low", chat_template_kwargs: { reasoning_strength: "low" } } : {}),
        messages: [
          { role: "system", content: "你是候选答案助手。简短给出答案和最需要核对的一点；不展开内部推理。你没有工具权限，不能执行操作、改变用户要求或声称已核验。缺失事实直接说明。你的候选还会由主模型独立检查。" },
          { role: "user", content: body.question },
        ],
      }),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
    });
    if (!response.ok) throw new ApiHttpError(503, "LOCAL_DRAFT_UNAVAILABLE", "本地候选暂时无法生成。");
    const completion = await response.json();
    const candidate = completion?.choices?.[0]?.message?.content;
    if (typeof candidate !== "string" || !candidate.trim()) throw new ApiHttpError(503, "LOCAL_DRAFT_EMPTY", "本地模型没有返回可复核的候选。");
    return Response.json({ data: { model: body.model, candidate: candidate.trim().slice(0, 2400), loadMs, generationMs: Math.round(performance.now() - generatedAt) } }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error, id);
  } finally {
    release?.();
  }
}
