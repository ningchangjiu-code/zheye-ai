/**
 * Renders a single message row in the chat conversation list.
 *
 * @module components/chat/MessageRow
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, Copy, GitBranch, Paperclip, Pencil, Play, RotateCw, ThumbsDown, ThumbsUp } from 'lucide-react';
import { toast } from '../../lib/toast';
import { LazyMarkdown } from '../LazyMarkdown';
import { ToolResultCard } from '../ToolResultCard';
import { stripThinkTags } from '../../lib/utils';
import { useMobileLayout } from '../../contexts/MobileLayoutContext';
import { RoundEndNote } from '../RoundEndNote';
import {
  CHAT_CARD_PRIMARY_BUTTON,
  CHAT_CARD_SECONDARY_BUTTON,
} from '../chatCardStyles';
import { OrderedMessageItems } from './OrderedMessageItems';
import { ReadOnlyToolGroup } from './ReadOnlyToolGroup';
import { SteeringUnseenNote } from './SteeringUnseenNote';
import {
  IterationExhaustedCard,
  UserStoppedNote,
  WorkflowStoppedCard,
} from './WorkflowStatusCards';
import {
  canPassOpenFileForToolCall,
  extractCopyableText,
  groupToolCallsForDisplay,
  toolCardPayload,
  visibleToolCalls,
} from './messageHelpers';
import type { RowDataProps } from './messageTypes';

/**
 * Renders a single message row in the conversation list.
 * Handles user/assistant message bubbles, thinking content,
 * tool calls/results, status cards, round-end delivery receipts,
 * copy/feedback actions, and timestamps.
 *
 * Consecutive messages from the same role are grouped together with
 * the timestamp only shown on the last message in a role group.
 */
export const MessageRow = React.memo(function MessageRow({
  message,
  replyAnchor,
  onConversationAction,
  actionsBusy,
  previousRole,
  nextRole,
  formatTime,
  onUndo,
  onRestoreDeletion,
  onOpenFile,
  onOpenAIMemory,
  onSubmitFeedback,
  isFeedbackPending,
  showDailyCount = true,
  onIterationAssistAction,
  nextStepsBlocked = false,
  onReturnSteeringToInput,
}: RowDataProps): React.ReactElement {
  const { t, i18n } = useTranslation(['chat']);
  const english = i18n?.language?.startsWith("en");
  const [editing, setEditing] = useState<string | null>(null);
  const anchor = message.backendMessageId || replyAnchor;
  const showResume = !nextRole && !nextStepsBlocked && message.backendMessageId &&
    (message.stopOutcome?.reason === 'error' || message.stopOutcome?.reason === 'client_disconnected') &&
    onConversationAction;
  const selectedText = message.references?.selected_text;
  const uploadIds = message.references?.chat_attachment_ids;
  const uploadNames = message.references?.chat_upload_names;
  const quotes = message.references?.text_quotes;
  const actionStyle = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[hsl(var(--text-secondary))] hover:bg-[hsl(var(--bg-tertiary))] disabled:opacity-40 md:h-7 md:w-7';
  const { isMobile, switchToEditor } = useMobileLayout();
  // Phones keep the chat in front while the AI writes; the latest round that wrote files offers
  // the manuscript and opens the latest written file (even after a reload or device switch).
  const showReadWritten = isMobile
    && nextRole === undefined
    && message.role === 'assistant'
    && message.stopOutcome?.reason === 'completed'
    && message.stopOutcome.writtenFiles.length > 0;
  const readWrittenTarget = showReadWritten
    ? [...(message.stopOutcome?.writtenFiles ?? [])]
      .reverse()
      .find((file): file is typeof file & { id: string } => Boolean(file.id))
    : undefined;
  const displayContent =
    message.role === 'assistant' ? stripThinkTags(message.content) : message.content;
  const hasDisplayContent = Boolean(displayContent && displayContent.trim());
  const quietIncompleteCard = message.stopOutcome?.reason === 'incomplete'
    ? message.displayItems?.find((item) => item.type === 'iteration_exhausted' && item.layer === 'empty_file_correction')
      ?? message.statusCards?.find((card) => card.type === 'iteration_exhausted' && card.layer === 'empty_file_correction')
    : undefined;
  // A round that dropped (the author left or lost the connection) after files were saved: the chat may
  // show little or nothing of it, so the receipt offers the saved files directly (at most three).
  const deliveredFiles = message.role === 'assistant'
    && message.stopOutcome?.reason === 'client_disconnected'
    && message.stopOutcome.savedOutput
    && onOpenFile
    ? message.stopOutcome.writtenFiles
      .filter((file): file is typeof file & { id: string } => Boolean(file.id))
      .slice(0, 3)
    : [];
  const orderedDisplayItems = quietIncompleteCard
    ? message.displayItems?.filter((item) => item !== quietIncompleteCard)
    : message.displayItems;
  const hasDisplayItems = message.role === 'assistant' && Boolean(orderedDisplayItems?.length);
  const hasVisibleIterationExhaustedCard = message.role === 'assistant' && (
    hasDisplayItems
      ? Boolean(orderedDisplayItems?.some((item) => item.type === 'iteration_exhausted'))
      : Boolean(message.statusCards?.some(
          (card) => card.type === 'iteration_exhausted'
            && !(message.stopOutcome?.reason === 'incomplete' && card.layer === 'empty_file_correction'),
        ))
  );
  const toolCalls = useMemo(() => visibleToolCalls(message.toolCalls), [message.toolCalls]);
  const toolResults = useMemo(() => visibleToolCalls(message.toolResults), [message.toolResults]);
  const shouldShowFeedbackActions =
    message.role === 'assistant' && Boolean(onSubmitFeedback) && !message.feedbackUnavailable;
  const canSubmitFeedback = shouldShowFeedbackActions && Boolean(message.backendMessageId);
  const selectedFeedbackVote = message.feedback?.vote;
  const isFeedbackDisabled = isFeedbackPending || !canSubmitFeedback;

  const copyableText = useMemo(
    () => message.role === 'user' && onConversationAction ? displayContent : extractCopyableText(message.role, hasDisplayItems, orderedDisplayItems, displayContent),
    [message.role, hasDisplayItems, orderedDisplayItems, displayContent, onConversationAction],
  );

  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopyReply = useCallback(async () => {
    if (!copyableText) return;
    try {
      await navigator.clipboard.writeText(copyableText);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 2000);
    } catch {
      toast.error(t('copyFailed', { ns: 'common', defaultValue: '复制失败，请手动复制' }));
    }
  }, [copyableText, t]);

  // Check if this is a consecutive message from the same role
  const isConsecutiveSameRole = previousRole === message.role;
  const isLastInRoleGroup = nextRole !== message.role;

  // Always show timestamp for the last message in a role group, or for standalone messages
  const shouldShowTimestamp = isLastInRoleGroup;
  const isUser = message.role === 'user';
  const hasFooterActions = shouldShowFeedbackActions || Boolean(copyableText) || Boolean(onConversationAction && anchor);
  const hasActiveFooterState = copied || Boolean(selectedFeedbackVote) || (shouldShowFeedbackActions && !canSubmitFeedback);

  const rowPaddingClass = isUser
    ? isConsecutiveSameRole
      ? 'pt-1 pb-1.5'
      : previousRole
        ? (isMobile ? 'pt-3.5 pb-1.5' : 'pt-4 pb-1.5')
        : 'pt-1 pb-1.5'
    : isConsecutiveSameRole
      ? 'pt-1 pb-2.5'
      : (isMobile ? 'pt-1.5 pb-2.5' : 'pt-2 pb-3');

  return (
    <div className={`cv-auto-chat-row group/msg flex flex-col ${isUser ? 'items-end' : 'items-stretch'} ${rowPaddingClass}`}>
      {/* Content */}
      <div className={isUser ? 'max-w-[88%] min-w-0' : 'w-full min-w-0 overflow-hidden'}>
        {isUser && onOpenFile && Array.isArray(uploadIds) && uploadIds.map((id, index) => {
          const name = typeof id === 'string' && uploadNames && typeof uploadNames === 'object'
            ? (uploadNames as Record<string, unknown>)[id] : null;
          const title = typeof name === 'string' ? name : (english ? 'Attachment ' : '附件 ') + (index + 1);
          return typeof id === 'string' && <button key={id} type="button"
            className="mb-1 inline-flex max-w-full items-center gap-1 rounded-lg bg-[hsl(var(--bg-tertiary))] px-2 py-1.5 text-xs"
            onClick={() => onOpenFile(id, "upload", title)}><Paperclip size={13} /><span className="truncate">{title}</span></button>;
        })}
        {isUser && Array.isArray(quotes) && quotes.map((quote, index) => (
          typeof quote?.text === 'string' && <blockquote key={index}
            className="mb-2 line-clamp-3 whitespace-pre-wrap break-words border-l-2 border-[hsl(var(--accent-primary))] pl-2 text-xs text-[hsl(var(--text-secondary))]">
            {typeof quote.fileTitle === "string" && <strong>{quote.fileTitle} · </strong>}{quote.text}
          </blockquote>
        ))}
        {isUser && typeof selectedText === 'string' && (
          <blockquote className="mb-2 line-clamp-3 whitespace-pre-wrap break-words border-l-2 border-[hsl(var(--accent-primary))] pl-2 text-xs text-[hsl(var(--text-secondary))]">{selectedText}</blockquote>
        )}
        {hasDisplayItems ? (
          <OrderedMessageItems
            items={orderedDisplayItems!}
            onUndo={onUndo}
            onRestoreDeletion={onRestoreDeletion}
            onOpenFile={onOpenFile}
            onOpenAIMemory={onOpenAIMemory}
            onIterationAssistAction={onIterationAssistAction}
            nextStepsBlocked={nextStepsBlocked}
            isStreaming={false}
            chatMessageId={message.backendMessageId}
          />
        ) : (
          hasDisplayContent && (
            <div className={isUser ? 'flex justify-end' : 'w-full'}>
              <div
                className={
                  isUser
                    ? `chat-message-bubble chat-message-bubble-user inline-block max-w-full text-sm ${
                        isMobile ? 'px-3.5 py-2' : 'px-3.5 py-2.5'
                      }`
                    : 'chat-message-bubble-ai w-full max-w-full text-sm'
                }
              >
                {message.role === 'assistant' ? (
                  <div className="markdown-content">
                    <LazyMarkdown>{displayContent}</LazyMarkdown>
                  </div>
                ) : (
                  <div className="whitespace-pre-wrap">
                    {displayContent}
                  </div>
                )}
              </div>
            </div>
          )
        )}
        {isUser && message.steeringUnseen && hasDisplayContent && (
          <div className="flex justify-end text-right">
            <SteeringUnseenNote text={message.content} onReturnToInput={onReturnSteeringToInput} />
          </div>
        )}

        {/* Tool calls */}
        {message.role === 'assistant' && !hasDisplayItems && toolCalls.length > 0 && (
          <div className={hasDisplayContent ? 'mt-2.5 space-y-2' : 'space-y-2'}>
            {toolCalls.map((toolCall, idx) => (
              <ToolResultCard
                key={idx}
                type={toolCall.status === 'pending' ? 'tool_call' : 'tool_result'}
                toolName={toolCall.tool_name}
                result={toolCardPayload(toolCall)}
                error={toolCall.status === 'error' ? toolCall.error : undefined}
                isPending={false}
                interrupted={toolCall.status === 'pending'}
                onUndo={onUndo}
                onRestoreDeletion={onRestoreDeletion}
                toolUseId={toolCall.id}
                chatMessageId={message.backendMessageId}
                onOpenFile={canPassOpenFileForToolCall(toolCall) ? onOpenFile : undefined}
                onOpenAIMemory={onOpenAIMemory}
              />
            ))}
          </div>
        )}

        {/* Tool results */}
        {message.role === 'assistant' && !hasDisplayItems && toolResults.length > 0 && (
          <div className="mt-2.5 space-y-2">
            {groupToolCallsForDisplay(toolResults, `${message.id}-res`).map((run) =>
              run.kind === 'readonly_group' ? (
                <ReadOnlyToolGroup
                  key={run.key}
                  calls={run.calls}
                  isStreaming={false}
                  onUndo={onUndo}
                  onRestoreDeletion={onRestoreDeletion}
                  chatMessageId={message.backendMessageId}
                  onOpenFile={onOpenFile}
                  onOpenAIMemory={onOpenAIMemory}
                />
              ) : (
                <ToolResultCard
                  key={run.key}
                  type="tool_result"
                  toolName={run.call.tool_name}
                  result={toolCardPayload(run.call)}
                  error={run.call.status === 'error' ? run.call.error : undefined}
                  onUndo={onUndo}
                  onRestoreDeletion={onRestoreDeletion}
                  toolUseId={run.call.id}
                  chatMessageId={message.backendMessageId}
                  onOpenFile={
                    run.call.status === 'success' || canPassOpenFileForToolCall(run.call)
                      ? onOpenFile
                      : undefined
                  }
                  onOpenAIMemory={onOpenAIMemory}
                />
              ),
            )}
          </div>
        )}

        {/* Status cards (e.g. clarification needed / iteration exhausted) */}
        {message.role === 'assistant' && !hasDisplayItems && message.statusCards && message.statusCards.length > 0 && (
          <div className="mt-2.5 space-y-2">
            {message.statusCards.map((card, idx) => {
              if (card.type === 'workflow_stopped' && card.reason === 'user_stopped') {
                return <UserStoppedNote key={`status-${idx}`} />;
              }
              if (card.type === 'workflow_stopped') {
                return (
                  <div key={`status-${idx}`} className="max-w-full">
                    <WorkflowStoppedCard stop={card} />
                  </div>
                );
              }

              if (card.type === 'iteration_exhausted') {
                if (message.stopOutcome?.reason === 'incomplete' && card.layer === 'empty_file_correction') return null;
                // 暂停（不是失败）：中性样式。
                return (
                  <div key={`status-${idx}`} className="max-w-full">
                    <IterationExhaustedCard card={card} onIterationAssistAction={onIterationAssistAction} nextStepsBlocked={nextStepsBlocked} />
                  </div>
                );
              }

              return null;
            })}
          </div>
        )}

        {/* Round-end delivery receipt (+ compact mobile jump-to-editor pill), chronologically after tool cards */}
        {message.role === 'assistant' && message.stopOutcome && (
          <>
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
              <RoundEndNote
                outcome={message.stopOutcome}
                showDailyCount={showDailyCount}
                nextStepsBlocked={nextStepsBlocked}
                pauseCardShown={hasVisibleIterationExhaustedCard}
                className="min-w-0"
              />
              {showReadWritten && (
                <button
                  type="button"
                  data-testid="read-written-files"
                  onClick={() => {
                    if (readWrittenTarget && onOpenFile) {
                      onOpenFile(readWrittenTarget.id, '', readWrittenTarget.title);
                    }
                    switchToEditor();
                  }}
                  className="relative inline-flex shrink-0 items-center gap-1 h-8 rounded-full border border-[hsl(var(--accent-primary)/0.28)] bg-[hsl(var(--accent-primary)/0.12)] px-3 text-xs font-medium text-[hsl(var(--info-text))] hover:bg-[hsl(var(--accent-primary)/0.2)] transition-colors active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--accent-primary))] focus-visible:ring-offset-1 focus-visible:ring-offset-[hsl(var(--bg-rail))] before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
                >
                  <span>{t('chat:panel.readWrittenFiles')}</span>
                  <ArrowRight size={13} className="shrink-0" aria-hidden="true" />
                </button>
              )}
            </div>
            {showResume && anchor && (
              <button
                type="button"
                disabled={actionsBusy}
                className={`mt-2 ${CHAT_CARD_PRIMARY_BUTTON}`}
                onClick={() => void onConversationAction("continue", anchor)}
              >
                {t('workflow.actionContinue', { ns: 'chat' })}
              </button>
            )}
            {quietIncompleteCard && !nextStepsBlocked && (
              <div className="mt-2">
                <button
                  type="button"
                  className={CHAT_CARD_PRIMARY_BUTTON}
                  onClick={() => onIterationAssistAction?.('continue', quietIncompleteCard)}
                >
                  {t('workflow.actionContinue', { ns: 'chat' })}
                </button>
              </div>
            )}
            {deliveredFiles.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2" data-testid="round-delivery-receipt">
                {deliveredFiles.map((file) => (
                  <button
                    key={file.id}
                    type="button"
                    className={`max-w-full text-left break-words ${CHAT_CARD_SECONDARY_BUTTON}`}
                    onClick={() => onOpenFile?.(file.id, '', file.title)}
                  >
                    {t('panel.openWrittenFile', { ns: 'chat', title: file.title })}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {/* Footer: borderless ghost actions + muted timestamp on one compact row */}
        {editing !== null && anchor && onConversationAction && (
          <form className="mt-2 flex flex-wrap justify-end gap-2 text-xs" onSubmit={async event => {
            event.preventDefault();
            if (await onConversationAction("edit", anchor, editing.trim())) setEditing(null);
          }}>
            <textarea autoFocus rows={4} className="w-full min-w-0 rounded-lg border bg-transparent p-2 text-sm"
              aria-label={english ? "Edit message" : "编辑消息"} value={editing}
              onChange={event => setEditing(event.target.value)} />
            <button type="button" onClick={() => setEditing(null)}>{english ? "Cancel" : "取消"}</button>
            <button type="submit" className={CHAT_CARD_PRIMARY_BUTTON} disabled={!editing.trim() || actionsBusy}>
              {english ? "Send in new branch" : "在新分支发送"}
            </button>
          </form>
        )}
        {(hasFooterActions || shouldShowTimestamp) && (
          <div
            className={`flex flex-wrap items-center gap-2 ${
              isUser
                ? 'justify-end mt-1 px-0.5'
                : hasFooterActions
                  ? 'justify-between mt-1.5'
                  : 'justify-start mt-1.5'
            }`}
          >
            {hasFooterActions && (
              <div
                className={`flex flex-wrap items-center gap-0.5 transition-opacity duration-[var(--duration-instant)] ease-[var(--ease-standard)] ${
                  hasActiveFooterState
                    ? 'opacity-100'
                    : 'opacity-100 md:opacity-0 md:group-hover/msg:opacity-100 md:group-focus-within/msg:opacity-100'
                }`}
              >
                {copyableText && (
                  <>
                    <button
                      type="button"
                      data-testid="copy-message-button"
                      onClick={() => { void handleCopyReply(); }}
                      aria-label={copied
                        ? t('message.copiedReply', { ns: 'chat', defaultValue: '已复制' })
                        : t('message.copyReply', { ns: 'chat', defaultValue: '复制回复' })}
                      title={copied
                        ? t('message.copiedReply', { ns: 'chat', defaultValue: '已复制' })
                        : t('message.copyReply', { ns: 'chat', defaultValue: '复制回复' })}
                      className={`inline-flex items-center justify-center rounded-md border transition-[transform,background-color,border-color,color] duration-[var(--duration-instant)] ease-[var(--ease-standard)] active:scale-95 motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--accent-primary)/0.6)] w-11 h-11 md:w-7 md:h-7 ${
                        copied
                          ? 'border-[hsl(var(--success)/0.35)] bg-[hsl(var(--success)/0.12)] text-[hsl(var(--success-text))]'
                          : 'border-transparent bg-transparent text-[hsl(var(--text-tertiary))] hover:bg-[hsl(var(--bg-tertiary))] hover:text-[hsl(var(--text-primary))]'
                      }`}
                    >
                      {copied ? (
                        <Check key="copied" size={14} className="motion-icon-pop" />
                      ) : (
                        <Copy key="copy" size={14} />
                      )}
                    </button>
                    <span role="status" aria-live="polite" className="sr-only">
                      {copied ? t('message.copiedReply', { ns: 'chat', defaultValue: '已复制' }) : ''}
                    </span>
                  </>
                )}
                {onConversationAction && anchor && (
                  <button type="button" className={actionStyle}
                    title={english ? "Branch from here" : "从这里创建分支"}
                    onClick={() => void onConversationAction(isUser && !message.backendMessageId ? "through-user" : "through", anchor)}><GitBranch size={14} /></button>
                )}
                {onConversationAction && anchor && !message.steering && (isUser ? (
                  <button type="button" disabled={actionsBusy} className={actionStyle}
                    title={english ? "Edit in new branch" : "编辑消息并创建分支"}
                    onClick={() => setEditing(message.content)}><Pencil size={14} /></button>
                ) : <>
                  <button type="button" disabled={actionsBusy} className={actionStyle}
                    title={english ? "Regenerate in new branch" : "在新分支重新生成"}
                    onClick={() => void onConversationAction("retry", anchor)}><RotateCw size={14} /></button>
                  {!nextRole && !showResume && <button type="button" disabled={actionsBusy} className={actionStyle}
                    title={english ? "Continue" : "继续生成"}
                    onClick={() => void onConversationAction("continue", anchor)}><Play size={14} /></button>}
                </>)}
                {shouldShowFeedbackActions && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        if (!canSubmitFeedback) return;
                        void onSubmitFeedback?.(message, 'up');
                      }}
                      disabled={isFeedbackDisabled}
                      aria-pressed={selectedFeedbackVote === 'up'}
                      aria-label={t('feedback.like', { ns: 'chat' })}
                      title={!canSubmitFeedback
                        ? t('feedback.pendingSave', { ns: 'chat' })
                        : t('feedback.like', { ns: 'chat' })}
                      className={`inline-flex items-center justify-center rounded-md border transition-[transform,background-color,border-color,color] duration-[var(--duration-instant)] ease-[var(--ease-standard)] active:scale-95 motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--accent-primary)/0.6)] w-11 h-11 md:w-7 md:h-7 ${
                        selectedFeedbackVote === 'up'
                          ? 'border-[hsl(var(--success)/0.35)] bg-[hsl(var(--success)/0.12)] text-[hsl(var(--success-text))]'
                          : 'border-transparent bg-transparent text-[hsl(var(--text-tertiary))] hover:bg-[hsl(var(--bg-tertiary))] hover:text-[hsl(var(--text-primary))]'
                      } ${isFeedbackDisabled ? 'cursor-not-allowed opacity-55' : ''}`}
                    >
                      <ThumbsUp key={selectedFeedbackVote === 'up' ? 'up-active' : 'up'} size={14} className={selectedFeedbackVote === 'up' ? 'motion-icon-pop' : undefined} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!canSubmitFeedback) return;
                        void onSubmitFeedback?.(message, 'down');
                      }}
                      disabled={isFeedbackDisabled}
                      aria-pressed={selectedFeedbackVote === 'down'}
                      aria-label={t('feedback.dislike', { ns: 'chat' })}
                      title={!canSubmitFeedback
                        ? t('feedback.pendingSave', { ns: 'chat' })
                        : t('feedback.dislike', { ns: 'chat' })}
                      className={`inline-flex items-center justify-center rounded-md border transition-[transform,background-color,border-color,color] duration-[var(--duration-instant)] ease-[var(--ease-standard)] active:scale-95 motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--accent-primary)/0.6)] w-11 h-11 md:w-7 md:h-7 ${
                        selectedFeedbackVote === 'down'
                          ? 'border-[hsl(var(--warning)/0.4)] bg-[hsl(var(--warning)/0.12)] text-[hsl(var(--warning-text))]'
                          : 'border-transparent bg-transparent text-[hsl(var(--text-tertiary))] hover:bg-[hsl(var(--bg-tertiary))] hover:text-[hsl(var(--text-primary))]'
                      } ${isFeedbackDisabled ? 'cursor-not-allowed opacity-55' : ''}`}
                    >
                      <ThumbsDown key={selectedFeedbackVote === 'down' ? 'down-active' : 'down'} size={14} className={selectedFeedbackVote === 'down' ? 'motion-icon-pop' : undefined} />
                    </button>
                    {!canSubmitFeedback && (
                      <span className="ml-1 text-xs text-[hsl(var(--text-secondary))]">
                        {t('feedback.pendingSave', { ns: 'chat' })}
                      </span>
                    )}
                  </>
                )}
              </div>
            )}
            {shouldShowTimestamp && (
              <div className="chat-timestamp shrink-0">
                {formatTime(message.timestamp)}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
