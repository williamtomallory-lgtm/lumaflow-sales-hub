import type { ModelMessage } from "ai";
import { isDensityMapGoal, parseDensityCoordinates } from "./density-map-input";

/**
 * Tool results can contain a whole terminal screen, source file, or generated
 * script. Those are useful to the computer, but sending every byte back on the
 * next model turn quickly exhausts a small local model's context window. Keep
 * the call/result records and their receipt facts while folding only payload
 * text that can be read again with a file tool.
 */
const COMPUTER_TOOLS = new Set(["localComputer", "runPythonAnalysis", "createOfficeFile"]);
const PAYLOAD_KEYS = new Set([
  "base64",
  "body",
  "command",
  "content",
  "data",
  "error",
  "message",
  "newText",
  "oldText",
  "result",
  "script",
  "snapshot",
  "stderr",
  "stdout",
  "text",
]);

const CALL_TEXT_LIMIT = 1_600;
const STALE_RESULT_TEXT_LIMIT = 800;
const CURRENT_RESULT_TEXT_LIMIT = 2_400;

const DENSITY_MAP_TOOL_ORDER = [
  "updateWorkPlan",
  "readLocalFiles",
  "createDensityMap",
  "publishWorkFile",
] as const;

function isComputerTool(toolName: unknown): toolName is string {
  return typeof toolName === "string" && COMPUTER_TOOLS.has(toolName);
}

function compactText(value: string, limit: number): string {
  if (value.length <= limit) return value;
  const marker = `\n[此前内容已折叠：${value.length} 字符；需要准确内容请重新读取]\n`;
  if (marker.length >= limit) return marker.slice(0, limit);
  const remaining = limit - marker.length;
  const headLength = Math.ceil(remaining * 0.58);
  const tailLength = remaining - headLength;
  return `${value.slice(0, headLength)}${marker}${tailLength > 0 ? value.slice(-tailLength) : ""}`;
}

function compactPayload(value: unknown, limit: number, key?: string): unknown {
  if (typeof value === "string") return key && PAYLOAD_KEYS.has(key) ? compactText(value, limit) : value;
  if (Array.isArray(value)) return value.map((item) => compactPayload(item, limit));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([entryKey, entryValue]) => [
    entryKey,
    compactPayload(entryValue, limit, entryKey),
  ]));
}

function compactToolCallPart(part: unknown) {
  if (!part || typeof part !== "object" || (part as { type?: unknown }).type !== "tool-call") return part;
  const call = part as { toolName?: unknown; input?: unknown };
  if (!isComputerTool(call.toolName) || !call.input || typeof call.input !== "object") return part;
  return {
    ...(part as Record<string, unknown>),
    input: compactPayload(call.input, CALL_TEXT_LIMIT),
  };
}

function compactToolResultPart(part: unknown, limit: number) {
  if (!part || typeof part !== "object" || (part as { type?: unknown }).type !== "tool-result") return part;
  const result = part as { toolName?: unknown; output?: unknown };
  if (!isComputerTool(result.toolName) || !result.output || typeof result.output !== "object") return part;
  const output = result.output as { value?: unknown };
  const compactedOutput = {
    ...(result.output as Record<string, unknown>),
    ...(Object.prototype.hasOwnProperty.call(output, "value")
      ? { value: typeof output.value === "string" ? compactText(output.value, limit) : compactPayload(output.value, limit) }
      : {}),
  };
  return { ...(part as Record<string, unknown>), output: compactedOutput };
}

function hasComputerResult(message: ModelMessage): boolean {
  if (message.role !== "tool" && (typeof message.content === "string" || !Array.isArray(message.content))) return false;
  return Array.isArray(message.content) && message.content.some((part) => {
    if (part.type !== "tool-result") return false;
    return isComputerTool(part.toolName);
  });
}

function compactMessage(message: ModelMessage, resultLimit: number): ModelMessage {
  if (!Array.isArray(message.content)) return message;
  const content = message.content.map((part) => {
    const withCall = compactToolCallPart(part);
    return compactToolResultPart(withCall, resultLimit);
  });
  return { ...message, content } as ModelMessage;
}

/** Keep real receipts, but don't feed every previous page back into the model. */
export function compactComputerHistory(messages: ModelMessage[]): ModelMessage[] {
  const latest = messages.findLastIndex(hasComputerResult);
  return messages.map((message, index) => compactMessage(
    message,
    index < latest ? STALE_RESULT_TEXT_LIMIT : CURRENT_RESULT_TEXT_LIMIT,
  ));
}

function userText(messages: ModelMessage[]): string {
  return messages.flatMap((message) => {
    if (message.role !== "user") return [];
    if (typeof message.content === "string") return [message.content];
    return message.content.flatMap((part) => part.type === "text" ? [part.text] : []);
  }).join("\n");
}

/**
 * Keep only a verified coordinate KDE turn's tool schema small enough for a
 * local context window. Every other Work request keeps its complete runtime
 * tool set so web, computer, Office, and ordinary Python tasks retain their
 * normal capabilities.
 */
export function selectWorkTools<T extends string>(messages: ModelMessage[], availableTools: readonly T[], requestOverride?: string): T[] {
  const request = requestOverride === undefined ? userText(messages) : requestOverride;
  const available = new Set(availableTools);
  if (!available.has("createDensityMap" as T) || !isDensityMapGoal(request)) return [...availableTools];
  try {
    parseDensityCoordinates(request);
  } catch {
    return [...availableTools];
  }
  const selected = DENSITY_MAP_TOOL_ORDER.filter((name) => available.has(name as T)) as unknown as T[];
  return selected.length > 0 ? selected : [...availableTools];
}
