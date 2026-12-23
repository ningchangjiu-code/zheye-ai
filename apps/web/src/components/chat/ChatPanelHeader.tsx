/**
 * Quiet conversation header with context, memory, and new-session actions.
 *
 * @module components/chat/ChatPanelHeader
 */

import React from "react";
import { useTranslation } from "react-i18next";
import { closeThread, setExpanded, showThread, useWorkspaces } from "../../stores/threads";
import { BookMarked, Layers3, Loader2, Plus, Maximize2, Minimize2, Library, X } from "lucide-react";
import { IconButton } from "../ui/IconButton";
import { formatChatSessionTitle } from "./chatHistoryHelpers";

export interface ChatPanelHeaderProps {
  headerRef: React.RefObject<HTMLDivElement | null>;
  isMobile: boolean;
  isStreaming: boolean;
  isLoadingHistory: boolean;
  isCreatingSession: boolean;
  newChatPending: boolean;
  isAlreadyEmptyNewChat: boolean;
  sessionTitle?: string | null;
  book?: string;
  discussion?: React.ReactNode;
  onSources?: () => void;
  onInspectContext?: () => void;
  onOpenAIMemory: () => void;
  onRequestNewChat: () => void;
}

export const ChatPanelHeader: React.FC<ChatPanelHeaderProps> = ({
  headerRef,
  isMobile,
  isStreaming,
  isLoadingHistory,
  isCreatingSession,
  newChatPending,
  isAlreadyEmptyNewChat,
  sessionTitle,
  onSources, book, discussion,
  onInspectContext,
  onOpenAIMemory,
  onRequestNewChat,
}) => {
  const { t, i18n } = useTranslation(["chat"]);
  const ws = useWorkspaces(all => book ? all[book] : undefined);
  const full = ws?.full;
  const session = ws?.active;
  const selected = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    selected.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [session?.id]);
  const activeLanguage = i18n?.resolvedLanguage || i18n?.language;
  const displayTitle = sessionTitle
    ? formatChatSessionTitle(sessionTitle, t, activeLanguage)
    : t("chat:panel.conversation", { defaultValue: activeLanguage?.startsWith("zh") ? "对话" : "Conversation" });

  return (
    <div
      ref={headerRef}
      className="shrink-0 border-b border-[hsl(var(--separator-color)/0.65)] px-3"
    >
      <div className="fy-thread-header mx-auto flex min-h-11 w-full max-w-[52rem] items-center justify-between gap-1">
        <div
          className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden"
          data-testid="chat-panel-header-title"
        >
          {book && ws && ws.tabs.length > 1 ? <nav className="fy-thread-tabs" aria-label="打开的对话">
            {ws.tabs.map(tab => <div key={tab.id} data-current={tab.id === session?.id}>
              <button ref={tab.id === session?.id ? selected : undefined} title={tab.title}
                aria-current={tab.id === session?.id} onClick={() => showThread(book, tab)}>
                {tab.title || "新对话"}
              </button>
              <button title="关闭标签，保留对话" aria-label={`关闭标签 ${tab.title}`} onClick={() => closeThread(book, tab.id)}><X size={13} /></button>
            </div>)}
          </nav> : <>
          <span className="min-w-0 truncate whitespace-nowrap text-[13px] font-medium tracking-[0.01em] text-[hsl(var(--text-primary))]">
            {displayTitle}
          </span>
          {(isStreaming || isLoadingHistory) && (
            <span className="min-w-0 truncate whitespace-nowrap text-[11px] text-[hsl(var(--text-secondary))]">
              {isStreaming ? t("chat:panel.processing") : t("chat:panel.loadingHistory")}
            </span>
          )}</>}
        </div>
        <div
          className={`flex shrink-0 items-center ${isMobile ? "gap-0.5" : "gap-1"}`}
          data-testid="chat-panel-header-actions"
        >
          {discussion}
          {onSources && <IconButton size="md" icon={<Library size={16}/>} label="引用其他作品或历史对话、授权更新项目记忆" onClick={onSources}/>}
          {onInspectContext && (
          <IconButton
            onClick={onInspectContext}
            size={isMobile ? "touch" : "md"}
            label={t("chat:panel.projectContext")}
            icon={<Layers3 size={isMobile ? 18 : 16} />}
          />
          )}
          <IconButton
          onClick={onOpenAIMemory}
          size={isMobile ? "touch" : "md"}
          label={t("chat:panel.aiMemory")}
          icon={<BookMarked size={isMobile ? 18 : 16} />}
          />
          <IconButton
          onClick={onRequestNewChat}
          disabled={isCreatingSession || newChatPending}
          aria-busy={isCreatingSession}
          size={isMobile ? "touch" : "md"}
          label={t("chat:panel.newSession")}
          title={
            isAlreadyEmptyNewChat && !book && !isCreatingSession && !newChatPending
              ? t("chat:panel.alreadyNewSession")
              : t("chat:panel.newSession")
          }
          icon={
            isCreatingSession ? (
              <>
                <Loader2 size={isMobile ? 18 : 16} className="animate-spin" />
                <span className="sr-only" role="status">
                  {t("chat:panel.creatingSession")}
                </span>
              </>
            ) : (
              <Plus size={isMobile ? 18 : 16} />
            )
          }
          />
          {book && !isMobile && <IconButton size="md" label={full ? "回到写作" : "展开完整对话"}
            icon={full ? <Minimize2 size={16}/> : <Maximize2 size={16}/>} onClick={() => setExpanded(book, !full)}/>}
        </div>
      </div>
    </div>
  );
};
