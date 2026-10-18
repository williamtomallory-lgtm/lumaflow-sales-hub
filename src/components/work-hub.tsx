"use client";

import Image from "next/image";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowRight, Check, ChevronRight, Clock3, FileText, FolderOpen, Layers3, Lightbulb, ListFilter, LoaderCircle, MessageCircle, Pencil, Plus, Search, Target, Trash2, X } from "lucide-react";
import { LUMA_AVATAR, LUMA_NAME } from "@/config/assistant-identity";
import { loadLocalChat } from "@/lib/client/chat-history";
import type { LocalChatSession, LocalChatSummary } from "@/lib/contracts/chat-history";
import type { WorkRun } from "@/lib/contracts/work-run";
import type { WorkSummaryItem } from "./work-summary-panel";
import { VirtualWindowsComputer, WorkBrowserActivity } from "./virtual-windows-computer";
import { WorkCredentialsPanel } from "./work-credentials-panel";
import styles from "./work-hub.module.css";

type Page = "chat" | "feed" | "ideas" | "goals" | "library";
type Note = { id: string; title: string; detail: string; done: boolean; createdAt: string };
type WindowsState = "not-installed" | "restart-required" | "stopped" | "starting" | "running" | "unavailable";
type BrowserActivityPhase = "idle" | "working" | "completed" | "failed";
type BrowserControlMode = "agent" | "user" | "paused";
type BrowserActivity = { phase: BrowserActivityPhase; action: string; detail: string; url?: string; updatedAt?: string; runId?: string; chatId?: string };
type WindowsSnapshot = { state: WindowsState; activity?: BrowserActivity; control?: { mode: BrowserControlMode }; browser?: { tabId: string; url: string; title?: string } };
export type HubKnowledgeDocument = { id: string; title: string; summary?: string; category?: string; updatedAt?: string; format?: string; selectable?: boolean };
export type WorkHubChildren = ReactNode | ((browserActivity: ReactNode) => ReactNode);
export type WorkHubProps = {
  children: WorkHubChildren;
  enabled?: boolean;
  /** The surrounding composer experience controls which Work navigation is shown. */
  experience?: "chat" | "work";
  /** The existing assistant summary panel, mounted in one place by the hub. */
  assistantPanel?: ReactNode;
  /** Preferred form: the hub supplies the correct close behavior for each host. */
  renderAssistantPanel?: (onClose: () => void) => ReactNode;
  /** Persisted assistant panel preference owned by AgentWorkspace when supplied. */
  assistantOpen?: boolean;
  onAssistantOpenChange?: (open: boolean) => void;
  /** Shows that the current agent action is waiting for the user's approval. */
  needsApproval?: boolean;
  history: readonly LocalChatSummary[];
  selectedChatId?: string;
  busy?: boolean;
  avatarUrl?: string;
  onEditAvatar?: () => void;
  onOpenChat: (id: string) => void;
  /** Prepare a task in Chat; the user still sends it through the existing composer. */
  onStartTask: (text: string) => void;
  onNewChat?: () => void;
  outputs?: readonly WorkSummaryItem[];
  run?: WorkRun;
  knowledgeDocuments?: readonly HubKnowledgeDocument[];
  onOpenKnowledge?: () => void;
};

const navigation = [
  { id: "chat", label: "Chat", description: "对话", icon: MessageCircle },
  { id: "search", label: "Search", description: "搜索", icon: Search },
  { id: "feed", label: "Feed", description: "动态", icon: Layers3 },
  { id: "ideas", label: "Ideas", description: "灵感", icon: Lightbulb },
  { id: "goals", label: "Goals", description: "目标", icon: Target },
  { id: "library", label: "Library", description: "资料库", icon: FolderOpen },
] as const;

const notebookKey = "lumaflow.work.notebook.v1";
const notebookEvent = "lumaflow-work-notebook-changed";
const emptyNotebook = { ideas: [] as Note[], goals: [] as Note[] };
function subscribeNotebook(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(notebookEvent, listener);
  return () => { window.removeEventListener("storage", listener); window.removeEventListener(notebookEvent, listener); };
}
function notebookSnapshot() { try { return window.localStorage.getItem(notebookKey) || ""; } catch { return ""; } }
function parseNotebook(raw: string) {
  try {
    const parsed = JSON.parse(raw);
    const read = (items: unknown): Note[] => Array.isArray(items) ? items.filter((item): item is Note => Boolean(item) && typeof item.id === "string" && typeof item.title === "string" && item.title.length <= 160 && typeof item.detail === "string" && item.detail.length <= 1600 && typeof item.done === "boolean" && typeof item.createdAt === "string").slice(0, 100) : [];
    return { ideas: read(parsed.ideas), goals: read(parsed.goals) };
  } catch { return emptyNotebook; }
}
function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
function snippet(value?: string, query = "") {
  const text = (value || "").replace(/\s+/g, " ").trim();
  const match = query ? text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase()) : 0;
  const start = Math.max(0, match - 30);
  return `${start ? "…" : ""}${text.slice(start, start + 150)}${text.length > start + 150 ? "…" : ""}`;
}
function openableUrl(value?: string) {
  if (!value) return undefined;
  if (/^https?:\/\//i.test(value) || /^\/api\/v1\//.test(value)) return value;
  return undefined;
}

function readWindowsSnapshot(payload: unknown): WindowsSnapshot | undefined {
  if (!payload || typeof payload !== "object" || !("data" in payload) || !payload.data || typeof payload.data !== "object") return undefined;
  const data = payload.data as Record<string, unknown>;
  const state = data.state;
  if (state !== "not-installed" && state !== "restart-required" && state !== "stopped" && state !== "starting" && state !== "running" && state !== "unavailable") return undefined;
  const rawActivity = data.activity;
  const activity = rawActivity && typeof rawActivity === "object" && (rawActivity as Record<string, unknown>).phase && typeof (rawActivity as Record<string, unknown>).action === "string" && typeof (rawActivity as Record<string, unknown>).detail === "string"
    ? { phase: (rawActivity as Record<string, unknown>).phase as BrowserActivityPhase, action: (rawActivity as Record<string, unknown>).action as string, detail: (rawActivity as Record<string, unknown>).detail as string, ...(typeof (rawActivity as Record<string, unknown>).url === "string" ? { url: (rawActivity as Record<string, unknown>).url as string } : {}), ...(typeof (rawActivity as Record<string, unknown>).updatedAt === "string" ? { updatedAt: (rawActivity as Record<string, unknown>).updatedAt as string } : {}), ...(typeof (rawActivity as Record<string, unknown>).runId === "string" ? { runId: (rawActivity as Record<string, unknown>).runId as string } : {}), ...(typeof (rawActivity as Record<string, unknown>).chatId === "string" ? { chatId: (rawActivity as Record<string, unknown>).chatId as string } : {}) }
    : undefined;
  if (activity && !["idle", "working", "completed", "failed"].includes(activity.phase)) return undefined;
  const rawControl = data.control;
  const control = rawControl && typeof rawControl === "object" && ["agent", "user", "paused"].includes(String((rawControl as Record<string, unknown>).mode))
    ? { mode: (rawControl as Record<string, unknown>).mode as "agent" | "user" | "paused" }
    : undefined;
  const rawBrowser = data.browser;
  const browser = rawBrowser && typeof rawBrowser === "object" && typeof (rawBrowser as Record<string, unknown>).tabId === "string" && typeof (rawBrowser as Record<string, unknown>).url === "string"
    ? { tabId: (rawBrowser as Record<string, unknown>).tabId as string, url: (rawBrowser as Record<string, unknown>).url as string, ...(typeof (rawBrowser as Record<string, unknown>).title === "string" ? { title: (rawBrowser as Record<string, unknown>).title as string } : {}) }
    : undefined;
  return { state, ...(activity ? { activity } : {}), ...(control ? { control } : {}), ...(browser ? { browser } : {}) };
}

function browserActivityState(activity: BrowserActivity, controlMode?: BrowserControlMode) {
  if (activity.phase === "working" && controlMode === "paused") return "paused" as const;
  if (activity.phase === "working") return "working" as const;
  if (activity.phase === "completed") return "completed" as const;
  if (activity.phase === "failed") return "failed" as const;
  return undefined;
}

function isBrowserRelatedText(value: string) {
  return /browser|网页|浏览器|登录|login|接管|take.?control|验证码|captcha/i.test(value);
}

function isBrowserHandoffText(value: string) {
  return /接管|手动登录|手动操作|manual(?:ly)?\s+(?:login|sign.?in|操作)|验证码|captcha|verification\s+code|take.?control/i.test(value);
}

/** Work navigation does not unmount Chat: a running tool stream survives page changes. */
export function WorkHub(props: WorkHubProps) {
  const experience = props.experience || "work";
  const isChatExperience = experience === "chat";
  const [page, setPage] = useState<Page>("chat");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activityQuery, setActivityQuery] = useState("");
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryFilter, setLibraryFilter] = useState<"all" | "files" | "knowledge">("all");
  const [librarySessions, setLibrarySessions] = useState<Record<string, LocalChatSession>>({});
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState("");
  const [libraryLimit, setLibraryLimit] = useState(20);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteDetail, setNoteDetail] = useState("");
  const [storageError, setStorageError] = useState("");
  const [browserOpen, setBrowserOpen] = useState(false);
  const [assistantFloatingOpen, setAssistantFloatingOpen] = useState(false);
  const [windowsSnapshot, setWindowsSnapshot] = useState<WindowsSnapshot | null>(null);
  const [windowsSnapshotRunId, setWindowsSnapshotRunId] = useState("");
  const [browserScreenRevision, setBrowserScreenRevision] = useState(0);
  const notebookRaw = useSyncExternalStore(subscribeNotebook, notebookSnapshot, () => "");
  const notebook = useMemo(() => parseNotebook(notebookRaw), [notebookRaw]);
  const dialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const contentHeading = useRef<HTMLHeadingElement>(null);
  const libraryCache = useRef(librarySessions);
  const searchId = useId();
  const history = useMemo(() => props.history.filter(item => item.experience === experience && !item.hasImage && !item.archived).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [experience, props.history]);
  const searchResults = history.filter(item => `${item.title}\n${item.searchableText || ""}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const libraryRevision = history.slice(0, libraryLimit).map(item => `${item.id}:${item.updatedAt}`).join("|");
  const activeRunId = !isChatExperience ? props.run?.id || "" : "";
  const currentWorkTask = Boolean(activeRunId && (props.busy || props.run?.state === "running" || props.run?.state === "needs-input"));
  const virtualComputerRequested = Boolean(props.run?.receipts?.some(receipt => receipt.tool === "virtualWindows"));
  const shouldPollWindows = props.enabled !== false && !isChatExperience && currentWorkTask && virtualComputerRequested;

  useEffect(() => {
    if (!isChatExperience || page === "chat") return;
    const timer = window.setTimeout(() => setPage("chat"), 0);
    return () => window.clearTimeout(timer);
  }, [isChatExperience, page]);

  useEffect(() => {
    // A Windows activity file is shared by the local runtime. Never let a
    // previous Work run's snapshot survive a new run or a Chat transition.
    const timer = window.setTimeout(() => {
      setWindowsSnapshot(null);
      setWindowsSnapshotRunId("");
      setBrowserScreenRevision(0);
      setBrowserOpen(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeRunId]);

  const refreshWindows = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/v1/work/windows", { cache: "no-store", headers: { Accept: "application/json" }, signal });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error("Windows 状态暂不可用");
      const next = readWindowsSnapshot(payload);
      if (!next || signal?.aborted) return;
      setWindowsSnapshot(next);
      setWindowsSnapshotRunId(activeRunId);
      if (next.state === "running") setBrowserScreenRevision(current => current + 1);
    } catch {
      // Browser status is an enhancement to Work. A disconnected host must not
      // replace or interrupt the existing conversation UI.
      if (!signal?.aborted) {
        setWindowsSnapshot(null);
        setWindowsSnapshotRunId("");
      }
    }
  }, [activeRunId]);

  useEffect(() => { libraryCache.current = librarySessions; }, [librarySessions]);

  useEffect(() => {
    if (!shouldPollWindows) {
      const timer = window.setTimeout(() => {
        setWindowsSnapshot(null);
        setWindowsSnapshotRunId("");
        setBrowserScreenRevision(0);
        setBrowserOpen(false);
      }, 0);
      return () => window.clearTimeout(timer);
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => void refreshWindows(controller.signal), 0);
    const interval = window.setInterval(() => void refreshWindows(), 2_000);
    return () => { window.clearTimeout(timer); window.clearInterval(interval); controller.abort(); };
  }, [refreshWindows, shouldPollWindows]);

  useEffect(() => {
    if (props.enabled === false || !searchOpen || !dialog.current) return;
    const element = dialog.current;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (typeof element.showModal === "function") element.showModal();
    else element.setAttribute("open", "");
    searchInput.current?.focus();
    return () => { element.close?.(); previousFocus.current?.focus(); };
  }, [searchOpen, props.enabled]);

  useEffect(() => {
    if (props.enabled === false || page !== "library") return;
    let cancelled = false;
    const toLoad = history.slice(0, libraryLimit).filter(item => libraryCache.current[item.id]?.updatedAt !== item.updatedAt);
    if (!toLoad.length) return;
    // Limit concurrent reads: saved conversations can contain large tool outputs.
    const timer = window.setTimeout(async () => {
      setLibraryLoading(true); setLibraryError("");
      const loaded: Record<string, LocalChatSession> = {};
      let failed = 0;
      for (let offset = 0; offset < toLoad.length && !cancelled; offset += 4) {
        const batch = await Promise.allSettled(toLoad.slice(offset, offset + 4).map(item => loadLocalChat(item.id)));
        for (const result of batch) {
          if (result.status === "fulfilled" && result.value) loaded[result.value.id] = result.value;
          else failed++;
        }
      }
      if (!cancelled) {
        setLibrarySessions(current => ({ ...current, ...loaded }));
        setLibraryLoading(false);
        if (failed) setLibraryError(`${failed} 条已保存对话暂时无法读取。可以回到 Chat 重试。`);
      }
    }, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  // libraryRevision contains every selected record's id and update time.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, libraryRevision, libraryLimit, props.enabled]);

  function navigate(next: Page) { setPage(next); setNoteTitle(""); setNoteDetail(""); if (next !== "chat") window.setTimeout(() => contentHeading.current?.focus(), 0); }
  function openChat(id: string) { navigate("chat"); props.onOpenChat(id); setSearchOpen(false); }
  function prepareTask(text: string) { navigate("chat"); props.onStartTask(text); }
  function saveNotes(next: typeof notebook) {
    try { window.localStorage.setItem(notebookKey, JSON.stringify(next)); window.dispatchEvent(new Event(notebookEvent)); setStorageError(""); return true; }
    catch { setStorageError("当前浏览器无法保存。请保留输入内容，检查浏览器存储空间或隐私设置后重试。"); return false; }
  }
  function addNote(kind: "ideas" | "goals") {
    const title = noteTitle.trim();
    if (!title) return;
    if (notebook[kind].length >= 100) { setStorageError("已保存 100 项，请先整理不再需要的记录。"); return; }
    const note: Note = { id: crypto.randomUUID(), title, detail: noteDetail.trim(), done: false, createdAt: new Date().toISOString() };
    if (saveNotes({ ...notebook, [kind]: [note, ...notebook[kind]] })) { setNoteTitle(""); setNoteDetail(""); }
  }

  const fileItems = history.slice(0, libraryLimit).flatMap(summary => {
    const session = librarySessions[summary.id];
    if (!session) return [];
    const seen = new Set<string>();
    return session.turns.flatMap(turn => {
      const versions = turn.versions?.length ? turn.versions : [turn];
      return versions.flatMap(version => version.workRun?.receipts.flatMap(receipt => receipt.state === "succeeded" ? (receipt.facts || []).flatMap(fact => {
        if (fact.kind !== "file-write" || !fact.path?.trim()) return [];
        const path = fact.path.trim(), normalized = path.replaceAll("\\", "/").toLowerCase();
        if (seen.has(normalized)) return [];
        seen.add(normalized);
        return [{ id: `${session.id}:${normalized}`, name: path.split(/[\\/]/).at(-1) || path, path, sessionId: session.id, title: session.title, updatedAt: version.createdAt }];
      }) : []) || []);
    });
  });
  const knownFilePaths = new Set(fileItems.map(item => item.path.replaceAll("\\", "/").toLowerCase()));
  const currentOutputs = (props.outputs || []).filter(item => !knownFilePaths.has(item.name.replaceAll("\\", "/").toLowerCase()));
  const fileMatches = (value: string) => value.toLocaleLowerCase().includes(libraryQuery.trim().toLocaleLowerCase());
  const currentFiles = currentOutputs.filter(item => fileMatches(item.name));
  const savedFiles = fileItems.filter(item => fileMatches(`${item.name} ${item.path} ${item.title}`));
  const knowledge = (props.knowledgeDocuments || []).filter(item => fileMatches(`${item.title} ${item.summary || ""} ${item.category || ""}`));
  const activity = history.filter(item => `${item.title} ${item.searchableText || ""}`.toLocaleLowerCase().includes(activityQuery.trim().toLocaleLowerCase()));
  const notesKind = page === "goals" ? "goals" : "ideas";
  const notes = notebook[notesKind];
  const currentWindowsSnapshot = windowsSnapshotRunId === activeRunId ? windowsSnapshot : null;
  const liveBrowserActivity = currentWindowsSnapshot?.activity;
  const browserActivityBelongsToRun = Boolean(liveBrowserActivity && (!liveBrowserActivity.runId || liveBrowserActivity.runId === props.run?.id) && (!liveBrowserActivity.chatId || liveBrowserActivity.chatId === props.run?.chatId));
  const browserActionText = liveBrowserActivity ? `${liveBrowserActivity.action} ${liveBrowserActivity.detail}` : "";
  const isBrowserActivity = Boolean(liveBrowserActivity && browserActivityBelongsToRun && liveBrowserActivity.phase !== "idle" && isBrowserRelatedText(browserActionText));
  const liveBrowserState = liveBrowserActivity ? browserActivityState(liveBrowserActivity, currentWindowsSnapshot?.control?.mode) : undefined;
  const browserQuestionPending = Boolean(props.run?.state === "needs-input" && props.run.pendingQuestions?.some(isBrowserHandoffText));
  const browserReceipt = (props.run?.receipts || []).slice(-8).some(receipt => isBrowserRelatedText(`${receipt.tool} ${receipt.action} ${receipt.summary}`) && (props.run?.state !== "needs-input" || receipt.state === "running" || browserQuestionPending && receipt.state === "succeeded"));
  const browserRunContext = Boolean(props.run && currentWorkTask && (browserQuestionPending || browserReceipt));
  const waitingForBrowserUser = Boolean(currentWorkTask && browserRunContext && (currentWindowsSnapshot?.control?.mode === "user" || currentWindowsSnapshot?.control?.mode === "paused"));
  const explicitBrowserHandoff = Boolean(browserActivityBelongsToRun && browserRunContext && browserQuestionPending && browserReceipt && currentWindowsSnapshot?.state === "running" && currentWindowsSnapshot.browser);
  const currentTaskNeedsBrowser = Boolean(browserActivityBelongsToRun && ((props.needsApproval && browserRunContext) || waitingForBrowserUser || explicitBrowserHandoff));
  useEffect(() => {
    if (!isChatExperience && currentTaskNeedsBrowser) return;
    const timer = window.setTimeout(() => setBrowserOpen(false), 0);
    return () => window.clearTimeout(timer);
  }, [currentTaskNeedsBrowser, isChatExperience]);
  const browserDisplayState = explicitBrowserHandoff ? "paused" as const : liveBrowserState;
  const showBrowserActivity = !isChatExperience && currentTaskNeedsBrowser && currentWindowsSnapshot?.state === "running" && Boolean(currentWindowsSnapshot.browser) && isBrowserActivity && Boolean(browserDisplayState)
    && (Boolean(props.needsApproval) || explicitBrowserHandoff || liveBrowserActivity?.phase === "working");
  const browserScreenUrl = showBrowserActivity ? `/api/v1/work/windows/screen?refresh=${browserScreenRevision}` : undefined;
  const browserActivityCard = showBrowserActivity && liveBrowserActivity && browserDisplayState
    ? <div className={styles.browserActivityDock}><WorkBrowserActivity title={liveBrowserActivity.action} action={explicitBrowserHandoff ? "等待你接管浏览器完成当前操作" : liveBrowserActivity.detail} state={browserDisplayState} url={liveBrowserActivity.url} screenshotUrl={browserScreenUrl} onOpenBrowser={openBrowserPane} /></div>
    : null;
  const renderedChildren = typeof props.children === "function" ? props.children(browserActivityCard) : props.children;

  function openBrowserPane() {
    setPage("chat");
    setAssistantFloatingOpen(false);
    setBrowserOpen(true);
  }

  function openAssistantFromAvatar() {
    if (!props.assistantPanel && !props.renderAssistantPanel) { props.onEditAvatar?.(); return; }
    setAssistantFloatingOpen(true);
  }

  function closeBrowserPane() {
    setAssistantFloatingOpen(false);
    setBrowserOpen(false);
  }

  function closeAssistantFloating() {
    setAssistantFloatingOpen(false);
  }

  if (props.enabled === false) return <>{typeof props.children === "function" ? props.children(null) : props.children}</>;

  const hasAssistantPanel = Boolean(props.assistantPanel || props.renderAssistantPanel);
  const showAssistantFloating = hasAssistantPanel && !isChatExperience && assistantFloatingOpen;
  const assistantVisible = showAssistantFloating;
  const renderAssistant = (onClose: () => void) => props.renderAssistantPanel ? props.renderAssistantPanel(onClose) : props.assistantPanel;
  const computerStatus = shouldPollWindows && windowsSnapshotRunId === activeRunId
    ? windowsSnapshot?.state === "running"
      ? windowsSnapshot.control?.mode === "user" ? "虚拟电脑已开启，当前由你接管。" : "虚拟电脑已开启，AI 正在使用它完成当前任务。"
      : windowsSnapshot?.state === "starting" ? "正在开启当前任务所需的虚拟电脑…" : undefined
    : undefined;

  return <div className={styles.hub} data-testid="work-hub" data-experience={experience} data-browser-open={browserOpen ? "true" : "false"}>
    {!isChatExperience && <nav className={styles.rail} aria-label="Work 导航">
      <div className={styles.railIdentity}>{hasAssistantPanel ? <button type="button" className={styles.avatarButton} title="打开助手面板" aria-label="打开助手面板" aria-expanded={assistantVisible} onClick={openAssistantFromAvatar}><Image src={props.avatarUrl || LUMA_AVATAR} alt={LUMA_NAME} width={48} height={48} unoptimized /></button> : page !== "chat" ? <button type="button" className={styles.avatarButton} title="更换 Luma 头像" aria-label="更换 Luma 头像" onClick={() => { navigate("chat"); props.onEditAvatar?.(); }}><Image src={props.avatarUrl || LUMA_AVATAR} alt={LUMA_NAME} width={48} height={48} unoptimized /><Pencil size={10} /></button> : <span className={styles.workMark}>W<span>Work</span></span>}{props.needsApproval && <span className={styles.approvalState} role="status" aria-label="等待授权">等待授权</span>}</div>
      <div className={styles.navItems}>{navigation.map(({ id, label, description, icon: Icon }) => <button key={id} type="button" className={styles.navItem} title={`${label} · ${description}`} aria-label={`${label} ${description}`} aria-current={id !== "search" && page === id ? "page" : undefined} aria-haspopup={id === "search" ? "dialog" : undefined} onClick={() => id === "search" ? setSearchOpen(true) : navigate(id)}><Icon size={21} strokeWidth={1.7} /><span>{label}</span></button>)}</div>
      <span className={styles.railFooter}>Luma</span>
    </nav>}

    <div className={styles.chatColumn} hidden={page !== "chat"} aria-hidden={page !== "chat"}>
      {computerStatus && <p className={styles.computerStatus} role="status" aria-live="polite" data-testid="virtual-computer-status">{computerStatus}</p>}
      <div className={styles.chat} data-testid="work-hub-chat">{renderedChildren}</div>
      {typeof props.children !== "function" && browserActivityCard}
    </div>
    {page !== "chat" && <section className={styles.page} aria-label={`${page} 工作页面`}>
      <div className={styles.pageInner}>
        <header className={styles.pageHeader}><div><h1 ref={contentHeading} tabIndex={-1}>{navigation.find(item => item.id === page)?.label}</h1><p>{{ feed: "工作动态，回到每一次实际进展。", ideas: "记下想法，交给 Luma 一起推进。", goals: "把想做的事变成可以跟进的目标。", library: "找回真实成果与已导入的知识文件。" }[page]}</p></div>{page === "library" && props.onOpenKnowledge && <button type="button" className={styles.primary} onClick={props.onOpenKnowledge}><Plus size={16} />导入文件</button>}</header>

        {page === "feed" && <>
          <div className={styles.filterBox}><ListFilter size={17} /><input aria-label="筛选工作动态" placeholder="按任务或内容筛选动态" value={activityQuery} onChange={event => setActivityQuery(event.target.value)} /></div>
          {props.run && <section className={styles.liveActivity}><div className={styles.sectionHeading}><h2>{props.busy ? "正在进行" : "本次任务"}</h2><span>{props.busy ? "执行中" : props.run.outcome?.verdict === "checked" ? "结果已核验" : "查看执行记录"}</span></div><button type="button" className={styles.currentTask} onClick={() => navigate("chat")}><span>{props.run.goal}</span><ArrowRight size={16} /></button>{[...props.run.receipts].reverse().slice(0, 8).map(receipt => <article key={receipt.id} className={styles.activityRow}><span className={styles.itemIcon}>{receipt.state === "succeeded" ? <Check size={17} /> : receipt.state === "running" && props.busy ? <LoaderCircle size={17} /> : <Clock3 size={17} />}</span><div><h3>{receipt.action}</h3><p>{receipt.summary}</p><small>{receipt.state === "succeeded" ? "操作已返回" : receipt.state === "failed" ? "操作失败" : props.busy ? "执行中" : "待核验"}</small></div></article>)}</section>}
          <div className={styles.sectionHeading}><h2>最近对话</h2><span>{activity.length} 项</span></div>
          {activity.length ? activity.map(item => <button type="button" className={styles.historyRow} key={item.id} disabled={props.busy} onClick={() => openChat(item.id)}><span className={styles.itemIcon}><MessageCircle size={19} /></span><span><strong>{item.title}</strong><p>{snippet(item.searchableText, activityQuery)}</p><small>{dateLabel(item.updatedAt)} · {item.turnCount} 轮对话</small></span><ChevronRight size={16} /></button>) : <Empty icon={<Layers3 size={25} />} title={activityQuery ? "没有找到相关动态" : "还没有工作动态"} text="完成一次 Work 对话后，可以在这里回看。" />}
        </>}

        {(page === "ideas" || page === "goals") && <>
          <form className={styles.noteComposer} onSubmit={event => { event.preventDefault(); addNote(notesKind); }}><label htmlFor={`${searchId}-note-title`}>{page === "goals" ? "添加目标" : "记下新想法"}</label><input id={`${searchId}-note-title`} value={noteTitle} maxLength={160} placeholder={page === "goals" ? "你想完成什么？" : "有什么值得一试？"} onChange={event => setNoteTitle(event.target.value)} /><textarea aria-label={page === "goals" ? "目标说明" : "灵感说明"} value={noteDetail} maxLength={1600} placeholder="补充背景、条件或下一步（可选）" onChange={event => setNoteDetail(event.target.value)} rows={2} /><div><small>保存在此浏览器</small><button className={styles.primary} type="submit" disabled={!noteTitle.trim()}><Plus size={15} />{page === "goals" ? "添加目标" : "保存灵感"}</button></div></form>
          {storageError && <p className={styles.error} role="alert">{storageError}</p>}
          {page === "ideas" && !!props.run?.pendingQuestions?.length && <section className={styles.suggestions}><h2>当前任务还可以补充</h2>{props.run.pendingQuestions.map((question, index) => <button type="button" key={index} disabled={props.busy} onClick={() => prepareTask(`关于当前任务，需要补充：${question}`)}><Lightbulb size={19} /><span>{question}</span><ArrowRight size={15} /></button>)}</section>}
          <div className={styles.sectionHeading}><h2>{page === "goals" ? "Tracking · 正在跟进" : "我的灵感"}</h2><span>{notes.filter(note => !note.done).length} 项</span></div>
          {notes.length ? notes.map(note => <article className={styles.noteRow} key={note.id} data-done={note.done}>{page === "goals" ? <label className={styles.goalCheck}><input type="checkbox" aria-label={`完成目标：${note.title}`} checked={note.done} onChange={event => saveNotes({ ...notebook, goals: notebook.goals.map(item => item.id === note.id ? { ...item, done: event.target.checked } : item) })} /><span /></label> : <span className={styles.noteIcon}><Lightbulb size={21} /></span>}<div><h3>{note.title}</h3>{note.detail && <p>{note.detail}</p>}<small>{note.done ? "已手动标记完成 · " : ""}{dateLabel(note.createdAt)}</small><button className={styles.textButton} type="button" disabled={props.busy} onClick={() => prepareTask(`${page === "goals" ? "请协助推进这个目标" : "请把这个想法整理为可执行的计划"}：${note.title}${note.detail ? `\n${note.detail}` : ""}`)}>交给 Luma<ArrowRight size={14} /></button></div><button className={styles.deleteButton} type="button" aria-label={`删除${page === "goals" ? "目标" : "灵感"}：${note.title}`} onClick={() => saveNotes({ ...notebook, [notesKind]: notes.filter(item => item.id !== note.id) })}><Trash2 size={15} /></button></article>) : <Empty icon={page === "goals" ? <Target size={25} /> : <Lightbulb size={25} />} title={page === "goals" ? "从一个小目标开始" : "留住下一个好想法"} text={page === "goals" ? "目标由你添加，进展可以交给 Luma 协助。" : "添加灵感后，可以带着背景回到 Work 开始。"} />}
        </>}

        {page === "library" && <>
          <div className={styles.libraryTools}><div className={styles.filterBox}><Search size={17} /><input aria-label="搜索资料库" value={libraryQuery} placeholder="搜索文件名、来源或知识资料" onChange={event => setLibraryQuery(event.target.value)} /></div><div className={styles.libraryFilters} role="group" aria-label="资料类型">{([{ id: "all", name: "全部" }, { id: "files", name: "成果文件" }, { id: "knowledge", name: "知识库" }] as const).map(filter => <button type="button" key={filter.id} aria-pressed={libraryFilter === filter.id} onClick={() => setLibraryFilter(filter.id)}>{filter.name}</button>)}</div></div>
          {libraryError && <p className={styles.error} role="alert">{libraryError}</p>}
          {libraryLoading && <p className={styles.loading} role="status"><LoaderCircle size={16} />正在读取已保存的成果…</p>}
          {libraryFilter !== "knowledge" && <><div className={styles.sectionHeading}><h2>成果文件</h2><span>{savedFiles.length + currentFiles.length} 项</span></div><div className={styles.fileGrid}>{currentFiles.map(item => <article key={item.id} className={styles.fileCard}><span className={styles.filePreview}><FileText size={38} /></span><h3>{item.name.split(/[\\/]/).at(-1)}</h3><p title={item.name}>{item.name}</p><small>本次任务成果</small>{item.onOpen ? <button type="button" className={styles.textButton} onClick={item.onOpen}>打开成果<ArrowRight size={13} /></button> : openableUrl(item.url) ? <a className={styles.textButton} href={openableUrl(item.url)} target="_blank" rel="noopener noreferrer">打开成果<ArrowRight size={13} /></a> : <button type="button" className={styles.textButton} disabled={props.busy} onClick={() => prepareTask(`请读取并打开这个已生成文件，先确认文件仍然存在：\n${item.name}`)}>让 Luma 打开<ArrowRight size={13} /></button>}</article>)}{savedFiles.map(item => <article key={item.id} className={styles.fileCard}><span className={styles.filePreview}><FileText size={38} /></span><h3>{item.name}</h3><p title={item.path}>{item.path}</p><small>曾生成 · {dateLabel(item.updatedAt)}</small><button type="button" className={styles.textButton} disabled={props.busy} onClick={() => prepareTask(`请读取并打开这个此前生成的文件，先确认文件仍然存在：\n${item.path}`)}>让 Luma 打开<ArrowRight size={13} /></button><button type="button" className={styles.sourceButton} disabled={props.busy} title={item.title} onClick={() => openChat(item.sessionId)}>来源对话<ChevronRight size={12} /></button></article>)}</div>{!savedFiles.length && !currentFiles.length && !libraryLoading && <Empty icon={<FileText size={25} />} title="还没有找到成果文件" text="任务实际写入的文件会出现在这里。历史记录不代表文件目前仍存在，打开时会再次确认。" />}{history.length > libraryLimit && <button type="button" className={styles.moreButton} disabled={libraryLoading} onClick={() => setLibraryLimit(current => current + 20)}>读取更早的对话成果（{history.length - libraryLimit} 条）</button>}</>}
          {libraryFilter !== "files" && <><div className={styles.sectionHeading}><h2>知识库文件</h2><span>{knowledge.length} 项</span></div><div className={styles.fileGrid}>{knowledge.map(item => <a key={item.id} className={styles.fileCard} href={`/api/v1/knowledge/${encodeURIComponent(item.id)}/download`} target="_blank" rel="noopener noreferrer"><span className={styles.filePreview}><FolderOpen size={38} /></span><h3>{item.title}</h3><p>{item.summary || item.category || "已导入的知识文件"}</p><small>{item.format ? `${item.format.toUpperCase()} · ` : ""}{dateLabel(item.updatedAt || "")}</small><span className={styles.textButton}>打开原文件<ArrowRight size={13} /></span></a>)}</div>{!knowledge.length && <Empty icon={<FolderOpen size={25} />} title={libraryQuery ? "没有找到相关知识文件" : "尚未导入知识文件"} text="导入你自己的资料后，可以在这里查看原文件。" />}</>}
        </>}
      </div>
    </section>}

    {showAssistantFloating && <aside className={styles.assistantFloating} aria-label="助手信息浮层"><div className={styles.assistantFloatingHeader}><strong>Work 助手</strong><button type="button" aria-label="关闭助手面板" onClick={closeAssistantFloating}><X size={17} /></button></div><div className={styles.assistantFloatingBody}>{renderAssistant(closeAssistantFloating)}</div></aside>}

    {browserOpen && !isChatExperience && currentTaskNeedsBrowser && browserActivityBelongsToRun && currentWindowsSnapshot?.state === "running" && Boolean(currentWindowsSnapshot.browser) && <aside className={styles.browserPane} aria-label="Windows 浏览器面板">
      <header className={styles.browserPaneHeader}><div><strong>Work 浏览器</strong><span>{currentWindowsSnapshot?.state === "running" ? "独立 Windows 电脑" : "等待 Windows 电脑"}</span></div><button type="button" aria-label="关闭 Windows 浏览器面板" onClick={closeBrowserPane}><X size={18} /></button></header>
      <div className={styles.browserPaneBody}><VirtualWindowsComputer embedded credentials={<WorkCredentialsPanel defaultWebsite={liveBrowserActivity?.url} />} /></div>
    </aside>}

    {searchOpen && <dialog className={styles.searchDialog} ref={dialog} aria-labelledby={`${searchId}-heading`} onCancel={event => { event.preventDefault(); setSearchOpen(false); }} onClose={() => setSearchOpen(false)} onClick={event => { if (event.target === event.currentTarget) { const box = event.currentTarget.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) setSearchOpen(false); } }} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); setSearchOpen(false); } else if (event.key === "Tab") { const elements = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input, a[href]')); const first = elements[0], last = elements.at(-1); if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); } } }}>
      <div className={styles.searchHeader}><Search size={22} /><h2 id={`${searchId}-heading`} className={styles.srOnly}>搜索 Work 对话</h2><input ref={searchInput} aria-label="搜索 Work 对话" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search · 搜索对话和内容" /><button type="button" aria-label="关闭搜索" onClick={() => setSearchOpen(false)}><X size={19} /></button></div><div className={styles.searchResults}><p className={styles.searchCaption}>{query.trim() ? `${searchResults.length} 个结果` : "Recents · 最近对话"}</p>{searchResults.length ? searchResults.map(item => <button key={item.id} type="button" className={styles.searchResult} disabled={props.busy} onClick={() => openChat(item.id)}><span className={styles.itemIcon}><MessageCircle size={19} /></span><span><strong>{item.title}</strong><small>{snippet(item.searchableText, query.trim()) || `${item.turnCount} 轮已保存对话`}</small></span><time>{dateLabel(item.updatedAt)}</time></button>) : <Empty icon={<Search size={23} />} title={query.trim() ? "没有找到相关对话" : "还没有已保存的 Work 对话"} text="可以搜索对话标题、问题和回答中的文字。" />}{props.busy && <p className={styles.searchCaption}>当前任务仍在运行，完成后可以切换历史对话。</p>}</div>
    </dialog>}
  </div>;
}

function Empty({ icon, title, text }: { icon: ReactNode; title: string; text: string }) { return <div className={styles.empty}>{icon}<strong>{title}</strong><p>{text}</p></div>; }
