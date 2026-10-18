"use client";

import { useCallback, useState } from "react";
import { AgentWorkspace, type AgentWorkspaceProps } from "./agent-workspace";

type Pane = { id: string; props: AgentWorkspaceProps; busy: boolean };

/** Keep an executing conversation mounted when the user opens another one. */
export function ConcurrentAgentWorkspace({ conversationKey, ...props }: AgentWorkspaceProps & { conversationKey: string }) {
  const [state, setState] = useState<{ incomingKey: string; selectedKey: string; panes: Pane[] }>(() => ({
    incomingKey: conversationKey,
    selectedKey: conversationKey,
    panes: [{ id: conversationKey, props, busy: false }],
  }));
  if (state.incomingKey !== conversationKey) {
    // Selection and its pane collection must change together. A history click
    // must never select a key whose pane has just been discarded.
    setState((current) => ({
      incomingKey: conversationKey,
      selectedKey: conversationKey,
      panes: current.panes.some((pane) => pane.id === conversationKey)
        ? current.panes
        : [...current.panes.filter((pane) => pane.busy), { id: conversationKey, props, busy: false }],
    }));
  }
  const { selectedKey, panes } = state;
  const updateBusy = useCallback((id: string, busy: boolean) => {
    setState((current) => current.panes.some((pane) => pane.id === id && pane.busy !== busy)
      ? { ...current, panes: current.panes.map((pane) => pane.id === id ? { ...pane, busy } : pane) } : current);
  }, []);
  const selectPane = (id: string) => setState((current) => ({ ...current, selectedKey: id }));

  // This fallback keeps one pane paintable even if a child task update lands
  // between the parent key update and the synchronization effect.
  const visibleKey = panes.some((pane) => pane.id === selectedKey)
    ? selectedKey
    : panes.some((pane) => pane.id === conversationKey)
      ? conversationKey
      : panes[0]?.id;
  const background = panes.filter((pane) => pane.busy && pane.id !== visibleKey);
  return <>
    {panes.map((pane) => <div key={pane.id} hidden={pane.id !== visibleKey} style={{ display: pane.id === visibleKey ? "flex" : "none", flex: 1, minWidth: 0, minHeight: 0, height: "100%" }}>
      <AgentWorkspace {...(pane.id === conversationKey ? props : pane.props)} historyPortalTarget={pane.id === visibleKey ? props.historyPortalTarget : null} onTaskStateChange={(busy) => updateBusy(pane.id, busy)} />
    </div>)}
    {background.length > 0 && <aside aria-label="后台任务" style={{ position: "fixed", right: 24, bottom: 18, zIndex: 30, padding: "8px 12px", borderRadius: 12, background: "#edf5ef", boxShadow: "0 2px 12px #163d2820", display: "flex", gap: 10, alignItems: "center" }}>
      <span>{background.length} 项任务在后台运行</span>
      {background.map((pane, index) => <button type="button" key={pane.id} onClick={() => selectPane(pane.id)}>返回任务 {index + 1}</button>)}
      {visibleKey !== conversationKey && <button type="button" onClick={() => selectPane(conversationKey)}>返回新对话</button>}
    </aside>}
    {visibleKey !== conversationKey && background.length === 0 && <button type="button" onClick={() => selectPane(conversationKey)} style={{ position: "fixed", right: 24, bottom: 18, zIndex: 30 }}>返回新对话</button>}
  </>;
}
