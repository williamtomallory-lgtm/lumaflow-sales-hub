import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { AgentProgress } from "../contracts/agent-progress";
import { museToolFetch } from "./muse-tool-transport";

type Observer = { emit: (progress: AgentProgress) => void; used: Set<string>; started: boolean };
const observers = new AsyncLocalStorage<Observer>();
export function withCooperativeObserver<T>(emit: Observer["emit"], run: () => Promise<T>) {
  return observers.run({ emit, used: new Set(), started: false }, run);
}

export function createCooperativeFetch(mode: string, { workTools = false }: { workTools?: boolean } = {}): typeof fetch {
  const selected = mode === "medium" || mode === "ultra" ? mode : "light";
  return async (input, init) => {
    const observer = observers.getStore();
    const publish = (text: string, state: AgentProgress["state"] = "running") => observer?.emit({ agentId: "model-collaboration", name: "模型协作", round: 1, state, text });
    if (observer && !observer.started) {
      observer.started = true;
      publish(workTools ? "本轮由云端 Muse 执行 Work 工具，不启动本地候选；按实际工具结果回答。" : selected === "ultra" ? "已请求三模型协作，正在依次加载本地模型并生成候选。" : selected === "medium" ? "已请求双模型协作，正在生成本地 Bonsai 候选。" : "快速档由云端 Muse 直接回答。");
    }
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set("X-LumaFlow-Collaboration-Mode", selected);
    if (workTools) headers.set("X-LumaFlow-Work-Tools", "1");
    const response = await museToolFetch(input, { ...init, headers });
    const encoded = response.headers.get("X-Muse-Collaboration-Receipt");
    try {
      if (encoded && encoded.length <= 2048) {
        const receipt = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
        const drafts: unknown[] = Array.isArray(receipt?.upstream?.drafts) ? receipt.upstream.drafts : [];
        for (const item of drafts) {
          if (!item || typeof item !== "object") continue;
          const draft = item as { model?: unknown; ok?: unknown; attempted?: unknown; fallbackReason?: unknown };
          const valid = draft.ok === true && draft.attempted === true && draft.fallbackReason == null;
          if (valid && draft.model === "ternary-bonsai-2-27b") observer?.used.add("Bonsai 27B");
          if (valid && draft.model === "muse-glimmer-30b-iq2-xxs") observer?.used.add("本地 Muse 30B");
        }
        const used = [...(observer?.used ?? [])];
        if (response.ok) {
          const expected = workTools ? 0 : selected === "ultra" ? 2 : selected === "medium" ? 1 : 0;
          publish(`实际参与：${[...used, "云端 Muse 30B"].join("、")}。${used.length < expected ? "本轮未完成所选档位的全部本地协作；图片及工具续轮只交由主模型处理。" : ""}`, "completed");
        } else publish(workTools ? "Work 主模型调用未完成，请检查云端连接后重试。" : "三模型协作未完成，请检查本地候选模型状态后重试。", "failed");
      }
    } catch { publish("协作回执无法核对，不能确认全部模型参与。", "failed"); }
    return response;
  };
}
