import React, { useEffect, useState } from "react";
import { Check, Target } from "lucide-react";
import { useProject } from "../contexts/ProjectContext";
import { writingStatsApi, type WritingStats } from "./writingStatsApi";
import { countWords } from "../lib/documentChunker";

export function WritingStatusBar() {
  const { currentProjectId, selectedItem, editorRefreshVersion } = useProject();
  const [stats, setStats] = useState<WritingStats | null>(null);
  const [chapterWords, setChapterWords] = useState(0);
  const [goalDraft, setGoalDraft] = useState(0);
  const [isEditingGoal, setIsEditingGoal] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "draft">("saved");

  useEffect(() => {
    if (!currentProjectId) {
      setStats(null);
      return;
    }
    let cancelled = false;
    writingStatsApi.get(currentProjectId).then((next) => {
      if (!cancelled) {
        setStats(next);
        setGoalDraft(next.daily_goal);
      }
    }).catch(() => {
      if (!cancelled) setStats(null);
    });
    return () => { cancelled = true; };
  }, [currentProjectId, editorRefreshVersion]);

  useEffect(() => {
    const updateWords = (event: Event) => {
      const detail = (event as CustomEvent<{ fileId: string; content: string }>).detail;
      if (detail?.fileId === selectedItem?.id) setChapterWords(countWords(detail.content));
    };
    window.addEventListener("folio:editor-content", updateWords);
    return () => window.removeEventListener("folio:editor-content", updateWords);
  }, [selectedItem?.id]);

  useEffect(() => {
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const fetchStats = () => {
      if (!currentProjectId) return;
      writingStatsApi.get(currentProjectId).then(setStats).catch(() => undefined);
    };
    const onDraft = (event: Event) => {
      const detail = (event as CustomEvent<{ fileId: string; content: string }>).detail;
      if (detail?.fileId === selectedItem?.id) {
        setSaveState("draft");
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(fetchStats, 900);
      }
    };
    const onSaved = (event: Event) => {
      const detail = (event as CustomEvent<{ fileId: string }>).detail;
      if (detail?.fileId !== selectedItem?.id) return;
      setSaveState("saved");
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(fetchStats, 250);
    };
    window.addEventListener("folio:editor-content", onDraft);
    window.addEventListener("folio:editor-saved", onSaved);
    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      window.removeEventListener("folio:editor-content", onDraft);
      window.removeEventListener("folio:editor-saved", onSaved);
    };
  }, [currentProjectId, selectedItem?.id]);

  const saveGoal = async () => {
    if (!currentProjectId) return;
    try {
      const next = await writingStatsApi.updateGoal(currentProjectId, goalDraft);
      setStats(next);
      setGoalDraft(next.daily_goal);
    } finally {
      setIsEditingGoal(false);
    }
  };

  if (!currentProjectId || !stats) return null;
  const goalPercent = stats.daily_goal > 0 ? Math.min(100, Math.round((stats.author_words / stats.daily_goal) * 100)) : 0;
  return (
    <footer className="fy-writing-status" aria-label="写作状态">
      <span>本章 <strong>{chapterWords}</strong></span>
      <span>全书 <strong>{stats.word_count}</strong></span>
      <span>今日 <strong>{stats.author_words}</strong> <small>作者</small> <strong>{stats.ai_words}</strong> <small>AI</small></span>
      <span>速度 <strong>{stats.words_per_minute}</strong>/分</span>
      <span className="fy-goal-status"><Target size={14} aria-hidden="true" />
        {isEditingGoal ? (
          <input aria-label="每日写作目标" type="number" min={0} step={100} value={goalDraft} onChange={(event) => setGoalDraft(Number(event.target.value) || 0)} onBlur={() => void saveGoal()} onKeyDown={(event) => { if (event.key === "Enter") void saveGoal(); }} autoFocus />
        ) : (
          <button type="button" title="设置每日目标" onClick={() => setIsEditingGoal(true)}>目标 {stats.daily_goal || "—"} <em>{goalPercent}%</em></button>
        )}
      </span>
      <span className={`fy-save-state${saveState === "draft" ? " is-draft" : ""}`}>
        {saveState === "saved" ? <><Check size={13} aria-hidden="true" />已保存</> : "有未保存修改"}
      </span>
    </footer>
  );
}
