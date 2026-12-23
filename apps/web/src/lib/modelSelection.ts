import { useMemo } from "react";
import { skipToken, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { authApi, type ModelConnectionPreferences } from "./api";
import type { ModelOption } from "./apiModules/authApi";

export const catalogKey = ["model-connection-preferences"] as const;
const selectionKey = (session?: string | null) => session ? ["model-selection", session] : ["model-selection"];
export const usageKey = (sessionId?: string | null) => ["model-usage", sessionId] as const;
type Selection = { option: Pick<ModelOption, "id" | "provider" | "model">; effort?: string };
export type ModelUsage = { model?: string; tokens?: number };

function storageKey(session?: string | null) {
  const user = JSON.parse(localStorage.getItem("user") ?? "null");
  return user?.id ? `folio-model:${user.id}${session ? ":" + session : ""}` : null;
}

function restoreSelection(session?: string | null): Selection | null {
  try {
    const key = storageKey(session);
    const saved = key && JSON.parse((session ? localStorage : sessionStorage).getItem(key) ?? "null");
    if (typeof saved?.id === "string" && typeof saved.provider === "string" && typeof saved.model === "string") {
      const { id, provider, model, effort } = saved;
      return {
        option: { id, provider, model },
        effort: typeof effort === "string" ? effort : undefined,
      };
    }
  } catch {
    // A browser may block storage. The account default remains available.
  }
  return null;
}

export function chooseModel(client: QueryClient, option?: Selection["option"], effort?: string, session?: string | null) {
  client.setQueryData<Selection | null>(selectionKey(session), option ? { option, effort } : null);
  try {
    const key = storageKey(session);
    if (!key) return;
    const storage = session ? localStorage : sessionStorage;
    if (!option) storage.removeItem(key);
    else {
      const { id, provider, model } = option;
      storage.setItem(key, JSON.stringify({ id, provider, model, effort }));
    }
  } catch {
    // The in-memory selection is still valid.
  }
}

export function selectedOption(client: QueryClient, session?: string | null) {
  const chosen = client.getQueryData<Selection | null>(selectionKey(session))?.option;
  return chosen && findModel(options(client.getQueryData<ModelConnectionPreferences>(catalogKey)), chosen);
}

function findModel(models: ModelOption[], chosen: Selection["option"]) {
  return models.find(entry => entry.id === chosen.id && entry.model === chosen.model && entry.provider === chosen.provider);
}

function options(data?: ModelConnectionPreferences): (ModelOption & { unlisted?: boolean })[] {
  const accounts = (data?.profiles ?? []).flatMap((profile) => {
    const discovered = Object.entries(profile.available_models ?? {})
      .filter(([model]) => model !== profile.model)
      .map(([model, capabilities]) => ({ ...profile, ...capabilities, model }));
    const unlisted = discovered.length && !Object.hasOwn(profile.available_models ?? {}, profile.model);
    return unlisted ? [...discovered, { ...profile, unlisted: true }] : [profile, ...discovered];
  });
  return [...accounts, ...(data?.deployed ?? [])];
}

export function inheritModel(client: QueryClient, source: string, target: string) {
  const selected = client.getQueryData<Selection | null>(selectionKey(source));
  if (selected) chooseModel(client, selected.option, selected.effort, target);
}

export function useCurrentModel(session?: string | null) {
  const client = useQueryClient();
  const catalog = useQuery({
    queryKey: catalogKey,
    queryFn: authApi.getModelConnection,
    retry: false,
  });
  const { data: selection } = useQuery<Selection | null>({
    queryKey: selectionKey(session), queryFn: skipToken, gcTime: Infinity, initialData: () => restoreSelection(session),
  });
  const refresh = useMutation({
    mutationFn: (option: ModelOption) => authApi.listConnectionModels({
      connection_id: option.id, base_url: option.base_url!,
    }),
    onSuccess: () => client.invalidateQueries({ queryKey: catalogKey }),
  });
  const models = useMemo(() => options(catalog.data), [catalog.data]);
  const chosen = selection?.option ?? catalog.data?.profiles?.[0] ?? catalog.data?.deployed?.[0];
  const current = chosen && findModel(models, chosen);
  return {
    current, models, catalog, refresh, effort: selection?.effort, missing: !!chosen && !current && !!catalog.data,
    select: (option: ModelOption, effort?: string) => chooseModel(client, option, effort, session),
  };
}

// Resolve synchronously at send time, including regenerate, continue and polish.
// If another tab deleted an explicit choice, the server rejects the stale ID.
export function modelMetadata(client?: QueryClient, metadata?: Record<string, unknown>, session?: string | null) {
  if (!client) return metadata;
  const selection = client.getQueryData<Selection | null>(selectionKey(session)) ?? restoreSelection(session);
  const catalog = client.getQueryData<ModelConnectionPreferences>(catalogKey);
  const choice = selection?.option ?? catalog?.profiles?.[0] ?? catalog?.deployed?.[0];
  if (!choice) return metadata;
  return {
    ...metadata,
    model_connection_id: choice.id,
    model_provider: choice.provider,
    model: choice.model,
    reasoning_effort: selection?.effort,
  };
}
