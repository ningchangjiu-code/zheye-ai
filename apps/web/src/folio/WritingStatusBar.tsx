import { useEffect, useState } from "react";
import { Target } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useProject } from "../contexts/ProjectContext";
import { writingStatsApi } from "./writingStatsApi";
import { toast } from "../lib/toast";

export function WritingStatusBar() {
  const { currentProjectId, editorRefreshVersion, fileTreeVersion } = useProject();
  const [goalDraft, setGoalDraft] = useState<number | null>(null);
  const client = useQueryClient();
  const statsQuery = useQuery({
    queryKey: ["folio-writing-stats", currentProjectId],
    queryFn: () => writingStatsApi.get(currentProjectId!),
    enabled: Boolean(currentProjectId),
    retry: false,
  });
  const stats = statsQuery.data;

  useEffect(() => {
    if (!currentProjectId) return;
    let timer: ReturnType<typeof setTimeout>;
    const scheduleRefresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void client.invalidateQueries({ queryKey: ["folio-writing-stats", currentProjectId] });
      }, 450);
    };
    if (editorRefreshVersion || fileTreeVersion) scheduleRefresh();
    window.addEventListener("folio:editor-saved", scheduleRefresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("folio:editor-saved", scheduleRefresh);
    };
  }, [client, currentProjectId, editorRefreshVersion, fileTreeVersion]);

  const goal = useMutation({
    mutationFn: (value: number) => writingStatsApi.updateGoal(currentProjectId!, value),
    onSuccess: async (updated) => {
      const queryKey = ["folio-writing-stats", currentProjectId];
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, updated);
      setGoalDraft(null);
    },
    onError: () => toast.error("写作目标保存失败，请重试"),
  });

  if (!currentProjectId || !stats) return null;
  const goalPercent = stats.daily_goal > 0 ? Math.min(100, Math.round((stats.author_words / stats.daily_goal) * 100)) : 0;
  return (
    <footer className="fy-writing-status" aria-label="写作状态">
      <span>全书 <strong>{stats.word_count}</strong></span>
      <span>今日 <strong>{stats.author_words}</strong> <small>作者</small> <strong>{stats.ai_words}</strong> <small>AI</small></span>
      <span>速度 <strong>{stats.words_per_minute}</strong>/分</span>
      <span className="fy-goal-status"><Target size={14} aria-hidden="true" />
        {goalDraft !== null ? (
          <input aria-label="每日写作目标" type="number" min={0} max={1000000} step={1}
            readOnly={goal.isPending} value={goalDraft} autoFocus
            onChange={(event) => setGoalDraft(Number(event.target.value) || 0)}
            onBlur={(event) => {
              if (goal.isPending) return;
              if (!event.currentTarget.checkValidity()) {
                toast.error("请输入 0 到 1,000,000 之间的整数");
              } else if (goalDraft === stats.daily_goal) {
                setGoalDraft(null);
              } else {
                goal.mutate(goalDraft);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape" && !goal.isPending) setGoalDraft(null);
            }}
          />
        ) : (
          <button type="button" title="设置每日目标" onClick={() => setGoalDraft(stats.daily_goal)}>
            目标 {stats.daily_goal || "—"} {stats.daily_goal > 0 && <em>{goalPercent}%</em>}
          </button>
        )}
      </span>
    </footer>
  );
}
