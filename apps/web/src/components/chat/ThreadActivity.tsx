import { useEffect, useState } from "react";
import { LoaderCircle, MessageSquare, Square } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { fetchAgentRunStatus, stopAgentRunReliably, type AgentRunStatusRun } from "../../lib/agentApi";
import { getConversation, recentConversations } from "../../lib/chatApi";
import { toast } from "../../lib/toast";
import { useProject } from "../../contexts/ProjectContext";
import { useAuth } from "../../contexts/AuthContext";
import { bookKey, showThread, useWorkspaces } from "../../stores/threads";
import "./threads.css";

export function ThreadActivity({ home = false }: { home?: boolean }) {
  const { projects, currentProjectId } = useProject();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [stopping, setStopping] = useState<string[]>([]);
  const { data, refetch } = useQuery({
    queryKey: ["thread-runs", user?.id],
    queryFn: () => fetchAgentRunStatus(),
    refetchInterval: query => query.state.data?.state === "running" ? 3000 : 15000,
  });
  const recent = useQuery({
    queryKey: ["recent-threads", user?.id], queryFn: recentConversations, enabled: home, retry: false,
  });
  const runs = data?.runs ?? (data?.run ? [data.run] : []);
  const workspaces = useWorkspaces();
  const refreshRecent = recent.refetch;
  useEffect(() => {
    let timer: number | undefined;
    const refresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void refetch();
        if (home) void refreshRecent();
      }, 450);
    };
    window.addEventListener("folio:conversations-changed", refresh);
    window.addEventListener("folio:background-finished", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("folio:conversations-changed", refresh);
      window.removeEventListener("folio:background-finished", refresh);
    };
  }, [refetch, home, refreshRecent]);
  const open = async (project: string, session?: string | null) => {
    if (!user || !session) return;
    const book = bookKey(user.id, project);
    try {
      const row = await getConversation(project, session);
      if (!useWorkspaces.getState()[book]) useWorkspaces.setState({
        [book]: { owner: user.id, project, tabs: [], full: home },
      });
      showThread(book, row, undefined, home || undefined);
      if (home || currentProjectId !== project) navigate(`/project/${project}`);

    } catch { toast.error("无法打开该对话"); }
  };
  const stop = async (run: AgentRunStatusRun) => {
    setStopping(previous => [...previous, run.agent_run_id]);
    const result = await stopAgentRunReliably({
      agentRunId: run.agent_run_id, clientRunToken: run.client_run_token,
    });
    if (result === "failed") toast.info("停止请求暂未送达，正在重试");
    await refetch();
    setStopping(previous => previous.filter(id => id !== run.agent_run_id));
  };
  const title = (id: string) => projects.find(p => p.id === id)?.name;
  const latest = home ? recent.data?.sessions?.filter(row => !runs.some(run => run.session_id === row.id)).slice(0, 5) : [];
  if (!runs.length && !latest?.length) return null;
  return <section className={home ? "fy-thread-activity fy-home-threads" : "fy-thread-activity"}>
    {runs.length > 0 && <>
      <h3>正在运行</h3>
      {runs.map(run => {
        const ws = workspaces[bookKey(user?.id, run.project_id)];
        const label = ws?.tabs.find(tab => tab.id === run.session_id)?.title
          || recent.data?.sessions?.find(row => row.id === run.session_id)?.title;
        const pending = stopping.includes(run.agent_run_id) || run.stop_requested;
        return <div key={run.agent_run_id}>
          <button disabled={!run.session_id} onClick={() => void open(run.project_id, run.session_id)}>
            <LoaderCircle size={14} className="animate-spin" />
            <span>{title(run.project_id)} · {label || "生成中"}</span>
          </button>
          <button disabled={pending} title="停止该任务" onClick={() => void stop(run)}>
            {pending ? "停止中" : <Square size={12} fill="currentColor"/>}
          </button>
        </div>;
      })}
    </>}
    {!!latest?.length && <>
      <h3>最近对话</h3>
      {latest.map(row => <div key={row.id}>
        <button onClick={() => void open(row.project_id, row.id)}>
          <MessageSquare size={14}/><span>{row.title}</span><small>{title(row.project_id)}</small>
        </button>
      </div>)}
    </>}
  </section>;
}
