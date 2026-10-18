// @vitest-environment node
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";

vi.mock("server-only", () => ({}));
vi.mock("node:child_process", () => ({ spawn: vi.fn() }));
vi.mock("./model-config", () => ({ isManagedLocalModel: (profile: string) => ["configured", "local:strata-coder", "local:muse-glimmer-iq2-xxs"].includes(profile) }));

let running = "";
beforeEach(() => {
  vi.resetModules();
  delete (globalThis as typeof globalThis & { lumaflowModelRuntime?: unknown }).lumaflowModelRuntime;
  vi.mocked(spawn).mockReset();
  running = "";
  vi.mocked(spawn).mockImplementation((_command, args) => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    running = args?.[args.length - 1] ?? "";
    queueMicrotask(() => child.emit("exit", 0));
    return child as unknown as ReturnType<typeof spawn>;
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const port = running === "image" ? "8084" : running === "strata" ? "8080" : running === "muse" ? "8082" : "8081";
    if (!url.includes(`:${port}/`)) throw new Error("Connection refused");
    return Response.json(url.endsWith("/health")
      ? { status: "ok", ...(running === "image" ? { quantization: "gguf-q4_k" } : running === "strata" ? { service: "strata", loaded: true } : {}) }
      : { data: [{ id: running === "image" ? "Qwen/Qwen-Image-2.1" : running === "strata" ? "qwen3.8-flash-next-coder-iq1_m" : running === "muse" ? "muse-glimmer-30b-iq2-xxs" : "ternary-bonsai-2-27b" }] });
  }));
});
afterEach(() => vi.unstubAllGlobals());

it("maps a registered Strata selection and protects it until its request finishes", async () => {
  const runtime = await import("./local-model-runtime");
  const release = await runtime.leaseLocalModel("local:strata-coder");
  expect(running).toBe("strata");
  await expect(runtime.leaseLocalModel("configured")).rejects.toMatchObject({ status: 409 });
  await runtime.ensureLocalModel("local:strata-coder");
  release();
  await runtime.ensureLocalModel("local:strata-coder");
  expect(spawn).toHaveBeenCalledTimes(1);
  await runtime.ensureLocalModel("configured");
  expect(running).toBe("configured");
});

it("reuses the healthy selected worker and reloads it after a real disconnect", async () => {
  const runtime = await import("./local-model-runtime");
  await runtime.ensureLocalModel("configured");
  await runtime.ensureLocalModel("configured");
  expect(spawn).toHaveBeenCalledTimes(1);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Connection refused")));
  await runtime.ensureLocalModel("configured");
  expect(spawn).toHaveBeenCalledTimes(2);
});

it("maps the Muse experimental profile to the isolated llama.cpp service", async () => {
  const runtime = await import("./local-model-runtime");
  const release = await runtime.leaseLocalModel("local:muse-glimmer-iq2-xxs");
  expect(running).toBe("muse");
  await expect(runtime.leaseLocalModel("configured")).rejects.toMatchObject({ status: 409 });
  release();
  await runtime.ensureLocalModel("configured");
  expect(running).toBe("configured");
  expect(spawn).toHaveBeenCalledTimes(2);
});

it("keeps the model leased until streamed output ends, then permits switching", async () => {
  const runtime = await import("./local-model-runtime");
  vi.stubEnv("LOCAL_MODEL_SWITCHING", "true");
  const release = await runtime.leaseLocalModel("configured");
  await expect(runtime.leaseLocalModel("image")).rejects.toMatchObject({ status: 409 });
  const response = runtime.releaseRuntimeWhenResponseEnds(new Response("真实输出"), release);
  expect(await response.text()).toBe("真实输出");
  const imageRelease = await runtime.leaseLocalModel("image");
  imageRelease();
  expect(spawn).toHaveBeenCalledTimes(2);
});

it("releases a cancelled stream and leaves unmanaged profiles alone", async () => {
  const runtime = await import("./local-model-runtime");
  const release = await runtime.leaseLocalModel("configured");
  const response = runtime.releaseRuntimeWhenResponseEnds(new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1])); } })), release);
  await response.body?.cancel();
  expect(await runtime.ensureLocalModel("remote-service")).toBe(false);
  vi.stubEnv("LOCAL_MODEL_SWITCHING", "true");
  const imageRelease = await runtime.leaseLocalModel("image");
  imageRelease();
  expect(spawn).toHaveBeenCalledTimes(2);
});
