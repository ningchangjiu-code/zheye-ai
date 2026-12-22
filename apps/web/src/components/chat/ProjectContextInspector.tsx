import React, { useCallback, useEffect, useState } from "react";
import { BookOpen, Loader2, Search, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { writingContextApi, type WritingContextItem } from "../../lib/api";
import { ApiError } from "../../lib/apiClient";
import { Modal } from "../ui/Modal";
import { Button } from "../ui/Button";

interface ProjectContextInspectorProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  focusFileId?: string | null;
}

const typeLabel = (type: string, language: string | undefined): string => {
  if (language?.startsWith("zh")) {
    const labels: Record<string, string> = {
      draft: "正文",
      outline: "大纲",
      character: "人物",
      lore: "设定",
      snippet: "片段",
      document: "资料",
    };
    return labels[type] ?? "资料";
  }
  return type || "document";
};

const priorityLabel = (priority: string | null, language: string | undefined): string => {
  if (!priority) return "";
  if (language?.startsWith("zh")) {
    return ({ critical: "当前", constraint: "约束", relevant: "相关", inspiration: "灵感" } as Record<string, string>)[priority] ?? priority;
  }
  return priority;
};

export const ProjectContextInspector: React.FC<ProjectContextInspectorProps> = ({
  isOpen,
  onClose,
  projectId,
  focusFileId,
}) => {
  const { t, i18n } = useTranslation("chat");
  const [items, setItems] = useState<WritingContextItem[]>([]);
  const [totalAvailable, setTotalAvailable] = useState(0);
  const [tokenEstimate, setTokenEstimate] = useState(0);
  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!projectId) return;
      setLoading(true);
      setError(null);
      try {
        const response = await writingContextApi.get(projectId, {
          query: activeQuery,
          fileId: focusFileId,
          limit: 16,
          signal,
        });
        setItems(response.items);
        setTotalAvailable(response.total_available);
        setTokenEstimate(response.token_estimate);
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof ApiError ? cause.message : t("contextInspector.loadFailed"));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [activeQuery, focusFileId, projectId, t],
  );

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [isOpen, load]);

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    setActiveQuery(query.trim());
  };

  const content = (
    <div className="flex min-h-0 flex-col gap-4">
      <div className="rounded-xl border border-[hsl(var(--separator-color))] bg-[hsl(var(--bg-secondary))] px-3 py-2.5 text-xs text-[hsl(var(--text-secondary))]">
        <div className="flex items-center gap-2 text-[hsl(var(--text-primary))]">
          <Sparkles size={14} className="text-[hsl(var(--accent-primary))]" />
          <span>{t("contextInspector.description")}</span>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
          <span>{t("contextInspector.selected", { count: items.length, total: totalAvailable })}</span>
          <span>{t("contextInspector.tokens", { count: tokenEstimate })}</span>
        </div>
      </div>

      <form onSubmit={submitSearch} className="flex items-center gap-2">
        <label className="sr-only" htmlFor="project-context-query">{t("contextInspector.searchLabel")}</label>
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-[hsl(var(--separator-color))] bg-[hsl(var(--bg-primary))] px-3 focus-within:border-[hsl(var(--accent-primary))]">
          <Search size={15} className="shrink-0 text-[hsl(var(--text-secondary))]" />
          <input
            id="project-context-query"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("contextInspector.searchPlaceholder")}
            className="h-9 min-w-0 flex-1 bg-transparent text-sm text-[hsl(var(--text-primary))] outline-none placeholder:text-[hsl(var(--text-secondary))]"
          />
        </div>
        <Button type="submit" size="sm" disabled={loading}>{t("contextInspector.search")}</Button>
      </form>

      {loading && (
        <div className="flex min-h-32 items-center justify-center text-sm text-[hsl(var(--text-secondary))]" role="status">
          <Loader2 size={18} className="mr-2 animate-spin" />{t("contextInspector.loading")}
        </div>
      )}
      {!loading && error && (
        <div className="rounded-lg border border-[hsl(var(--error)/0.35)] bg-[hsl(var(--error)/0.08)] px-3 py-3 text-sm text-[hsl(var(--error-text))]">
          <p>{error}</p>
          <Button className="mt-2" size="sm" variant="secondary" onClick={() => void load()}>{t("contextInspector.retry")}</Button>
        </div>
      )}
      {!loading && !error && items.length === 0 && (
        <div className="flex min-h-32 items-center justify-center text-sm text-[hsl(var(--text-secondary))]">{t("contextInspector.empty")}</div>
      )}
      {!loading && !error && items.length > 0 && (
        <div className="min-h-0 space-y-2 overflow-y-auto pr-1" data-testid="project-context-items">
          {items.map((item) => (
            <article key={`${item.id}-${item.title}`} className="rounded-xl border border-[hsl(var(--separator-color))] bg-[hsl(var(--bg-primary))] px-3 py-2.5">
              <div className="flex items-start gap-2">
                <BookOpen size={15} className="mt-0.5 shrink-0 text-[hsl(var(--text-secondary))]" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="min-w-0 truncate text-sm font-medium text-[hsl(var(--text-primary))]">{item.title}</h3>
                    <span className="text-[11px] text-[hsl(var(--text-secondary))]">{typeLabel(item.type, i18n.resolvedLanguage)}</span>
                    {item.priority && <span className="text-[11px] text-[hsl(var(--accent-primary))]">{priorityLabel(item.priority, i18n.resolvedLanguage)}</span>}
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-[hsl(var(--text-secondary))]">{item.content_snippet}</p>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={t("contextInspector.title")}
      description={t("contextInspector.description")}
      size="lg"
      bodyClassName="max-h-[min(76vh,680px)] overflow-y-auto"
    >
      {content}
    </Modal>
  );
};

