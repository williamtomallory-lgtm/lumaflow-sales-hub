"use client";

import { Eye, EyeOff, KeyRound, LoaderCircle, LockKeyhole, Plus, ShieldCheck, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import styles from "./work-credentials-panel.module.css";

export type WorkCredentialEntry = {
  id: string;
  website: string;
  username: string;
  createdAt: string;
  remembered: boolean;
};

type WorkCredentialsResponse = {
  data?: {
    entries?: unknown;
    protected?: unknown;
    entry?: unknown;
  };
  error?: { message?: unknown };
  message?: unknown;
};

type WorkCredentialsPanelProps = {
  /** Optional website suggestion. It is shown in the form and remains editable. */
  defaultWebsite?: string;
};

function readEntry(value: unknown): WorkCredentialEntry | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || typeof item.website !== "string" || typeof item.username !== "string" || typeof item.createdAt !== "string") return undefined;
  return {
    id: item.id,
    website: item.website,
    username: item.username,
    createdAt: item.createdAt,
    remembered: item.remembered === true,
  };
}

function readEntries(value: unknown): WorkCredentialEntry[] {
  return Array.isArray(value) ? value.map(readEntry).filter((item): item is WorkCredentialEntry => Boolean(item)).slice(0, 5) : [];
}

function messageFrom(payload: WorkCredentialsResponse | null, fallback: string) {
  const message = typeof payload?.error?.message === "string" ? payload.error.message : typeof payload?.message === "string" ? payload.message : "";
  return message || fallback;
}

function safeMessage(payload: WorkCredentialsResponse | null, fallback: string, secret = "") {
  const message = messageFrom(payload, fallback);
  return secret ? message.replaceAll(secret, "[已隐藏]") : message;
}

function websiteError(value: string) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "Website 必须使用 http:// 或 https://。";
  } catch {
    return "请输入有效的 Website 地址。";
  }
  return "";
}

/**
 * Secure Store UI for Work. Only credential metadata is kept in React state;
 * the password is sent directly to the server and is never persisted locally.
 */
export function WorkCredentialsPanel({ defaultWebsite = "" }: WorkCredentialsPanelProps = {}) {
  const [entries, setEntries] = useState<WorkCredentialEntry[]>([]);
  const [protectedStore, setProtectedStore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingError, setLoadingError] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [website, setWebsite] = useState(defaultWebsite);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!dialogOpen) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const element = dialogRef.current;
    element?.querySelector<HTMLInputElement>("input")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        event.preventDefault(); setDialogOpen(false); setPassword(""); setShowPassword(false); setSaveError("");
      }
      if (event.key !== "Tab" || !element) return;
      const fields = [...element.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), [tabindex='0']")];
      const first = fields[0], last = fields.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); previous?.focus(); };
  }, [dialogOpen, saving]);

  useEffect(() => {
    const controller = new AbortController();
    let mounted = true;
    async function load() {
      try {
        const response = await fetch("/api/v1/work/credentials", { cache: "no-store", headers: { Accept: "application/json" }, signal: controller.signal });
        const payload = await response.json().catch(() => null) as WorkCredentialsResponse | null;
        if (!response.ok) throw new Error(messageFrom(payload, "无法读取安全凭据状态。"));
        if (!mounted) return;
        setEntries(readEntries(payload?.data?.entries));
        setProtectedStore(payload?.data?.protected === true);
        setLoadingError("");
      } catch (issue) {
        if (!mounted || controller.signal.aborted) return;
        setLoadingError(issue instanceof Error && issue.message ? issue.message : "无法读取安全凭据状态。" );
      } finally {
        if (mounted && !controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => { mounted = false; controller.abort(); };
  }, []);

  function clearForm() {
    setWebsite(defaultWebsite);
    setUsername("");
    setPassword("");
    setRemember(true);
    setShowPassword(false);
    setSaveError("");
  }

  function openDialog() {
    clearForm();
    setSaveMessage("");
    setDialogOpen(true);
  }

  function closeDialog() {
    if (saving) return;
    setDialogOpen(false);
    clearForm();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const normalizedWebsite = website.trim();
    const normalizedUsername = username.trim();
    const addressError = websiteError(normalizedWebsite);
    if (addressError) { setSaveError(addressError); return; }
    if (!normalizedUsername) { setSaveError("请输入 Username or email。"); return; }
    if (password.length < 8 || password.length > 1000) { setSaveError("密码长度需要在 8 到 1000 个字符之间。"); return; }
    setSaving(true); setSaveError("");
    try {
      const response = await fetch("/api/v1/work/credentials", { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ website: normalizedWebsite, username: normalizedUsername, password, remember }) });
      const payload = await response.json().catch(() => null) as WorkCredentialsResponse | null;
      if (!response.ok) throw new Error(safeMessage(payload, "安全凭据保存失败，请重试。", password));
      const entry = readEntry(payload?.data?.entry);
      if (!entry) throw new Error("服务器没有返回可验证的凭据记录。");
      setEntries(current => [entry, ...current.filter(item => item.id !== entry.id)].slice(0, 5));
      setProtectedStore(true);
      setSaveMessage("凭据已保存");
      setDialogOpen(false);
      clearForm();
    } catch (issue) {
      setSaveError(issue instanceof Error && issue.message ? issue.message : "安全凭据保存失败，请重试。");
    } finally {
      setSaving(false);
    }
  }

  const previewWebsite = defaultWebsite.trim() || entries[0]?.website || "your website";
  const formValid = Boolean(website.trim() && username.trim() && password.length >= 8 && password.length <= 1000);

  return <>
    <section className={styles.card} aria-label="Secure Store">
      <div className={styles.cardHeader}><span className={styles.lockIcon}><LockKeyhole size={16} /></span><div><strong>Secure Store</strong><small>{protectedStore ? "本机安全存储" : "安全保存网站凭据"}</small></div><ShieldCheck className={styles.shield} size={16} /></div>
      <p className={styles.cardDescription}>{entries.length ? `${entries.length} 个网站凭据已保存` : `Create a password for ${previewWebsite}`}</p>
      {loading && <p className={styles.cardStatus}><LoaderCircle size={13} className={styles.spin} />正在读取安全存储…</p>}
      {loadingError && <p className={styles.cardError} role="alert">{loadingError}</p>}
      {!loading && entries.length > 0 && <ul className={styles.entryList} aria-label="已保存的凭据网站">{entries.map(entry => <li key={entry.id}><span className={styles.entryIcon}><KeyRound size={14} /></span><span className={styles.entryDetails}><strong title={entry.website}>{entry.website}</strong><small title={entry.username}>{entry.username} · {entry.remembered ? "已保护" : "本次会话"}</small></span></li>)}</ul>}
      {saveMessage && <p className={styles.success} role="status"><ShieldCheck size={13} />{saveMessage}</p>}
      <button type="button" className={styles.addButton} onClick={openDialog}><Plus size={16} />Add</button>
    </section>

    {dialogOpen && <div className={styles.backdrop} role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) closeDialog(); }}>
      <section ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className={styles.dialogHeader}><span className={styles.dialogIcon}><LockKeyhole size={21} /></span><div><h2 id={titleId}>Secure credentials store</h2><p>安全凭据存储</p></div><button type="button" className={styles.closeButton} aria-label="关闭安全凭据弹窗" onClick={closeDialog} disabled={saving}><X size={18} /></button></header>
        <form onSubmit={save}>
          <div className={styles.field}><label htmlFor="credential-website">Website</label><input id="credential-website" type="url" value={website} onChange={event => setWebsite(event.target.value)} placeholder="https://example.com" autoComplete="url" disabled={saving} /></div>
          <div className={styles.field}><label htmlFor="credential-username">Username or email</label><input id="credential-username" type="text" value={username} onChange={event => setUsername(event.target.value)} placeholder="Username or email" autoComplete="username" disabled={saving} /></div>
          <div className={styles.field}><label htmlFor="credential-password">Password</label><div className={styles.passwordField}><input id="credential-password" type={showPassword ? "text" : "password"} value={password} onChange={event => setPassword(event.target.value)} placeholder="Create a password" autoComplete="new-password" disabled={saving} /><button type="button" aria-label={showPassword ? "隐藏密码" : "显示密码"} onClick={() => setShowPassword(current => !current)} disabled={saving}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></div>
          <label className={styles.remember}><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} disabled={saving} /><span>Save to secure credentials store</span></label>
          <p className={styles.privacyNote}>密码不写入对话或浏览器本地存储。勾选后加密保存在这台电脑；不勾选则在 10 分钟后或应用重启时清除。</p>
          {saveError && <p className={styles.dialogError} role="alert">{saveError}</p>}
          <div className={styles.dialogActions}><button type="button" className={styles.cancelButton} onClick={closeDialog} disabled={saving}>Cancel</button><button type="submit" className={styles.enterButton} disabled={saving || !formValid}>{saving ? <><LoaderCircle size={15} className={styles.spin} />保存中…</> : "Enter"}</button></div>
        </form>
      </section>
    </div>}
  </>;
}
