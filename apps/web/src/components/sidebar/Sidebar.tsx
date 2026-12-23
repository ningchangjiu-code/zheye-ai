import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, LoaderCircle, MessageSquareText, RotateCw } from "lucide-react";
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
  const currentProjectIdRef = useRef(currentProjectId);
  currentProjectIdRef.current = currentProjectId;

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
    void chatApi.getChatSessions(currentProjectId, 50, 0, controller.signal)
      .then((response) => {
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
    return () => controller.abort();
  }, [currentProjectId, refreshVersion]);

  const loadMoreSessions = async () => {
    if (!currentProjectId || loadingMore || !hasMore) return;
    const projectId = currentProjectId;
    setLoadingMore(true);
    try {
      const response = await chatApi.getChatSessions(projectId, 50, sessions.length);
      if (currentProjectIdRef.current !== projectId) return;
      setSessions((previous) => [...previous, ...response.sessions]);
      setHasMore(response.has_more);
      setLoadMoreFailed(false);
    } catch {
      if (currentProjectIdRef.current === projectId) setLoadMoreFailed(true);
    } finally {
      if (currentProjectIdRef.current === projectId) setLoadingMore(false);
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
        <span className="text-[11px] text-[hsl(var(--text-secondary))]">{t("editor:sidebar.conversations")}</span>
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
              <li key={session.id}>
                <button
                  type="button"
                  onClick={() => openSession(session)}
                  className="group flex min-h-12 w-full items-center gap-2 px-2 text-left transition-colors hover:bg-[hsl(var(--bg-tertiary)/0.65)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--accent-primary)/0.6)]"
                  aria-label={`${displayTitle}, ${formatUpdatedAt(session.updated_at)}`}
                >
                  <MessageSquareText size={14} className="shrink-0 text-[hsl(var(--text-secondary))]" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] text-[hsl(var(--text-primary))]">{displayTitle}</span>
                    <span className="mt-0.5 block truncate text-[10px] text-[hsl(var(--text-secondary))]">{formatUpdatedAt(session.updated_at)}</span>
                  </span>
                  <ArrowUpRight size={13} className="shrink-0 text-[hsl(var(--text-secondary))] opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : !loading ? (
        <p className="px-3 py-2 text-xs text-[hsl(var(--text-secondary))]">{t("chat:panel.noConversations")}</p>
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
