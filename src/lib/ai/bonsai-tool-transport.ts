const BONSAI_MODEL = "ternary-bonsai-2-27b";
const schemaMaps = new Set(["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"]);
const schemaLists = new Set(["allOf", "anyOf", "oneOf", "prefixItems"]);
const schemaChildren = new Set(["items", "additionalItems", "additionalProperties", "unevaluatedProperties", "unevaluatedItems", "contains", "propertyNames", "not", "if", "then", "else"]);

/**
 * llama.cpp expands finite string/array bounds into repeated grammar rules.
 * Work's million-character file limit exceeds that parser's expansion guard.
 * Relax only the generation grammar; the original SDK/Zod tool validators and
 * filesystem permissions still validate every returned argument before use.
 */
export function bonsaiGenerationSchema(schema: unknown): unknown {
  if (schema === null || typeof schema !== "object" || Array.isArray(schema)) return schema;
  return Object.fromEntries(Object.entries(schema).flatMap(([key, value]) => {
    if ((key === "maxLength" || key === "maxItems") && typeof value === "number") return [];
    if (schemaMaps.has(key) && value && typeof value === "object" && !Array.isArray(value)) {
      return [[key, Object.fromEntries(Object.entries(value).map(([name, child]) => [name, bonsaiGenerationSchema(child)]))]];
    }
    if (schemaLists.has(key) && Array.isArray(value)) return [[key, value.map(bonsaiGenerationSchema)]];
    if (schemaChildren.has(key)) return [[key, Array.isArray(value) ? value.map(bonsaiGenerationSchema) : bonsaiGenerationSchema(value)]];
    return [[key, value]];
  }));
}

/** Adapt only Bonsai tool definitions; preserve messages, results and streaming. */
export async function bonsaiToolFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    const raw = typeof init?.body === "string" ? init.body : input instanceof Request && !init?.body ? await input.clone().text() : "";
    body = JSON.parse(raw);
  } catch { return fetch(input, init); }
  if (body?.model !== BONSAI_MODEL || !Array.isArray(body.tools) || !body.tools.length) return fetch(input, init);
  const tools = body.tools.map((tool: unknown) => {
    if (!tool || typeof tool !== "object" || !("function" in tool)) return tool;
    const definition = tool.function;
    if (!definition || typeof definition !== "object" || !("parameters" in definition)) return tool;
    return { ...tool, function: { ...definition, parameters: bonsaiGenerationSchema(definition.parameters) } };
  });
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.delete("content-length");
  const options = { ...init, headers, body: JSON.stringify({ ...body, tools }) };
  return input instanceof Request ? fetch(new Request(input, options)) : fetch(input, options);
}
