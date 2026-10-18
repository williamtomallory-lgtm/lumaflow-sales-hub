import { readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";

const model = "muse-glimmer-30b";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function readCloudConfig(file) {
  const config = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  const endpoint = new URL(config.baseURL);
  if (config.enabled !== true || endpoint.protocol !== "https:" || endpoint.username || endpoint.password
    || endpoint.search || endpoint.hash || endpoint.pathname.replace(/\/$/, "") !== "/v1") {
    throw new Error("Expected an enabled HTTPS /v1 cloud endpoint without credentials.");
  }
  return { baseURL: endpoint.href.replace(/\/$/, ""), model };
}

function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}

function nativeFormatFailure(raw, sse) {
  const failed = (payload) => typeof payload?.error?.message === "string"
    && payload.error.message.includes("does not match the expected peg-native format");
  if (!sse) { try { return failed(JSON.parse(raw)); } catch { return false; } }
  return raw.split(/\r?\n/).some((line) => {
    if (!line.startsWith("data:")) return false;
    try { return failed(JSON.parse(line.slice(5).trim())); } catch { return false; }
  });
}

/** Server-owned cloud endpoint behind the existing loopback-only model registry. */
export function createCloudProxy({ configFile = path.join(root, ".local-data", "muse-cloud.json"), fetchImpl = fetch } = {}) {
  return http.createServer(async (req, res) => {
    // A browser must use the app's model selection API, never this raw gateway.
    if (req.headers.origin || req.headers["sec-fetch-site"]) {
      return json(res, 403, { error: { message: "Use the LumaFlow application." } });
    }
    const route = req.url;
    if (req.method === "GET" && route === "/health") {
      return json(res, 200, { service: "lumaflow-muse-cloud", model, proxyReady: true });
    }
    if (!(req.method === "GET" && route === "/v1/models")
      && !(req.method === "POST" && route === "/v1/chat/completions")) {
      return json(res, 404, { error: { message: "Unknown model gateway route." } });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), req.method === "GET" ? 3000 : 180000);
    res.on("close", () => { if (!res.writableEnded) controller.abort(); });
    try {
      const config = readCloudConfig(configFile);
      let body;
      if (req.method === "POST") {
        const chunks = []; let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 32 * 1024 * 1024) return json(res, 413, { error: { message: "Model request is too large." } });
          chunks.push(chunk);
        }
        try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
        catch { return json(res, 400, { error: { message: "Expected a JSON model request." } }); }
        if (body?.model !== config.model || !Array.isArray(body.messages)) {
          return json(res, 400, { error: { message: "Expected the registered Muse model and messages." } });
        }
        // The served ATEM template defaults to high when strength is omitted.
        // This endpoint is the single fast profile; retain native thinking at low.
        body = { ...body, reasoning_effort: "low", chat_template_kwargs: {
          ...(body.chat_template_kwargs && typeof body.chat_template_kwargs === "object" && !Array.isArray(body.chat_template_kwargs) ? body.chat_template_kwargs : {}),
          reasoning_strength: "low",
        } };
      }
      const requestModel = (payload) => fetchImpl(config.baseURL + route.slice(3), {
        method: req.method,
        headers: { "content-type": "application/json", accept: req.headers.accept || "application/json" },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
        signal: controller.signal,
        redirect: "error",
      });
      let upstream;
      let buffered;
      const structured = Array.isArray(body?.tools) && body.tools.length > 0;
      for (let attempt = 0; attempt < 3; attempt++) {
        upstream = await requestModel(attempt ? { ...body, temperature: 0.1, top_p: 0.9 } : body);
        if (!structured) break;
        // These are pure model generations: no tool output reaches the app
        // until a complete valid response is available. Retrying this parser
        // failure never replays a browser click, file write, or other tool.
        buffered = Buffer.from(await upstream.arrayBuffer());
        const failed = nativeFormatFailure(buffered.toString("utf8"), upstream.headers.get("content-type")?.includes("text/event-stream"));
        if (!failed || attempt === 2) break;
      }
      res.writeHead(upstream.status, {
        "content-type": upstream.headers.get("content-type") || "application/json",
        "cache-control": "no-store",
      });
      if (buffered) return res.end(buffered);
      if (upstream.body) {
        for await (const chunk of upstream.body) {
          if (res.destroyed) break;
          if (!res.write(chunk)) await once(res, "drain", { signal: controller.signal });
        }
      }
      res.end();
    } catch {
      if (!res.headersSent) json(res, 503, { error: { type: "cloud_model_unavailable", message: "云端 Muse 暂时无法连接，请检查 Kaggle 会话和当前公网地址。" } });
      else res.destroy();
    } finally { clearTimeout(timer); }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createCloudProxy();
  server.listen(8083, "127.0.0.1", () => console.log("Muse cloud gateway listening on loopback port 8083."));
  server.on("error", (error) => { console.error(error.message); process.exitCode = 1; });
}
