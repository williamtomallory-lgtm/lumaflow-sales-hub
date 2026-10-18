import "server-only";

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ApiHttpError } from "./api-security";
import {
  workBrowserApprovalDecisionSchema,
  workBrowserApprovalRecordSchema,
  workBrowserApprovalRequestSchema,
  workBrowserApprovalResultSchema,
  type WorkBrowserApprovalDecision,
  type WorkBrowserApprovalInput,
  type WorkBrowserApprovalRecord,
  type WorkBrowserApprovalRequest,
  type WorkBrowserApprovalResult,
} from "../contracts/work-browser-approval";

export const WORK_BROWSER_APPROVAL_TTL_MS = 5 * 60_000;
export const WORK_BROWSER_APPROVAL_RESOLVED_RETENTION_MS = 10 * 60_000;

const persistedGrantSchema = z.object({
  version: z.literal(1),
  grants: z.array(z.object({
    origin: z.string().url(),
    agentId: z.string().min(1).max(80),
    createdAt: z.string().datetime(),
  }).strict()).max(1_000),
}).strict();

type PersistedGrant = z.infer<typeof persistedGrantSchema>["grants"][number];

type ApprovalState = {
  pending: Map<string, WorkBrowserApprovalRecord>;
  resolved: Map<string, WorkBrowserApprovalRecord>;
  always: Map<string, PersistedGrant>;
  loaded: boolean;
  loading?: Promise<void>;
  writeChain: Promise<void>;
};

const globalApprovalState = globalThis as typeof globalThis & {
  lumaflowWorkBrowserApprovalStates?: Map<string, ApprovalState>;
};
const states = globalApprovalState.lumaflowWorkBrowserApprovalStates ?? new Map<string, ApprovalState>();
globalApprovalState.lumaflowWorkBrowserApprovalStates = states;

function approvalRoot() {
  return path.resolve(process.env.NODE_ENV === "test" && process.env.WORK_BROWSER_APPROVALS_TEST_ROOT || path.join(process.cwd(), ".local-data", "work-browser-approvals"));
}

function getState() {
  const root = approvalRoot();
  const existing = states.get(root);
  if (existing) return { root, state: existing };
  const state: ApprovalState = { pending: new Map(), resolved: new Map(), always: new Map(), loaded: false, writeChain: Promise.resolve() };
  states.set(root, state);
  return { root, state };
}

function approvalKey(origin: string, agentId: string) {
  return `${origin}\u0000${agentId}`;
}

function approvalsFile(root: string) {
  return path.join(root, "always.json");
}

function normalizeOrigin(value: string) {
  let parsed: URL;
  try { parsed = new URL(value.trim()); }
  catch { throw new ApiHttpError(422, "INVALID_BROWSER_ORIGIN", "网站必须是有效的 http:// 或 https:// 地址。"); }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username || parsed.password) {
    throw new ApiHttpError(422, "INVALID_BROWSER_ORIGIN", "网站只能使用不带账号密码的 http:// 或 https:// 地址。");
  }
  return parsed.origin;
}

async function loadAlways(root: string, state: ApprovalState) {
  try {
    const value = persistedGrantSchema.parse(JSON.parse(await readFile(approvalsFile(root), "utf8")));
    for (const grant of value.grants) state.always.set(approvalKey(grant.origin, grant.agentId), grant);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new ApiHttpError(503, "BROWSER_APPROVAL_STORE_UNAVAILABLE", "无法读取网站授权状态，请稍后重试。");
    }
  }
}

async function ensureLoaded(root: string, state: ApprovalState) {
  if (state.loaded) return;
  if (!state.loading) {
    state.loading = loadAlways(root, state).then(() => { state.loaded = true; }).finally(() => { state.loading = undefined; });
  }
  await state.loading;
}

async function persistAlways(root: string, state: ApprovalState) {
  const grants = [...state.always.values()].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  const operation = state.writeChain.then(async () => {
    await mkdir(root, { recursive: true });
    const target = approvalsFile(root);
    const temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify({ version: 1, grants }), { encoding: "utf8", flag: "wx" });
    await rename(temporary, target);
  });
  state.writeChain = operation.catch(() => undefined);
  await operation;
}

function toPublicResult(record: WorkBrowserApprovalRecord): WorkBrowserApprovalResult {
  const status = record.status === "pending" ? "needs-approval" : record.status;
  return workBrowserApprovalResultSchema.parse({ status, approval: record });
}

function siteName(origin: string) {
  const parsed = new URL(origin);
  return `${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
}

function makeRecord(input: WorkBrowserApprovalRequest, status: WorkBrowserApprovalRecord["status"], now = Date.now(), decision?: WorkBrowserApprovalDecision): WorkBrowserApprovalRecord {
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + WORK_BROWSER_APPROVAL_TTL_MS).toISOString();
  return workBrowserApprovalRecordSchema.parse({
    id: randomUUID(), origin: input.origin, siteName: siteName(input.origin), agentId: input.agentId, agentName: input.agentName,
    reason: input.reason, ...(input.details ? { details: input.details } : {}), scope: input.scope,
    status, ...(decision ? { decision } : {}), createdAt, expiresAt,
    ...(status !== "pending" ? { resolvedAt: createdAt } : {}),
  });
}

function prune(state: ApprovalState, now = Date.now()) {
  for (const [key, record] of state.pending) {
    if (Date.parse(record.expiresAt) <= now) {
      const expired = workBrowserApprovalRecordSchema.parse({ ...record, status: "expired", resolvedAt: new Date(now).toISOString() });
      state.pending.delete(key);
      state.resolved.set(record.id, expired);
    }
  }
  for (const [id, record] of state.resolved) {
    if (!record.resolvedAt || Date.parse(record.resolvedAt) + WORK_BROWSER_APPROVAL_RESOLVED_RETENTION_MS <= now) state.resolved.delete(id);
  }
}

function validateRequest(input: WorkBrowserApprovalRequest): WorkBrowserApprovalRequest {
  const parsed = workBrowserApprovalRequestSchema.parse(input);
  return { ...parsed, origin: normalizeOrigin(parsed.origin) };
}

function validateAgentFilter(agentId: string | undefined) {
  if (agentId === undefined || agentId.trim() === "") return undefined;
  const normalized = agentId.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(normalized)) {
    throw new ApiHttpError(422, "INVALID_AGENT_ID", "Agent 标识无效。");
  }
  return normalized;
}

export async function requestWorkBrowserApproval(input: WorkBrowserApprovalRequest): Promise<WorkBrowserApprovalResult> {
  const parsed = validateRequest(input);
  const { root, state } = getState();
  await ensureLoaded(root, state);
  prune(state);
  if (parsed.requestId) return getWorkBrowserApproval(parsed.requestId, parsed.agentId, parsed.origin, state);
  const key = approvalKey(parsed.origin, parsed.agentId);
  if (state.always.has(key)) {
    const approved = makeRecord(parsed, "approved", Date.now(), "always");
    state.resolved.set(approved.id, approved);
    return toPublicResult(approved);
  }
  const current = state.pending.get(key);
  if (current) return toPublicResult(current);
  const record = makeRecord(parsed, "pending");
  state.pending.set(key, record);
  return toPublicResult(record);
}

async function getWorkBrowserApproval(requestId: string, agentId: string, origin: string, state: ApprovalState): Promise<WorkBrowserApprovalResult> {
  const id = z.string().uuid().parse(requestId);
  const normalizedOrigin = normalizeOrigin(origin);
  let record = state.resolved.get(id);
  if (!record) {
    for (const candidate of state.pending.values()) {
      if (candidate.id === id) { record = candidate; break; }
    }
  }
  if (!record) throw new ApiHttpError(404, "BROWSER_APPROVAL_NOT_FOUND", "这个网站授权请求不存在或已清理。");
  if (record.agentId !== agentId || record.origin !== normalizedOrigin) {
    throw new ApiHttpError(404, "BROWSER_APPROVAL_NOT_FOUND", "这个网站授权请求不存在或已清理。");
  }
  return toPublicResult(record);
}

export async function checkWorkBrowserApproval(requestId: string, agentId: string, origin: string): Promise<WorkBrowserApprovalResult> {
  const { root, state } = getState();
  await ensureLoaded(root, state);
  prune(state);
  return getWorkBrowserApproval(requestId, agentId, origin, state);
}

export async function decideWorkBrowserApproval(requestId: string, decision: WorkBrowserApprovalDecision): Promise<WorkBrowserApprovalResult> {
  const id = z.string().uuid().parse(requestId);
  const parsedDecision = workBrowserApprovalDecisionSchema.parse(decision);
  const { root, state } = getState();
  await ensureLoaded(root, state);
  prune(state);
  const resolved = state.resolved.get(id);
  if (resolved) return toPublicResult(resolved);
  let key: string | undefined;
  let record: WorkBrowserApprovalRecord | undefined;
  for (const [candidateKey, candidate] of state.pending) {
    if (candidate.id === id) { key = candidateKey; record = candidate; break; }
  }
  if (!record || !key) throw new ApiHttpError(404, "BROWSER_APPROVAL_NOT_FOUND", "这个网站授权请求不存在或已清理。");
  if (Date.parse(record.expiresAt) <= Date.now()) {
    const expired = workBrowserApprovalRecordSchema.parse({ ...record, status: "expired", resolvedAt: new Date().toISOString() });
    state.pending.delete(key); state.resolved.set(id, expired);
    return toPublicResult(expired);
  }
  if (parsedDecision === "always") {
    const previousGrant = state.always.get(key);
    state.always.set(key, { origin: record.origin, agentId: record.agentId, createdAt: new Date().toISOString() });
    try {
      await persistAlways(root, state);
    } catch (error) {
      if (previousGrant) state.always.set(key, previousGrant);
      else state.always.delete(key);
      throw error;
    }
  }
  const nextStatus: WorkBrowserApprovalRecord["status"] = parsedDecision === "deny" ? "denied" : "approved";
  const next = workBrowserApprovalRecordSchema.parse({ ...record, status: nextStatus, decision: parsedDecision, resolvedAt: new Date().toISOString() });
  state.pending.delete(key); state.resolved.set(id, next);
  return toPublicResult(next);
}

export async function listWorkBrowserApprovals(agentId?: string): Promise<WorkBrowserApprovalRecord[]> {
  const { root, state } = getState();
  await ensureLoaded(root, state);
  prune(state);
  const filter = validateAgentFilter(agentId);
  return [...state.pending.values(), ...state.resolved.values()]
    .filter((record) => !filter || record.agentId === filter)
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
    .slice(0, 50)
    .map((record) => workBrowserApprovalRecordSchema.parse(record));
}

/** Test-only state cleanup. It is intentionally not exported from the route. */
export async function resetWorkBrowserApprovalStateForTests() {
  const { root } = getState();
  states.delete(root);
}

export { normalizeOrigin as normalizeWorkBrowserOrigin };
export type { WorkBrowserApprovalInput, WorkBrowserApprovalRecord, WorkBrowserApprovalResult };
