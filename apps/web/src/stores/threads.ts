import { migrateBookDraft } from "../hooks/useDraftPersistence";
import { create } from "zustand";
import type { AgentRequest } from "../types";
import { createNewSession, getConversation, type ChatSession } from "../lib/chatApi";
import { toast } from "../lib/toast";

export type ThreadRequest = Omit<AgentRequest, "project_id">;
export type Workspace = {
  owner: string;
  project: string;
  active?: ChatSession;
  tabs: ChatSession[];
  full: boolean;
  initializing?: boolean;
  failed?: boolean;
  pending?: ThreadRequest;
};

type Workspaces = Record<string, Workspace>;
export const useWorkspaces = create<Workspaces>(() => ({}));
export const bookKey = (user?: string | null, project?: string | null) => `folio:threads:${user}:${project}`;
export const draftKey = (book: string, id?: string) => `${book}:${id || "default"}`;

function save(book: string, workspace: Workspace) {
  useWorkspaces.setState({ [book]: workspace });
  const { active, tabs, full } = workspace;
  try {
    sessionStorage.setItem(book, JSON.stringify({ id: active?.id, tabs, full }));
    if (active) localStorage.setItem(book, active.id);
    else localStorage.removeItem(book);
  } catch {
    // Navigation also works when browser storage is unavailable.
  }
}

export function showThread(book: string, session: ChatSession, pending?: ThreadRequest, full?: boolean) {
  const ws = useWorkspaces.getState()[book];
  if (!ws || !session.id || session.project_id !== ws.project || (session.user_id && session.user_id !== ws.owner)) return;
  if (session.deleted || session.archived) {
    toast.info("请先恢复这条对话");
    return;
  }
  const tabs = ws.tabs.some(tab => tab.id === session.id)
    ? ws.tabs.map(tab => tab.id === session.id ? session : tab)
    : [...ws.tabs, session];
  save(book, { ...ws, active: session, pending, tabs, full: full ?? ws.full, failed: false, initializing: false });
  window.dispatchEvent(new Event("folio:chat"));
}

export function setExpanded(book: string, full: boolean) {
  const ws = useWorkspaces.getState()[book];
  if (ws) save(book, { ...ws, full });
}

export function takeRequest(book: string, id: string) {
  const ws = useWorkspaces.getState()[book];
  if (!ws?.pending || ws.active?.id !== id) return;
  useWorkspaces.setState({ [book]: { ...ws, pending: undefined } });
  return ws.pending;
}

export async function loadWorkspace(owner: string, project: string, reset = false) {
  const book = bookKey(owner, project);
  if (!reset && useWorkspaces.getState()[book]) return;
  let stored: { id?: string; tabs?: ChatSession[]; full?: boolean } = {};
  try {
    stored = JSON.parse(sessionStorage.getItem(book) || "{}") || {};
    stored.id ||= localStorage.getItem(book) || undefined;
  } catch { stored = {}; }
  const initial: Workspace = {
    owner, project, full: Boolean(stored.full), initializing: true,
    tabs: Array.isArray(stored.tabs) ? stored.tabs.filter(s => s.project_id === project && s.user_id === owner) : [],
  };
  useWorkspaces.setState({ [book]: initial });
  try {
    let session = await getConversation(project, stored.id).catch(error => {
      if (stored.id && [403, 404, 410].includes(error.status)) return getConversation(project);
      throw error;
    });
    if (session.archived || session.deleted) session = await getConversation(project);
    if (useWorkspaces.getState()[book] !== initial) return;
    const tabs = initial.tabs.filter(tab => tab.id !== stored.id && tab.id !== session.id);
    if (!session.id || session.project_id !== project || (session.user_id && session.user_id !== owner)) {
      throw new Error("Invalid project session");
    }
    if (!stored.id && session.is_active) migrateBookDraft(project, draftKey(book, session.id));
    tabs.push(session);
    save(book, { ...initial, active: session, tabs, initializing: false });
  } catch {
    if (useWorkspaces.getState()[book] === initial) {
      useWorkspaces.setState({ [book]: { ...initial, initializing: false, failed: true } });
    }
  }
}

export function closeThread(book: string, id: string) {
  const ws = useWorkspaces.getState()[book];
  if (!ws) return;
  const tabs = ws.tabs.filter(tab => tab.id !== id);
  if (ws.active?.id !== id) return save(book, { ...ws, tabs });
  save(book, { ...ws, tabs, pending: undefined, active: tabs.at(-1) });
  if (!tabs.length) void loadWorkspace(ws.owner, ws.project, true);
}

export function changedSession(book: string, session: ChatSession) {
  const ws = useWorkspaces.getState()[book];
  if (!ws || ws.project !== session.project_id || (session.user_id && session.user_id !== ws.owner)) return;
  if (session.archived || session.deleted) closeThread(book, session.id);
  else save(book, {
    ...ws,
    active: ws.active?.id === session.id ? session : ws.active,
    tabs: ws.tabs.map(tab => tab.id === session.id ? session : tab),
  });
  window.dispatchEvent(new Event("folio:conversations-changed"));
}

export async function newThread(book: string, request?: ThreadRequest, title?: string) {
  const ws = useWorkspaces.getState()[book];
  if (!ws || ws.initializing) return;
  try {
    const session = await createNewSession(ws.project, title, request ? { parent: ws.active?.id } : undefined);
    if (useWorkspaces.getState()[book]?.active?.id === ws.active?.id) showThread(book, session, request);
    window.dispatchEvent(new Event("folio:conversations-changed"));
  } catch {
    toast.error("未能新建对话，请重试");
  }
}
