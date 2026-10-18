import { createCooperativeProxy } from "./muse-cooperative-proxy.mjs";

const server = createCooperativeProxy({
  localDraft: async ({ key, question, signal }) => {
    const response = await fetch("http://127.0.0.1:3000/api/v1/assistant/collaboration/draft", {
      method: "POST", headers: { Origin: "http://127.0.0.1:3000", "Content-Type": "application/json" },
      body: JSON.stringify({ model: key, question }), signal,
    });
    const payload = await response.json();
    if (!response.ok) return { ok: false, status: response.status, fallbackReason: payload?.error?.code || "local_unavailable" };
    return payload;
  },
  // The API separately limits inference to 20s. This also allows cold loading.
  localDraftTimeoutMs: 120_000,
  onReceipt: (receipt) => process.stdout.write(JSON.stringify(receipt) + "\n"),
});
server.listen(8085, "127.0.0.1", () => process.stdout.write("Muse cooperative gateway listening on loopback port 8085.\n"));
server.on("error", (error) => { console.error(error.message); process.exitCode = 1; });
