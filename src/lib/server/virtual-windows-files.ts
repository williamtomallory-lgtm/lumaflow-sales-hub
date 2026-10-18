import "server-only";

import { randomUUID } from "node:crypto";
import { lstat, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ApiHttpError } from "./api-security";
import { assertVirtualWindowsControl, virtualWindowsRoot } from "./virtual-windows-control";
import { getVirtualWindowsStatus } from "./virtual-windows";

export const MAX_VIRTUAL_WINDOWS_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_VIRTUAL_WINDOWS_TOTAL_BYTES = 100 * 1024 * 1024;
export const MAX_VIRTUAL_WINDOWS_FILE_COUNT = 10;
export const MAX_VIRTUAL_WINDOWS_MULTIPART_BYTES = 105 * 1024 * 1024;

type PreparedFile = { name: string; bytes: Buffer };

export type VirtualWindowsUploadedFile = {
  name: string;
  path: string;
  bytes: number;
};

const unsafeWindowsName = /[\u0000-\u001f<>:"/\\|?*]/;
const windowsDeviceName = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

function invalidFileName(): never {
  throw new ApiHttpError(422, "INVALID_FILE_NAME", "上传文件名不符合 Windows 文件名规则。请移除路径、保留设备名、控制字符或非法字符。");
}

function validateFileName(value: unknown) {
  if (typeof value !== "string" || value.length === 0 || value.length > 255) invalidFileName();
  const deviceStem = value.split(".", 1)[0].replace(/[ .]+$/g, "");
  if (
    value === "." || value === ".." ||
    value.trim() !== value ||
    value.endsWith(".") || value.endsWith(" ") ||
    unsafeWindowsName.test(value) ||
    path.win32.basename(value) !== value ||
    windowsDeviceName.test(deviceStem)
  ) invalidFileName();
  return value;
}

function invalidFiles(message: string): never {
  throw new ApiHttpError(422, "INVALID_FILES", message);
}

function validateFileList(values: readonly unknown[]) {
  if (values.length < 1) invalidFiles("请至少选择一个文件。");
  if (values.length > MAX_VIRTUAL_WINDOWS_FILE_COUNT) invalidFiles(`一次最多上传 ${MAX_VIRTUAL_WINDOWS_FILE_COUNT} 个文件。`);

  const names = new Set<string>();
  let declaredTotal = 0;
  const files: File[] = [];
  for (const value of values) {
    if (!(value instanceof File)) invalidFiles("files 字段只能包含文件。");
    const name = validateFileName(value.name);
    if (names.has(name.toLowerCase())) invalidFiles("上传文件名不能重复（Windows 文件名不区分大小写）。");
    names.add(name.toLowerCase());
    if (!Number.isSafeInteger(value.size) || value.size < 0 || value.size > MAX_VIRTUAL_WINDOWS_FILE_BYTES) {
      throw new ApiHttpError(413, "FILE_TOO_LARGE", `单个文件不能超过 ${MAX_VIRTUAL_WINDOWS_FILE_BYTES / 1024 / 1024} MiB。`);
    }
    declaredTotal += value.size;
    if (declaredTotal > MAX_VIRTUAL_WINDOWS_TOTAL_BYTES) {
      throw new ApiHttpError(413, "FILES_TOO_LARGE", `所有文件合计不能超过 ${MAX_VIRTUAL_WINDOWS_TOTAL_BYTES / 1024 / 1024} MiB。`);
    }
    files.push(value);
  }
  return files;
}

async function readValidatedFiles(values: readonly File[]): Promise<PreparedFile[]> {
  const prepared: PreparedFile[] = [];
  let total = 0;
  for (const file of values) {
    let bytes: Buffer;
    try {
      bytes = Buffer.from(await file.arrayBuffer());
    } catch {
      throw new ApiHttpError(400, "FILE_READ_FAILED", "无法读取上传文件。请重新选择后再试。");
    }
    if (bytes.length !== file.size) throw new ApiHttpError(400, "FILE_READ_FAILED", "上传文件内容读取不完整，请重新选择后再试。");
    if (bytes.length > MAX_VIRTUAL_WINDOWS_FILE_BYTES) {
      throw new ApiHttpError(413, "FILE_TOO_LARGE", `单个文件不能超过 ${MAX_VIRTUAL_WINDOWS_FILE_BYTES / 1024 / 1024} MiB。`);
    }
    total += bytes.length;
    if (total > MAX_VIRTUAL_WINDOWS_TOTAL_BYTES) {
      throw new ApiHttpError(413, "FILES_TOO_LARGE", `所有文件合计不能超过 ${MAX_VIRTUAL_WINDOWS_TOTAL_BYTES / 1024 / 1024} MiB。`);
    }
    prepared.push({ name: file.name, bytes });
  }
  return prepared;
}

function isWithin(candidate: string, boundary: string) {
  const relative = path.relative(boundary, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function samePath(left: string, right: string) {
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

async function assertSafeDirectoryPath(target: string) {
  const absolute = path.resolve(target);
  const chain: string[] = [];
  let current = absolute;
  while (true) {
    chain.push(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  for (const candidate of chain.reverse()) {
    try {
      const info = await lstat(candidate);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new ApiHttpError(409, "UNSAFE_WORKSPACE_PATH", "虚拟电脑工作区包含链接或非目录路径，已停止上传。");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
}

async function prepareUploadDirectory() {
  const root = path.resolve(virtualWindowsRoot());
  const workspace = path.join(root, "workspace");
  const uploads = path.join(workspace, "uploads");
  await assertSafeDirectoryPath(root);
  await assertSafeDirectoryPath(workspace);
  await assertSafeDirectoryPath(uploads);
  await mkdir(uploads, { recursive: true });
  await assertSafeDirectoryPath(root);
  await assertSafeDirectoryPath(workspace);
  await assertSafeDirectoryPath(uploads);
  const rootReal = await realpath(root);
  const workspaceReal = await realpath(workspace);
  const uploadsReal = await realpath(uploads);
  if (!isWithin(workspaceReal, rootReal) || !isWithin(uploadsReal, workspaceReal)) {
    throw new ApiHttpError(409, "UNSAFE_WORKSPACE_PATH", "虚拟电脑工作区路径无效，已停止上传。");
  }
  return { workspace: workspaceReal, uploads: uploadsReal };
}

async function rollbackBatch(batchDirectory: string, workspace: string) {
  const absoluteBatch = path.resolve(batchDirectory);
  if (!isWithin(absoluteBatch, path.resolve(workspace)) || absoluteBatch === path.resolve(workspace)) return;
  try {
    await assertSafeDirectoryPath(absoluteBatch);
    const resolved = await realpath(absoluteBatch);
    if (!isWithin(resolved, path.resolve(workspace)) || !samePath(resolved, absoluteBatch)) return;
    await rm(absoluteBatch, { recursive: true, force: true });
  } catch {
    // Never trade a possible path race for deletion outside our own batch.
  }
}

function guestPath(batchId: string, name: string) {
  return `C:\\WorkFiles\\uploads\\${batchId}\\${name}`;
}

/**
 * Persist user-selected bytes into the mapped Windows guest workspace.
 * Files are never interpreted, rendered, or executed here.
 */
export async function uploadVirtualWindowsFiles(values: readonly unknown[]): Promise<{ files: VirtualWindowsUploadedFile[] }> {
  const files = validateFileList(values);
  const status = await getVirtualWindowsStatus();
  if (status.state !== "running") throw new ApiHttpError(409, "WINDOWS_COMPUTER_OFFLINE", status.message);
  await assertVirtualWindowsControl("upload", "user");
  const prepared = await readValidatedFiles(files);
  const { workspace, uploads } = await prepareUploadDirectory();
  let batchId = "";
  let batchDirectory = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const candidate = randomUUID().replaceAll("-", "");
    const directory = path.join(uploads, candidate);
    try {
      await mkdir(directory);
      batchId = candidate;
      batchDirectory = directory;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || attempt === 2) throw error;
    }
  }
  if (!batchDirectory || !batchId) throw new ApiHttpError(500, "FILE_STORAGE_UNAVAILABLE", "无法创建虚拟电脑上传目录。");
  try {
    await assertSafeDirectoryPath(batchDirectory);
    const resolvedBatch = await realpath(batchDirectory);
    if (!isWithin(resolvedBatch, workspace) || !samePath(resolvedBatch, batchDirectory)) throw new ApiHttpError(409, "UNSAFE_WORKSPACE_PATH", "虚拟电脑上传目录无效，已停止上传。");
    const result: VirtualWindowsUploadedFile[] = [];
    for (const file of prepared) {
      const destination = path.join(batchDirectory, file.name);
      if (!isWithin(destination, batchDirectory)) throw new ApiHttpError(422, "INVALID_FILE_NAME", "上传文件名不符合 Windows 文件名规则。");
      await writeFile(destination, file.bytes, { flag: "wx" });
      result.push({ name: file.name, path: guestPath(batchId, file.name), bytes: file.bytes.length });
    }
    return { files: result };
  } catch (error) {
    await rollbackBatch(batchDirectory, workspace);
    if (error instanceof ApiHttpError) throw error;
    throw new ApiHttpError(500, "FILE_STORAGE_UNAVAILABLE", "无法保存上传文件。请检查虚拟电脑工作区后重试。");
  }
}
