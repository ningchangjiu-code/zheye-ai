const PENDING_AGENT_RUN_KEY = "zenstory_pending_agent_run";

/** A record this old cannot belong to a live round (the server caps a round at 13 minutes). */
export const PENDING_AGENT_RUN_MAX_AGE_MS = 30 * 60 * 1000;

export interface PendingAgentRun {
  userId: string;
  projectId: string;
  scope?: string;
  /** The round's client run token (matches `run.client_run_token` in the run status). */
  token: string;
  message: string;
  startedAt: number;
}

function pendingKey(scope?: string) {
  return scope ? `${PENDING_AGENT_RUN_KEY}:${scope}` : PENDING_AGENT_RUN_KEY;
}

export function readPendingAgentRun(scope?: string): PendingAgentRun | null {
  try {
    const raw = localStorage.getItem(pendingKey(scope));
    if (!raw) return null;
    const record = JSON.parse(raw) as Partial<PendingAgentRun> | null;
    if (
      !record ||
      typeof record.userId !== "string" ||
      typeof record.projectId !== "string" ||
      typeof record.token !== "string" ||
      typeof record.message !== "string" ||
      typeof record.startedAt !== "number"
    ) {
      localStorage.removeItem(pendingKey(scope));
      return null;
    }
    return record as PendingAgentRun;
  } catch {
    // 存储不可用或内容损坏：当作没有记录
    return null;
  }
}

export function writePendingAgentRun(record: PendingAgentRun): void {
  try {
    localStorage.setItem(pendingKey(record.scope), JSON.stringify(record));
  } catch {
    // 存储不可用或已满：刷新后只是看不到自己的那条消息
  }
}

/** Remove the record; with `token`, only when it still belongs to that round. */
export function clearPendingAgentRun(token?: string): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key !== PENDING_AGENT_RUN_KEY && !key.startsWith(PENDING_AGENT_RUN_KEY + ":")) continue;
      if (token !== undefined && readPendingAgentRun(key.slice(PENDING_AGENT_RUN_KEY.length + 1) || undefined)?.token !== token) continue;
      localStorage.removeItem(key);
    }
  } catch {
    // 存储不可用：没有可清的
  }
}

export function isPendingAgentRunExpired(record: PendingAgentRun, now: number = Date.now()): boolean {
  return now - record.startedAt > PENDING_AGENT_RUN_MAX_AGE_MS;
}
