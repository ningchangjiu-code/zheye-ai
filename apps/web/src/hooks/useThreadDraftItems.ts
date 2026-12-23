import { createContext, useCallback, useContext, useLayoutEffect, useState } from "react";

export const DraftScope = createContext<{ key: string; session?: string } | undefined>(undefined);

// The attachment providers live above the editor. Keep per-thread selections without
// remounting the document and without letting old async callbacks clear a new draft.
export function useThreadDraftItems<T>(name: string) {
  const scope = useContext(DraftScope)?.key;
  const key = scope ? `${scope}:${name}` : "";
  const [state, setState] = useState<{ key: string; items: T[] }>(() => ({ key, items: restore<T>(key) }));
  if (key !== state.key) setState({ key, items: restore<T>(key) });
  const update = useCallback((next: T[] | ((items: T[]) => T[])) => {
    setState(previous => {
      if (previous.key !== key) return previous;
      const items = typeof next === "function" ? next(previous.items) : next;
      return { key, items };
    });
  }, [key]);
  useLayoutEffect(() => {
    if (!state.key) return;
    try {
      if (state.items.length) sessionStorage.setItem(state.key, JSON.stringify(state.items));
      else sessionStorage.removeItem(state.key);
    } catch { /* Keep the in-memory selection. */ }
  }, [state]);
  return [state.items, update] as const;
}

function restore<T>(key: string): T[] {
  if (!key) return [];
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}
