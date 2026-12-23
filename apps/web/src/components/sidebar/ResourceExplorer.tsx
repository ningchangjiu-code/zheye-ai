import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  History,
  Lightbulb,
  MessageCircle,
  MoreHorizontal,
  Pin,
  Plus,
  Search,
  Star,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useOptionalAuth } from "../../contexts/AuthContext";
import { useMaterialAttachment } from "../../contexts/MaterialAttachmentContext";
import { useFileSearchContext } from "../../contexts/FileSearchContext";
import { useMobileLayout } from "../../contexts/MobileLayoutContext";
import { useProject } from "../../contexts/ProjectContext";
import { fileApi, exportApi } from "../../lib/api";
import { toast } from "../../lib/toast";
import { flushOpenEditor } from "../../lib/editorSaveTracker";
import { useFileSearch } from "../../hooks/useFileSearch";
import { useDraftImport } from "../../hooks/useDraftImport";
import { UploadProgressBar } from "../UploadProgressBar";
import type { UploadProgress } from "../../lib/resumableUpload";
import { useFileTree } from "../../hooks/useFileTree";
import { inferFolderFileType } from "../../lib/folderTypeMap";
import { FileVersionHistory } from "../FileVersionHistory";
import { Button } from "../ui/Button";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { Modal } from "../ui/Modal";
import {
  collectDescendantIds,
  collectFolders,
  resourceExplorerApi,
  type DeletedResource,
  type ResourceSearchResult,
} from "../../folio/resourceExplorerApi";
import type { FileTreeNode } from "../../types";

type ViewMode = "chapters" | "all";
type ResourceFilter = "all" | "favorites" | "recent";
type NewResourceType = "folder" | "draft" | "script" | "outline" | "character" | "lore" | "snippet" | "document";
type ResourceMeta = Record<string, unknown>;

const RESOURCE_ICONS: Record<string, LucideIcon> = {
  book: BookOpen,
  file: FileText,
  folder: Folder,
  idea: Lightbulb,
  person: Users,
};

const IMPORTABLE_TEXT_EXTENSIONS = new Set([".txt", ".md", ".json", ".yaml", ".yml", ".csv"]);
const RECENT_LIMIT = 12;

async function decodeImport(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const bom = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
    : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
  for (const encoding of bom ? [bom] : ["utf-8", "gb18030"]) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      if (!text.includes("\0")) return text;
    } catch {
      // Some Windows text editors save Chinese novels as GBK without a BOM.
    }
  }
  throw new Error(`${file.name} 无法识别文本编码，请另存为 UTF-8 后重试。`);
}

const STATUS_LABELS = {
  canon: ["正式设定", "Canon"],
  discussion: ["讨论稿", "Discussion"],
  candidate: ["候选方案", "Candidate"],
  discarded: ["废弃方案", "Discarded"],
} as const;

type ResourceStatus = keyof typeof STATUS_LABELS;

function readStatus(node: FileTreeNode) {
  const status = node.metadata?.folio_status;
  return typeof status === "string" && Object.hasOwn(STATUS_LABELS, status) ? status as ResourceStatus : "";
}

function StatusSelect({ value, english, onSelect, disabled }: {
  value: ResourceStatus | "";
  english: boolean;
  disabled?: boolean;
  onSelect: (value: ResourceStatus | "") => void;
}) {
  return (
    <label className="flex items-center justify-between gap-2 px-3 py-1 text-xs">
      {english ? "Status" : "资料状态"}
      <select disabled={disabled} value={value} onChange={(event) => onSelect(event.target.value as ResourceStatus | "")}
        className="min-h-8 rounded border bg-[hsl(var(--bg-canvas))] px-1">
        <option value="">{english ? "Unmarked" : "未标记"}</option>
        {Object.entries(STATUS_LABELS).map(([id, names]) => <option key={id} value={id}>{names[english ? 1 : 0]}</option>)}
      </select>
    </label>
  );
}

interface ResourceExplorerProps {
  className?: string;
  /** When provided, the workspace sidebar owns the directory/resource switch. */
  view?: ViewMode;
}

interface NewResourceDialogState {
  type: NewResourceType;
  parentId: string | null;
}

interface TreeRowProps {
  node: FileTreeNode;
  depth: number;
  expanded: boolean;
  selected: boolean;
  selectedForBatch: boolean;
  batchMode: boolean;
  renaming: boolean;
  renameValue: string;
  actionBusy: boolean;
  contextOpen: boolean;
  onToggleFolder: (id: string) => void;
  onOpen: (node: FileTreeNode) => void;
  onSelectForBatch: (id: string) => void;
  onRenameChange: (value: string) => void;
  onRenameStart: (node: FileTreeNode) => void;
  onRenameCommit: (node: FileTreeNode) => void;
  onRenameCancel: () => void;
  onSetFavorite: (node: FileTreeNode, value: boolean) => void;
  onSetPinned: (node: FileTreeNode, value: boolean) => void;
  onSetIcon: (node: FileTreeNode, icon: string) => void;
  onStatus: (node: FileTreeNode, status: ResourceStatus | "") => void;
  onDiscuss: (node: FileTreeNode) => void;
  english: boolean;
  onDelete: (node: FileTreeNode) => void;
  onMove: (node: FileTreeNode) => void;
  onCreateChild: (node: FileTreeNode) => void;
  onShowHistory: (node: FileTreeNode) => void;
  onToggleContext: (id: string | null) => void;
  onDragStart: (node: FileTreeNode) => void;
  onDrop: (node: FileTreeNode) => void;
  dragOverId: string | null;
  onDragOver: (id: string | null) => void;
  t: (key: string, options?: Record<string, unknown>) => string;
  children?: React.ReactNode;
}

function getResourceMetadata(node: FileTreeNode): ResourceMeta {
  return node.metadata && typeof node.metadata === "object" ? node.metadata : {};
}

function getTreeNode(nodes: FileTreeNode[], targetId: string): FileTreeNode | null {
  for (const node of nodes) {
    if (node.id === targetId) return node;
    const child = getTreeNode(node.children ?? [], targetId);
    if (child) return child;
  }
  return null;
}

function getParentPath(nodes: FileTreeNode[], targetId: string, ancestors: string[] = []): string[] | null {
  for (const node of nodes) {
    if (node.id === targetId) return ancestors;
    const found = getParentPath(node.children ?? [], targetId, [...ancestors, node.title]);
    if (found) return found;
  }
  return null;
}

function sortResourceNodes(nodes: FileTreeNode[]): FileTreeNode[] {
  return [...nodes].sort((left, right) => {
    const leftMetadata = getResourceMetadata(left);
    const rightMetadata = getResourceMetadata(right);
    const leftPin = leftMetadata.folio_pinned === true ? 1 : 0;
    const rightPin = rightMetadata.folio_pinned === true ? 1 : 0;
    if (leftPin !== rightPin) return rightPin - leftPin;
    const leftFavorite = leftMetadata.folio_favorite === true ? 1 : 0;
    const rightFavorite = rightMetadata.folio_favorite === true ? 1 : 0;
    if (leftFavorite !== rightFavorite) return rightFavorite - leftFavorite;
    if (left.order !== right.order) return left.order - right.order;
    return left.title.localeCompare(right.title);
  });
}

function filterTree(
  nodes: FileTreeNode[],
  predicate: (node: FileTreeNode) => boolean,
): FileTreeNode[] {
  const result: FileTreeNode[] = [];
  for (const node of nodes) {
    const children = filterTree(node.children ?? [], predicate);
    if (predicate(node) || children.length > 0) result.push({ ...node, children });
  }
  return result;
}

function readRecent(scope: string): string[] {
  if (!scope) return [];
  try {
    const value = localStorage.getItem(`zheye_recent_resources:${scope}`);
    const parsed: unknown = value ? JSON.parse(value) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

const ResourceTreeRow: React.FC<TreeRowProps> = ({
  node,
  depth,
  expanded,
  selected,
  selectedForBatch,
  batchMode,
  renaming,
  renameValue,
  actionBusy,
  contextOpen,
  onToggleFolder,
  onOpen,
  onSelectForBatch,
  onRenameChange,
  onRenameStart,
  onRenameCommit,
  onRenameCancel,
  onSetFavorite,
  onSetPinned,
  onSetIcon,
  onStatus,
  onDiscuss,
  english,
  onDelete,
  onMove,
  onCreateChild,
  onShowHistory,
  onToggleContext,
  onDragStart,
  onDrop,
  dragOverId,
  onDragOver,
  t,
  children,
}) => {
  const metadata = getResourceMetadata(node);
  const status = readStatus(node);
  const favorite = metadata.folio_favorite === true;
  const pinned = metadata.folio_pinned === true;
  const CustomIcon = typeof metadata.folio_icon === "string" ? RESOURCE_ICONS[metadata.folio_icon] : undefined;
  const DefaultIcon = node.file_type === "folder"
    ? expanded ? FolderOpen : Folder
    : node.file_type === "draft" || node.file_type === "script"
      ? BookOpen
      : node.file_type === "character"
        ? Users
        : node.file_type === "lore"
          ? Lightbulb
          : FileText;
  const Icon = CustomIcon ?? DefaultIcon;
  const isFolder = node.file_type === "folder";

  return (
    <div className="relative" role="treeitem" aria-level={depth + 1} aria-expanded={isFolder ? expanded : undefined} aria-selected={selected}>
      <div
        draggable={!renaming && !batchMode}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", node.id);
          onDragStart(node);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          onDragOver(node.id);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onDragOver(null);
        }}
        onDrop={(event) => {
          event.preventDefault();
          onDragOver(null);
          onDrop(node);
        }}
        className={`group flex min-h-9 items-center gap-1.5 border-l-2 pr-1 transition-colors ${
          selected ? "border-[hsl(var(--accent-primary))] bg-[hsl(var(--accent-primary)/0.08)]" : "border-transparent hover:bg-[hsl(var(--bg-tertiary)/0.72)]"
        } ${dragOverId === node.id ? "bg-[hsl(var(--accent-primary)/0.12)] ring-1 ring-inset ring-[hsl(var(--accent-primary)/0.36)]" : ""}`}
        style={{ paddingLeft: `min(${depth * 16 + 4}px, 25%)` }}
      >
        {isFolder ? (
          <button
            type="button"
            aria-label={expanded ? t("editor:resourceExplorer.collapse") : t("editor:resourceExplorer.expand")}
            onClick={() => onToggleFolder(node.id)}
            className="flex h-6 w-6 shrink-0 items-center justify-center text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--text-primary))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--accent-primary))]"
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        ) : batchMode ? (
          <input
            type="checkbox"
            aria-label={t("editor:resourceExplorer.selectItem", { title: node.title })}
            checked={selectedForBatch}
            onChange={() => onSelectForBatch(node.id)}
            className="ml-1 h-3.5 w-3.5 shrink-0 accent-[hsl(var(--accent-primary))]"
          />
        ) : (
          <span className="w-6 shrink-0" />
        )}

        {renaming ? (
          <input
            autoFocus
            value={renameValue}
            onChange={(event) => onRenameChange(event.target.value)}
            onBlur={() => onRenameCommit(node)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Enter") onRenameCommit(node);
              if (event.key === "Escape") onRenameCancel();
            }}
            aria-label={t("editor:resourceExplorer.renameItem", { title: node.title })}
            className="min-w-0 flex-1 rounded-sm border border-[hsl(var(--accent-primary))] bg-[hsl(var(--bg-primary))] px-1.5 py-0.5 text-[13px] text-[hsl(var(--text-primary))] outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => isFolder ? onToggleFolder(node.id) : onOpen(node)}
            onDoubleClick={() => onRenameStart(node)}
            className={`flex min-w-0 flex-1 items-center gap-2 py-1 text-left text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--accent-primary))] ${selected ? "font-medium text-[hsl(var(--accent-primary))]" : "text-[hsl(var(--text-primary))]"}`}
            title={node.title}
          >
            <Icon size={15} className="shrink-0 text-[hsl(var(--text-secondary))]" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{node.title}</span>
            {status && <small className="fy-resource-status">{STATUS_LABELS[status][english ? 1 : 0]}</small>}
            {pinned && <Pin size={12} className="shrink-0 text-[hsl(var(--text-secondary))]" aria-label={t("editor:resourceExplorer.pinned")} />}
            {favorite && <Star size={12} className="shrink-0 text-[hsl(var(--accent-primary))]" aria-label={t("editor:resourceExplorer.favorite")} />}
          </button>
        )}

        {!renaming && !batchMode && (
          <div data-resource-menu className="relative flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100" onKeyDown={(event) => {
            if (event.key === "Escape") onToggleContext(null);
          }}>
            {isFolder && (
              <button
                type="button"
                aria-label={t("editor:resourceExplorer.createInside", { title: node.title })}
                title={t("editor:resourceExplorer.createInside", { title: node.title })}
                onClick={() => onCreateChild(node)}
                className="flex h-7 w-7 items-center justify-center text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--accent-primary))]"
              >
                <Plus size={14} />
              </button>
            )}
            <button
              type="button"
              aria-label={t("editor:resourceExplorer.moreActions", { title: node.title })}
              aria-expanded={contextOpen}
              onClick={() => onToggleContext(contextOpen ? null : node.id)}
              className="flex h-7 w-7 items-center justify-center text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--text-primary))]"
            >
              <MoreHorizontal size={15} />
            </button>
            {contextOpen && (
              <div className="absolute right-0 top-full z-30 w-48 max-h-[50vh] overflow-auto rounded-lg border border-[hsl(var(--border-color))] bg-[hsl(var(--bg-secondary))] py-1 shadow-lg" role="menu" aria-label={node.title}>
                <ContextAction label={english ? "Discuss with AI" : "和 AI 讨论"} icon={<MessageCircle size={14} />} onClick={() => onDiscuss(node)} />
                {!isFolder && <StatusSelect value={status} disabled={actionBusy} english={english} onSelect={(value) => onStatus(node, value)} />}
                <ContextAction label={t("editor:resourceExplorer.rename")} onClick={() => onRenameStart(node)} />
                <ContextAction label={favorite ? t("editor:resourceExplorer.removeFavorite") : t("editor:resourceExplorer.addFavorite")} onClick={() => onSetFavorite(node, !favorite)} />
                <ContextAction label={pinned ? t("editor:resourceExplorer.unpin") : t("editor:resourceExplorer.pin")} onClick={() => onSetPinned(node, !pinned)} />
                <ContextAction label={t("editor:resourceExplorer.move")} onClick={() => onMove(node)} />
                <ContextAction label={t("editor:resourceExplorer.changeIcon")} onClick={() => onSetIcon(node, metadata.folio_icon === "idea" ? "file" : "idea")} />
                {!isFolder && <ContextAction label={t("editor:resourceExplorer.history")} icon={<History size={14} />} onClick={() => onShowHistory(node)} />}
                <ContextAction label={t("common:delete")} danger onClick={() => onDelete(node)} />
              </div>
            )}
          </div>
        )}

        {renaming && (
          <span className="flex shrink-0 items-center" onMouseDown={(event) => event.preventDefault()}>
            <button type="button" aria-label={t("common:confirm")} onClick={() => onRenameCommit(node)} disabled={actionBusy} className="flex h-7 w-7 items-center justify-center text-[hsl(var(--accent-primary))] disabled:opacity-50"><Check size={14} /></button>
            <button type="button" aria-label={t("common:cancel")} onClick={onRenameCancel} className="flex h-7 w-7 items-center justify-center text-[hsl(var(--text-secondary))]"><X size={14} /></button>
          </span>
        )}
      </div>
      {isFolder && expanded && <div role="group">{children}</div>}
    </div>
  );
};

const ContextAction: React.FC<{
  label: string;
  onClick: () => void;
  danger?: boolean;
  icon?: React.ReactNode;
}> = ({ label, onClick, danger = false, icon }) => (
  <button
    type="button"
    role="menuitem"
    onClick={onClick}
    className={`flex min-h-8 w-full items-center gap-2 px-3 text-left text-xs hover:bg-[hsl(var(--bg-tertiary))] ${danger ? "text-[hsl(var(--error-text))]" : "text-[hsl(var(--text-primary))]"}`}
  >
    {icon}
    {label}
  </button>
);

export const ResourceExplorer: React.FC<ResourceExplorerProps> = (props) => {
  const { currentProjectId } = useProject();
  return <ProjectExplorer key={currentProjectId} {...props} />;
};

const ProjectExplorer: React.FC<ResourceExplorerProps> = ({ className = "", view }) => {
  const { t, i18n } = useTranslation(["editor", "common"]);
  const english = i18n?.language?.startsWith("en") ?? false;
  const { addMaterial, isMaterialAttached } = useMaterialAttachment();
  const { isSearchOpen, closeSearch } = useFileSearchContext();
  const { switchToEditor } = useMobileLayout();
  const searchInput = useRef<HTMLInputElement>(null);
  const auth = useOptionalAuth();
  const userId = auth?.user?.id ?? "";
  const { currentProject, currentProjectId, selectedItem, setSelectedItem } = useProject();
  const {
    tree,
    loading,
    isInitialLoad,
    loadError,
    loadData,
    expandedFolders,
    toggleFolder,
    handleSelect,
  } = useFileTree({ onSelectItem: switchToEditor });

  const scope = currentProjectId && userId ? `${userId}:${currentProjectId}` : "";
  const [modeState, setModeState] = useState<{ scope: string; mode: ViewMode }>({ scope: "", mode: "chapters" });
  const mode = view ?? (modeState.scope === scope ? modeState.mode : "chapters");
  const [filter, setFilter] = useState<ResourceFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [contentResults, setContentResults] = useState<ResourceSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [recentState, setRecentState] = useState<{ scope: string; ids: string[] }>({ scope: "", ids: [] });
  const recentIds = useMemo(
    () => (recentState.scope === scope ? recentState.ids : []),
    [recentState.ids, recentState.scope, scope],
  );
  const [trash, setTrash] = useState<DeletedResource[] | null>(null);
  const [trashLoading, setTrashLoading] = useState(false);
  const [trashFailed, setTrashFailed] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [newResource, setNewResource] = useState<NewResourceDialogState | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [newType, setNewType] = useState<NewResourceType>("folder");
  const [newParentId, setNewParentId] = useState("");
  const [newStatus, setNewStatus] = useState<ResourceStatus | "">("");
  const [creating, setCreating] = useState(false);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [contextId, setContextId] = useState<string | null>(null);
  const [history, setHistory] = useState<{ id: string; title: string } | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<FileTreeNode | null>(null);
  const [deleteManyOpen, setDeleteManyOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [moveItems, setMoveItems] = useState<FileTreeNode[]>([]);
  const [moveTargetId, setMoveTargetId] = useState("");
  const [moving, setMoving] = useState(false);
  const [progress, setProgress] = useState<UploadProgress>();
  const { importFiles, progress: draftProgress } = useDraftImport();
  const [importBusy, setImportBusy] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const searchRequestRef = useRef(0);

  const folderNodes = useMemo(() => collectFolders(tree), [tree]);
  const chapterRoot = useMemo(
    () => tree.find((node) => node.file_type === "folder" && (
      node.id.endsWith("-draft-folder") || node.id.endsWith("-script-folder") ||
      node.metadata?.folder_type === "draft" || node.metadata?.folder_type === "script"
    )) ?? null,
    [tree],
  );
  const resourceTree = useMemo(() => {
    const canonicalResourceSuffixes = [
      "-outline-folder",
      "-character-folder",
      "-lore-folder",
      "-plot-folder",
      "-material-folder",
    ];
    return tree.filter((node) => {
      if (node.id === chapterRoot?.id) return false;
      if (node.file_type !== "folder") return true;
      const isCanonicalResourceRoot = canonicalResourceSuffixes.some((suffix) => node.id.endsWith(suffix));
      return !isCanonicalResourceRoot || (node.children?.length ?? 0) > 0;
    });
  }, [chapterRoot?.id, tree]);
  const titleSearch = useFileSearch({ tree, query: searchQuery, maxResults: 50 });
  const chapterType = currentProject?.project_type === "screenplay" ? "script" : "draft";

  useEffect(() => {
    if (!isSearchOpen) return;
    if (showTrash) {
      setShowTrash(false);
      return;
    }
    searchInput.current?.focus();
    searchInput.current?.select();
  }, [isSearchOpen, showTrash]);

  useEffect(() => {
    if (!scope) return;
    setRecentState({ scope, ids: readRecent(scope) });
    try {
      const saved = localStorage.getItem(`zheye_resource_view:${scope}`);
      if (saved === "chapters" || saved === "all") setModeState({ scope, mode: saved });
    } catch {
      setModeState({ scope, mode: "chapters" });
    }
  }, [scope]);

  useEffect(() => {
    if (modeState.scope !== scope || !scope) return;
    try {
      localStorage.setItem(`zheye_resource_view:${scope}`, modeState.mode);
    } catch {
      // The selected view remains usable for this session when storage is unavailable.
    }
  }, [modeState, scope]);

  useEffect(() => {
    if (recentState.scope !== scope || !scope) return;
    try {
      localStorage.setItem(`zheye_recent_resources:${scope}`, JSON.stringify(recentState.ids));
    } catch {
      // Recent navigation is a convenience and remains available in memory.
    }
  }, [recentState, scope]);

  useEffect(() => {
    const query = searchQuery.trim();
    const requestId = ++searchRequestRef.current;
    if (!currentProjectId || query.length < 2) {
      setContentResults([]);
      setSearchLoading(false);
      setSearchFailed(false);
      return;
    }

    setSearchLoading(true);
    setSearchFailed(false);
    const timeout = window.setTimeout(() => {
      void resourceExplorerApi.search(currentProjectId, query, 50)
        .then((response) => {
          if (requestId !== searchRequestRef.current) return;
          setContentResults(response.results ?? []);
          setSearchFailed(false);
        })
        .catch(() => {
          if (requestId !== searchRequestRef.current) return;
          setSearchFailed(true);
          setContentResults([]);
        })
        .finally(() => {
          if (requestId === searchRequestRef.current) setSearchLoading(false);
        });
    }, 280);
    return () => window.clearTimeout(timeout);
  }, [currentProjectId, searchQuery]);

  useEffect(() => {
    const onDocumentPointer = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest("[data-resource-menu]")) setContextId(null);
    };
    document.addEventListener("pointerdown", onDocumentPointer);
    return () => document.removeEventListener("pointerdown", onDocumentPointer);
  }, []);

  const setMode = (nextMode: ViewMode) => {
    if (!view && scope) setModeState({ scope, mode: nextMode });
  };

  const recordRecent = useCallback((id: string) => {
    if (!scope) return;
    setRecentState((previous) => {
      const previousIds = previous.scope === scope ? previous.ids : [];
      return { scope, ids: [id, ...previousIds.filter((value) => value !== id)].slice(0, RECENT_LIMIT) };
    });
  }, [scope]);

  const openNode = useCallback((node: FileTreeNode) => {
    handleSelect(node.id, node.file_type, node.title);
    recordRecent(node.id);
    setContextId(null);
  }, [handleSelect, recordRecent]);

  const openTrash = async () => {
    if (!currentProjectId) return;
    setShowTrash(true);
    setTrashLoading(true);
    setTrashFailed(false);
    try {
      const response = await resourceExplorerApi.getTrash(currentProjectId);
      setTrash(response.files ?? []);
    } catch {
      setTrashFailed(true);
    } finally {
      setTrashLoading(false);
    }
  };

  const restoreTrashItem = async (item: DeletedResource) => {
    setBusyId(item.id);
    try {
      await fileApi.restore(item.id);
      setTrash((previous) => previous?.filter((file) => file.id !== item.id) ?? []);
      await loadData(false);
      toast.success(t("editor:resourceExplorer.restored"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("editor:resourceExplorer.restoreFailed"));
    } finally {
      setBusyId(null);
    }
  };

  const updateMetadata = async (node: FileTreeNode, patch: ResourceMeta) => {
    setBusyId(node.id);
    try {
      await fileApi.update(node.id, { metadata: patch }, { includeContent: false });
      await loadData(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("editor:resourceExplorer.updateFailed"));
    } finally {
      setBusyId(null);
      setContextId(null);
    }
  };

  const openCreateDialog = (type: NewResourceType, parentId: string | null) => {
    setNewResource({ type, parentId });
    setNewStatus("");
    setNewTitle("");
    setNewType(type);
    setNewParentId(parentId ?? "");
  };

  const createResource = async () => {
    if (!currentProjectId || !newResource || !newTitle.trim() || creating) return;
    setCreating(true);
    try {
      const created = await fileApi.create(currentProjectId, {
        title: newTitle.trim(),
        file_type: newType,
        parent_id: newParentId || undefined,
        content: "",
        ...(newStatus && newType !== "folder" ? { metadata: { folio_status: newStatus } } : {}),
      });
      await loadData(false);
      if (created.file_type !== "folder") openNode({ ...created, metadata: created.file_metadata ? JSON.parse(created.file_metadata) : null, children: [] });
      setNewResource(null);
      toast.success(t("editor:resourceExplorer.created"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("editor:resourceExplorer.createFailed"));
    } finally {
      setCreating(false);
    }
  };

  const startRename = (node: FileTreeNode) => {
    setContextId(null);
    setRenameId(node.id);
    setRenameValue(node.title);
  };

  const commitRename = async (node: FileTreeNode) => {
    if (renameId !== node.id || busyId) return;
    const title = renameValue.trim();
    if (!title || title === node.title) {
      setRenameId(null);
      return;
    }
    setBusyId(node.id);
    try {
      await fileApi.update(node.id, { title, base_revision: node.revision }, { includeContent: false });
      await loadData(false);
      if (selectedItem?.id === node.id) setSelectedItem({ ...selectedItem, title });
      setRenameId(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("editor:resourceExplorer.renameFailed"));
    } finally {
      setBusyId(null);
    }
  };

  const deleteNodes = async (nodes: FileTreeNode[]) => {
    if (!currentProjectId || deleting || nodes.length === 0) return;
    setDeleting(true);
    let succeeded = 0;
    try {
      for (const node of nodes) {
        try {
          await fileApi.delete(node.id, node.file_type === "folder");
          succeeded += 1;
          if (selectedItem && collectDescendantIds(node).has(selectedItem.id)) setSelectedItem(null);
        } catch (error) {
          toast.error(error instanceof Error ? error.message : t("editor:resourceExplorer.deleteFailed"));
        }
      }
      if (succeeded > 0) {
        await loadData(false);
        setSelectedIds(new Set());
        setSelectMode(false);
        setTrash(null);
      }
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
      setDeleteManyOpen(false);
    }
  };

  const setFavorite = (node: FileTreeNode, value: boolean) =>
    updateMetadata(node, { folio_favorite: value });

  const setPinned = (node: FileTreeNode, value: boolean) =>
    updateMetadata(node, { folio_pinned: value });

  const setIcon = (node: FileTreeNode, icon: string) =>
    updateMetadata(node, { folio_icon: icon });

  const moveResourceNodes = async (nodes: FileTreeNode[], targetParentId: string | null) => {
    if (!currentProjectId || moving || nodes.length === 0) return;
    setMoving(true);
    let failed = 0;
    for (const node of nodes) {
      if (node.parent_id === targetParentId) continue;
      try {
        await resourceExplorerApi.move(node.id, targetParentId);
      } catch {
        failed += 1;
      }
    }
    await loadData(false);
    setMoving(false);
    setMoveItems([]);
    setSelectedIds(new Set());
    setSelectMode(false);
    if (failed > 0) toast.error(t("editor:resourceExplorer.movePartial", { count: failed }));
    else toast.success(t("editor:resourceExplorer.moved"));
  };

  const startMove = (nodes: FileTreeNode[]) => {
    setContextId(null);
    setMoveItems(nodes);
    setMoveTargetId(nodes.length === 1 ? nodes[0].parent_id ?? "" : "");
  };

  const toggleBatchSelection = (id: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedNodes = useMemo(
    () => [...selectedIds].map((id) => getTreeNode(tree, id)).filter((node): node is FileTreeNode => Boolean(node)),
    [selectedIds, tree],
  );

  const discardNestedSelection = (nodes: FileTreeNode[]) => {
    const selected = new Set(nodes.map((node) => node.id));
    return nodes.filter((node) => {
      let parentId = node.parent_id;
      while (parentId) {
        if (selected.has(parentId)) return false;
        parentId = getTreeNode(tree, parentId)?.parent_id ?? null;
      }
      return true;
    });
  };

  const performDrop = async (target: FileTreeNode) => {
    if (!draggingId || draggingId === target.id) return;
    const source = getTreeNode(tree, draggingId);
    if (!source) return;
    const targetParentId = target.file_type === "folder" ? target.id : target.parent_id;
    if (source.file_type === "folder" && targetParentId && collectDescendantIds(source).has(targetParentId)) {
      toast.error(t("editor:resourceExplorer.invalidMove"));
      setDraggingId(null);
      return;
    }

    if (target.file_type === "folder" && source.parent_id !== target.id) {
      try {
        await resourceExplorerApi.move(source.id, target.id);
        await loadData(false);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t("editor:resourceExplorer.moveFailed"));
      }
      setDraggingId(null);
      return;
    }

    if (source.parent_id !== target.parent_id || !source.parent_id) {
      try {
        await resourceExplorerApi.move(source.id, targetParentId);
        await loadData(false);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t("editor:resourceExplorer.moveFailed"));
      }
      setDraggingId(null);
      return;
    }

    const siblings = sortResourceNodes(getTreeNode(tree, source.parent_id)?.children ?? tree);
    const orderedIds = siblings.map((node) => node.id);
    const from = orderedIds.indexOf(source.id);
    const to = orderedIds.indexOf(target.id);
    if (from >= 0 && to >= 0 && from !== to) {
      orderedIds.splice(from, 1);
      orderedIds.splice(to, 0, source.id);
      try {
        await resourceExplorerApi.reorder(currentProjectId ?? "", orderedIds);
        await loadData(false);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t("editor:resourceExplorer.reorderFailed"));
      }
    }
    setDraggingId(null);
  };

  const importFolder = async (files: File[]) => {
    if (!currentProjectId || files.length === 0) return;
    setImportBusy(true);
    try {
      const textFiles = files.filter((file) => {
        const extension = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")).toLowerCase() : "";
        return IMPORTABLE_TEXT_EXTENSIONS.has(extension);
      });
      if (textFiles.length > 2000 || textFiles.reduce((sum, file) => sum + file.size, 0) > 50 * 1024 * 1024) {
        throw new Error(english ? "Import up to 2,000 files and 50 MB at a time." : "一次最多导入 2,000 个文件，合计不超过 50 MB");
      }
      const entries = await Promise.all(textFiles.map(async (file) => ({
        path: file.webkitRelativePath || file.name,
        content: await decodeImport(file),
        file_type: mode === "chapters" ? chapterType : "document",
      })));
      if (entries.length === 0) {
        toast.info(t("editor:resourceExplorer.noImportableFiles"));
        return;
      }
      await resourceExplorerApi.importTree(currentProjectId, mode === "chapters" ? chapterRoot?.id ?? null : null, entries, setProgress);
      await loadData(false);
      if (textFiles.length < files.length) toast.info(t("editor:resourceExplorer.importSkipped", { count: files.length - textFiles.length }));
      toast.success(t("editor:resourceExplorer.imported", { count: entries.length }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("editor:resourceExplorer.importFailed"));
    } finally {
      setProgress(undefined);
      setImportBusy(false);
    }
  };

  const importSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length || !currentProjectId) return;
    const archives = files.filter(file => file.name.toLowerCase().endsWith(".zip"));
    if (archives.length && files.length > 1) {
      toast.info(english ? "Choose a single ZIP or multiple text files." : "请选择一个 ZIP 压缩包，或多个文本文件。");
      return;
    }
    if (!archives.length && (mode !== "chapters" || chapterType !== "draft")) {
      return importFolder(files);
    }
    setImportBusy(true);
    try {
      if (!archives.length) {
        await importFiles(currentProjectId, files, "chapter_explorer");
        await loadData(false);
        return;
      }
      const targetParentId = mode === "chapters" ? chapterRoot?.id ?? null : null;
      const defaultFileType = mode === "chapters" ? chapterType : "document";
      const response = await resourceExplorerApi.importZip(currentProjectId, archives[0], targetParentId, defaultFileType, setProgress);
      await loadData(false);
      toast.success(t("editor:resourceExplorer.imported", { count: response.files.length }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("editor:resourceExplorer.importFailed"));
    } finally {
      setProgress(undefined);
      setImportBusy(false);
    }
  };

  const exportDrafts = async () => {
    if (!currentProjectId || exporting) return;
    setExporting(true);
    try {
      const flushed = await flushOpenEditor();
      if (flushed && !flushed.saved) throw new Error(english ? "Save the open file before exporting." : "当前文件未能保存，请先处理后再导出");
      await exportApi.exportDrafts(currentProjectId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("editor:resourceExplorer.exportFailed"));
    } finally {
      setExporting(false);
    }
  };

  const titleResults = titleSearch.results.map((result) => ({
    id: result.id,
    title: result.title,
    file_type: result.fileType,
    parent_id: result.parentId,
    snippet: "",
  }));
  const searchResults = useMemo(() => {
    const byId = new Map<string, ResourceSearchResult>();
    for (const item of titleResults) byId.set(item.id, item);
    for (const item of contentResults) byId.set(item.id, item);
    return [...byId.values()];
  }, [contentResults, titleResults]);

  const baseTree = useMemo(
    () => mode === "chapters"
      ? tree.filter((entry) => entry === chapterRoot || entry.file_type === "draft" || entry.file_type === "script")
      : resourceTree.filter((entry) => entry.file_type !== "draft" && entry.file_type !== "script"),
    [chapterRoot, mode, resourceTree, tree],
  );
  const displayedTree = useMemo(() => {
    if (filter === "favorites") return filterTree(baseTree, (node) => getResourceMetadata(node).folio_favorite === true);
    if (filter === "recent") {
      const recent = new Set(recentIds);
      return filterTree(baseTree, (node) => recent.has(node.id));
    }
    return baseTree;
  }, [baseTree, filter, recentIds]);

  const availableMoveFolders = useMemo(() => {
    const disallowed = new Set<string>();
    for (const item of moveItems) {
      if (item.file_type === "folder") for (const id of collectDescendantIds(item)) disallowed.add(id);
    }
    return folderNodes.filter((folder) => !disallowed.has(folder.id));
  }, [folderNodes, moveItems]);

  const renderTree = (nodes: FileTreeNode[], depth = 0): React.ReactNode => sortResourceNodes(nodes).map((node) => {
    const expanded = expandedFolders.has(node.id);
    return (
      <ResourceTreeRow
        key={node.id}
        node={node}
        depth={depth}
        expanded={expanded}
        selected={selectedItem?.id === node.id}
        selectedForBatch={selectedIds.has(node.id)}
        batchMode={selectMode}
        renaming={renameId === node.id}
        renameValue={renameValue}
        actionBusy={busyId === node.id}
        contextOpen={contextId === node.id}
        onToggleFolder={toggleFolder}
        onOpen={openNode}
        onSelectForBatch={toggleBatchSelection}
        onRenameChange={setRenameValue}
        onRenameStart={startRename}
        onRenameCommit={(target) => void commitRename(target)}
        onRenameCancel={() => setRenameId(null)}
        onSetFavorite={(target, value) => void setFavorite(target, value)}
        onSetPinned={(target, value) => void setPinned(target, value)}
        onSetIcon={(target, icon) => void setIcon(target, icon)}
        english={english}
        onStatus={(target, status) => void updateMetadata(target, { folio_status: status || null })}
        onDiscuss={(target) => {
          setContextId(null);
          if (isMaterialAttached(target.id) || addMaterial(target.id, target.title)) {
            window.dispatchEvent(new Event("folio:chat"));
          } else {
            toast.info(english ? "Remove a reference to add another." : "引用已满，请先移除一项");
          }
        }}
        onDelete={setDeleteTarget}
        onMove={(target) => startMove([target])}
        onCreateChild={(target) => openCreateDialog(
          mode === "chapters" ? chapterType : inferFolderFileType(target.title, target.id, "document") as NewResourceType,
          target.id,
        )}
        onShowHistory={(target) => setHistory({ id: target.id, title: target.title })}
        onToggleContext={setContextId}
        onDragStart={(target) => setDraggingId(target.id)}
        onDrop={(target) => void performDrop(target)}
        dragOverId={dragOverId}
        onDragOver={setDragOverId}
        t={t}
      >
        {expanded && (node.children?.length ? renderTree(node.children, depth + 1) : (
          <div className="ml-9 py-1 text-[11px] text-[hsl(var(--text-tertiary))]">{t("editor:resourceExplorer.emptyFolder")}</div>
        ))}
      </ResourceTreeRow>
    );
  });

  if (!currentProjectId) {
    return <div className={`flex h-full items-center justify-center px-5 text-sm text-[hsl(var(--text-secondary))] ${className}`}>{t("editor:resourceExplorer.noProject")}</div>;
  }

  return (
    <div className={`flex h-full min-h-0 flex-col text-[hsl(var(--text-primary))] ${className}`}>
      <input
        ref={(input) => {
          folderInputRef.current = input;
          input?.setAttribute("webkitdirectory", "");
        }}
        type="file"
        multiple
        className="hidden"
        onChange={event => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void importFolder(files);
        }}
      />
      <input ref={zipInputRef} type="file" accept=".txt,.md,.zip,application/zip" multiple className="hidden" onChange={importSelected} />

      <header className="fy-resource-header">
        {!view && !showTrash && (
          <div role="tablist" className="flex" aria-label={t("editor:resourceExplorer.view")}>
            {(["chapters", "all"] as const).map((value) => (
              <button key={value} type="button" role="tab" aria-selected={mode === value} onClick={() => setMode(value)}>
                {t(`editor:resourceExplorer.${value}`)}
              </button>
            ))}
          </div>
        )}
        <div className="fy-resource-tools">
          {!showTrash && (
            <>
              <button type="button" aria-label={t("editor:resourceExplorer.importFolder")} title={t("editor:resourceExplorer.importFolder")} disabled={importBusy} onClick={() => folderInputRef.current?.click()} className="flex h-7 w-7 items-center justify-center text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--accent-primary))] disabled:opacity-50"><FolderOpen size={14} /></button>
              <button type="button" aria-label={t("editor:resourceExplorer.importZip")} title={t("editor:resourceExplorer.importZip")} disabled={importBusy} onClick={() => zipInputRef.current?.click()} className="flex h-7 w-7 items-center justify-center text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--accent-primary))] disabled:opacity-50"><FilePlus2 size={14} /></button>
              <button type="button" aria-label={t("editor:resourceExplorer.batchSelect")} aria-pressed={selectMode} title={t("editor:resourceExplorer.batchSelect")} onClick={() => { setSelectMode((value) => !value); setSelectedIds(new Set()); }} className={`flex h-7 w-7 items-center justify-center ${selectMode ? "text-[hsl(var(--accent-primary))]" : "text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--text-primary))]"}`}><Check size={14} /></button>
            </>
          )}
            <button type="button" aria-label={t("editor:resourceExplorer.exportDrafts")} title={t("editor:resourceExplorer.exportDrafts")} disabled={exporting} onClick={() => void exportDrafts()} className="flex h-8 w-8 items-center justify-center text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--accent-primary))] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--accent-primary))]"><FileText size={15} /></button>
            <button type="button" aria-label={t("editor:resourceExplorer.trash")} aria-pressed={showTrash} title={t("editor:resourceExplorer.trash")} onClick={() => showTrash ? setShowTrash(false) : void openTrash()} className={`flex h-8 w-8 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--accent-primary))] ${showTrash ? "text-[hsl(var(--accent-primary))]" : "text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--text-primary))]"}`}><Trash2 size={14} /></button>
        </div>
        {!showTrash && (
          <div className="flex items-center gap-1.5">
            <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl border border-[hsl(var(--border-color))] bg-[hsl(var(--bg-canvas)/0.6)] px-2.5 text-[hsl(var(--text-secondary))] focus-within:border-[hsl(var(--accent-primary))]">
              <Search size={15} aria-hidden="true" />
              <input
                ref={searchInput}
                type="search"
                data-testid="file-search-input"
                aria-label={t("editor:resourceExplorer.search")}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                onBlur={closeSearch}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setSearchQuery("");
                    event.currentTarget.blur();
                  }
                }}
                placeholder={t("editor:resourceExplorer.searchPlaceholder")}
                className="min-w-0 flex-1 bg-transparent text-sm outline-none"
              />
              {searchLoading && <span className="h-3 w-3 animate-spin rounded-full border border-current border-t-transparent" aria-label={t("common:loading")} />}
            </label>
            <button type="button" className="flex h-9 w-9 items-center justify-center"
              aria-label={t(mode === "chapters" ? "editor:resourceExplorer.newChapter" : "editor:resourceExplorer.createTitle")}
              title={t(mode === "chapters" ? "editor:resourceExplorer.newChapter" : "editor:resourceExplorer.createTitle")}
              onClick={() => mode === "chapters" ? openCreateDialog(chapterType, chapterRoot?.id ?? null) : openCreateDialog("document", null)}>
              <Plus size={20} />
            </button>
          </div>
        )}

        {!showTrash && !searchQuery && (
          <div className="mt-2 flex flex-wrap items-center gap-1 text-xs">
            <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")} className={`px-1.5 py-1 ${filter === "all" ? "text-[hsl(var(--accent-primary))]" : "text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--text-primary))]"}`}>{t("editor:resourceExplorer.allItems")}</button>
            <button type="button" aria-pressed={filter === "favorites"} onClick={() => setFilter("favorites")} className={`flex items-center gap-1 px-1.5 py-1 ${filter === "favorites" ? "text-[hsl(var(--accent-primary))]" : "text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--text-primary))]"}`}><Star size={11} />{t("editor:resourceExplorer.favorites")}</button>
            <button type="button" aria-pressed={filter === "recent"} onClick={() => setFilter("recent")} className={`flex items-center gap-1 px-1.5 py-1 ${filter === "recent" ? "text-[hsl(var(--accent-primary))]" : "text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--text-primary))]"}`}><Clock3 size={11} />{t("editor:resourceExplorer.recent")}</button>
          </div>
        )}
      </header>

      {selectMode && !showTrash && (
        <div className="flex shrink-0 items-center gap-1 border-b border-[hsl(var(--separator-color))] px-3 py-1.5 text-[11px]">
          <span className="mr-auto text-[hsl(var(--text-secondary))]">{t("editor:resourceExplorer.selectedCount", { count: selectedIds.size })}</span>
          <button type="button" disabled={selectedNodes.length === 0} onClick={() => startMove(selectedNodes)} className="px-2 py-1 text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--accent-primary))] disabled:opacity-40">{t("editor:resourceExplorer.move")}</button>
          <button type="button" disabled={selectedNodes.length === 0} onClick={() => setDeleteManyOpen(true)} className="px-2 py-1 text-[hsl(var(--error-text))] disabled:opacity-40">{t("common:delete")}</button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
        {showTrash ? (
          <section aria-label={t("editor:resourceExplorer.trash")}>
            <div className="mb-2 flex items-center justify-between px-1">
              <h3 className="text-xs font-medium">{t("editor:resourceExplorer.trash")}</h3>
              <button type="button" onClick={() => setShowTrash(false)} className="flex h-7 w-7 items-center justify-center text-[hsl(var(--text-secondary))]" aria-label={t("common:close")}><X size={14} /></button>
            </div>
            {trashLoading ? <div role="status" className="px-2 py-4 text-xs text-[hsl(var(--text-secondary))]">{t("common:loading")}</div> : trashFailed ? (
              <div role="alert" className="px-2 py-3 text-xs text-[hsl(var(--error-text))]">
                <p>{t("editor:resourceExplorer.trashFailed")}</p>
                <button type="button" onClick={() => { setTrash(null); void openTrash(); }} className="mt-2 underline">{t("common:retry")}</button>
              </div>
            ) : trash?.length ? trash.map((item) => (
              <div key={item.id} className="flex min-h-10 items-center gap-2 border-b border-[hsl(var(--separator-color)/0.72)] px-2 py-1.5">
                <FileText size={14} className="shrink-0 text-[hsl(var(--text-secondary))]" />
                <span className="min-w-0 flex-1 truncate text-xs" title={item.title}>{item.title}</span>
                <button type="button" disabled={busyId === item.id} onClick={() => void restoreTrashItem(item)} className="px-2 py-1 text-[11px] text-[hsl(var(--accent-primary))] disabled:opacity-50">{t("editor:resourceExplorer.restore")}</button>
              </div>
            )) : <p className="px-2 py-4 text-xs text-[hsl(var(--text-secondary))]">{t("editor:resourceExplorer.trashEmpty")}</p>}
          </section>
        ) : searchQuery.trim() ? (
          <section aria-label={t("editor:resourceExplorer.searchResults")}>
            {searchResults.length === 0 && !searchLoading ? (
              <div className="px-2 py-5 text-center text-xs text-[hsl(var(--text-secondary))]">
                <p>{searchFailed ? t("editor:resourceExplorer.searchFailed") : t("editor:resourceExplorer.noResults")}</p>
                {searchFailed && <button type="button" onClick={() => setSearchQuery((value) => `${value} `)} className="mt-2 underline">{t("common:retry")}</button>}
              </div>
            ) : searchResults.map((result) => {
              const node = getTreeNode(tree, result.id);
              const parentPath = getParentPath(tree, result.id)?.join(" / ");
              return (
                <button
                  key={result.id}
                  type="button"
                  onClick={() => {
                    const fileType = node?.file_type ?? result.file_type;
                    handleSelect(result.id, fileType, result.title);
                    recordRecent(result.id);
                    setSearchQuery("");
                  }}
                  className="mb-0.5 flex min-h-11 w-full items-start gap-2 px-2.5 py-2 text-left hover:bg-[hsl(var(--bg-tertiary))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--accent-primary))]"
                >
                  <FileText size={14} className="mt-0.5 shrink-0 text-[hsl(var(--text-secondary))]" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs">{result.title}</span>
                    {parentPath && <span className="mt-0.5 block truncate text-[10px] text-[hsl(var(--text-secondary))]">{parentPath}</span>}
                    {result.snippet && <span className="mt-1 block line-clamp-2 text-[11px] leading-relaxed text-[hsl(var(--text-secondary))]">{result.snippet}</span>}
                  </span>
                </button>
              );
            })}
            {titleSearch.isSearching && <div className="px-2 py-2 text-[10px] text-[hsl(var(--text-secondary))]">{t("common:loading")}</div>}
          </section>
        ) : loading && isInitialLoad ? (
          <div role="status" className="px-2 py-5 text-xs text-[hsl(var(--text-secondary))]">{t("common:loading")}</div>
        ) : loadError ? (
          <div role="alert" className="px-2 py-4 text-xs text-[hsl(var(--error-text))]">
            <p>{t("editor:resourceExplorer.loadFailed")}</p>
            <button type="button" disabled={loading} onClick={() => void loadData(true)} className="mt-2 underline disabled:opacity-50">{t("common:retry")}</button>
          </div>
        ) : displayedTree.length ? (
          <div role="tree" onDragEnd={() => { setDraggingId(null); setDragOverId(null); }} aria-label={t("editor:resourceExplorer.title")} onDragOver={(event) => { if (draggingId) event.preventDefault(); }} onDrop={(event) => {
            if (!draggingId || event.target !== event.currentTarget) return;
            event.preventDefault();
            const source = getTreeNode(tree, draggingId);
            if (source?.parent_id) void resourceExplorerApi.move(source.id, null).then(() => loadData(false)).catch(() => toast.error(t("editor:resourceExplorer.moveFailed")));
            setDraggingId(null);
          }}>
            {renderTree(displayedTree)}
            <button type="button" onClick={() => openCreateDialog(mode === "chapters" ? chapterType : "folder", mode === "chapters" ? chapterRoot?.id ?? null : null)} className="mt-2 flex min-h-8 w-full items-center gap-2 px-2 text-left text-[11px] text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--accent-primary))]">
              <Plus size={13} />{t(mode === "chapters" ? "editor:resourceExplorer.newChapter" : "editor:resourceExplorer.newFolder")}
            </button>
          </div>
        ) : mode === "chapters" && !chapterRoot ? (
          <div className="px-3 py-5">
            <p className="text-xs text-[hsl(var(--text-secondary))]">{t("editor:resourceExplorer.noChapterFolder")}</p>
            <Button type="button" size="sm" variant="secondary" className="mt-3" onClick={() => openCreateDialog(chapterType, null)}>{t("editor:resourceExplorer.newChapter")}</Button>
          </div>
        ) : filter === "recent" ? (
          <p className="px-3 py-4 text-xs text-[hsl(var(--text-secondary))]">{t("editor:resourceExplorer.noRecent")}</p>
        ) : filter === "favorites" ? (
          <p className="px-3 py-4 text-xs text-[hsl(var(--text-secondary))]">{t("editor:resourceExplorer.noFavorites")}</p>
        ) : (
          <div className="px-3 py-4">
            <p className="text-xs text-[hsl(var(--text-secondary))]">{t("editor:resourceExplorer.emptyProject")}</p>
            <button type="button" onClick={() => openCreateDialog("folder", null)} className="mt-3 flex items-center gap-2 text-xs text-[hsl(var(--accent-primary))]"><Plus size={14} />{t("editor:resourceExplorer.newFolder")}</button>
          </div>
        )}
      </div>

      <UploadProgressBar progress={progress ?? draftProgress} />
      {importBusy && !progress && !draftProgress && <div role="status" className="shrink-0 border-t border-[hsl(var(--separator-color))] px-3 py-1.5 text-[10px] text-[hsl(var(--text-secondary))]">{t("editor:resourceExplorer.importing")}</div>}

      {newResource && (
        <Modal
          open
          onClose={() => { if (!creating) setNewResource(null); }}
          title={t("editor:resourceExplorer.createTitle")}
          size="sm"
          footer={<><Button type="button" variant="secondary" size="touch" onClick={() => setNewResource(null)} disabled={creating}>{t("common:cancel")}</Button><Button type="button" size="touch" onClick={() => void createResource()} disabled={creating || !newTitle.trim()} isLoading={creating}>{t("common:create")}</Button></>}
        >
          <div className="space-y-3">
            <label className="block text-xs text-[hsl(var(--text-secondary))]">
              {t("editor:resourceExplorer.name")}
              <input autoFocus value={newTitle} onChange={(event) => setNewTitle(event.target.value)} onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter") void createResource();
              }} className="mt-1 min-h-10 w-full border border-[hsl(var(--border-color))] bg-[hsl(var(--bg-primary))] px-3 text-sm text-[hsl(var(--text-primary))] outline-none focus:border-[hsl(var(--accent-primary))]" />
            </label>
            <label className="block text-xs text-[hsl(var(--text-secondary))]">
              {t("editor:resourceExplorer.type")}
              <select value={newType} onChange={(event) => setNewType(event.target.value as NewResourceType)} className="mt-1 min-h-10 w-full border border-[hsl(var(--border-color))] bg-[hsl(var(--bg-primary))] px-3 text-sm text-[hsl(var(--text-primary))] outline-none focus:border-[hsl(var(--accent-primary))]">
                {(["folder", chapterType, "outline", "character", "lore", "snippet", "document"] as const).map((type) => <option key={type} value={type}>{t(`common:fileTypes.${type}`, { defaultValue: t(`editor:resourceExplorer.typeNames.${type}`) })}</option>)}
              </select>
            </label>
            {newType !== "folder" && <StatusSelect value={newStatus} english={english} onSelect={setNewStatus} />}
            <label className="block text-xs text-[hsl(var(--text-secondary))]">
              {t("editor:resourceExplorer.location")}
              <select value={newParentId} onChange={(event) => setNewParentId(event.target.value)} className="mt-1 min-h-10 w-full border border-[hsl(var(--border-color))] bg-[hsl(var(--bg-primary))] px-3 text-sm text-[hsl(var(--text-primary))] outline-none focus:border-[hsl(var(--accent-primary))]">
                <option value="">{t("editor:resourceExplorer.projectRoot")}</option>
                {folderNodes.map((folder) => <option key={folder.id} value={folder.id}>{getParentPath(tree, folder.id)?.join(" / ")}{getParentPath(tree, folder.id)?.length ? " / " : ""}{folder.title}</option>)}
              </select>
            </label>
          </div>
        </Modal>
      )}

      {moveItems.length > 0 && (
        <Modal
          open
          onClose={() => { if (!moving) setMoveItems([]); }}
          title={t("editor:resourceExplorer.moveTitle")}
          size="sm"
          footer={<><Button type="button" variant="secondary" size="touch" onClick={() => setMoveItems([])} disabled={moving}>{t("common:cancel")}</Button><Button type="button" size="touch" onClick={() => void moveResourceNodes(moveItems, moveTargetId || null)} disabled={moving} isLoading={moving}>{t("editor:resourceExplorer.move")}</Button></>}
        >
          <label className="block text-xs text-[hsl(var(--text-secondary))]">
            {t("editor:resourceExplorer.location")}
            <select value={moveTargetId} onChange={(event) => setMoveTargetId(event.target.value)} className="mt-1 min-h-10 w-full border border-[hsl(var(--border-color))] bg-[hsl(var(--bg-primary))] px-3 text-sm text-[hsl(var(--text-primary))] outline-none focus:border-[hsl(var(--accent-primary))]">
              <option value="">{t("editor:resourceExplorer.projectRoot")}</option>
              {availableMoveFolders.map((folder) => <option key={folder.id} value={folder.id}>{getParentPath(tree, folder.id)?.join(" / ")}{getParentPath(tree, folder.id)?.length ? " / " : ""}{folder.title}</option>)}
            </select>
          </label>
          <p className="mt-3 text-xs text-[hsl(var(--text-secondary))]">{t("editor:resourceExplorer.moveCount", { count: moveItems.length })}</p>
        </Modal>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => { if (!deleting) setDeleteTarget(null); }}
        onConfirm={() => deleteTarget ? deleteNodes([deleteTarget]) : undefined}
        title={t("editor:resourceExplorer.deleteTitle")}
        message={deleteTarget?.title ?? ""}
        variant="danger"
        loading={deleting}
        confirmLabel={t("common:delete")}
        cancelLabel={t("common:cancel")}
      />
      <ConfirmDialog
        open={deleteManyOpen}
        onClose={() => { if (!deleting) setDeleteManyOpen(false); }}
        onConfirm={() => deleteNodes(discardNestedSelection(selectedNodes))}
        title={t("editor:resourceExplorer.deleteTitle")}
        message={t("editor:resourceExplorer.deleteCount", { count: selectedIds.size })}
        variant="danger"
        loading={deleting}
        confirmLabel={t("common:delete")}
        cancelLabel={t("common:cancel")}
      />
      {history && <FileVersionHistory open fileId={history.id} fileTitle={history.title} onClose={() => setHistory(null)} />}
    </div>
  );
};

export default ResourceExplorer;
