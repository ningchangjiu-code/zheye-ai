/**
 * Quiet conversation header with context, memory, and new-session actions.
 *
 * @module components/chat/ChatPanelHeader
 */

import React from "react";
import { useTranslation } from "react-i18next";
import { BookMarked, Layers3, Loader2, Plus } from "lucide-react";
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
  onInspectContext,
  onOpenAIMemory,
  onRequestNewChat,
}) => {
  const { t, i18n } = useTranslation(["chat"]);
  const activeLanguage = i18n?.resolvedLanguage || i18n?.language;
  const displayTitle = sessionTitle
    ? formatChatSessionTitle(sessionTitle, t, activeLanguage)
    : t("chat:panel.conversation", { defaultValue: activeLanguage?.startsWith("zh") ? "对话" : "Conversation" });

  return (
    <div
      ref={headerRef}
      className="shrink-0 border-b border-[hsl(var(--separator-color)/0.65)] px-3"
    >
      <div className="mx-auto flex h-12 w-full max-w-[52rem] items-center justify-between gap-3">
        <div
          className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden"
          data-testid="chat-panel-header-title"
        >
          <span className="min-w-0 truncate whitespace-nowrap text-[13px] font-medium tracking-[0.01em] text-[hsl(var(--text-primary))]">
            {displayTitle}
          </span>
          {(isStreaming || isLoadingHistory) && (
            <span className="min-w-0 truncate whitespace-nowrap text-[11px] text-[hsl(var(--text-secondary))]">
              {isStreaming ? t("chat:panel.processing") : t("chat:panel.loadingHistory")}
            </span>
          )}
        </div>
        <div
          className={`flex shrink-0 items-center ${isMobile ? "gap-0.5" : "gap-1"}`}
          data-testid="chat-panel-header-actions"
        >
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
          disabled={isCreatingSession || newChatPending || isAlreadyEmptyNewChat}
          aria-busy={isCreatingSession}
          size={isMobile ? "touch" : "md"}
          label={t("chat:panel.newSession")}
          title={
            isAlreadyEmptyNewChat && !isCreatingSession && !newChatPending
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
        </div>
      </div>
    </div>
  );
};
