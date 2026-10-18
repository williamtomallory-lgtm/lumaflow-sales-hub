import type { WorkRun } from "./work-run";

export type WorkArtifact = { receiptId: string; factIndex: number; path: string; name: string; sha256?: string };
const supported = /\.(?:pdf|png|jpe?g|webp|docx|xlsx|pptx|csv|txt|md|json|zip)$/i;

/** File links come from successful execution receipts, never generated prose. */
export function workArtifacts(run?: WorkRun): WorkArtifact[] {
  const files = new Map<string, WorkArtifact>();
  for (const receipt of run?.receipts ?? []) {
    if (receipt.state !== "succeeded") continue;
    receipt.facts?.forEach((fact, factIndex) => {
      if (!["file-write", "file-read"].includes(fact.kind) || !fact.path || !supported.test(fact.path)) return;
      const normalized = fact.path.replaceAll("\\", "/");
      files.set(normalized.toLowerCase(), { receiptId: receipt.id, factIndex, path: fact.path, name: normalized.split("/").at(-1)!, sha256: fact.fileSha256 });
    });
  }
  return [...files.values()];
}

export function workArtifactUrl(run: WorkRun, file: WorkArtifact, download = false) {
  return `/api/v1/work/artifacts?${new URLSearchParams({ chatId: run.chatId, runId: run.id, receiptId: file.receiptId, factIndex: String(file.factIndex), ...(download ? { download: "1" } : {}) })}`;
}
