type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: unknown[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
};

type WireTool = {
  type?: string;
  function?: {
    name?: string;
    parameters?: JsonSchema;
  };
};

type MuseToolCall = {
  index: number;
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

type MuseRequest = {
  tools?: unknown;
  tool_choice?: unknown;
  stream?: unknown;
  [key: string]: unknown;
};

const FUNCTION_CALLS_OPEN = "<atem:function_calls>";
const FUNCTION_CALLS_CLOSE = "</atem:function_calls>";
const ATEM_MARKER = /<\/?atem:(?:function_calls|invoke|parameter)\b/i;

function decodeXmlEntities(value: string) {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, decimal: string) => String.fromCodePoint(Number(decimal)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hexadecimal: string) => String.fromCodePoint(parseInt(hexadecimal, 16)));
}

function offeredFunction(name: string, tools: WireTool[]) {
  const offered = tools.find((tool) => tool.type === "function" && tool.function?.name === name)?.function;
  if (!offered) throw new Error(`Muse emitted an unavailable tool: ${name}`);
  return offered;
}

function schemaTypes(schema: JsonSchema) {
  return schema.type == null ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
}

function schemaAccepts(value: unknown, schema: JsonSchema, path: string): boolean {
  const types = schemaTypes(schema);
  if (types.length) {
    const typeMatches = types.some((type) => {
      if (type === "string") return typeof value === "string";
      if (type === "number") return typeof value === "number" && Number.isFinite(value);
      if (type === "integer") return typeof value === "number" && Number.isInteger(value);
      if (type === "boolean") return typeof value === "boolean";
      if (type === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
      if (type === "array") return Array.isArray(value);
      if (type === "null") return value === null;
      return true;
    });
    if (!typeMatches) throw new Error(`Muse emitted an invalid ${path} type`);
  }
  if (schema.enum && !schema.enum.some((candidate) => Object.is(candidate, value))) throw new Error(`Muse emitted an invalid ${path} value`);
  if (typeof value === "string") {
    if (schema.minLength != null && value.length < schema.minLength) throw new Error(`Muse emitted an invalid ${path} value`);
    if (schema.maxLength != null && value.length > schema.maxLength) throw new Error(`Muse emitted an invalid ${path} value`);
  }
  if (typeof value === "number") {
    if (schema.minimum != null && value < schema.minimum) throw new Error(`Muse emitted an invalid ${path} value`);
    if (schema.maximum != null && value > schema.maximum) throw new Error(`Muse emitted an invalid ${path} value`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) throw new Error(`Muse emitted an invalid ${path} value`);
    if (schema.maxItems != null && value.length > schema.maxItems) throw new Error(`Muse emitted an invalid ${path} value`);
    if (schema.items) value.forEach((item, index) => schemaAccepts(item, schema.items!, `${path}[${index}]`));
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const properties = schema.properties ?? {};
    for (const name of schema.required ?? []) if (!Object.hasOwn(record, name)) throw new Error(`Muse omitted required ${path}.${name}`);
    for (const [name, item] of Object.entries(record)) {
      const property = properties[name];
      if (!property) {
        if (schema.additionalProperties === false) throw new Error(`Muse emitted an invalid ${path}.${name} argument`);
        continue;
      }
      schemaAccepts(item, property, `${path}.${name}`);
    }
  }
  return true;
}

function parseValue(raw: string, schema: JsonSchema, path: string) {
  const value = decodeXmlEntities(raw.trim());
  const types = schemaTypes(schema);
  if (types.length === 1 && types[0] === "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    if (types.length === 0 || types.includes("string")) return value;
    throw new Error(`Muse emitted an invalid ${path} value`);
  }
}

function parseInvokeAttributes(raw: string) {
  const match = /^\s+name="([A-Za-z_][A-Za-z0-9_]*)"\s*$/.exec(raw);
  if (!match) throw new Error("Muse emitted an invalid ATEM invoke");
  return match[1];
}

function parseParameterAttributes(raw: string) {
  const match = /^\s+name="([A-Za-z_][A-Za-z0-9_]*)"\s*$/.exec(raw);
  if (!match) throw new Error("Muse emitted an invalid ATEM parameter");
  return match[1];
}

function parseInvokeBody(body: string, name: string, parameters: JsonSchema | undefined) {
  const properties = parameters?.properties ?? {};
  const args: Record<string, unknown> = {};
  const pattern = /<atem:parameter([^>]*)>([\s\S]*?)<\/atem:parameter>/g;
  let position = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(body))) {
    if (body.slice(position, match.index).trim()) throw new Error("Muse emitted an invalid ATEM parameter body");
    const key = parseParameterAttributes(match[1]);
    if (Object.hasOwn(args, key) || !Object.hasOwn(properties, key)) throw new Error(`Muse emitted an invalid ${name}.${key} argument`);
    args[key] = parseValue(match[2], properties[key], `${name}.${key}`);
    position = match.index + match[0].length;
  }
  if (body.slice(position).trim()) throw new Error(`Muse tool ${name} output ended before dispatch`);
  schemaAccepts(args, parameters ?? {}, name);
  return args;
}

/**
 * Decode Muse's observed ATEM envelope. The parser only accepts a complete
 * function_calls block in assistant content and validates every argument
 * against the tools declared in this request. Reasoning content is never
 * passed here and therefore cannot dispatch a tool.
 */
export function decodeMuseAtemFunctionCalls(text: string, tools: WireTool[]) {
  const opening = text.indexOf(FUNCTION_CALLS_OPEN);
  const closing = text.lastIndexOf(FUNCTION_CALLS_CLOSE);
  if (opening < 0) {
    if (ATEM_MARKER.test(text)) throw new Error("Muse ATEM tool output ended before dispatch");
    return null;
  }
  if (closing < opening) throw new Error("Muse ATEM tool output ended before dispatch");
  const prelude = text.slice(0, opening);
  if (/```|~~~|(?:示例|例如|example|sample)\s*[:：]?/i.test(prelude) || ATEM_MARKER.test(prelude)) {
    throw new Error("Muse tool envelope appears quoted or illustrative, not executable");
  }
  if (text.slice(closing + FUNCTION_CALLS_CLOSE.length).trim()) throw new Error("Muse emitted content after the ATEM tool block");
  const inner = text.slice(opening + FUNCTION_CALLS_OPEN.length, closing);
  if (inner.includes(FUNCTION_CALLS_OPEN) || inner.includes(FUNCTION_CALLS_CLOSE)) throw new Error("Muse emitted nested ATEM tool blocks");

  const invokes: Array<{ name: string; body: string }> = [];
  const invokePattern = /<atem:invoke([^>]*)>([\s\S]*?)<\/atem:invoke>/g;
  let position = 0;
  let match: RegExpExecArray | null;
  while ((match = invokePattern.exec(inner))) {
    if (inner.slice(position, match.index).trim()) throw new Error("Muse emitted an invalid ATEM function_calls body");
    invokes.push({ name: parseInvokeAttributes(match[1]), body: match[2] });
    position = match.index + match[0].length;
  }
  if (inner.slice(position).trim()) throw new Error("Muse ATEM tool output ended before dispatch");
  if (!invokes.length) throw new Error("Muse emitted an empty ATEM function_calls block");
  if (invokes.length > 8) throw new Error("Muse emitted too many tool calls in one response");

  return invokes.map(({ name, body }, index) => {
    const offered = offeredFunction(name, tools);
    const args = parseInvokeBody(body, name, offered.parameters);
    return {
      index,
      id: `call_${crypto.randomUUID().replaceAll("-", "")}`,
      type: "function" as const,
      function: { name, arguments: JSON.stringify(args) },
    } satisfies MuseToolCall;
  });
}

function requestBody(input: RequestInfo | URL, init?: RequestInit) {
  if (typeof init?.body === "string") return init.body;
  if (input instanceof Request && !init?.body) return input.clone().text();
  return Promise.resolve("");
}

function wireChoiceDisallowsTools(choice: unknown) {
  if (choice === "none") return true;
  if (!choice || typeof choice !== "object") return false;
  return (choice as Record<string, unknown>).type === "none";
}

function parseRequest(raw: string) {
  try {
    const body = JSON.parse(raw) as MuseRequest;
    const tools = Array.isArray(body.tools) ? body.tools as WireTool[] : [];
    const choice = body.tool_choice;
    const requiredTool = choice && typeof choice === "object" && (choice as Record<string, unknown>).type === "function"
      && (choice as Record<string, unknown>).function && typeof (choice as Record<string, unknown>).function === "object"
      ? ((choice as Record<string, unknown>).function as Record<string, unknown>).name
      : undefined;
    const target = typeof requiredTool === "string" ? requiredTool : undefined;
    return {
      body,
      tools,
      parseAtem: tools.length > 0 && !wireChoiceDisallowsTools(body.tool_choice),
      requiredTool: target,
      requireAnyTool: body.tool_choice === "required" || Boolean(target),
    };
  } catch {
    return { body: null, tools: [], parseAtem: false, requiredTool: undefined, requireAnyTool: false };
  }
}

function rewriteRequest(raw: string, parsed: ReturnType<typeof parseRequest>) {
  if (!parsed.body || !parsed.parseAtem || !parsed.requiredTool || !parsed.body.tool_choice || typeof parsed.body.tool_choice !== "object") return raw;
  const choice = parsed.body.tool_choice as Record<string, unknown>;
  if (choice.type !== "function") return raw;
  const functionChoice = choice.function;
  const target = functionChoice && typeof functionChoice === "object" ? (functionChoice as Record<string, unknown>).name : undefined;
  if (typeof target !== "string" || !parsed.tools.some((tool) => tool.type === "function" && tool.function?.name === target)) return raw;
  // Muse's adapter uses the llama.cpp-compatible string form. Restricting the
  // wire declaration to the requested function preserves the specific-choice
  // semantics after that adapter conversion.
  const targetTools = parsed.tools.filter((tool) => tool.type === "function" && tool.function?.name === target);
  return JSON.stringify({ ...parsed.body, tools: targetTools, tool_choice: "required" });
}

function responseHeaders(response: Response) {
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return headers;
}

function assertToolChoice(calls: Array<{ function?: { name?: unknown } }>, requiredTool?: string) {
  if (!requiredTool) return;
  if (!calls.length || calls.some((call) => call.function?.name !== requiredTool)) {
    throw new Error(`Muse returned a tool other than required ${requiredTool}`);
  }
}

function transformJson(raw: string, tools: WireTool[], parseAtem: boolean, requiredTool?: string, requireAnyTool = false) {
  if (!parseAtem) return raw;
  let payload: Record<string, unknown>;
  try { payload = JSON.parse(raw) as Record<string, unknown>; } catch { return raw; }
  if (!Array.isArray(payload.choices)) {
    if (requireAnyTool) throw new Error(`Muse required tool${requiredTool ? ` ${requiredTool}` : ""} was not returned`);
    return raw;
  }
  let changed = false;
  let native = false;
  const choices = payload.choices.map((choice: unknown) => {
    if (!choice || typeof choice !== "object") return choice;
    const item = choice as Record<string, unknown>;
    const message = item.message;
    if (!message || typeof message !== "object") return choice;
    const messageObject = message as Record<string, unknown>;
    if (Array.isArray(messageObject.tool_calls) && messageObject.tool_calls.length) {
      assertToolChoice(messageObject.tool_calls as Array<{ function?: { name?: unknown } }>, requiredTool);
      native = true;
      return choice;
    }
    if (typeof messageObject.content !== "string") return choice;
    const calls = decodeMuseAtemFunctionCalls(messageObject.content, tools);
    if (!calls) {
      if (requireAnyTool) throw new Error(`Muse required tool${requiredTool ? ` ${requiredTool}` : ""} was not returned`);
      return choice;
    }
    assertToolChoice(calls, requiredTool);
    changed = true;
    return { ...item, finish_reason: "tool_calls", message: { ...messageObject, content: null, tool_calls: calls } };
  });
  if (requireAnyTool && !native && !changed) throw new Error(`Muse required tool${requiredTool ? ` ${requiredTool}` : ""} was not returned`);
  return changed ? JSON.stringify({ ...payload, choices }) : raw;
}

type SseFrame = { raw: string; payload?: Record<string, unknown>; done?: boolean };

function parseSse(raw: string) {
  return raw.split(/\r?\n\r?\n/).filter((frame) => frame.length > 0).map((frame): SseFrame => {
    const data = frame.split(/\r?\n/).find((line) => line.startsWith("data:"));
    if (!data) return { raw: frame };
    const value = data.slice(5).trimStart();
    if (value === "[DONE]") return { raw: frame, done: true };
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? { raw: frame, payload: parsed as Record<string, unknown> } : { raw: frame };
    } catch { return { raw: frame }; }
  });
}

function encodeSseFrame(frame: SseFrame) {
  if (!frame.payload) return frame.raw;
  const lines = frame.raw.split(/\r?\n/);
  const dataIndex = lines.findIndex((line) => line.startsWith("data:"));
  if (dataIndex < 0) return frame.raw;
  lines[dataIndex] = `data: ${JSON.stringify(frame.payload)}`;
  return lines.join("\n");
}

function transformStream(raw: string, tools: WireTool[], parseAtem: boolean, requiredTool?: string, requireAnyTool = false) {
  if (!parseAtem) return raw;
  const frames = parseSse(raw);
  const states = new Map<number, { content: string; frameIndices: number[]; native: boolean; nativeNames: string[]; lastFrame: number }>();
  for (let index = 0; index < frames.length; index++) {
    const payload = frames[index].payload;
    if (!payload || !Array.isArray(payload.choices)) continue;
    for (const choice of payload.choices) {
      if (!choice || typeof choice !== "object") continue;
      const item = choice as Record<string, unknown>;
      const choiceIndex = typeof item.index === "number" ? item.index : 0;
      const state = states.get(choiceIndex) ?? { content: "", frameIndices: [], native: false, nativeNames: [], lastFrame: index };
      state.lastFrame = index;
      const delta = item.delta;
      if (!delta || typeof delta !== "object") { states.set(choiceIndex, state); continue; }
      const deltaObject = delta as Record<string, unknown>;
      if (typeof deltaObject.content === "string") {
        state.content += deltaObject.content;
        state.frameIndices.push(index);
      }
      if (Array.isArray(deltaObject.tool_calls) && deltaObject.tool_calls.length) {
        state.native = true;
        for (const call of deltaObject.tool_calls) {
          if (call && typeof call === "object") {
            const name = (call as Record<string, unknown>).function && typeof (call as Record<string, unknown>).function === "object"
              ? ((call as Record<string, unknown>).function as Record<string, unknown>).name
              : undefined;
            if (typeof name === "string") state.nativeNames.push(name);
          }
        }
      }
      states.set(choiceIndex, state);
    }
  }

  let changed = false;
  let native = false;
  for (const [choiceIndex, state] of states.entries()) {
    if (state.native) {
      native = true;
      if (requiredTool && (!state.nativeNames.length || state.nativeNames.some((name) => name !== requiredTool))) {
        throw new Error(`Muse returned a tool other than required ${requiredTool}`);
      }
      if (state.content && ATEM_MARKER.test(state.content)) throw new Error("Muse emitted conflicting native and ATEM tool calls");
      continue;
    }
    if (!state.content) continue;
    const calls = decodeMuseAtemFunctionCalls(state.content, tools);
    if (!calls) {
      if (requireAnyTool) throw new Error(`Muse required tool${requiredTool ? ` ${requiredTool}` : ""} was not returned`);
      continue;
    }
    assertToolChoice(calls, requiredTool);
    changed = true;
    for (const frameIndex of state.frameIndices) {
      const payload = frames[frameIndex].payload;
      if (!payload || !Array.isArray(payload.choices)) continue;
      for (const choice of payload.choices) {
        if (!choice || typeof choice !== "object") continue;
        const item = choice as Record<string, unknown>;
        if ((typeof item.index === "number" ? item.index : 0) !== choiceIndex) continue;
        if (item.delta && typeof item.delta === "object") delete (item.delta as Record<string, unknown>).content;
      }
    }
    const lastPayload = frames[state.lastFrame].payload;
    if (!lastPayload || !Array.isArray(lastPayload.choices)) continue;
    let found = false;
    for (const choice of lastPayload.choices) {
      if (!choice || typeof choice !== "object") continue;
      const item = choice as Record<string, unknown>;
      if ((typeof item.index === "number" ? item.index : 0) !== choiceIndex) continue;
      const delta = item.delta && typeof item.delta === "object" ? item.delta as Record<string, unknown> : {};
      delete delta.content;
      delta.tool_calls = calls;
      item.delta = delta;
      item.finish_reason = "tool_calls";
      found = true;
    }
    if (!found) throw new Error("Muse ATEM tool output ended before dispatch");
  }
  if (requireAnyTool && !native && !changed) throw new Error(`Muse required tool${requiredTool ? ` ${requiredTool}` : ""} was not returned`);
  return changed ? `${frames.map(encodeSseFrame).join("\n\n")}\n\n` : raw;
}

/** Adapt Muse's ATEM text tool calls to the SDK's normal OpenAI tool frames. */
export async function museToolFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const rawRequest = await requestBody(input, init);
  const parsed = parseRequest(rawRequest);
  const body = rewriteRequest(rawRequest, parsed);
  const requestInit = body === rawRequest ? init : { ...init, body, headers: (() => { const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)); headers.delete("content-length"); return headers; })() };
  const requestInput = body !== rawRequest && input instanceof Request ? new Request(input, requestInit) : input;
  const response = await fetch(requestInput, body !== rawRequest && input instanceof Request ? undefined : requestInit);
  if (!response.ok || !parsed.parseAtem || !response.body) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream") || parsed.body?.stream === true) {
    const transformed = transformStream(await response.text(), parsed.tools, parsed.parseAtem, parsed.requiredTool, parsed.requireAnyTool);
    return new Response(transformed, { status: response.status, statusText: response.statusText, headers: responseHeaders(response) });
  }
  const transformed = transformJson(await response.text(), parsed.tools, parsed.parseAtem, parsed.requiredTool, parsed.requireAnyTool);
  return new Response(transformed, { status: response.status, statusText: response.statusText, headers: responseHeaders(response) });
}
