// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { bonsaiGenerationSchema, bonsaiToolFetch } from "./bonsai-tool-transport";

afterEach(() => vi.unstubAllGlobals());

it("leaves execution validation strict when the generation grammar has no expanded upper bounds", () => {
  const inputSchema = z.object({ content: z.string().max(1000), rows: z.array(z.string()).max(2) }).strict();
  const original = z.toJSONSchema(inputSchema);
  const generated = bonsaiGenerationSchema(original) as typeof original;
  expect(generated.properties?.content).not.toHaveProperty("maxLength");
  expect(generated.properties?.rows).not.toHaveProperty("maxItems");
  expect(generated.additionalProperties).toBe(false);
  expect(generated.required).toEqual(original.required);
  expect(original.properties?.content).toHaveProperty("maxLength", 1000);
  expect(inputSchema.safeParse({ content: "x".repeat(1001), rows: [] }).success).toBe(false);
  expect(inputSchema.safeParse({ content: "ok", rows: ["a", "b", "c"] }).success).toBe(false);
});

it("walks schema branches without changing examples, defaults or properties named after keywords", () => {
  const schema = { properties: { maxLength: { type: "integer", maximum: 7 }, data: { anyOf: [{ type: "string", minLength: 1, maxLength: 1_000_000 }, { $ref: "#/$defs/row" }] } }, $defs: { row: { type: "array", minItems: 1, maxItems: 5000, items: { type: "string", enum: ["read", "write"] } } }, default: { maxLength: 19 }, examples: [{ maxItems: 2 }] };
  expect(bonsaiGenerationSchema(schema)).toEqual({ ...schema, properties: { ...schema.properties, data: { anyOf: [{ type: "string", minLength: 1 }, { $ref: "#/$defs/row" }] } }, $defs: { row: { type: "array", minItems: 1, items: schema.$defs.row.items } } });
});

it("changes only wire tool schemas and passes through the original stream and cancellation signal", async () => {
  const signal = new AbortController().signal;
  const response = new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  const network = vi.fn(async () => response); vi.stubGlobal("fetch", network);
  const body = { model: "ternary-bonsai-2-27b", messages: [{ role: "user", content: "write maxLength=1000000" }], stream: true, tools: [{ type: "function", function: { name: "write", parameters: { type: "object", properties: { content: { type: "string", maxLength: 1000000 } }, required: ["content"], additionalProperties: false } } }] };
  expect(await bonsaiToolFetch("http://127.0.0.1:8081/v1/chat/completions", { method: "POST", signal, body: JSON.stringify(body) })).toBe(response);
  const options = (network.mock.calls[0] as unknown as [string, RequestInit])[1];
  const sent = JSON.parse(options.body as string);
  expect(sent.messages).toEqual(body.messages);
  expect(sent.tools[0].function.parameters.properties.content).toEqual({ type: "string" });
  expect(options.signal).toBe(signal);
  expect(body.tools[0].function.parameters.properties.content.maxLength).toBe(1000000);
});

it("does not change another model or a request without tools", async () => {
  const network = vi.fn(async () => new Response("ok")); vi.stubGlobal("fetch", network);
  const options = { method: "POST", body: JSON.stringify({ model: "other", tools: [{ function: { parameters: { maxLength: 999999 } } }] }) };
  await bonsaiToolFetch("http://127.0.0.1/v1/chat/completions", options);
  expect(network).toHaveBeenCalledWith("http://127.0.0.1/v1/chat/completions", options);
});
