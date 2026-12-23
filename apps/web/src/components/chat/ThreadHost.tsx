import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, GitBranch, Loader2, MessageSquareQuote } from "lucide-react";
import { useProject } from "../../contexts/ProjectContext";
import { useAuth } from "../../contexts/AuthContext";
import { getConversation, updateConversation, type ChatSession } from "../../lib/chatApi";
import { toast } from "../../lib/toast";
import { bookKey, changedSession, loadWorkspace, showThread, useWorkspaces } from "../../stores/threads";
import { ChatPanel } from "../ChatPanel";
import "./threads.css";

export function ThreadHost() {
  const { user } = useAuth();
  const { currentProjectId: project, triggerFileTreeRefresh, triggerEditorRefresh, selectedItem } = useProject();
  const owner = user?.id;
  const book = bookKey(owner, project);
  const ws = useWorkspaces(all => all[book]);
  const client = useQueryClient();
  const session = ws?.active;

  useEffect(() => {
    if (owner && project) void loadWorkspace(owner, project);
  }, [owner, project]);

  useEffect(() => {
    if (ws?.full && !ws.initializing) window.dispatchEvent(new Event("folio:chat"));
  }, [book, ws?.full, ws?.initializing]);

  useEffect(() => {
    const onFinish = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail.project !== project || !project) return;
      if (detail.error) toast.error(String(detail.error));
      triggerFileTreeRefresh();
      if (selectedItem) triggerEditorRefresh(selectedItem.id);
      void client.invalidateQueries({ queryKey: ["thread-runs"] });
      void getConversation(project, detail.session).then(row => changedSession(book, row)).catch(() => {});
    };
    window.addEventListener("folio:background-finished", onFinish);
    return () => window.removeEventListener("folio:background-finished", onFinish);
  }, [book, client, project, selectedItem, triggerFileTreeRefresh, triggerEditorRefresh]);

  if (!owner || !project || !ws || ws.initializing) {
    return <div className="fy-thread-state"><Loader2 size={18} className="animate-spin" />正在打开对话</div>;
  }
  if (ws.failed) return <div role="alert" className="fy-thread-state">对话加载失败
    <button onClick={() => void loadWorkspace(owner, project, true)}>重新加载</button></div>;

  const convert = async (row: ChatSession) => {
    try {
      changedSession(book, await updateConversation(project, row.id, { kind: "normal" }));
    } catch { toast.error("转为独立对话失败"); }
  };
  const back = async (id: string) => {
    try { showThread(book, await getConversation(project, id)); }
    catch { toast.error("原对话不可用，请检查回收站"); }
  };

  return <div className="fy-threads">
    {session && (session.kind === "temporary" || session.kind === "branch") &&
      <div className="fy-thread-origin">
        {session.parent_session_id && <button onClick={() => void back(session.parent_session_id!)}>
          <ChevronLeft size={14} />原对话
        </button>}
        {session.kind === "temporary" ? <MessageSquareQuote size={14}/> : <GitBranch size={14} />}
        <span>{session.kind === "temporary" ? "临时讨论" : "分支"} · 作品只读</span>
        <button title="转为独立对话，允许后续任务修改作品" onClick={() => void convert(session)}>转为独立对话</button>
      </div>}
    <div className="min-h-0 flex-1"><ChatPanel key={`${book}:${session?.id}`} thread={session} /></div>
  </div>;
}
