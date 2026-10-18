"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ExternalLink, Globe2, LoaderCircle, Monitor, MousePointer2, Pause, Play, Send, SlidersHorizontal, UserRound } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import styles from "./virtual-windows-computer.module.css";

type WindowsState = "not-installed" | "restart-required" | "stopped" | "starting" | "running" | "unavailable";
type WindowsScreen = { width: number; height: number };
export type WindowsControlMode = "agent" | "user" | "paused";
type WindowsControl = { mode: WindowsControlMode; updatedAt?: string };
type WindowsActivityPhase = "idle" | "working" | "completed" | "failed";
type WindowsActivity = { phase: WindowsActivityPhase; action: string; detail: string; url?: string; updatedAt?: string };
type WindowsStatus = {
  provider: "windows-sandbox";
  state: WindowsState;
  message: string;
  sessionId?: string;
  workspace?: string;
  lastSeen?: string;
  screen?: WindowsScreen;
  control?: WindowsControl;
  activity?: WindowsActivity;
  persistentFiles: boolean;
  persistentSystem: boolean;
};

export type BrowserActivityState = "working" | "paused" | "completed" | "failed";
export type WorkBrowserActivityProps = {
  title: string;
  action?: string;
  url?: string;
  state: BrowserActivityState;
  screenshotUrl?: string;
  onOpenBrowser?: () => void;
};

type WindowsAction =
  | { action: "click"; x: number; y: number }
  | { action: "type"; text: string; defaultClipboard: true }
  | { action: "key"; key: WindowsKey }
  | { action: "browser_open"; url: string };

type WindowsKey = "ENTER" | "TAB" | "ESC" | "BACKSPACE" | "CTRL+A" | "CTRL+C" | "CTRL+V" | "CTRL+L" | "ARROWUP" | "ARROWDOWN" | "ARROWLEFT" | "ARROWRIGHT" | "DELETE";

type UploadedWorkFile = { name: string; path: string; bytes: number };

const MAX_UPLOAD_FILES = 10;
const MAX_UPLOAD_FILE_BYTES = 25 * 1024 * 1024;
const MAX_UPLOAD_TOTAL_BYTES = 100 * 1024 * 1024;

const keyboardShortcuts: Array<{ key: WindowsKey; label: string; ariaLabel: string }> = [
  { key: "ENTER", label: "Enter", ariaLabel: "发送回车键" },
  { key: "TAB", label: "Tab", ariaLabel: "发送 Tab 键" },
  { key: "ESC", label: "Esc", ariaLabel: "发送 Esc 键" },
  { key: "BACKSPACE", label: "Backspace", ariaLabel: "发送 Backspace 键" },
  { key: "CTRL+A", label: "Ctrl+A", ariaLabel: "发送 Ctrl+A" },
  { key: "CTRL+C", label: "Ctrl+C", ariaLabel: "发送 Ctrl+C" },
  { key: "CTRL+V", label: "Ctrl+V", ariaLabel: "发送 Ctrl+V" },
  { key: "CTRL+L", label: "Ctrl+L", ariaLabel: "发送 Ctrl+L" },
  { key: "ARROWUP", label: "↑ ArrowUp", ariaLabel: "发送上方向键 ArrowUp" },
  { key: "ARROWDOWN", label: "↓ ArrowDown", ariaLabel: "发送下方向键 ArrowDown" },
  { key: "ARROWLEFT", label: "← ArrowLeft", ariaLabel: "发送左方向键 ArrowLeft" },
  { key: "ARROWRIGHT", label: "→ ArrowRight", ariaLabel: "发送右方向键 ArrowRight" },
  { key: "DELETE", label: "Delete", ariaLabel: "发送 Delete 键" },
];

const stateLabels: Record<WindowsState, string> = {
  "not-installed": "尚未安装",
  "restart-required": "需要重启",
  stopped: "已停止",
  starting: "正在启动",
  running: "运行中",
  unavailable: "暂不可用",
};

const fallbackScreen: WindowsScreen = { width: 1280, height: 720 };

function isWindowsState(value: unknown): value is WindowsState {
  return value === "not-installed" || value === "restart-required" || value === "stopped" || value === "starting" || value === "running" || value === "unavailable";
}

function isWindowsControlMode(value: unknown): value is WindowsControlMode {
  return value === "agent" || value === "user" || value === "paused";
}

function isWindowsActivityPhase(value: unknown): value is WindowsActivityPhase {
  return value === "idle" || value === "working" || value === "completed" || value === "failed";
}

function asWindowsStatus(payload: unknown): WindowsStatus {
  if (!payload || typeof payload !== "object" || !("data" in payload) || !payload.data || typeof payload.data !== "object") throw new Error("Windows 电脑返回了无法识别的状态。");
  const data = payload.data as Record<string, unknown>;
  if (!isWindowsState(data.state)) throw new Error("Windows 电脑返回了无法识别的状态。");
  const rawScreen = data.screen;
  const screen = rawScreen && typeof rawScreen === "object" && typeof (rawScreen as Record<string, unknown>).width === "number" && typeof (rawScreen as Record<string, unknown>).height === "number"
    ? { width: Math.max(1, Math.round((rawScreen as Record<string, unknown>).width as number)), height: Math.max(1, Math.round((rawScreen as Record<string, unknown>).height as number)) }
    : undefined;
  const rawControl = data.control;
  const control = rawControl && typeof rawControl === "object" && isWindowsControlMode((rawControl as Record<string, unknown>).mode)
    ? { mode: (rawControl as Record<string, unknown>).mode as WindowsControlMode, ...(typeof (rawControl as Record<string, unknown>).updatedAt === "string" ? { updatedAt: (rawControl as Record<string, unknown>).updatedAt as string } : {}) }
    : undefined;
  const rawActivity = data.activity;
  const activity = rawActivity && typeof rawActivity === "object" && isWindowsActivityPhase((rawActivity as Record<string, unknown>).phase) && typeof (rawActivity as Record<string, unknown>).action === "string" && typeof (rawActivity as Record<string, unknown>).detail === "string"
    ? { phase: (rawActivity as Record<string, unknown>).phase as WindowsActivityPhase, action: (rawActivity as Record<string, unknown>).action as string, detail: (rawActivity as Record<string, unknown>).detail as string, ...(typeof (rawActivity as Record<string, unknown>).url === "string" ? { url: (rawActivity as Record<string, unknown>).url as string } : {}), ...(typeof (rawActivity as Record<string, unknown>).updatedAt === "string" ? { updatedAt: (rawActivity as Record<string, unknown>).updatedAt as string } : {}) }
    : undefined;
  return {
    provider: "windows-sandbox",
    state: data.state,
    message: typeof data.message === "string" && data.message.trim() ? data.message : stateLabels[data.state],
    ...(typeof data.sessionId === "string" ? { sessionId: data.sessionId } : {}),
    ...(typeof data.workspace === "string" ? { workspace: data.workspace } : {}),
    ...(typeof data.lastSeen === "string" ? { lastSeen: data.lastSeen } : {}),
    ...(screen ? { screen } : {}),
    ...(control ? { control } : {}),
    ...(activity ? { activity } : {}),
    persistentFiles: data.persistentFiles === true,
    persistentSystem: data.persistentSystem === true,
  };
}

function errorMessage(issue: unknown, fallback: string) {
  return issue instanceof Error && issue.message ? issue.message : fallback;
}

function normalizeBrowserUrl(rawValue: string) {
  const value = rawValue.trim();
  if (!value) throw new Error("请输入要打开的网址。");
  const candidate = /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("请输入有效的网址。");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("网址只能使用 http:// 或 https://。");
  if (parsed.username || parsed.password) throw new Error("网址不能包含账号或密码，请在安全凭据中单独保存。");
  return candidate;
}

function asUploadedWorkFiles(payload: unknown): UploadedWorkFile[] {
  if (!payload || typeof payload !== "object" || !("data" in payload) || !payload.data || typeof payload.data !== "object") throw new Error("服务器没有返回有效的文件结果。");
  const rawFiles = (payload.data as Record<string, unknown>).files;
  if (!Array.isArray(rawFiles)) throw new Error("服务器没有返回有效的文件结果。");
  return rawFiles.map((rawFile) => {
    if (!rawFile || typeof rawFile !== "object") throw new Error("服务器返回了无法识别的文件结果。");
    const file = rawFile as Record<string, unknown>;
    if (typeof file.name !== "string" || typeof file.path !== "string" || typeof file.bytes !== "number" || !Number.isFinite(file.bytes) || file.bytes < 0) throw new Error("服务器返回了无法识别的文件结果。");
    return { name: file.name, path: file.path, bytes: Math.round(file.bytes) };
  });
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type VirtualWindowsComputerProps = {
  embedded?: boolean;
  /** Optional server-owned secure credentials UI. This component never reads or stores the password. */
  credentials?: ReactNode;
};

export function VirtualWindowsComputer({ credentials, embedded = false }: VirtualWindowsComputerProps = {}) {
  const [status, setStatus] = useState<WindowsStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [controlBusy, setControlBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [error, setError] = useState("");
  const [screenError, setScreenError] = useState("");
  const [screenRevision, setScreenRevision] = useState(0);
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [uploadedFiles, setUploadedFiles] = useState<UploadedWorkFile[]>([]);
  const [toolsOpen, setToolsOpen] = useState(false);
  const screenRef = useRef<HTMLImageElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const state = status?.state;
  const controlMode: WindowsControlMode = status?.control?.mode || "agent";

  const refreshStatus = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/v1/work/windows", { cache: "no-store", headers: { Accept: "application/json" }, signal });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error?.message || payload?.message || "无法读取 Windows 电脑状态。");
      const next = asWindowsStatus(payload);
      setStatus(next);
      setError("");
      if (next.state !== "running") setScreenError("");
    } catch (issue) {
      if (signal?.aborted) return;
      const message = errorMessage(issue, "无法读取 Windows 电脑状态。");
      setError(message);
      setStatus((current) => current ? { ...current, state: "unavailable", message } : current);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void refreshStatus(controller.signal), 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [refreshStatus]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void refreshStatus();
      if (state === "running") setScreenRevision((current) => current + 1);
    }, state === "starting" || state === "running" ? 2_000 : 5_000);
    return () => window.clearInterval(timer);
  }, [refreshStatus, state]);

  async function startComputer() {
    if (starting || status?.state !== "stopped") return;
    setStarting(true); setError("");
    try {
      const response = await fetch("/api/v1/work/windows", { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ action: "start" }) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error?.message || payload?.message || "Windows 电脑启动失败。");
      const next = asWindowsStatus(payload);
      setStatus(next);
      setScreenError("");
      if (next.state === "running") setScreenRevision((current) => current + 1);
    } catch (issue) {
      setError(errorMessage(issue, "Windows 电脑启动失败。"));
    } finally {
      setStarting(false);
    }
  }

  async function sendAction(action: WindowsAction) {
    if (actionBusy || status?.state !== "running" || controlMode !== "user") return false;
    setActionBusy(true); setError("");
    try {
      const response = await fetch("/api/v1/work/windows/actions", { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(action) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error?.message || payload?.message || "Windows 操作未完成。");
      return true;
    } catch (issue) {
      setError(errorMessage(issue, "Windows 操作未完成。"));
      void refreshStatus();
      return false;
    } finally {
      setActionBusy(false);
    }
  }

  async function updateControl(mode: WindowsControlMode) {
    if (controlBusy || status?.state !== "running" || mode === controlMode) return;
    setControlBusy(true); setError("");
    try {
      const response = await fetch("/api/v1/work/windows/control", { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ mode }) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error?.message || payload?.message || "无法切换浏览器控制权。");
      const nextControl = payload?.data?.control && isWindowsControlMode(payload.data.control.mode)
        ? { mode: payload.data.control.mode as WindowsControlMode, ...(typeof payload.data.control.updatedAt === "string" ? { updatedAt: payload.data.control.updatedAt } : {}) }
        : { mode, updatedAt: new Date().toISOString() };
      setStatus((current) => current ? { ...current, control: nextControl } : current);
    } catch (issue) {
      setError(errorMessage(issue, "无法切换浏览器控制权。"));
    } finally {
      setControlBusy(false);
    }
  }

  function clickScreen(event: ReactMouseEvent<HTMLImageElement>) {
    if (status?.state !== "running" || controlMode !== "user" || actionBusy) return;
    const image = screenRef.current;
    if (!image) return;
    const bounds = image.getBoundingClientRect();
    const natural = status.screen || (image.naturalWidth > 0 && image.naturalHeight > 0 ? { width: image.naturalWidth, height: image.naturalHeight } : fallbackScreen);
    if (!bounds.width || !bounds.height) return;
    const x = Math.max(0, Math.min(natural.width - 1, Math.round((event.clientX - bounds.left) * natural.width / bounds.width)));
    const y = Math.max(0, Math.min(natural.height - 1, Math.round((event.clientY - bounds.top) * natural.height / bounds.height)));
    void sendAction({ action: "click", x, y });
  }

  async function openUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const value = normalizeBrowserUrl(url);
      await sendAction({ action: "browser_open", url: value });
    } catch (issue) {
      setError(errorMessage(issue, "请输入有效网址。"));
    }
  }

  async function typeText(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!text) return;
    if (await sendAction({ action: "type", text, defaultClipboard: true })) setText("");
  }

  async function uploadFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = "";
    if (!selected.length || !userCanInteract || actionBusy || uploadBusy) return;
    if (selected.length > MAX_UPLOAD_FILES) {
      setError(`一次最多发送 ${MAX_UPLOAD_FILES} 个文件。`);
      return;
    }
    const oversized = selected.find((file) => file.size > MAX_UPLOAD_FILE_BYTES);
    if (oversized) {
      setError(`文件“${oversized.name}”超过 25 MiB 限制。`);
      return;
    }
    const totalBytes = selected.reduce((sum, file) => sum + file.size, 0);
    if (totalBytes > MAX_UPLOAD_TOTAL_BYTES) {
      setError("本次发送的文件总大小不能超过 100 MiB。");
      return;
    }

    setUploadBusy(true);
    setError("");
    try {
      const body = new FormData();
      selected.forEach((file) => body.append("files", file, file.name));
      const response = await fetch("/api/v1/work/windows/files", { method: "POST", headers: { Accept: "application/json" }, body });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error?.message || payload?.message || "文件发送失败。");
      setUploadedFiles(asUploadedWorkFiles(payload));
    } catch (issue) {
      setError(errorMessage(issue, "文件发送失败。"));
    } finally {
      setUploadBusy(false);
    }
  }

  const running = state === "running";
  const canStart = !loading && state === "stopped";
  const startLabel = state === "restart-required" ? "等待主机重启" : state === "not-installed" ? "需要先启用 Windows 沙盒" : state === "unavailable" ? "Windows 状态暂不可用" : "启动 Windows 电脑";
  const screen = status?.screen || fallbackScreen;
  const screenUrl = running ? `/api/v1/work/windows/screen?refresh=${screenRevision}` : "";
  const userCanInteract = running && controlMode === "user";
  const manualActionDisabled = !userCanInteract || actionBusy || uploadBusy;
  const browserControlLabel = !running ? "未连接" : controlMode === "agent" ? "AI 正在操作" : controlMode === "user" ? "你正在操作" : "已暂停";
  const browserControlHint = !running ? "启动后，AI 才能打开浏览器并执行任务。" : controlMode === "agent" ? "AI 正在操作浏览器。需要手动处理时，可以接管浏览器。" : controlMode === "user" ? "屏幕点击和输入会发送到这台 Windows 电脑。" : "任务已暂停；继续 AI 或接管浏览器后才会发送操作。";
  const activity = status?.activity && status.activity.phase !== "idle" ? status.activity : undefined;
  const activityState: BrowserActivityState | undefined = controlMode === "paused" && activity?.phase === "working" ? "paused" : activity?.phase === "working" ? "working" : activity?.phase === "completed" ? "completed" : activity?.phase === "failed" ? "failed" : undefined;

  const Root = embedded ? "section" : "main";
  return <Root className={`${styles.page}${embedded ? ` ${styles.embedded}` : ""}`} data-state={state} data-tools-open={toolsOpen ? "true" : "false"}>
    <div className={styles.shell}>
      <header className={styles.header}>
        <Link className={styles.backLink} href="/?work=1"><ArrowLeft size={16} />返回 Work</Link>
        <span className={styles.eyebrow}><Monitor size={15} />Windows 电脑</span>
      </header>

      <section className={styles.hero}>
        <div><p className={styles.kicker}>Work computer</p><h1>Windows 电脑</h1><p className={styles.intro}>在 Work 中启动一台临时 Windows 电脑，用它打开网页并完成简单操作。</p></div>
        <div className={styles.statusPanel} aria-live="polite">
          <div className={styles.statusHeading}><span className={styles.statusBadge} data-state={status?.state || "unknown"}>{loading ? "读取中" : status ? stateLabels[status.state] : "状态未知"}</span><span className={styles.provider}>windows-sandbox</span></div>
          <p>{status?.message || (loading ? "正在读取电脑状态…" : "暂时无法取得电脑状态。")}</p>
          <button className={styles.startButton} type="button" disabled={!canStart || starting} onClick={() => void startComputer()}>{starting || status?.state === "starting" ? <><LoaderCircle size={15} className={styles.spin} />正在启动…</> : running ? "Windows 电脑已运行" : startLabel}</button>
        </div>
      </section>

      {error && <p className={styles.error} role="alert">{error}</p>}

      {activity && activityState && <div className={styles.activitySlot}><WorkBrowserActivity title={activity.action} action={activity.detail} state={activityState} url={activity.url} screenshotUrl={running ? screenUrl : undefined} onOpenBrowser={() => screenRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" })} /></div>}

      <div className={styles.workspace}>
        <section className={styles.screenCard} aria-label="Windows 电脑屏幕">
          <div className={styles.browserToolbar}>
            <div className={styles.browserIdentity}><span className={styles.browserIcon}><Globe2 size={15} /></span><div><span className={styles.cardKicker}>BROWSER</span><h2>Work 浏览器</h2></div></div>
            <div className={styles.browserState} data-mode={controlMode}><span className={styles.stateDot} />{browserControlLabel}</div>
          </div>
          <div className={styles.browserActions}>
            <span className={styles.browserHint}>{browserControlHint}</span>
            {embedded && <button type="button" className={styles.toolsToggle} aria-label="网址、文件与键盘" aria-expanded={toolsOpen} onClick={() => setToolsOpen(open => !open)}><SlidersHorizontal size={14} />操作</button>}
            {running && <div className={styles.browserActionButtons}>
              {controlMode === "agent" && <button type="button" className={styles.pauseButton} disabled={controlBusy} onClick={() => void updateControl("paused")}><Pause size={14} />暂停</button>}
              {controlMode === "paused" && <button type="button" className={styles.pauseButton} disabled={controlBusy} onClick={() => void updateControl("agent")}><Play size={14} />继续 AI</button>}
              {controlMode === "user" && <button type="button" className={styles.pauseButton} disabled={controlBusy} onClick={() => void updateControl("agent")}><Play size={14} />交还 AI</button>}
              {controlMode !== "user" && <button type="button" className={styles.takeControlButton} disabled={controlBusy} onClick={() => void updateControl("user")}><UserRound size={14} />接管浏览器</button>}
            </div>}
          </div>
          {running ? <div className={styles.screenFrame} data-control-mode={controlMode}><Image ref={screenRef} className={styles.screenImage} src={screenUrl} alt="Windows 电脑屏幕" width={screen.width} height={screen.height} unoptimized onClick={clickScreen} onLoad={() => setScreenError("")} onError={() => setScreenError("暂时无法读取电脑画面，请稍后重试。")} /><div className={styles.screenHint}>{userCanInteract ? <><MousePointer2 size={14} />点击屏幕发送操作</> : <><Monitor size={14} />{controlMode === "agent" ? "AI 操作中，接管后可点击" : "已暂停，接管后可点击"}</>}</div></div> : <div className={styles.screenPlaceholder}><Monitor size={37} /><strong>{loading ? "正在连接 Windows 电脑" : "Windows 电脑尚未运行"}</strong><p>{status?.message || "启动后，这里会显示电脑画面。"}</p></div>}
          {screenError && running && <p className={styles.screenError} role="alert">{screenError}</p>}
        </section>

        <aside className={styles.controls} aria-label="Windows 电脑操作" hidden={embedded && !toolsOpen}>
          <div className={styles.cardHeader}><div><span className={styles.cardKicker}>CONTROLS</span><h2>操作</h2></div></div>
          <form className={styles.controlForm} onSubmit={(event) => void openUrl(event)}><label htmlFor="windows-url">打开网址</label><div className={styles.inputRow}><input id="windows-url" type="text" inputMode="url" autoComplete="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="www.google.com 或 https://example.com" disabled={manualActionDisabled} /><button type="submit" aria-label="打开网址" disabled={manualActionDisabled || !url.trim()}><ExternalLink size={15} />打开</button></div></form>
          <form className={styles.controlForm} onSubmit={(event) => void typeText(event)}><label htmlFor="windows-text">输入文字</label><div className={styles.inputRow}><input id="windows-text" value={text} onChange={(event) => setText(event.target.value)} placeholder="输入要发送到电脑的文字" disabled={manualActionDisabled} /><button type="submit" aria-label="通过剪贴板发送文字" disabled={manualActionDisabled || !text}><Send size={15} />通过剪贴板发送文字</button></div><p className={styles.fieldHint}>通过虚拟电脑剪贴板发送，不会写入本机剪贴板。</p></form>
          <div className={styles.fileControls}><div className={styles.fileHeading}><label htmlFor="windows-files">发送文件</label><span>最多 10 个；单个不超过 25 MiB，总计不超过 100 MiB</span></div><input ref={fileInputRef} id="windows-files" type="file" multiple aria-label="选择要发送的文件" disabled={manualActionDisabled} onChange={(event) => void uploadFiles(event)} /><button type="button" className={styles.fileButton} disabled={manualActionDisabled} onClick={() => fileInputRef.current?.click()}>{uploadBusy ? "正在发送…" : "选择文件"}</button>{uploadedFiles.length > 0 && <ul className={styles.uploadResults} aria-label="已发送文件">{uploadedFiles.map((file) => <li key={`${file.path}:${file.bytes}`}><strong>{file.name}</strong><code>{file.path}</code><span>{formatBytes(file.bytes)}</span></li>)}</ul>}</div>
          <div className={styles.keyControls}><div className={styles.keyHeading}><span>键盘</span><small>将快捷键发送到虚拟电脑</small></div><div className={styles.keyGrid}>{keyboardShortcuts.map((shortcut) => <button key={shortcut.key} type="button" aria-label={shortcut.ariaLabel} disabled={manualActionDisabled} onClick={() => void sendAction({ action: "key", key: shortcut.key })}>{shortcut.label}</button>)}</div></div>
          {!userCanInteract && <div className={styles.controlHint}><span>{browserControlHint}</span>{running && controlMode !== "user" && <button type="button" aria-label="立即接管浏览器" className={styles.inlineTakeControlButton} disabled={controlBusy} onClick={() => void updateControl("user")}>接管浏览器</button>}</div>}
          {credentials && <section className={styles.credentialsSlot} aria-label="安全凭据"><div className={styles.credentialsHeading}><span className={styles.cardKicker}>SECURE STORE</span><strong>安全凭据</strong></div>{credentials}</section>}
        </aside>
      </div>

      <section className={styles.persistence} aria-label="Windows 电脑数据说明"><strong>工作文件保留；关闭后软件与登录状态重置。</strong><span>当前电脑由 Work 临时提供，系统与浏览器登录状态不会长期保存。</span></section>
    </div>
  </Root>;
}

const activityStateLabels: Record<BrowserActivityState, string> = { working: "Working", paused: "Paused", completed: "Completed", failed: "Failed" };

/** Compact browser activity card for the Work conversation stream. It never invents a screenshot: the preview is shown only when a real URL is supplied. */
export function WorkBrowserActivity(props: WorkBrowserActivityProps) {
  return <article className={styles.activityCard} data-state={props.state} aria-label={`浏览器任务：${props.title}`}>
    <div className={styles.activityCardHeader}><span className={styles.activityIcon}><Globe2 size={17} /></span><div className={styles.activityTitle}><strong>Browser</strong><span>{props.action || props.title}</span></div><span className={styles.activityState}><span />{activityStateLabels[props.state]}</span></div>
    {props.url && <p className={styles.activityUrl} title={props.url}>{props.url}</p>}
    <div className={styles.activityPreview}>{props.screenshotUrl ? <Image src={props.screenshotUrl} alt="浏览器任务预览" width={540} height={300} unoptimized /> : <div className={styles.activityEmpty}><Globe2 size={25} /><span>{props.state === "completed" ? "本步操作已完成" : "等待浏览器画面"}</span></div>}</div>
    {props.onOpenBrowser && <button type="button" className={styles.openBrowserButton} onClick={props.onOpenBrowser}>{props.state === "completed" ? "Open preview" : "Open browser"}<ExternalLink size={14} /></button>}
  </article>;
}
