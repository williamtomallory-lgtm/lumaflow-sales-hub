// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lstat, mkdtemp, readFile, readdir, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

vi.mock("server-only", () => ({}));
vi.mock("./virtual-windows", () => ({
  getVirtualWindowsStatus: vi.fn(),
}));

const { getVirtualWindowsStatus } = await import("./virtual-windows") as unknown as { getVirtualWindowsStatus: ReturnType<typeof vi.fn> };
const { uploadVirtualWindowsFiles } = await import("./virtual-windows-files");
const { setVirtualWindowsControl } = await import("./virtual-windows-control");

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "virtual-windows-files-test-"));
  vi.stubEnv("VIRTUAL_WINDOWS_TEST_ROOT", root);
  getVirtualWindowsStatus.mockResolvedValue({ state: "running", message: "running" });
  await setVirtualWindowsControl("user");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
  vi.clearAllMocks();
});

function file(name: string, content: string | Uint8Array) {
  const blobPart = typeof content === "string" ? content : content as unknown as BlobPart;
  return new File([blobPart], name, { type: "application/octet-stream" });
}

function binaryFile(name: string, size: number) {
  return new File([new Uint8Array(size) as unknown as BlobPart], name);
}

describe("virtual Windows file uploads", () => {
  it("persists exact bytes in a private batch and returns guest metadata only", async () => {
    const bytes = new Uint8Array([0, 1, 2, 255, 10]);
    const result = await uploadVirtualWindowsFiles([file("report.bin", bytes)]);
    expect(result.files).toHaveLength(1);
    expect(result.files[0]).toMatchObject({ name: "report.bin", bytes: bytes.length });
    expect(result.files[0].path).toMatch(/^C:\\WorkFiles\\uploads\\[a-f0-9]{32}\\report\.bin$/);
    expect(Object.keys(result.files[0])).toEqual(["name", "path", "bytes"]);
    const batchId = result.files[0].path.split("\\")[3];
    const stored = await readFile(path.join(root, "workspace", "uploads", batchId, "report.bin"));
    expect([...stored]).toEqual([...bytes]);
  });

  it("rejects traversal, Windows-invalid, reserved, and duplicate names before writing", async () => {
    for (const name of ["../escape.txt", "..\\escape.txt", "bad:name.txt", "CON.txt", "trailing. "]) {
      await expect(uploadVirtualWindowsFiles([file(name, "x")])).rejects.toMatchObject({ code: "INVALID_FILE_NAME" });
    }
    await expect(uploadVirtualWindowsFiles([file("same.txt", "a"), file("SAME.TXT", "b")])).rejects.toMatchObject({ code: "INVALID_FILES" });
    expect(await readdir(root)).toEqual(["control.json"]);
  });

  it("rejects per-file and total size limits without creating a workspace", async () => {
    await expect(uploadVirtualWindowsFiles([binaryFile("large.bin", 25 * 1024 * 1024 + 1)])).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
    const files = Array.from({ length: 5 }, (_, index) => binaryFile(`large-${index}.bin`, 20 * 1024 * 1024 + 1));
    await expect(uploadVirtualWindowsFiles(files)).rejects.toMatchObject({ code: "FILES_TOO_LARGE" });
    expect(await readdir(root)).toEqual(["control.json"]);
  });

  it("requires a live guest and user control before persisting bytes", async () => {
    getVirtualWindowsStatus.mockResolvedValue({ state: "stopped", message: "offline" });
    await expect(uploadVirtualWindowsFiles([file("blocked.txt", "x")])).rejects.toMatchObject({ code: "WINDOWS_COMPUTER_OFFLINE" });
    getVirtualWindowsStatus.mockResolvedValue({ state: "running", message: "running" });
    await setVirtualWindowsControl("agent");
    await expect(uploadVirtualWindowsFiles([file("blocked.txt", "x")])).rejects.toMatchObject({ code: "COMPUTER_USER_CONTROL_REQUIRED" });
    expect(await readdir(root)).toEqual(["control.json"]);
  });

  it("rejects a symlinked workspace parent before writing", async () => {
    const outside = await mkdtemp(path.join(os.tmpdir(), "virtual-windows-files-outside-"));
    try {
      await symlink(outside, path.join(root, "workspace"), "junction");
      await expect(uploadVirtualWindowsFiles([file("unsafe.txt", "x")])).rejects.toMatchObject({ code: "UNSAFE_WORKSPACE_PATH" });
      expect((await lstat(path.join(root, "workspace"))).isSymbolicLink()).toBe(true);
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
