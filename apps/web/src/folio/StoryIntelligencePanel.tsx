import React, { useMemo, useState } from "react";
import { Check, CirclePlus, GitBranch, Link2, Network, Trash2, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useProject } from "../contexts/ProjectContext";
import { useMobileLayout } from "../contexts/MobileLayoutContext";
import type { FileTreeNode, TreeNodeType } from "../types";
import { fileApi } from "../lib/api";
import { AskToCreate } from "./AskToCreate";

type StoryArtifactKind = "event" | "thread" | "relationship";
type StoryArtifactState = "open" | "resolved";
type StoryView = "list" | "graph" | "timeline";

type StoryArtifact = {
  node: FileTreeNode;
  kind: StoryArtifactKind;
  state: StoryArtifactState;
  date: string;
  chapter: string;
  summary: string;
  from: string;
  to: string;
};

const flattenTree = (nodes: FileTreeNode[]): FileTreeNode[] => nodes.flatMap((node) => [node, ...flattenTree(node.children ?? [])]);

function readArtifact(node: FileTreeNode): StoryArtifact | null {
  const raw = node.metadata?.story_intelligence;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  const kind = data.kind === "event" || data.kind === "thread" || data.kind === "relationship" ? data.kind : null;
  if (!kind) return null;
  return {
    node,
    kind,
    state: data.state === "resolved" ? "resolved" : "open",
    date: typeof data.date === "string" ? data.date : "",
    chapter: typeof data.chapter === "string" ? data.chapter : "",
    summary: typeof data.summary === "string" ? data.summary : node.content ?? "",
    from: typeof data.from === "string" ? data.from : "",
    to: typeof data.to === "string" ? data.to : "",
  };
}

const kindLabel: Record<StoryArtifactKind, string> = { event: "事件", thread: "伏笔", relationship: "关系" };

/**
 * A small, data-driven relationship map. It intentionally uses only relationship
 * records already stored in file metadata, so the visualization never invents
 * characters or edges and remains useful before an AI extraction pass exists.
 */
function RelationshipGraph({ artifacts, onOpen }: { artifacts: StoryArtifact[]; onOpen: (item: StoryArtifact) => void }) {
  const relationships = artifacts.filter((item) => item.kind === "relationship" && item.from && item.to);
  const names = Array.from(new Set(relationships.flatMap((item) => [item.from, item.to]).filter(Boolean)));
  if (relationships.length === 0 || names.length === 0) {
    return <p className="fy-panel-empty">还没有可绘制的关系。新增一条关系记录后，这里会自动生成图谱。</p>;
  }
  const width = 360;
  const height = Math.max(230, Math.min(420, 120 + names.length * 34));
  const center = { x: width / 2, y: height / 2 };
  const radius = Math.min(width * 0.36, height * 0.36);
  const positions = new Map(names.map((name, index) => {
    const angle = (index / names.length) * Math.PI * 2 - Math.PI / 2;
    return [name, { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius }];
  }));
  return (
    <div className="fy-story-graph" aria-label="人物关系图谱">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`包含 ${names.length} 个角色和 ${relationships.length} 条关系`}>
        {relationships.map((item) => {
          const from = positions.get(item.from);
          const to = positions.get(item.to);
          if (!from || !to) return null;
          return <g key={item.node.id}>
            <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="fy-story-edge" />
            <title>{`${item.from} 与 ${item.to}${item.summary ? `：${item.summary}` : ""}`}</title>
          </g>;
        })}
        {names.map((name) => {
          const point = positions.get(name)!;
          return <g key={name} transform={`translate(${point.x},${point.y})`}>
            <circle r="25" className="fy-story-node" />
            <text textAnchor="middle" dy="4" className="fy-story-node-label">{name.length > 6 ? `${name.slice(0, 6)}…` : name}</text>
          </g>;
        })}
      </svg>
      <div className="fy-story-graph-legend"><Network size={13} aria-hidden="true" />关系记录来自作品资料，可点击下方条目查看原文</div>
      <div className="fy-story-graph-edges">
        {relationships.map((item) => <button type="button" key={item.node.id} onClick={() => onOpen(item)}>{item.from || "未命名"} <Link2 size={12} aria-hidden="true" /> {item.to || "未命名"}</button>)}
      </div>
    </div>
  );
}

export function StoryIntelligencePanel() {
  const { currentProjectId, setSelectedItem, triggerFileTreeRefresh, fileTreeVersion } = useProject();
  const { switchToEditor } = useMobileLayout();
  const openArtifact = ({ node }: StoryArtifact) => {
    setSelectedItem({ id: node.id, title: node.title, type: node.file_type as TreeNodeType });
    switchToEditor();
  };
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<StoryArtifactKind | "all">("all");
  const [view, setView] = useState<StoryView>("list");
  const [showForm, setShowForm] = useState(false);
  const [draft, setDraft] = useState({ title: "", kind: "event" as StoryArtifactKind, summary: "", date: "", chapter: "", from: "", to: "" });
  const tree = useQuery({
    queryKey: ["folio-story-intelligence", currentProjectId, fileTreeVersion],
    queryFn: () => fileApi.getTree(currentProjectId!).then((response) => response.tree),
    enabled: Boolean(currentProjectId),
    staleTime: 10_000,
  });
  const artifacts = useMemo(() => flattenTree(tree.data ?? []).map(readArtifact).filter((value): value is StoryArtifact => Boolean(value)), [tree.data]);
  const visible = useMemo(() => {
    const filtered = filter === "all" ? artifacts : artifacts.filter((item) => item.kind === filter);
    return [...filtered].sort((a, b) => `${a.date}|${a.chapter}|${a.node.title}`.localeCompare(`${b.date}|${b.chapter}|${b.node.title}`, "zh-CN", { numeric: true }));
  }, [artifacts, filter]);
  const invalidate = () => {
    triggerFileTreeRefresh();
    return queryClient.invalidateQueries({ queryKey: ["folio-story-intelligence", currentProjectId], refetchType: "none" });
  };
  const createMutation = useMutation({
    mutationFn: async () => {
      if (!currentProjectId || !draft.title.trim()) throw new Error("请填写标题");
      const summary = draft.summary.trim();
      return fileApi.create(currentProjectId, {
        title: draft.title.trim(),
        file_type: "document",
        content: summary,
        metadata: { story_intelligence: { kind: draft.kind, state: "open", summary, date: draft.date.trim(), chapter: draft.chapter.trim(), from: draft.from.trim(), to: draft.to.trim() } },
      });
    },
    onSuccess: () => { setDraft({ title: "", kind: "event", summary: "", date: "", chapter: "", from: "", to: "" }); setShowForm(false); invalidate(); },
  });
  const updateMutation = useMutation({
    mutationFn: async ({ item, state }: { item: StoryArtifact; state: StoryArtifactState }) => {
      const metadata = { story_intelligence: { kind: item.kind, state, summary: item.summary, date: item.date, chapter: item.chapter, from: item.from, to: item.to } };
      return fileApi.update(item.node.id, { metadata }, { includeContent: false });
    },
    onSuccess: invalidate,
  });
  const deleteMutation = useMutation({ mutationFn: (item: StoryArtifact) => fileApi.delete(item.node.id), onSuccess: invalidate });

  if (!currentProjectId) return <div className="fy-story-panel"><p className="fy-panel-empty">打开一本作品后，AI 可以持续整理事件、伏笔与人物关系</p></div>;
  const target = view === "graph" ? "人物关系图中的关系" : filter !== "all" ? kindLabel[filter] : view === "timeline" ? "时间线事件" : "剧情线索";
  return (
    <section className="fy-story-panel" aria-label="剧情与伏笔">
      <header className="fy-story-heading">
        <div><h2>作品线索</h2><p>{artifacts.length ? `${artifacts.length} 条可追踪记录` : "把关键线索留在作品里"}</p></div>
        <div className="flex items-center gap-1">
          <AskToCreate prompt={`请根据作品原文核对并创建${target}记录，注明来源章节，保留原稿。具体要求如下：`} />
          <button type="button" className="fy-story-add" aria-label="新增线索" title="新增线索" onClick={() => setShowForm((value) => !value)}><CirclePlus size={17} /></button>
        </div>
      </header>
      {view !== "graph" && <div className="fy-story-filters" role="tablist" aria-label="线索类型">
        {(["all", "event", "thread", "relationship"] as const).map((value) => <button type="button" key={value} role="tab" aria-selected={filter === value} onClick={() => setFilter(value)}>{value === "all" ? "全部" : kindLabel[value]}</button>)}
      </div>}
      <div className="fy-story-views" role="tablist" aria-label="线索视图">
        <button type="button" role="tab" aria-selected={view === "list"} onClick={() => setView("list")}>列表</button>
        <button type="button" role="tab" aria-selected={view === "graph"} onClick={() => setView("graph")}><Network size={13} aria-hidden="true" />关系图</button>
        <button type="button" role="tab" aria-selected={view === "timeline"} onClick={() => setView("timeline")}><GitBranch size={13} aria-hidden="true" />时间线</button>
      </div>
      {showForm && <form className="fy-story-form" onSubmit={(event) => { event.preventDefault(); createMutation.mutate(); }}>
        <div className="fy-story-form-row"><input autoFocus required aria-label="线索标题" placeholder="标题" value={draft.title} onChange={(event) => setDraft((value) => ({ ...value, title: event.target.value }))} /><select aria-label="线索类型" value={draft.kind} onChange={(event) => setDraft((value) => ({ ...value, kind: event.target.value as StoryArtifactKind }))}><option value="event">事件</option><option value="thread">伏笔</option><option value="relationship">关系</option></select></div>
        <textarea aria-label="线索说明" placeholder="说明或待解决的问题" rows={3} value={draft.summary} onChange={(event) => setDraft((value) => ({ ...value, summary: event.target.value }))} />
        <div className="fy-story-form-row"><input aria-label="时间" placeholder="时间（可选）" value={draft.date} onChange={(event) => setDraft((value) => ({ ...value, date: event.target.value }))} /><input aria-label="章节" placeholder="章节（可选）" value={draft.chapter} onChange={(event) => setDraft((value) => ({ ...value, chapter: event.target.value }))} /></div>
        {draft.kind === "relationship" && <div className="fy-story-form-row"><input required aria-label="关系起点" placeholder="人物 A" value={draft.from} onChange={(event) => setDraft((value) => ({ ...value, from: event.target.value }))} /><input required aria-label="关系终点" placeholder="人物 B" value={draft.to} onChange={(event) => setDraft((value) => ({ ...value, to: event.target.value }))} /></div>}
        <div className="fy-story-form-actions"><button type="button" onClick={() => setShowForm(false)}><X size={14} />取消</button><button type="submit" disabled={createMutation.isPending}>{createMutation.isPending ? "保存中…" : "保存线索"}</button></div>
        {createMutation.error && <p className="fy-story-error" role="alert">保存失败，请稍后重试</p>}
      </form>}
      {tree.isLoading && <p className="fy-panel-empty" role="status">正在读取作品线索…</p>}
      {(updateMutation.error || deleteMutation.error) && <p className="fy-story-error" role="alert">线索更新失败，请重试</p>}
      {tree.error && <p className="fy-panel-empty" role="alert">读取失败，请刷新后重试</p>}
      {view === "list" && !tree.isLoading && !tree.error && visible.length === 0 && <p className="fy-panel-empty">还没有{filter === "all" ? "线索" : kindLabel[filter]}。可以手动记录，也可以让 AI 在整理资料时创建。</p>}
      {view === "graph" && !tree.isLoading && !tree.error && <RelationshipGraph artifacts={artifacts} onOpen={openArtifact} />}
      {view === "timeline" && !tree.isLoading && !tree.error && <div className="fy-story-timeline">
        {visible.length === 0 ? <p className="fy-panel-empty">还没有带时间或章节信息的记录。</p> : visible.map((item) => <button type="button" className="fy-story-timeline-row" key={item.node.id} onClick={() => openArtifact(item)}>
          <span className="fy-story-timeline-marker" aria-hidden="true" />
          <span><strong>{item.node.title}</strong><small>{item.chapter || "未标注章节"}{item.date ? ` · ${item.date}` : ""}</small></span>
          <em className={item.state === "resolved" ? "is-resolved" : ""}>{item.state === "resolved" ? "已回收" : kindLabel[item.kind]}</em>
        </button>)}
      </div>}
      {view === "list" && <div className="fy-story-list">
        {visible.map((item) => <article className={`fy-story-item${item.state === "resolved" ? " is-resolved" : ""}`} key={item.node.id}>
          <button type="button" className="fy-story-item-main" onClick={() => openArtifact(item)}><span className="fy-story-item-title">{item.node.title}</span><span className="fy-story-item-meta">{kindLabel[item.kind]}{item.chapter ? ` · ${item.chapter}` : ""}{item.date ? ` · ${item.date}` : ""}</span>{item.kind === "relationship" && (item.from || item.to) && <span className="fy-story-item-link"><Link2 size={13} />{item.from || "?"} ↔ {item.to || "?"}</span>}{item.summary && <span className="fy-story-item-summary">{item.summary}</span>}</button>
          <div className="fy-story-item-actions"><button type="button" aria-label={item.state === "resolved" ? "标为未解决" : "标为已解决"} title={item.state === "resolved" ? "标为未解决" : "标为已解决"} disabled={updateMutation.isPending || deleteMutation.isPending} onClick={() => updateMutation.mutate({ item, state: item.state === "resolved" ? "open" : "resolved" })}>{item.state === "resolved" ? <Network size={14} /> : <Check size={14} />}</button><button type="button" aria-label="删除线索" title="删除线索" disabled={updateMutation.isPending || deleteMutation.isPending} onClick={() => deleteMutation.mutate(item)}><Trash2 size={14} /></button></div>
        </article>)}
      </div>}
    </section>
  );
}
