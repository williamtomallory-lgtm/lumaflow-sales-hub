"use client";

import { ChevronDown, Globe2, LoaderCircle, ShieldCheck, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  workBrowserApprovalListSchema,
  workBrowserApprovalResultSchema,
  type WorkBrowserApprovalDecision,
  type WorkBrowserApprovalRecord,
} from "@/lib/contracts/work-browser-approval";
import styles from "./work-browser-approval.module.css";

type WorkBrowserApprovalResponse = { data?: unknown; error?: { message?: unknown }; message?: unknown };

export type WorkBrowserApprovalCardProps = {
  endpoint?: string;
  agentId?: string;
  pollIntervalMs?: number;
  onPendingChange?: (pending: boolean) => void;
};

function responseMessage(payload: WorkBrowserApprovalResponse | null, fallback: string) {
  const message = typeof payload?.error?.message === "string" ? payload.error.message : typeof payload?.message === "string" ? payload.message : "";
  return message || fallback;
}

function statusLabel(status: WorkBrowserApprovalRecord["status"]) {
  return { pending: "等待授权", approved: "已允许", denied: "已拒绝", expired: "已过期" }[status];
}

function decisionLabel(decision: WorkBrowserApprovalDecision | undefined) {
  return decision === "always" ? "始终允许此站点" : decision === "allow" ? "本次允许" : decision === "deny" ? "已拒绝" : "";
}

function sortApprovals(items: WorkBrowserApprovalRecord[]) {
  return [...items].sort((left, right) => {
    if ((left.status === "pending") !== (right.status === "pending")) return left.status === "pending" ? -1 : 1;
    return Date.parse(right.createdAt) - Date.parse(left.createdAt);
  }).slice(0, 8);
}

export function WorkBrowserApprovalCard({ endpoint = "/api/v1/work/windows/approvals", agentId, pollIntervalMs = 2_000, onPendingChange }: WorkBrowserApprovalCardProps = {}) {
  const [approvals, setApprovals] = useState<WorkBrowserApprovalRecord[]>([]);
  const [loadedScopeKey, setLoadedScopeKey] = useState("");
  const [dismissedByScope, setDismissedByScope] = useState<Record<string, string[]>>({});
  const [decidedIds, setDecidedIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [actingId, setActingId] = useState<string | null>(null);
  const scopeKey = `${endpoint}\u0000${agentId || ""}`;
  const requestUrl = useMemo(() => {
    if (!agentId) return endpoint;
    return `${endpoint}${endpoint.includes("?") ? "&" : "?"}agentId=${encodeURIComponent(agentId)}`;
  }, [agentId, endpoint]);
  const dismissedIds = useMemo(() => new Set(dismissedByScope[scopeKey] || []), [dismissedByScope, scopeKey]);
  const visibleApprovals = useMemo(() => loadedScopeKey === scopeKey ? sortApprovals(approvals).filter((approval) => !dismissedIds.has(approval.id) && (approval.status === "pending" || decidedIds.includes(approval.id))) : [], [approvals, decidedIds, dismissedIds, loadedScopeKey, scopeKey]);
  const hasPending = loadedScopeKey === scopeKey && approvals.some((approval) => approval.status === "pending");

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(requestUrl, { cache: "no-store", headers: { Accept: "application/json" }, signal });
      const payload = await response.json().catch(() => null) as WorkBrowserApprovalResponse | null;
      if (!response.ok) throw new Error(responseMessage(payload, "无法读取网站授权请求。"));
      const parsed = workBrowserApprovalListSchema.safeParse(payload?.data);
      if (!parsed.success) throw new Error("服务器返回了无法识别的网站授权状态。");
      setApprovals(parsed.data.approvals);
      setLoadedScopeKey(scopeKey);
      setError("");
    } catch (issue) {
      if (signal?.aborted) return;
      setError(issue instanceof Error && issue.message ? issue.message : "无法读取网站授权请求。");
    }
  }, [requestUrl, scopeKey]);

  useEffect(() => {
    const controller = new AbortController();
    const initial = window.setTimeout(() => void refresh(controller.signal), 0);
    const interval = window.setInterval(() => void refresh(), Math.max(500, pollIntervalMs));
    return () => { controller.abort(); window.clearTimeout(initial); window.clearInterval(interval); };
  }, [pollIntervalMs, refresh]);

  useEffect(() => { onPendingChange?.(hasPending); }, [hasPending, onPendingChange]);

  async function decide(requestId: string, decision: WorkBrowserApprovalDecision) {
    if (actingId) return;
    setActingId(requestId); setError("");
    try {
      const response = await fetch(requestUrl, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "decision", requestId, decision }),
      });
      const payload = await response.json().catch(() => null) as WorkBrowserApprovalResponse | null;
      if (!response.ok) throw new Error(responseMessage(payload, "网站授权决策未保存。"));
      const parsed = workBrowserApprovalResultSchema.safeParse(payload?.data);
      if (!parsed.success) throw new Error("服务器返回了无法识别的授权结果。");
      setDecidedIds(current => [...new Set([...current, requestId])]);
      setApprovals((current) => current.map((approval) => approval.id === requestId ? parsed.data.approval : approval));
      void refresh();
    } catch (issue) {
      setError(issue instanceof Error && issue.message ? issue.message : "网站授权决策未保存。");
    } finally {
      setActingId(null);
    }
  }

  if (!visibleApprovals.length) return null;

  return <section className={styles.stack} aria-label="网站登录授权">
    {error && <p className={styles.error} role="alert">{error}</p>}
    {visibleApprovals.map((approval) => {
      const pending = approval.status === "pending";
      const acting = actingId === approval.id;
      return <article className={`${styles.card} ${pending ? "" : styles.resolved}`} data-status={approval.status} key={approval.id}>
        <header className={styles.header}>
          <span className={styles.icon} aria-hidden="true"><Globe2 size={18} /></span>
          <div className={styles.heading}><strong>{pending ? `允许 ${approval.agentName} 使用浏览器登录 ${approval.siteName}？` : `${approval.agentName} · ${approval.siteName}`}</strong><span>{pending ? "登录网站前需要你的授权。" : approval.origin}</span></div>
          <span className={styles.status} data-status={approval.status}>{pending && <LoaderCircle size={12} className={styles.spin} />}{statusLabel(approval.status)}</span>
          {!pending && <button type="button" className={styles.dismiss} aria-label="关闭授权结果" onClick={() => setDismissedByScope((current) => ({ ...current, [scopeKey]: [...new Set([...(current[scopeKey] || []), approval.id])] }))}><X size={15} /></button>}
        </header>
        {pending ? <>
          <p className={styles.summary}>该 Agent 请求在此网站登录。</p>
          <details className={styles.details}>
            <summary>查看详情<ChevronDown size={14} /></summary>
            <dl><div><dt>网站</dt><dd>{approval.origin}</dd></div><div><dt>Agent</dt><dd>{approval.agentName}</dd></div><div><dt>用途</dt><dd>{approval.reason}</dd></div>{approval.details && <div><dt>说明</dt><dd>{approval.details}</dd></div>}<div><dt>授权范围</dt><dd>登录网站</dd></div></dl>
          </details>
        </> : <p className={styles.resolvedSummary}>{decisionLabel(approval.decision) || statusLabel(approval.status)} · {approval.origin}</p>}
        {error && pending && <p className={styles.inlineError} role="alert">{error}</p>}
        {pending && <div className={styles.actions}>
          <button type="button" className={styles.allow} disabled={Boolean(actingId)} onClick={() => void decide(approval.id, "allow")}>{acting ? <LoaderCircle size={14} className={styles.spin} /> : <ShieldCheck size={14} />}Allow</button>
          <button type="button" className={styles.always} disabled={Boolean(actingId)} onClick={() => void decide(approval.id, "always")}>Always allow this site</button>
          <button type="button" className={styles.deny} disabled={Boolean(actingId)} onClick={() => void decide(approval.id, "deny")}>Deny</button>
        </div>}
      </article>;
    })}
  </section>;
}
