/**
 * Collapsible list of explicit context items (attachments & quotes) sent with a turn.
 *
 * @module components/chat/ContextItemsView
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../ui/Badge';
import { AnimatedCollapse } from '../ui/AnimatedCollapse';
import type { AgentContextItem } from '../../types';
import { CHAT_CARD_SURFACE } from '../chatCardStyles';
import {
  contextItemTitle,
  contextOriginBadge,
  contextTypeLabel,
  visibleContextItems,
} from './messageHelpers';

const ContextItemCard: React.FC<{
  item: AgentContextItem;
  onOpenFile?: (fileId: string, fileType: string, title: string) => void;
}> = ({ item, onOpenFile }) => {
  const { t } = useTranslation(['chat']);
  const [expanded, setExpanded] = React.useState(false);
  const origin = contextOriginBadge(item, t);
  const sourceFileId = typeof item.metadata?.file_id === 'string' ? item.metadata.file_id : item.id;
  const sourceFileType = typeof item.metadata?.file_type === 'string' ? item.metadata.file_type : '';
  const sourceTitle = contextItemTitle(item);
  const canOpenSource = Boolean(onOpenFile && (item.type !== 'quote' || item.metadata?.file_id));

  return (
    <div data-testid="context-item-card" className={`${CHAT_CARD_SURFACE} overflow-hidden`}>
      <div className={`flex min-w-0 items-center gap-1.5 px-3 py-1.5 ${expanded ? 'rounded-t-xl' : 'rounded-xl'}`}>
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-label={`${t('context.label', { ns: 'chat' })}: ${sourceTitle}`}
          className="flex min-h-9 min-w-0 flex-1 cursor-pointer select-none items-center gap-2 text-left text-xs text-[hsl(var(--text-primary))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--accent-primary))]"
        >
          <svg
            aria-hidden="true"
            className={`w-3 h-3 text-[hsl(var(--text-secondary))] motion-chevron shrink-0 ${expanded ? 'rotate-90' : ''}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          <Badge className="shrink-0 max-w-28 [&>span]:truncate">
            {contextTypeLabel(item, t)}
          </Badge>
          <span className="min-w-0 flex-1 truncate">{sourceTitle}</span>
          <Badge variant={origin.variant} className="shrink-0 max-w-28 [&>span]:truncate">
            {origin.label}
          </Badge>
        </button>
        {canOpenSource && (
          <button
            type="button"
            onClick={() => onOpenFile?.(sourceFileId, sourceFileType, sourceTitle)}
            className="shrink-0 rounded-md px-2 py-1.5 text-[11px] text-[hsl(var(--text-secondary))] underline decoration-transparent underline-offset-2 hover:text-[hsl(var(--text-primary))] hover:decoration-current focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[hsl(var(--accent-primary))]"
          >
            {t('context.openSource', { defaultValue: '打开原文' })}
          </button>
        )}
      </div>

      <AnimatedCollapse open={expanded} fast>
        <div className="border-t border-[hsl(var(--separator-color))] px-3 py-2.5">
          <div className="text-xs leading-relaxed text-[hsl(var(--text-primary))] whitespace-pre-wrap break-words max-h-40 overflow-auto">
            {item.content}
          </div>
        </div>
      </AnimatedCollapse>
    </div>
  );
};

/**
 * Displays a collapsible list of explicit context items (attachments & quotes) sent with the turn.
 */
export const ContextItemsView: React.FC<{
  items: AgentContextItem[];
  onOpenFile?: (fileId: string, fileType: string, title: string) => void;
}> = ({ items, onOpenFile }) => {
  const { t } = useTranslation(['chat']);
  const [isOpen, setIsOpen] = React.useState(false);
  const visibleItems = visibleContextItems(items);
  if (visibleItems.length === 0) return null;

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        className="cursor-pointer select-none min-h-11 md:min-h-0 -my-1.5 md:my-0 rounded text-xs text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--text-primary))] transition-colors flex items-center gap-1 w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--accent-primary))]"
      >
        <svg
          aria-hidden="true"
          className={`w-3 h-3 shrink-0 motion-chevron ${isOpen ? 'rotate-180' : ''}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
        <span>
          {t('context.label', { ns: 'chat' })}
          <span className="ml-1 tabular-nums">({visibleItems.length})</span>
        </span>
      </button>

      <AnimatedCollapse open={isOpen} fast>
        <div className="mt-2 space-y-1.5">
          {visibleItems.map((item, index) => (
            <ContextItemCard key={item.id || `${item.type}-${index}`} item={item} onOpenFile={onOpenFile} />
          ))}
        </div>
      </AnimatedCollapse>
    </div>
  );
};
