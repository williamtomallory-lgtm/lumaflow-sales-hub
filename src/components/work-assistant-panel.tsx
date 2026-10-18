"use client";

import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";
import { Check, CheckCheck, ChevronRight, CircleAlert, Clock3, FileText, Link, ListTodo, List, LoaderCircle, MessageSquare, Pencil, Plus, RefreshCw, ShieldCheck, Upload, Users, X, Zap } from "lucide-react";
import { LUMA_AVATAR } from "@/config/assistant-identity";
import type { CowAgentProfile } from "@/lib/contracts/cowagent-agent";
import type { AgentProgress } from "@/lib/contracts/agent-progress";
import type { WorkRun } from "@/lib/contracts/work-run";
import type { WorkSummaryItem } from "./work-summary-panel";
import styles from "./work-assistant-panel.module.css";

type Tab = "activity" | "approvals" | "tasks" | "outputs";
export type WorkRecentTask = { id: string; title: string; updatedAt: string; onOpen: () => void };
export type WorkAssistantPanelProps = {
  agentId?: string;
  agentName: string;
  avatarUrl?: string;
  workspace?: string;
  modelName: string;
  connection: "checking" | "connected" | "unavailable" | "mock";
  busy: boolean;
  needsApproval?: boolean;
  run?: WorkRun;
  taskTitle?: string;
  progress: readonly AgentProgress[];
  outputs: readonly WorkSummaryItem[];
  sources: readonly WorkSummaryItem[];
  recentTasks: readonly WorkRecentTask[];
  queuedTasks: readonly { id: string; text: string }[];
  permissions?: CowAgentProfile["permissions"];
  onSaveAvatar?: (file: File) => Promise<void>;
  onResetAvatar?: () => Promise<void>;
  onClose: () => void;
  onRefreshConnection: () => void;
  onAddSource: () => void;
  onCreateOutput: () => void;
};

const tabs = [
  { id: "activity", label: "Activity", icon: List },
  { id: "approvals", label: "Approval", icon: ShieldCheck },
  { id: "tasks", label: "任务", icon: ListTodo },
  { id: "outputs", label: "成果", icon: FileText },
] as const;

function taskState(run: WorkRun | undefined, busy: boolean) {
  if (busy) return "正在推进";
  if (!run) return "等待新任务";
  if (run.state === "running") return "执行已中断 · 待核验";
  if (run.state === "answered") return run.outcome?.verdict === "checked" ? "结果已核验" : "已回复 · 待核验";
  return { partial: "仍有未完成项", "needs-review": "等待核验", "needs-input": "等待补充条件", interrupted: "执行已中断", failed: "任务未完成" }[run.state];
}

/** All activity comes from saved conversations or actual streamed tool receipts. */
export function WorkAssistantPanel(props: WorkAssistantPanelProps) {
  const [tab, setTab] = useState<Tab>("activity");
  const [editingAvatar, setEditingAvatar] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const edit = () => { if (props.onSaveAvatar && !props.busy) setEditingAvatar(true); };
    window.addEventListener("lumaflow-edit-avatar", edit);
    return () => window.removeEventListener("lumaflow-edit-avatar", edit);
  }, [props.onSaveAvatar, props.busy]);
  const prefix = useId();
  const latestMembers = new Map<string, AgentProgress>();
  for (const member of props.progress) {
    if (member.agentId === props.agentId) continue;
    if ((latestMembers.get(member.agentId)?.round ?? 0) <= member.round) latestMembers.set(member.agentId, member);
  }
  const members = [...latestMembers.values()];
  const finished = members.filter(member => member.state === "completed").length;
  const running = props.busy ? members.filter(member => member.state === "running").length : 0;
  const connectionText = props.needsApproval ? "等待授权" : { checking: "Connecting…", connected: "Connected", unavailable: "Disconnected", mock: "Simulation" }[props.connection];
  const counts: Record<Tab, number> = { activity: 0, approvals: 0, tasks: props.queuedTasks.length, outputs: props.outputs.length };
  const title = props.taskTitle || props.run?.goal;

  return <aside className={styles.panel} aria-label="Work 助手面板">
    <div className={styles.topline} data-assistant-panel-heading><span>你的工作助手</span><button type="button" aria-label="收起助手面板" onClick={props.onClose}><X size={17} /></button></div>
    <header className={styles.identity}>
      <div className={styles.portrait}><Image src={props.avatarUrl || LUMA_AVATAR} alt={`${props.agentName} 头像`} width={112} height={112} unoptimized /><button ref={editButton} className={styles.editAvatar} type="button" aria-label="更换头像" title="更换头像" disabled={!props.onSaveAvatar || props.busy} onClick={() => setEditingAvatar(true)}><Pencil size={16} /></button></div>
      <h2>{props.agentName}</h2>
      <div className={styles.connection} role="status" data-state={props.needsApproval ? "approval" : props.connection}><span className={styles.connectionIcon}>{props.needsApproval ? <CircleAlert size={13} /> : <Zap size={11} fill="currentColor" />}</span>{connectionText}<button type="button" aria-label="重新检测助手模型" disabled={props.busy || props.connection === "checking"} onClick={props.onRefreshConnection}><RefreshCw size={12} /></button></div>
      <p className={styles.model} title={props.modelName}>{props.modelName}</p>
    </header>
    <div className={styles.tabs} role="tablist" aria-label="助手信息">
      {tabs.map(({ id, label, icon: Icon }, index) => <button key={id} type="button" role="tab" id={`${prefix}-${id}`} aria-controls={`${prefix}-content-${id}`} aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={event => {
        if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
        setTab(tabs[next].id);
        document.getElementById(`${prefix}-${tabs[next].id}`)?.focus();
      }}><Icon size={16} /><span>{label}</span>{counts[id] > 0 && <small>{counts[id]}</small>}</button>)}
    </div>
    <div className={styles.content} role="tabpanel" id={`${prefix}-content-${tab}`} aria-labelledby={`${prefix}-${tab}`} tabIndex={0}>
      {tab === "tasks" && <>
        <div className={styles.sectionTitle}><h3>当前任务</h3><span data-busy={props.busy}>{props.busy && <LoaderCircle size={11} className={styles.spinning} />}{taskState(props.run, props.busy)}</span></div>
        {title ? <section className={styles.currentTask}><strong>{title}</strong>
          {!!props.run?.steps.length && <ol className={styles.steps}>{props.run.steps.map((step, index) => <li key={index} data-state={step.state}><span>{step.state === "completed" ? <Check size={13} /> : step.state === "blocked" ? <CircleAlert size={13} /> : <i />}</span><div>{step.title}<small>{step.state === "running" ? props.busy ? "进行中" : "待核验" : { pending: "待处理", completed: "步骤已处理", blocked: "待解决" }[step.state]}</small></div></li>)}</ol>}
          {!!props.run?.outcome?.missing.length && <div className={styles.missing}><CircleAlert size={14} /><div>{props.run.outcome.missing.map((item, index) => <p key={index}>{item}</p>)}</div></div>}
        </section> : <div className={styles.empty}><ListTodo size={23} /><p>交代一件工作，从这里开始。</p><small>计划、操作与结果会随任务更新。</small></div>}
        {!!props.queuedTasks.length && <section className={styles.section}><h3>接下来 · {props.queuedTasks.length}</h3><ol className={styles.queue}>{props.queuedTasks.map(item => <li key={item.id}><Clock3 size={14} /><span>{item.text}</span></li>)}</ol></section>}
        {!!props.outputs.length && <section className={styles.section}><div className={styles.sectionTitle}><h3>本轮成果</h3><button type="button" onClick={() => setTab("outputs")}>查看全部<ChevronRight size={12} /></button></div>{props.outputs.slice(0, 3).map(item => <Resource key={item.id} item={item} />)}</section>}
      </>}
      {tab === "outputs" && <><div className={styles.sectionTitle}><h3>本轮成果</h3><button type="button" onClick={props.onCreateOutput} disabled={props.busy}><Plus size={14} />整理为文件</button></div>{props.outputs.length ? props.outputs.map(item => <Resource key={item.id} item={item} />) : <div className={styles.empty}><FileText size={25} /><p>还没有生成文件</p><small>实际生成的文件会出现在这里。</small></div>}</>}
      {tab === "activity" && <>
        <div className={styles.sectionTitle}><h3>Activity</h3><span>{taskState(props.run, props.busy)}</span></div>
        {!!props.run?.receipts.length && <div className={styles.timeline}>{[...props.run.receipts].reverse().map(receipt => <details key={receipt.id} className={styles.receipt} data-state={receipt.state}><summary><span className={styles.receiptIcon}>{receipt.state === "succeeded" ? <Check size={14} /> : receipt.state === "failed" ? <CircleAlert size={14} /> : <Clock3 size={14} />}</span><span><strong>{receipt.action}</strong><small>{receipt.state === "succeeded" ? "操作已返回" : receipt.state === "failed" ? "操作失败" : props.busy ? "正在执行" : "结果待确认"}</small></span><ChevronRight size={13} /></summary><p>{receipt.summary}</p>{receipt.target && <small className={styles.path}>{receipt.target}</small>}</details>)}</div>}
        {!!members.length && <section className={styles.section}><div className={styles.sectionTitle}><h3>协作成员</h3><span>{running ? `${running} 运行中 · ` : ""}{finished} 完成</span></div>{members.map(member => <article key={member.agentId} className={styles.member}><span className={styles.memberAvatar}>{member.avatarUrl ? <Image src={member.avatarUrl} alt="" width={30} height={30} unoptimized /> : <Users size={16} />}</span><div><strong>{member.name}</strong><small>{member.state === "running" ? props.busy ? "正在工作" : "连接已结束 · 待核验" : { completed: "本阶段完成", failed: "本阶段未完成", cancelled: "已停止" }[member.state]}</small>{member.text && <p>{member.text}</p>}{!!member.actions?.length && <details><summary>查看成员操作</summary>{member.actions.map((action, index) => <p key={index}>{action}</p>)}</details>}</div></article>)}</section>}
        <section className={styles.section}><h3>最近任务</h3>{props.recentTasks.length ? props.recentTasks.map(task => <button key={task.id} type="button" className={styles.recentTask} disabled={props.busy} onClick={task.onOpen}><MessageSquare size={16} /><span><strong>{task.title}</strong><small>{new Date(task.updatedAt).toLocaleDateString("zh-CN")} · 打开对话</small></span><ChevronRight size={13} /></button>) : <div className={styles.empty}><List size={25} /><p>还没有任务活动</p><small>执行操作与保存对话后，真实记录会出现在这里。</small></div>}</section>
        <section className={styles.section}><div className={styles.sectionTitle}><h3>本轮资料</h3><button type="button" aria-label="添加引用来源" onClick={props.onAddSource}><Plus size={15} />添加</button></div>{props.sources.length ? props.sources.map(item => <Resource key={item.id} item={item} />) : <p className={styles.note}>尚未引用资料。</p>}</section>
      </>}
      {tab === "approvals" && <>
        <div className={styles.sectionTitle}><h3>Approval</h3></div>
        <div className={styles.empty}><ShieldCheck size={27} /><p>{props.needsApproval ? "有网站请求等待授权" : "网站授权在对话中确认"}</p><small>登录授权请求显示在聊天输入框上方。你可以允许一次、始终允许此站点或拒绝；授权本身不会执行网站登录。</small></div>
        {props.permissions && <section className={styles.section}><h3>当前权限</h3><dl className={styles.permissions}>{([ ["read", "读取文件"], ["create", "创建文件"], ["modify", "修改文件"], ["delete", "删除文件"], ["tools", "运行本机工具"] ] as const).map(([key,label]) => <div key={key}><dt>{label}</dt><dd data-allowed={props.permissions?.[key]}>{props.permissions?.[key] ? "已允许" : "未授权"}</dd></div>)}</dl><p className={styles.note}>可在“智能体”设置中调整权限。</p></section>}
      </>}
    </div>
    <footer className={styles.footer}><CheckCheck size={13} /><span>进度来自实际任务与操作记录</span></footer>
    {editingAvatar && props.onSaveAvatar && <AvatarEditor name={props.agentName} avatar={props.avatarUrl || LUMA_AVATAR} onSave={props.onSaveAvatar} onReset={props.onResetAvatar} onClose={() => { setEditingAvatar(false); editButton.current?.focus(); }} />}
  </aside>;
}

function AvatarEditor({ name, avatar, onSave, onReset, onClose }: { name: string; avatar: string; onSave: (file: File) => Promise<void>; onReset?: () => Promise<void>; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState(avatar);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const previewUrl = useRef("");
  const title = useId();
  useEffect(() => { close.current?.focus(); }, []);
  useEffect(() => () => { if (previewUrl.current) URL.revokeObjectURL(previewUrl.current); }, []);
  async function save(reset = false) {
    if (saving) return;
    setSaving(true); setError("");
    try { if (reset && onReset) await onReset(); else if (file) await onSave(file); else return; onClose(); }
    catch (issue) { setError(issue instanceof Error ? issue.message : "头像保存失败，请重试。"); }
    finally { setSaving(false); }
  }
  return <div className={styles.modalBackdrop} onClick={event => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <div className={styles.avatarDialog} role="dialog" aria-modal="true" aria-labelledby={title} ref={dialog} onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!saving) onClose(); }
      if (event.key === "Tab") {
        const controls = [...dialog.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }}>
      <div className={styles.sectionTitle}><h3 id={title}>更换 {name} 的头像</h3><button type="button" ref={close} disabled={saving} aria-label="关闭头像编辑" onClick={onClose}><X size={18} /></button></div>
      <Image src={preview} alt="头像预览" width={120} height={120} unoptimized />
      <input ref={input} hidden type="file" aria-label="选择头像文件" accept="image/png,image/jpeg,image/webp,image/gif" onChange={event => {
        const next = event.target.files?.[0]; event.target.value = "";
        if (!next) return;
        if (next.size > 2 * 1024 * 1024 || !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(next.type)) { setError("请选择不超过 2 MB 的 PNG、JPG、WebP 或 GIF 图片。"); return; }
        if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
        previewUrl.current = URL.createObjectURL(next);
        setPreview(previewUrl.current); setError(""); setFile(next);
      }} />
      <p className={styles.note}>PNG、JPG、WebP 或 GIF · 最大 2 MB</p>
      {error && <p className={styles.avatarError} role="alert">{error}</p>}
      <div className={styles.avatarActions}><button type="button" disabled={saving} onClick={() => input.current?.click()}><Upload size={14} />选择图片</button>{onReset && <button type="button" disabled={saving} onClick={() => { void save(true); }}>恢复默认</button>}<button type="button" disabled={!file || saving} onClick={() => { void save(); }}>{saving ? "保存中…" : "保存头像"}</button></div>
    </div>
  </div>;
}

function Resource({ item }: { item: WorkSummaryItem }) {
  const icon = item.url ? <Link size={15} /> : <FileText size={15} />;
  const content = <>{icon}<span>{item.name}</span><ChevronRight size={12} /></>;
  if (item.onOpen) return <button type="button" className={styles.resource} title={item.name} onClick={item.onOpen}>{content}</button>;
  if (item.url && /^https?:\/\//i.test(item.url)) return <a className={styles.resource} title={item.name} href={item.url} target="_blank" rel="noopener noreferrer">{content}</a>;
  return <div className={styles.resource} title={item.name}>{icon}<span>{item.name}</span></div>;
}
