import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, LoaderCircle, MessageSquareText, Pencil, RotateCw, Search, X } from "lucide-react";
import { toast } from "../../lib/toast";
import { useTranslation } from "react-i18next";
import { useSidebarStore } from "../../stores/sidebarStore";
import { useProject } from "../../contexts/ProjectContext";
import { chatApi, type ChatSession } from "../../lib/chatApi";
import { formatChatSessionTitle } from "../chat/chatHistoryHelpers";
import { SidebarTabs } from "./SidebarTabs";
import { ResourceExplorer } from "./ResourceExplorer";

/**
 * Sidebar - Main sidebar container with tabbed navigation
 *
 * Keeps the manuscript, project resources and conversation history within one
 * calm navigation surface.
 */
export const Sidebar: React.FC = () => {
  const activeTab = useSidebarStore((state) => state.activeTab);

  const openCurrentConversation = () => {
    window.dispatchEvent(new Event("folio:chat"));
  };

  return (
    <div className="flex h-full flex-col bg-[hsl(var(--bg-rail))]">
      <SidebarTabs />
      <div className="flex-1 overflow-hidden">
        {activeTab === "directory" && <ResourceExplorer view="chapters" />}
        {activeTab === "resources" && <ResourceExplorer view="all" />}
        {activeTab === "conversations" && <ConversationsPane onOpenConversation={openCurrentConversation} />}
      </div>
    </div>
  );
};

const ConversationsPane: React.FC<{ onOpenConversation: () => void }> = ({ onOpenConversation }) => {
  const { t, i18n } = useTranslation(["editor", "chat", "common"]);
  const { currentProjectId } = useProject();
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const pageRequest = useRef<AbortController | null>(null);
  const english = i18n.language.startsWith("en");
  const currentProjectIdRef = useRef(currentProjectId);
  currentProjectIdRef.current = currentProjectId;

  useEffect(() => {
    setEditing(null);
    setSearch("");
    const refresh = () => setRefreshVersion((version) => version + 1);
    window.addEventListener("folio:conversations-changed", refresh);
    return () => window.removeEventListener("folio:conversations-changed", refresh);
  }, [currentProjectId]);

  const rename = async () => {
    if (!currentProjectId || !editing?.title.trim() || saving) return;
    setSaving(true);
    try {
      const updated = await chatApi.renameConversation(currentProjectId, editing.id, editing.title.trim());
      if (currentProjectId !== currentProjectIdRef.current) return;
      setEditing(null);
      window.dispatchEvent(new CustomEvent("folio:renamed", { detail: updated }));
      setRefreshVersion((version) => version + 1);
    } catch {
      toast.error(english ? "Could not rename conversation" : "对话重命名失败");
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!currentProjectId) {
      setSessions([]);
      setHasMore(false);
      return;
    }

    const controller = new AbortController();
    setSessions([]);
    setHasMore(false);
    setLoadingMore(false);
    setLoadMoreFailed(false);
    setLoading(true);
    setFailed(false);
    const request = () => {
      const response = search.trim()
        ? chatApi.getChatSessions(currentProjectId, 50, 0, controller.signal, search)
        : chatApi.getChatSessions(currentProjectId, 50, 0, controller.signal);
      void response
      .then((response) => {
        if (controller.signal.aborted) return;
        setSessions(response.sessions ?? []);
        setHasMore(response.has_more);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true);
          setSessions([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    };
    const timer = window.setTimeout(request, search ? 220 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      pageRequest.current?.abort();
    };
  }, [currentProjectId, refreshVersion, search]);

  const loadMoreSessions = async () => {
    if (!currentProjectId || loadingMore || !hasMore) return;
    const projectId = currentProjectId;
    const controller = new AbortController();
    pageRequest.current = controller;
    setLoadingMore(true);
    try {
      const response = await chatApi.getChatSessions(projectId, 50, sessions.length, controller.signal, search);
      if (controller.signal.aborted || currentProjectIdRef.current !== projectId) return;
      setSessions((previous) => Array.from(new Map([...previous, ...response.sessions].map(row => [row.id, row])).values()));
      setHasMore(response.has_more);
      setLoadMoreFailed(false);
    } catch {
      if (!controller.signal.aborted && currentProjectIdRef.current === projectId) setLoadMoreFailed(true);
    } finally {
      if (!controller.signal.aborted && currentProjectIdRef.current === projectId) setLoadingMore(false);
    }
  };

  const formatUpdatedAt = useCallback((value: string) => {
    const timestamp = new Date(value);
    if (Number.isNaN(timestamp.getTime())) return "";
    return new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(timestamp);
  }, [i18n.language, i18n.resolvedLanguage]);

  const openSession = (session: ChatSession) => {
    window.dispatchEvent(new CustomEvent("folio:open-session", {
      detail: {
        projectId: session.project_id,
        sessionId: session.id,
        title: session.title,
      },
    }));
    onOpenConversation();
  };

  if (!currentProjectId) {
    return <p className="px-4 py-3 text-xs text-[hsl(var(--text-secondary))]">{t("editor:resourceExplorer.noProject")}</p>;
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-10 shrink-0 items-center justify-between px-3">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-[hsl(var(--bg-tertiary))] px-2 py-1.5 text-[hsl(var(--text-secondary))] focus-within:ring-1">
          <Search size={15} />
          <input type="search" maxLength={120} value={search} onChange={(event) => setSearch(event.target.value)}
            aria-label={english ? "Search conversations" : "搜索对话"}
            placeholder={english ? "Titles or messages" : "搜索标题或消息"}
            className="ph-no-capture min-w-0 flex-1 bg-transparent text-sm outline-none" />
        </label>
        <button
          type="button"
          aria-label={t("common:retry")}
          title={t("common:retry")}
          disabled={loading}
          onClick={() => setRefreshVersion((value) => value + 1)}
          className="flex h-7 w-7 items-center justify-center text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--text-primary))] disabled:opacity-50"
        >
          {loading ? <LoaderCircle size={14} className="animate-spin" /> : <RotateCw size={13} />}
        </button>
      </header>

      {failed ? (
        <div className="px-3 py-2 text-xs text-[hsl(var(--error-text))]" role="alert">
          <p>{t("chat:panel.sessionListFailed")}</p>
          <button type="button" onClick={() => setRefreshVersion((value) => value + 1)} className="mt-2 underline">{t("common:retry")}</button>
        </div>
      ) : sessions.length > 0 ? (
        <ul className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2" aria-label={t("editor:sidebar.conversations")}>
          {sessions.map((session) => {
            const displayTitle = formatChatSessionTitle(session.title, t, i18n.resolvedLanguage ?? i18n.language);
            return (
              <li key={session.id} className="group flex items-center">
                {editing?.id === session.id ? (
                  <form className="flex min-h-12 w-full items-center gap-2 px-2" onSubmit={(event) => {
                    event.preventDefault();
                    void rename();
                  }}>
                    <input autoFocus maxLength={120} value={editing.title} disabled={saving}
                      aria-label={english ? "Conversation title" : "对话标题"}
                      className="ph-no-capture min-w-0 flex-1 rounded bg-transparent p-1 text-sm ring-1"
                      onChange={event => setEditing({ ...editing, title: event.target.value })}
                      onKeyDown={event => { if (event.key === "Escape") setEditing(null); }} />
                    <button type="submit" disabled={saving || !editing.title.trim()} aria-label={english ? "Save" : "保存"}><Check size={16} /></button>
                    <button type="button" disabled={saving} aria-label={english ? "Cancel" : "取消"} onClick={() => setEditing(null)}><X size={16} /></button>
                  </form>
                ) : <>
                <button
                  type="button"
                  onClick={() => openSession(session)}
                  className="flex min-h-12 min-w-0 flex-1 items-center gap-2 px-2 text-left transition-colors hover:bg-[hsl(var(--bg-tertiary)/0.65)] focus-visible:ring-2 focus-visible:ring-inset"
                  aria-label={`${displayTitle}, ${formatUpdatedAt(session.updated_at)}`}
                >
                  <MessageSquareText size={14} className="shrink-0 text-[hsl(var(--text-secondary))]" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] text-[hsl(var(--text-primary))]">{displayTitle}</span>
                    <span className="mt-0.5 block truncate text-[10px] text-[hsl(var(--text-secondary))]">{formatUpdatedAt(session.updated_at)}</span>
                  </span>
                </button>
                <button type="button" onClick={() => setEditing({ id: session.id, title: displayTitle })}
                  className="p-2 text-[hsl(var(--text-secondary))] md:opacity-50 md:group-hover:opacity-100 focus-visible:opacity-100"
                  title={english ? "Rename conversation" : "重命名对话"} aria-label={english ? "Rename conversation" : "重命名对话"}>
                  <Pencil size={14} />
                </button>
                </>}
              </li>
            );
          })}
        </ul>
      ) : !loading ? (
        <p className="px-3 py-2 text-xs text-[hsl(var(--text-secondary))]">{search ? (english ? "No matches" : "未找到相关对话") : t("chat:panel.noConversations")}</p>
      ) : (
        <div className="sr-only" role="status">{t("common:loading")}</div>
      )}
      {hasMore && !failed && (
        <button
          type="button"
          onClick={() => void loadMoreSessions()}
          disabled={loadingMore}
          className="mx-3 mb-2 min-h-8 text-left text-[11px] text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--text-primary))] disabled:opacity-50"
        >
          {loadingMore ? t("common:loading") : loadMoreFailed ? t("common:retry") : t("editor:sidebar.loadMore")}
        </button>
      )}
    </div>
  );
};
