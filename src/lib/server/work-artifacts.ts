import "server-only";
import { createHash } from "node:crypto";
import { open, realpath } from "node:fs/promises";
import path from "node:path";
import { ApiHttpError } from "./api-security";
import { getCowAgentProfile } from "./cowagent-client";
import { readSavedWorkRun } from "../ai/work-run";
import { workArtifacts } from "../contracts/work-artifact";

const types: Record<string, string> = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation", ".csv": "text/csv; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".json": "application/json", ".zip": "application/zip" };

export async function inspectWorkFile(agentId: string, filename: string) {
  const profile = await getCowAgentProfile(agentId);
  if (profile.type !== "local" || !profile.permissions?.read) throw new ApiHttpError(403, "FILE_ACCESS_DENIED", "当前 Agent 没有文件读取权限。");
  const workspace = await realpath(profile.workspace);
  const requested = path.resolve(workspace, filename);
  const actual = await realpath(requested).catch(() => { throw new ApiHttpError(404, "FILE_NOT_FOUND", "任务文件不存在。"); });
  const relative = path.relative(workspace, actual);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new ApiHttpError(403, "FILE_ACCESS_DENIED", "只能打开当前 Agent 工作区中的任务文件。");
  const ext = path.extname(actual).toLowerCase();
  if (!types[ext]) throw new ApiHttpError(415, "FILE_TYPE_UNSUPPORTED", "此文件类型不支持作为任务附件。");
  const handle = await open(actual, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw new ApiHttpError(413, "FILE_TOO_LARGE", "任务附件必须是 32 MiB 以内的文件。");
    const bytes = await handle.readFile();
    if (ext === ".pdf" && bytes.subarray(0, 5).toString("ascii") !== "%PDF-") throw new ApiHttpError(415, "INVALID_PDF", "文件内容不是有效的 PDF。");
    return { path: actual, filename: path.basename(actual), bytes, size: bytes.length, contentType: types[ext], fileSha256: createHash("sha256").update(bytes).digest("hex") };
  } finally { await handle.close(); }
}

export async function readWorkArtifact(chatId: string, runId: string, receiptId: string, factIndex: number) {
  const run = await readSavedWorkRun(chatId, runId);
  const artifact = workArtifacts(run).find((file) => file.receiptId === receiptId && file.factIndex === factIndex);
  if (!run || !artifact) throw new ApiHttpError(404, "ARTIFACT_NOT_FOUND", "这份文件没有对应的成功执行记录。");
  const file = await inspectWorkFile(run.agentId, artifact.path);
  if (artifact.sha256 && artifact.sha256 !== file.fileSha256) throw new ApiHttpError(409, "ARTIFACT_CHANGED", "文件在本次任务后已发生变化，请打开最新任务中的文件。");
  return file;
}
