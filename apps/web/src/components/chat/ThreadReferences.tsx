import { useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { fileApi } from "../../lib/api";
import { getChatSessions } from "../../lib/chatApi";
import { useProject } from "../../contexts/ProjectContext";
import type { FileTreeNode } from "../../types";
import { Modal } from "../ui/Modal";

import type { Source, References } from "../../lib/threadReferences";

function flatten(nodes: FileTreeNode[], parent = ""): Source[] {
  return nodes.flatMap(node => {
    const title = parent + node.title;
    return node.file_type === "folder" || node.children?.length
      ? flatten(node.children || [], title + " / ")
      : [{ id: node.id, title }];
  });
}

export function ThreadReferences({ session, value, writable, onChange, onClose }: {
  session?: string; writable: boolean; value: References; onChange: (next: References) => void; onClose: () => void;
}) {
  const { projects, currentProjectId } = useProject();
  const [book, setBook] = useState("");
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState(value);
  const history = useInfiniteQuery({
    queryKey: ["thread-search", currentProjectId, search],
    enabled: !book && !!currentProjectId,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => getChatSessions(currentProjectId!, 50, pageParam, signal, search, "all"),
    getNextPageParam: (page, pages) => page.has_more ? pages.length * 50 : undefined,
  });
  const tree = useQuery({
    queryKey: ["reference-tree", book], enabled: !!book,
    queryFn: ({ signal }) => fileApi.getTree(book, { signal }),
  });
  const options: Source[] = book
    ? flatten(tree.data?.tree || []).filter(row => row.title.includes(search)).map(row => ({
      ...row, project: book, title: projects.find(p => p.id === book)?.name + " / " + row.title,
    }))
    : (history.data?.pages.flatMap(page => page.sessions || []) || [])
      .filter(row => row.id !== session)
      .map(row => ({ id: row.id, title: (row.archived ? "已归档 · " : "") + row.title }));
  const selected = (item: Source) => draft.sources.findIndex(row => row.project === item.project && row.id === item.id);
  const remove = (index: number) => setDraft({ ...draft, sources: draft.sources.filter((_, i) => i !== index) });
  const count = draft.sources.filter(row => !!row.project === !!book).length;
  const loading = book ? tree : history;
  return <Modal open onClose={onClose} title="引用资料与历史讨论" size="md">
    <div className="fy-sources">
      <select aria-label="选择资料来源" value={book} onChange={event => { setBook(event.target.value); setSearch(""); }}>
        <option value="">本书的历史对话</option>
        {projects.filter(p => p.id !== currentProjectId).map(p => <option key={p.id} value={p.id}>跨作品 · {p.name}</option>)}
      </select>
      <input type="search" maxLength={120} placeholder={book ? "搜索文件路径" : "搜索标题或消息"}
        value={search} onChange={event => setSearch(event.target.value)} />
      <div className="fy-source-list">
        {options.map(row => {
          const index = selected(row);
          return <button key={row.id} aria-pressed={index >= 0} disabled={index < 0 && count >= (book ? 8 : 5)}
            onClick={() => index >= 0 ? remove(index) : setDraft({ ...draft, sources: [...draft.sources, row] })}>
            {row.title}{index >= 0 && <Check size={16} />}
          </button>;
        })}
        {loading.isError ? <button onClick={() => void loading.refetch()}>加载失败，点击重试</button>
          : loading.isLoading ? "正在加载…" : !options.length && "没有匹配的资料"}
        {!book && history.hasNextPage && <button onClick={() => void history.fetchNextPage()}>加载更多</button>}
      </div>
      <div className="fy-source-chips">{draft.sources.map((row, index) =>
        <button key={row.id} onClick={() => remove(index)} title={row.title}><span>{row.title}</span><X size={14} /></button>)}</div>
      {draft.sources.some(row => !row.project) && <input maxLength={120} value={draft.query}
        placeholder="检索对话原文的关键词，留空取最近片段" onChange={event => setDraft({ ...draft, query: event.target.value })}/>}
      <p>仅本次发送可读取所选片段。最多选 5 个对话和 8 份跨作品文件。</p>
      {writable && <label className="flex items-center gap-2">
        <input type="checkbox" checked={!!draft.memory} onChange={event => setDraft({ ...draft, memory: event.target.checked })} />
        允许 AI 本轮更新项目记忆、书名与梗概
      </label>}
      <button className="fy-confirm" onClick={() => { onChange(draft); onClose(); }}>确认引用</button>
    </div>
  </Modal>;
}
