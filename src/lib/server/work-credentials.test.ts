// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
vi.mock("server-only", () => ({}));
vi.mock("./work-credential-protection", () => ({ protectWorkCredential: vi.fn(async () => "SEALED_TEST_CIPHERTEXT_0123456789") }));
const { saveWorkCredential, listWorkCredentials } = await import("./work-credentials");
let folder: string;
beforeEach(async () => { vi.resetModules(); folder = await mkdtemp(path.join(os.tmpdir(), "work-vault-")); vi.stubEnv("WORK_CREDENTIALS_TEST_ROOT", folder); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(folder, { recursive: true, force: true }); });
it("persists encrypted password material and returns only metadata to the browser", async () => {
  const entry = await saveWorkCredential({ website: "https://example.com/register?token=hidden", username: "fixture@example.com", password: "private-password-fixture", remember: true });
  const names = await readdir(folder);
  expect(names).toEqual([`${entry.id}.json`]);
  const raw = await readFile(path.join(folder, names[0]), "utf8");
  expect(raw).toContain("windows-dpapi-current-user");
  expect(raw).not.toContain("private-password-fixture");
  const publicEntries = await listWorkCredentials();
  expect(publicEntries).toContainEqual({ ...entry, website: "https://example.com" });
  expect(JSON.stringify(publicEntries)).not.toMatch(/sealed|password|token=hidden/);
});
it("does not write a file when saving for this session only", async () => {
  const entry = await saveWorkCredential({ website: "https://example.org", username: "fixture", password: "session-only-password", remember: false });
  expect(entry.remembered).toBe(false);
  expect(await readdir(folder)).toHaveLength(0);
  expect(JSON.stringify(await listWorkCredentials())).not.toContain("session-only-password");
});
