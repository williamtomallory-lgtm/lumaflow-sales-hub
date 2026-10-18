import type { CowAgentProfile } from "@/lib/contracts/cowagent-agent";

export const LUMA_NAME = "Luma";
export const LUMA_AVATAR = "/images/luma-avatar.png";

export function defaultAssistantName(id: string, name: string) {
  return ["default", "lumaflow-work"].includes(id) && ["CowAgent", "Work 执行助手", "本地工作助手"].includes(name) ? LUMA_NAME : name;
}

export function assistantAvatarUrl(agent?: Pick<CowAgentProfile, "id" | "avatar" | "avatarRev">) {
  if (agent?.avatar === "image") return `/api/v1/cowagent/agents/${encodeURIComponent(agent.id)}/avatar?v=${encodeURIComponent(agent.avatarRev || "0")}`;
  return !agent || ["default", "lumaflow-work"].includes(agent.id) ? LUMA_AVATAR : undefined;
}
