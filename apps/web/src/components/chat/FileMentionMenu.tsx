import React from "react";
import { FileText, Folder, LoaderCircle, Search } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface ProjectMention {
  id: string;
  title: string;
  file_type: string;
  path: string;
}

// eslint-disable-next-line react-refresh/only-export-components
export const filterProjectMentions = (items: ProjectMention[], query: string): ProjectMention[] => {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return items
    .filter((item) => !normalizedQuery || `${item.title} ${item.path}`.toLocaleLowerCase().includes(normalizedQuery))
    .slice(0, 30);
};

interface FileMentionMenuProps {
  items: ProjectMention[];
  query: string;
  activeIndex: number;
  loading: boolean;
  error: boolean;
  onSelect: (item: ProjectMention) => void;
}

export const FileMentionMenu: React.FC<FileMentionMenuProps> = ({
  items,
  query,
  activeIndex,
  loading,
  error,
  onSelect,
}) => {
  const { t, i18n } = useTranslation(["chat"]);
  const isChinese = (i18n.resolvedLanguage || i18n.language || "").startsWith("zh");
  const filteredItems = filterProjectMentions(items, query);

  return (
    <div
      role="listbox"
      aria-label={t("chat:input.mentionListLabel", { defaultValue: "作品资料" })}
      className="absolute bottom-[calc(100%+0.6rem)] left-0 z-50 w-full max-w-[min(24rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-[hsl(var(--border-color))] bg-[hsl(var(--bg-secondary))] shadow-[0_12px_32px_hsl(25_18%_14%/0.14)]"
      data-testid="file-mention-menu"
    >
      <div className="flex items-center gap-2 border-b border-[hsl(var(--separator-color))] px-3 py-2 text-[11px] text-[hsl(var(--text-secondary))]">
        <Search size={12} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">
          {query
            ? t("chat:input.mentionSearchTitle", { query, defaultValue: isChinese ? `引用“${query}”` : `Reference “${query}”` })
            : t("chat:input.mentionTitle", { defaultValue: isChinese ? "引用作品中的文件或文件夹" : "Reference a file or folder" })}
        </span>
        <kbd className="rounded border border-[hsl(var(--border-color))] px-1 py-0.5 font-mono text-[10px]">Esc</kbd>
      </div>
      {loading ? (
        <div className="flex items-center gap-2 px-3 py-3 text-xs text-[hsl(var(--text-secondary))]">
          <LoaderCircle size={14} className="animate-spin" />
          {t("chat:input.mentionLoading", { defaultValue: isChinese ? "正在读取目录" : "Loading project files" })}
        </div>
      ) : error ? (
        <p className="px-3 py-3 text-xs text-[hsl(var(--text-secondary))]">
          {t("chat:input.mentionLoadError", { defaultValue: isChinese ? "目录暂时无法读取，请稍后再试。" : "The file list could not be loaded. Try again." })}
        </p>
      ) : filteredItems.length > 0 ? (
        <div className="max-h-64 overflow-y-auto p-1">
          {filteredItems.map((item, index) => {
            const isFolder = item.file_type === "folder";
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onSelect(item)}
                className={`flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                  index === activeIndex
                    ? "bg-[hsl(var(--bg-tertiary))] text-[hsl(var(--text-primary))]"
                    : "text-[hsl(var(--text-primary))] hover:bg-[hsl(var(--bg-tertiary)/0.75)]"
                }`}
              >
                {isFolder ? <Folder size={14} className="shrink-0 text-[hsl(var(--text-secondary))]" /> : <FileText size={14} className="shrink-0 text-[hsl(var(--text-secondary))]" />}
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
                {item.path && <span className="max-w-[45%] truncate text-[10px] text-[hsl(var(--text-secondary))]">{item.path}</span>}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="px-3 py-3 text-xs text-[hsl(var(--text-secondary))]">
          {t("chat:input.mentionEmpty", { defaultValue: isChinese ? "没有匹配的资料。" : "No matching files." })}
        </p>
      )}
    </div>
  );
};
