import { streamAgentRequest, stopAgentRunReliably } from "./agentApi";
import { clearPendingAgentRun } from "./pendingAgentRun";
import { AUTH_BEFORE_LOGOUT_EVENT } from "./apiClient";
import type { AgentRequest } from "../types";

type Subscriber = Parameters<typeof streamAgentRequest>[1];
type Run = {
  token: string;
  project: string;
  session: string;
  message: string;
  stopRequested: boolean;
  subscriber?: Subscriber;
  frames: Array<(subscriber: Subscriber) => void>;
};

// One transport per submitted turn, independent of the mounted editor or chat panel.
// A subscriber sees presentation frames again on return. File mutations, notifications,
// billing and terminal callbacks are never replayed.
const active = new Map<string, Run>();
const replayable = new Set<keyof Subscriber>([
  "onRunStarted", "onResponseStarted", "onSessionStarted", "onContext",
  "onThinking", "onThinkingContent", "onContentStart", "onContent", "onContentEnd",
  "onToolCall", "onToolResult", "onSkillMatched",
]);

export function liveThread(scope: string) {
  return active.get(scope);
}

export function markStopping(token: string | null) {
  for (const run of active.values()) {
    if (run.token === token) run.stopRequested = true;
  }
}

function subscribe(run: Run, subscriber: Subscriber) {
  const subscription = new AbortController();
  run.subscriber = subscriber;
  subscription.signal.addEventListener("abort", () => {
    if (run.subscriber === subscriber) run.subscriber = undefined;
  }, { once: true });
  for (const apply of run.frames) apply(subscriber);
  return subscription;
}

export function followThread(
  scope: string | undefined,
  request: AgentRequest,
  callbacks: Subscriber,
  token: string,
  resume = false,
) {
  if (!scope || !request.session_id) {
    return streamAgentRequest(request, callbacks, { clientRunToken: token });
  }
  const running = active.get(scope);
  if (running && running.token === token) return subscribe(running, callbacks);
  if (resume || running) throw new Error("Conversation run changed");
  const run: Run = {
    token, project: request.project_id, session: request.session_id, message: request.message,
    frames: [], stopRequested: false,
  };
  active.set(scope, run);
  const subscription = subscribe(run, callbacks);
  const relay: Subscriber = {};
  for (const name of Object.keys(callbacks) as Array<keyof Subscriber>) {
    relay[name] = (...args: unknown[]) => {
      const apply = (target: Subscriber) => {
        const fn = target[name];
        if (fn) Reflect.apply(fn, undefined, args);
      };
      if (replayable.has(name)) run.frames.push(apply);
      if (name === "onDone" || name === "onError" || name === "onClosed") {
        if (active.get(scope) === run) active.delete(scope);
        run.frames.length = 0;
        if (!run.subscriber && name !== "onClosed") {
          if (name === "onDone") clearPendingAgentRun(run.token);
          window.dispatchEvent(new CustomEvent("folio:background-finished", {
            detail: { project: run.project, session: run.session, token, error: name === "onError" ? args[0] : null },
          }));
        }
      }
      if (run.subscriber) apply(run.subscriber);
    };
  }
  streamAgentRequest(request, relay, { clientRunToken: token });
  return subscription;
}

window.addEventListener(AUTH_BEFORE_LOGOUT_EVENT, () => {
  for (const run of active.values()) {
    void stopAgentRunReliably({ clientRunToken: run.token, keepalive: true });
    run.subscriber = undefined;
    run.frames.length = 0;
  }
  active.clear();
});
