import { skipToken, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { authApi, type ModelConnectionPreferences } from "./api";
import type { ModelOption } from "./apiModules/authApi";

export const catalogKey = ["model-connection-preferences"] as const;
const selectionKey = ["model-selection"] as const;
export const usageKey = (sessionId?: string | null) => ["model-usage", sessionId] as const;
type Selection = { option: ModelOption; effort?: string };
export type ModelUsage = { model?: string; tokens?: number };

export function chooseModel(client: QueryClient, option?: ModelOption, effort?: string) {
  client.setQueryData<Selection | null>(selectionKey, option ? { option, effort } : null);
}

function options(data?: ModelConnectionPreferences) {
  return [...(data?.profiles ?? []), ...(data?.deployed ?? [])];
}

export function useCurrentModel() {
  const client = useQueryClient();
  const catalog = useQuery({
    queryKey: catalogKey,
    queryFn: authApi.getModelConnection,
    retry: false,
  });
  const { data: selection } = useQuery<Selection | null>({
    queryKey: selectionKey, queryFn: skipToken, gcTime: Infinity,
  });
  const models = options(catalog.data);
  const current = selection?.option ?? models[0];
  return {
    current, models, catalog, effort: selection?.effort,
    select: (option: ModelOption, effort?: string) => chooseModel(client, option, effort),
  };
}

// Resolve synchronously at send time, including regenerate, continue and polish.
// If another tab deleted an explicit choice, the server rejects the stale ID.
export function modelMetadata(client?: QueryClient, metadata?: Record<string, unknown>) {
  if (!client) return metadata;
  const selection = client.getQueryData<Selection | null>(selectionKey);
  const choice = selection?.option ?? options(client.getQueryData<ModelConnectionPreferences>(catalogKey))[0];
  if (!choice) return metadata;
  return {
    ...metadata,
    model_connection_id: choice.id,
    model_provider: choice.provider,
    model: choice.model,
    reasoning_effort: selection?.effort,
  };
}
