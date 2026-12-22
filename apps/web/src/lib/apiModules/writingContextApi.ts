import { api } from "../apiClient";

export interface WritingContextItem {
  id: string;
  title: string;
  type: string;
  content_snippet: string;
  priority: string | null;
  relevance: number | null;
  relation: string | null;
}

export interface WritingContextResponse {
  items: WritingContextItem[];
  refs: string[];
  total_available: number;
  returned: number;
  token_estimate: number;
  query: string | null;
  focus_file_id: string | null;
}

/** Context evidence selected by the same retrieval engine used for Agent turns. */
export const writingContextApi = {
  get: (
    projectId: string,
    options?: { query?: string; fileId?: string | null; limit?: number; signal?: AbortSignal },
  ) => {
    const params = new URLSearchParams();
    if (options?.query?.trim()) params.set("query", options.query.trim());
    if (options?.fileId) params.set("file_id", options.fileId);
    if (options?.limit !== undefined) params.set("limit", String(options.limit));
    const suffix = params.toString() ? `?${params.toString()}` : "";
    return api.get<WritingContextResponse>(
      `/api/v1/projects/${projectId}/writing-context${suffix}`,
      options?.signal ? { signal: options.signal } : undefined,
    );
  },
};

