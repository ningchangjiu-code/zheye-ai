import { api } from "../lib/apiClient";

export interface WritingStats {
  day: string;
  word_count: number;
  author_words: number;
  ai_words: number;
  words_per_minute: number;
  daily_goal: number;
}

export const writingStatsApi = {
  get: (projectId: string) => api.get<WritingStats>(`/api/v1/projects/${projectId}/writing-stats`),
  updateGoal: (projectId: string, dailyGoal: number) =>
    api.put<WritingStats>(`/api/v1/projects/${projectId}/writing-stats`, { daily_goal: Math.max(0, Math.floor(dailyGoal)) }),
};
