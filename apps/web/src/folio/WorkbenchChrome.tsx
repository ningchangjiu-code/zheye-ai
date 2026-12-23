import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileClock,
  History,
  Moon,
  PanelRight,
  Sun,
  Trees,
  UsersRound,
  X,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useTranslation } from "react-i18next";
import { useAuth } from "../contexts/AuthContext";
import { useTheme } from "../contexts/ThemeContext";
import { useProject } from "../contexts/ProjectContext";
import { useMobileLayout } from "../contexts/MobileLayoutContext";
import type { FileTreeNode, TreeNodeType } from "../types";
import { fileApi } from "../lib/api";
import { StoryIntelligencePanel } from "./StoryIntelligencePanel";
import { AskToCreate } from "./AskToCreate";

export function WorkbenchDocumentTabs() {
  const { switchToEditor } = useMobileLayout();
  const { user } = useAuth();
  const { currentProjectId, selectedItem, setSelectedItem } = useProject();
  const key = `folio-document-tabs:${user?.id ?? "guest"}:${currentProjectId ?? ""}`;
  const [tabs, setTabs] = useState<Array<{ id: string; title: string; type: TreeNodeType }>>([]);
  const tabsRef = useRef(tabs);
  const historyRef = useRef<string[]>([]);
  const historyIndexRef = useRef(-1);
  const isNavigatingRef = useRef(false);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const [historyState, setHistoryState] = useState({ position: -1, length: 0 });

  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  useEffect(() => {
    try {
      const value = localStorage.getItem(key);
      const parsed = value ? JSON.parse(value) : [];
      // This effect rehydrates an external local preference when the work changes.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTabs(
        Array.isArray(parsed)
          ? parsed.filter(
              (entry): entry is { id: string; title: string; type: TreeNodeType } =>
                entry && typeof entry.id === "string" && typeof entry.title === "string" && typeof entry.type === "string",
            ).slice(-8)
          : [],
      );
    } catch {
      setTabs([]);
    }
    setHydratedKey(key);
    historyRef.current = [];
    historyIndexRef.current = -1;
    setHistoryState({ position: -1, length: 0 });
  }, [key]);

  useEffect(() => {
    if (hydratedKey !== key) return;
    try {
      localStorage.setItem(key, JSON.stringify(tabs));
    } catch {
      // The visible tabs remain usable for this session when browser storage is full.
    }
  }, [hydratedKey, key, tabs]);

  useEffect(() => {
    if (!selectedItem || selectedItem.type === "folder") return;

    // Keep the open-document strip synchronized with the editor's selected file.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTabs((current) => {
      const existing = current.find((tab) => tab.id === selectedItem.id);
      const next = existing
        ? current.map((tab) => tab.id === selectedItem.id ? { ...tab, title: selectedItem.title, type: selectedItem.type } : tab)
        : [...current, { id: selectedItem.id, title: selectedItem.title, type: selectedItem.type }].slice(-8);
      return next;
    });

    if (isNavigatingRef.current) {
      isNavigatingRef.current = false;
      return;
    }
    const history = historyRef.current;
    if (history[historyIndexRef.current] !== selectedItem.id) {
      historyRef.current = [...history.slice(0, historyIndexRef.current + 1), selectedItem.id].slice(-40);
      historyIndexRef.current = historyRef.current.length - 1;
      setHistoryState({ position: historyIndexRef.current, length: historyRef.current.length });
    }
  }, [selectedItem]);

  const activate = useCallback((id: string, recordHistory = true) => {
    const tab = tabsRef.current.find((entry) => entry.id === id);
    if (!tab) return;
    if (!recordHistory) isNavigatingRef.current = true;
    setSelectedItem({ id: tab.id, type: tab.type, title: tab.title });
    switchToEditor();
  }, [setSelectedItem, switchToEditor]);

  const moveHistory = useCallback((direction: -1 | 1) => {
    let nextIndex = historyIndexRef.current + direction;
    while (historyRef.current[nextIndex] && !tabsRef.current.some((tab) => tab.id === historyRef.current[nextIndex])) {
      nextIndex += direction;
    }
    const target = historyRef.current[nextIndex];
    if (!target || !tabsRef.current.some((tab) => tab.id === target)) return;
    historyIndexRef.current = nextIndex;
    setHistoryState({ position: nextIndex, length: historyRef.current.length });
    activate(target, false);
  }, [activate]);

  const close = useCallback((id: string) => {
    const current = tabsRef.current;
    const index = current.findIndex((tab) => tab.id === id);
    const next = current.filter((tab) => tab.id !== id);
    setTabs(next);
    if (selectedItem?.id === id) {
      const replacement = next[Math.min(index, next.length - 1)];
      if (replacement) setSelectedItem(replacement);
      else setSelectedItem(null);
    }
    const removedBefore = historyRef.current.slice(0, historyIndexRef.current + 1).filter((entry) => entry === id).length;
    historyRef.current = historyRef.current.filter((entry) => entry !== id);
    historyIndexRef.current -= removedBefore;
    setHistoryState({ position: historyIndexRef.current, length: historyRef.current.length });
  }, [selectedItem?.id, setSelectedItem]);

  if (tabs.length < 2) return null;
  return (
    <div className="fy-document-tabs" aria-label="已打开的文档">
      <div className="fy-history-controls">
        <button type="button" aria-label="后退到上个资料" title="后退" disabled={historyState.position <= 0} onClick={() => moveHistory(-1)}>
          <ChevronLeft aria-hidden="true" size={16} />
        </button>
        <button type="button" aria-label="前进到下个资料" title="前进" disabled={historyState.position < 0 || historyState.position >= historyState.length - 1} onClick={() => moveHistory(1)}>
          <ChevronRight aria-hidden="true" size={16} />
        </button>
      </div>
      <div className="fy-document-tab-list" role="tablist" aria-label="打开的文档">
        {tabs.map((tab) => {
          const active = selectedItem?.id === tab.id;
          return (
            <div className={`fy-document-tab${active ? " is-active" : ""}`} key={tab.id}>
              <button role="tab" aria-selected={active} type="button" onClick={() => activate(tab.id)} title={tab.title}>
                <span>{tab.title}</span>
              </button>
              <button className="fy-document-tab-close" type="button" aria-label={`关闭${tab.title}`} title={`关闭${tab.title}`} onClick={() => close(tab.id)}>
                <X aria-hidden="true" size={13} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type RightPanelView = "ai" | "preview" | "characters" | "world" | "notes" | "history" | "plot";

const flattenTree = (nodes: FileTreeNode[]): FileTreeNode[] => nodes.flatMap((node) => [node, ...flattenTree(node.children ?? [])]);

const ReaderProse = React.memo(function ReaderProse({ content }: { content: string }) {
  return (
    <div className="fy-reader-prose">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{ img: ({ alt }) => alt || null }}>
        {content}
      </ReactMarkdown>
    </div>
  );
});

function ReaderPreview() {
  const { user } = useAuth();
  const { theme } = useTheme();
  const { currentProjectId, selectedItem, editorRefreshVersion } = useProject();
  const [liveDraft, setLiveDraft] = useState<{ id: string; title: string; content: string } | null>(null);
  const preferenceKey = `folio-reader:${user?.id ?? "guest"}`;
  const [reading, setReading] = useState(() => {
    const defaults = { fontSize: 17, margins: "auto", night: null as boolean | null };
    try {
      const saved = JSON.parse(localStorage.getItem(preferenceKey) ?? "null");
      if (Number.isInteger(saved?.fontSize) && saved.fontSize >= 14 && saved.fontSize <= 23) defaults.fontSize = saved.fontSize;
      if (saved?.margins === "compact" || saved?.margins === "wide") defaults.margins = saved.margins;
      if (typeof saved?.night === "boolean") defaults.night = saved.night;
    } catch {
      // Use the default page settings when local storage is unavailable.
    }
    return defaults;
  });
  const { fontSize, margins } = reading;
  const night = reading.night ?? theme === "dark";
  const updateReading = (changes: Partial<typeof reading>) => {
    const next = { ...reading, ...changes };
    setReading(next);
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(next));
    } catch {
      // Keep the current preview usable when local storage is full.
    }
  };
  const fileId = selectedItem?.type === "folder" ? null : selectedItem?.id ?? null;
  const query = useQuery({
    queryKey: ["folio-reader-file", currentProjectId, fileId, editorRefreshVersion],
    queryFn: () => fileApi.get(fileId!),
    enabled: Boolean(fileId),
    staleTime: 0,
    refetchOnMount: "always",
  });

  useEffect(() => {
    const receiveDraft = (event: Event) => {
      const detail = (event as CustomEvent<{ fileId: string; title?: string; content: string }>).detail;
      if (detail?.fileId && detail.fileId === fileId && typeof detail.content === "string") {
        setLiveDraft({ id: detail.fileId, title: detail.title ?? "", content: detail.content });
      }
    };
    window.addEventListener("folio:editor-content", receiveDraft);
    window.dispatchEvent(new Event("folio:request-preview"));
    return () => window.removeEventListener("folio:editor-content", receiveDraft);
  }, [fileId]);

  const file = query.data;
  const draft = liveDraft?.id === fileId ? liveDraft : null;
  const content = React.useDeferredValue(draft?.content ?? file?.content ?? "");
  const title = draft?.title || file?.title || selectedItem?.title;
  let preview: React.ReactNode;
  if (!fileId) {
    preview = <p className="fy-preview-state"><BookOpen size={28} aria-hidden="true" />打开章节或资料即可预览</p>;
  } else if (!draft && query.isLoading) {
    preview = <p className="fy-preview-state" role="status">正在读取正文…</p>;
  } else if (!draft && query.error) {
    preview = <p className="fy-preview-state" role="alert">预览读取失败 <button type="button" onClick={() => void query.refetch()}>重试</button></p>;
  } else {
    preview = (
      <article className="fy-reader-page" data-margins={margins} style={{ fontSize }}>
        <h2>{title}</h2>
        {content.trim() ? <ReaderProse content={content} /> : <p className="fy-preview-state">正文为空</p>}
      </article>
    );
  }

  return (
    <div className="fy-reader-preview" data-reader-night={night}>
      <div className="fy-reader-controls">
        <select aria-label="阅读预览宽度" value={margins} onChange={(event) => updateReading({ margins: event.target.value })}>
          <option value="auto">自适应</option>
          <option value="compact">窄页边距</option>
          <option value="wide">宽页边距</option>
        </select>
        <div className="fy-reader-font-control" role="group" aria-label="阅读字号">
          <button type="button" aria-label="减小预览字号" disabled={fontSize <= 14} onClick={() => updateReading({ fontSize: fontSize - 1 })}>A−</button>
          <output>{fontSize}</output>
          <button type="button" aria-label="增大预览字号" disabled={fontSize >= 23} onClick={() => updateReading({ fontSize: fontSize + 1 })}>A+</button>
        </div>
        <button className="fy-reader-night" type="button" aria-pressed={night} aria-label={night ? "切换日间阅读" : "切换夜间阅读"} onClick={() => updateReading({ night: !night })}>
          {night ? <Sun size={15} /> : <Moon size={15} />}
        </button>
      </div>
      <div className="fy-reader-scroll" role="region" aria-label="阅读正文" tabIndex={0}>
        {preview}
      </div>
    </div>
  );
}

const referencePanels = {
  characters: { title: "人物资料", types: ["character"], prompt: "请在作品中创建人物档案，人物和要求如下：" },
  world: { title: "故事设定", types: ["lore"], prompt: "请在作品中单独创建一份故事设定，内容如下：" },
  notes: { title: "创作笔记", types: ["snippet", "material", "document"], prompt: "请把以下想法整理成独立的创作笔记，保留原稿：" },
};

function ProjectReferences({ type }: { type: keyof typeof referencePanels }) {
  const { currentProjectId, setSelectedItem, fileTreeVersion } = useProject();
  const { switchToEditor } = useMobileLayout();
  const tree = useQuery({
    queryKey: ["folio-panel-tree", currentProjectId, fileTreeVersion],
    queryFn: () => fileApi.getTree(currentProjectId!).then((response) => response.tree),
    enabled: Boolean(currentProjectId),
  });
  const copy = referencePanels[type];
  const entries = useMemo(() => flattenTree(tree.data ?? []).filter((node) =>
    copy.types.includes(node.file_type) && !(type === "notes" && node.metadata?.story_intelligence)
  ), [copy, type, tree.data]);

  return (
    <section className="fy-resource-panel" aria-label={copy.title}>
      <div className="fy-resource-panel-heading">
        <span>{copy.title} <span>{entries.length}</span></span>
        <AskToCreate prompt={copy.prompt} />
      </div>
      {tree.isLoading && <p role="status">正在读取资料…</p>}
      {tree.error && <p role="alert">资料读取失败</p>}
      {!tree.isLoading && !tree.error && entries.length === 0 && <p className="fy-panel-empty">作品中还没有{copy.title}</p>}
      {entries.map((entry) => <button key={entry.id} type="button" className="fy-reference-row" onClick={() => {
        setSelectedItem({ id: entry.id, title: entry.title, type: entry.file_type as TreeNodeType });
        switchToEditor();
      }}>
        <span>{entry.title}</span><ChevronRight size={15} aria-hidden="true" />
      </button>)}
    </section>
  );
}

export function WorkbenchRightPanel({ right }: { right: React.ReactNode }) {
  const { t } = useTranslation(["editor"]);
  const { user } = useAuth();
  const { currentProjectId, selectedItem } = useProject();
  const viewStorageKey = `folio-right-panel:${user?.id ?? "guest"}:${currentProjectId ?? ""}`;
  const [viewState, setViewState] = useState<{ key: string; view: RightPanelView } | null>(null);
  const view = useMemo(() => {
    if (viewState?.key === viewStorageKey) return viewState.view;
    try {
      const saved = localStorage.getItem(viewStorageKey);
      if (["ai", "preview", "characters", "world", "notes", "history", "plot"].includes(saved ?? "")) {
        return saved as RightPanelView;
      }
    } catch {
      return "ai";
    }
    return "ai";
  }, [viewStorageKey, viewState]);
  const selectView = useCallback((next: RightPanelView) => {
    setViewState({ key: viewStorageKey, view: next });
    try {
      localStorage.setItem(viewStorageKey, next);
    } catch {
      // Panel selection remains available for this session when storage is unavailable.
    }
  }, [viewStorageKey]);
  useEffect(() => {
    const openChat = () => selectView("ai");
    window.addEventListener("folio:chat", openChat);
    return () => window.removeEventListener("folio:chat", openChat);
  }, [selectView]);
  const tabs: Array<{ id: RightPanelView; icon: React.ElementType; label: string }> = [
    { id: "ai", icon: PanelRight, label: t("editor:bottomTabs.ai", "AI 助手") },
    { id: "preview", icon: BookOpen, label: "阅读预览" },
    { id: "characters", icon: UsersRound, label: "人物资料" },
    { id: "world", icon: Trees, label: "故事设定" },
    { id: "notes", icon: FileClock, label: "创作笔记" },
    { id: "history", icon: History, label: "历史版本" },
    { id: "plot", icon: Clock3, label: "剧情与伏笔" },
  ];
  const openHistory = () => {
    window.dispatchEvent(new CustomEvent("folio:open-history"));
  };

  return (
    <div className="fy-right-panel" data-view={view}>
      <div className="fy-right-panel-tabs" role="tablist" aria-label="作品辅助面板">
        {tabs.map(({ id, icon: Icon, label }) => <button key={id} role="tab" type="button" aria-label={label} title={label} aria-selected={view === id} onClick={() => {
          selectView(id);
          if (id === "history" && selectedItem && selectedItem.type !== "folder") openHistory();
        }}>
          <Icon size={17} aria-hidden="true" />
          {view === id && <span>{label}</span>}
        </button>)}
      </div>
      <div className="fy-right-panel-content">
        <div className="fy-right-view" hidden={view !== "ai"} aria-hidden={view !== "ai"} inert={view !== "ai" ? true : undefined}>{right}</div>
        {view === "preview" && <ReaderPreview key={selectedItem?.id} />}
        {view === "characters" && <ProjectReferences type="characters" />}
        {view === "world" && <ProjectReferences type="world" />}
        {view === "notes" && <ProjectReferences type="notes" />}
        {view === "plot" && <StoryIntelligencePanel key={currentProjectId} />}
        {view === "history" && <section className="fy-panel-history"><h2>历史版本</h2><p>{selectedItem?.title ?? "选择一份资料"}</p>{selectedItem && selectedItem.type !== "folder" && <button type="button" onClick={openHistory}>打开版本记录</button>}</section>}
      </div>
    </div>
  );
}
