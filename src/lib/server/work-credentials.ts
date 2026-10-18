import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ApiHttpError } from "./api-security";
import { protectWorkCredential } from "./work-credential-protection";

export const workCredentialInputSchema = z.object({
  website: z.string().url().max(2000).refine((value) => { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password; }, "请输入完整的网站网址。"),
  username: z.string().trim().min(1).max(254), password: z.string().min(8).max(1000), remember: z.boolean(),
}).strict();
const entrySchema = z.object({ id: z.string().uuid(), website: z.string().url(), username: z.string().max(254), createdAt: z.string().datetime(), remembered: z.boolean() });
export type WorkCredentialEntry = z.infer<typeof entrySchema>;
const sealedSchema = z.object({ version: z.literal(1), protection: z.literal("windows-dpapi-current-user"), entry: entrySchema, sealed: z.string().min(20).max(20000) });
const temporary = new Map<string, { entry: WorkCredentialEntry; secret: string; expires: number }>();
const root = () => process.env.NODE_ENV === "test" && process.env.WORK_CREDENTIALS_TEST_ROOT || path.join(process.cwd(), ".local-data", "credentials", "windows-vault");
function prune() { for (const [id, value] of temporary) if (value.expires < Date.now()) temporary.delete(id); }
export async function listWorkCredentials() {
  prune(); const entries: WorkCredentialEntry[] = [...temporary.values()].map((value) => value.entry);
  let names: string[];
  try { names = (await readdir(root())).filter((name) => /^[a-f0-9-]{36}\.json$/.test(name)).slice(0, 100); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return entries; throw error; }
  for (const name of names) {
    try { const value = sealedSchema.parse(JSON.parse(await readFile(path.join(root(), name), "utf8"))); entries.push(value.entry); }
    catch { /* Corrupt entries are never returned or decrypted by a listing. */ }
  }
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function saveWorkCredential(input: z.infer<typeof workCredentialInputSchema>) {
  const body = workCredentialInputSchema.parse(input); prune();
  if ((await listWorkCredentials()).length >= 100) throw new ApiHttpError(409, "CREDENTIAL_STORE_FULL", "安全凭据数量已达上限。");
  const entry: WorkCredentialEntry = { id: randomUUID(), website: new URL(body.website).origin, username: body.username, createdAt: new Date().toISOString(), remembered: body.remember };
  if (!body.remember) { temporary.set(entry.id, { entry, secret: body.password, expires: Date.now() + 10 * 60_000 }); return entry; }
  const sealed = await protectWorkCredential(body.password);
  await mkdir(root(), { recursive: true });
  const temporaryFile = path.join(root(), `${entry.id}.${randomUUID()}.tmp`);
  await writeFile(temporaryFile, JSON.stringify({ version: 1, protection: "windows-dpapi-current-user", entry, sealed }), { flag: "wx" });
  await rename(temporaryFile, path.join(root(), `${entry.id}.json`));
  return entry;
}
