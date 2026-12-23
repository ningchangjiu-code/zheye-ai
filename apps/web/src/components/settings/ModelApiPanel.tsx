import React, { useState } from "react";
import { Eye, EyeOff, KeyRound, LoaderCircle, Plus, Save, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { authApi, type ModelConnectionPreferences } from "../../lib/api";
import { handleApiError } from "../../lib/errorHandler";
import { chooseModel, catalogKey } from "../../lib/modelSelection";
import { Button } from "../ui/Button";

type FormState = {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  clearApiKey: boolean;
  tools?: boolean;
  vision?: boolean;
  window?: string;
};

const emptyForm: FormState = { provider: "", baseUrl: "", model: "", apiKey: "", clearApiKey: false };

function defaultProvider(baseUrl: string) {
  try {
    const hostname = new URL(baseUrl).hostname;
    if (hostname && hostname.length <= 64) return hostname;
  } catch {
    // The URL may still be incomplete while the author is typing.
  }
  return "openai-compatible";
}

function formFromPreferences(value: Pick<ModelConnectionPreferences, "provider" | "model" | "base_url"> & {
  supports_tools?: boolean; supports_vision?: boolean; context_window?: number | null;
}): FormState {
  return {
    provider: value.provider ?? "",
    baseUrl: value.base_url ?? "",
    model: value.model ?? "",
    apiKey: "",
    clearApiKey: false,
    tools: value.supports_tools,
    vision: value.supports_vision,
    window: value.context_window?.toString(),
  };
}

export type ModelDraftState = "clean" | "dirty" | "saving";

export function ModelApiPanel({ onDraftState }: { onDraftState?: (state: ModelDraftState) => void }) {
  const { i18n } = useTranslation("settings");
  const english = (i18n.resolvedLanguage ?? i18n.language).startsWith("en");
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<FormState | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [manualModel, setManualModel] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const query = useQuery({
    queryKey: catalogKey,
    queryFn: authApi.getModelConnection,
  });

  const profiles = query.data?.profiles ?? [];
  const connectionId = editing ?? query.data?.active_id ?? (query.data?.profiles ? "new" : undefined);
  const existing = profiles.find((item) => item.id === connectionId);
  const saved = existing ?? (connectionId ? undefined : query.data);
  const original = saved ? formFromPreferences(saved) : emptyForm;
  const form = draft ?? original;
  const endpointChanged = saved?.api_key_set && form.baseUrl.trim().replace(/\/+$/, "") !== saved.base_url;
  const needsKey = endpointChanged && !form.clearApiKey && !form.apiKey.trim();
  const provider = defaultProvider(form.baseUrl);

  function installCatalog(value: ModelConnectionPreferences) {
    queryClient.setQueryData(catalogKey, value);
    chooseModel(queryClient, value.profiles?.[0] ?? value.deployed?.[0]);
    setEditing(value.active_id ?? undefined);
    setDraft(null);
    setShowKey(false);
    setConfirmDelete(false);
    checkConnection.reset();
  }

  const remove = useMutation({
    mutationFn: (id: string) => authApi.deleteModelConnection(id),
    onSuccess: (value) => {
      installCatalog(value);
      save.reset();
    },
  });

  const save = useMutation({
    mutationFn: () => authApi.updateModelConnection({
      provider: form.provider.trim() || provider,
      ...(connectionId ? { connection_id: connectionId } : {}),
      ...(form.tools != null ? { supports_tools: form.tools } : {}),
      ...(form.vision != null ? { supports_vision: form.vision } : {}),
      ...(form.window ? { context_window: Number(form.window) } : {}),
      base_url: form.baseUrl.trim(),
      model: form.model.trim(),
      ...(form.apiKey.trim() ? { api_key: form.apiKey.trim() } : {}),
      clear_api_key: form.clearApiKey,
    }),
    onSuccess: installCatalog,
  });

  const checkConnection = useMutation({
    mutationFn: () => authApi.listConnectionModels({
      ...(connectionId ? { connection_id: connectionId } : {}),
      base_url: form.baseUrl.trim(),
      ...(form.apiKey.trim() ? { api_key: form.apiKey.trim() } : {}),
    }),
    onSuccess: () => setManualModel(false),
  });
  const availableModels = checkConnection.data?.models ?? [];
  const hasModels = availableModels.length > 0;
  const modelId = form.model.trim();
  const unlisted = hasModels && modelId.length > 0 && !availableModels.includes(modelId);
  const canSave = !needsKey && !!form.baseUrl.trim() && modelId.length > 0 && modelId.length <= 200 && !save.isPending;
  const dirty = Object.keys(form).some((key) => form[key as keyof FormState] !== original[key as keyof FormState]);
  const draftState = save.isPending || remove.isPending ? "saving" : dirty ? "dirty" : "clean";

  const switchForm = (id?: string) => {
    setEditing(id);
    setDraft(null);
    setConfirmDelete(false);
    setShowKey(false);
    setManualModel(false);
    save.reset();
    remove.reset();
    checkConnection.reset();
  };

  React.useEffect(() => {
    onDraftState?.(draftState);
    if (draftState === "clean") return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [draftState, onDraftState]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    if (key === "baseUrl" || key === "apiKey" || key === "clearApiKey") checkConnection.reset();
    save.reset();
    setConfirmDelete(false);
    setDraft((current) => ({
      ...(current ?? form),
      [key]: value,
      ...(key === "model" && value !== form.model ? { tools: undefined, vision: undefined, window: undefined } : {}),
      ...(key === "apiKey" && value ? { clearApiKey: false } : {}),
    }));
  };
  const buttonText = english ? "Save model connection" : "保存模型连接";

  if (query.isLoading) return <div className="flex items-center gap-2 py-8 text-sm text-[hsl(var(--text-secondary))]" role="status"><LoaderCircle size={16} className="animate-spin" />{english ? "Loading settings…" : "正在读取设置…"}</div>;
  if (query.error) return <div className="space-y-3 py-4"><p className="text-sm text-[hsl(var(--error-text))]" role="alert">{handleApiError(query.error)}</p><Button variant="secondary" onClick={() => void query.refetch()}>{english ? "Retry" : "重试"}</Button></div>;

  return (
    <section className="max-w-2xl space-y-5" aria-labelledby="model-api-title">
      <header>
        <h2 id="model-api-title" className="text-base font-medium text-[hsl(var(--text-primary))]">{english ? "Model API" : "模型 API"}</h2>
        <p className="mt-1 text-sm leading-6 text-[hsl(var(--text-secondary))]">
          {english ? "Connect an OpenAI-compatible service. Your API key is encrypted on the server." : "支持兼容 OpenAI 的接口。API Key 会在服务器加密保存。"}
        </p>
      </header>

      {profiles.length > 0 &&
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="input min-w-0 flex-1"
            aria-label={english ? "Saved models" : "已保存的模型"}
            value={connectionId}
            disabled={draftState !== "clean"}
            onChange={(event) => switchForm(event.target.value)}
          >
            {profiles.map((entry) => <option key={entry.id} value={entry.id}>{entry.provider} / {entry.model}</option>)}
            <option value="new">{english ? "New connection" : "新模型"}</option>
          </select>
          <Button type="button" size="sm" variant="secondary" leftIcon={<Plus size={14} />} disabled={draftState !== "clean" || connectionId === "new"} onClick={() => switchForm("new")}>
            {english ? "Add" : "添加"}
          </Button>
          {existing && <Button type="button" size="sm" variant="ghost" disabled={draftState !== "clean"} onClick={() => setConfirmDelete(!confirmDelete)}>
            {english ? "Delete" : "删除"}
          </Button>}
        </div>}
      {confirmDelete && existing && <div className="flex flex-wrap items-center gap-2 text-sm">
        <p className="break-all">{english ? "Remove this connection and its key?" : "删除这个模型和对应密钥？"}</p>
        <Button type="button" size="sm" variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(existing.id)}>
          {english ? "Confirm" : "确认删除"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={remove.isPending} onClick={() => setConfirmDelete(false)}>
          {english ? "Cancel" : "取消"}
        </Button>
        {remove.error && <p role="alert">{handleApiError(remove.error)}</p>}
      </div>}

      <form onSubmit={(event) => {
        event.preventDefault();
        if (canSave) save.mutate();
      }}>
        <fieldset className="min-w-0 space-y-4" disabled={save.isPending || remove.isPending || checkConnection.isPending}>
          <label className="block text-xs font-medium text-[hsl(var(--text-secondary))]">
            Base URL
            <input required type="url" maxLength={500} value={form.baseUrl} onChange={(event) => update("baseUrl", event.target.value)} placeholder="https://api.example.com/v1" className="input mt-1.5 w-full" autoComplete="url" />
          </label>
          <div>
            <label htmlFor="model-api-key" className="block text-xs font-medium text-[hsl(var(--text-secondary))]">API Key</label>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <KeyRound size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[hsl(var(--text-secondary))]" />
                <input id="model-api-key" type={showKey ? "text" : "password"} value={form.apiKey} onChange={(event) => update("apiKey", event.target.value)} placeholder={saved?.api_key_set ? `${english ? "Saved" : "已保存"} ${saved.api_key_hint ?? "••••"}` : english ? "Enter API key" : "输入 API Key"} className="input w-full pl-9 pr-10" autoComplete="new-password" />
                <button type="button" className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center text-[hsl(var(--text-secondary))]" aria-label={showKey ? (english ? "Hide key" : "隐藏密钥") : (english ? "Show key" : "显示密钥")} onClick={() => setShowKey((value) => !value)}>{showKey ? <EyeOff size={15} /> : <Eye size={15} />}</button>
              </div>
              {saved?.api_key_set && <Button type="button" variant="ghost" size="sm" onClick={() => { update("clearApiKey", !form.clearApiKey); update("apiKey", ""); }} aria-pressed={form.clearApiKey} leftIcon={<Trash2 size={14} />}>{form.clearApiKey ? (english ? "Keep" : "保留") : (english ? "Clear" : "清除")}</Button>}
            </div>
            {saved?.api_key_set && !needsKey && <p className="mt-1.5 text-xs text-[hsl(var(--text-secondary))]">{form.clearApiKey ? (english ? "The saved key will be removed." : "保存时将移除当前密钥。") : english ? "Leave blank to keep the saved key." : "留空会保留已保存的密钥。"}</p>}
          </div>

          {needsKey && <p className="text-sm text-[hsl(var(--text-secondary))]" role="status">
            {english ? "Enter a key for the new endpoint or clear the saved key." : "接口地址已更改，请重新输入 API Key 或清除原密钥。"}
          </p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => checkConnection.mutate()}
              disabled={!form.baseUrl.trim() || needsKey || form.clearApiKey || (!form.apiKey.trim() && !saved?.api_key_set) || checkConnection.isPending}
              isLoading={checkConnection.isPending}
            >
              {english ? "Test connection and list models" : "测试连接并获取模型"}
            </Button>
            {checkConnection.error && <p className="text-sm text-[hsl(var(--error-text))]" role="alert">{handleApiError(checkConnection.error)}</p>}
            {checkConnection.isSuccess && (
              <p className="text-sm text-[hsl(var(--text-secondary))]" role="status">
                {hasModels
                  ? english
                    ? `${availableModels.length} model${availableModels.length === 1 ? "" : "s"} found.`
                    : `已获取到 ${availableModels.length} 个模型`
                  : english
                    ? "No model list returned. Verify the endpoint and enter a model ID manually."
                    : "未获取到模型列表，请核对接口地址并手动填写模型 ID。"}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-medium">
              <label htmlFor="model-api-id" className="text-[hsl(var(--text-secondary))]">{english ? "Model" : "模型名称"}</label>
              {hasModels && (
                <button type="button" className="text-[hsl(var(--text-primary))] hover:underline" onClick={() => setManualModel(!manualModel)}>
                  {manualModel ? (english ? "Choose from list" : "从列表选择") : (english ? "Enter manually" : "手动填写")}
                </button>
              )}
            </div>
            {hasModels && !manualModel ? (
              <select id="model-api-id" required className="input w-full" value={modelId} onChange={(event) => update("model", event.target.value)}>
                <option value="" disabled>{english ? "Choose a default model" : "选择默认模型"}</option>
                {unlisted && <option value={modelId}>{modelId} {english ? "(not listed)" : "（未在列表中）"}</option>}
                {availableModels.map((model) => <option key={model} value={model}>{model}</option>)}
              </select>
            ) : (
              <input id="model-api-id" required maxLength={200} value={form.model} onChange={(event) => update("model", event.target.value)} placeholder={english ? "Enter the exact model ID" : "填写模型 ID，或先获取模型列表"} className="input w-full" autoComplete="off" />
            )}
            {modelId.length > 200 ? (
              <p className="text-xs text-[hsl(var(--error-text))]" role="alert">{english ? "Model IDs must be 200 characters or less." : "模型 ID 最多支持 200 个字符。"}</p>
            ) : unlisted && (
              <p className="text-xs text-[hsl(var(--warning-text))]" role="status">
                {english ? "Check the exact ID or choose a model from the list." : "请核对完整的模型 ID，或从列表中选择模型。"}
              </p>
            )}
          </div>
          <label className="block text-xs font-medium text-[hsl(var(--text-secondary))]">
            {english ? "Provider (optional)" : "服务商（选填）"}
            <input maxLength={64} value={form.provider} onChange={(event) => update("provider", event.target.value)} placeholder={provider} className="input mt-1.5 w-full" autoComplete="off" />
          </label>
          <details className="text-sm">
            <summary className="cursor-pointer">{english ? "Model capabilities" : "模型能力与上下文"}</summary>
            <p className="mt-2 text-xs leading-5 text-[hsl(var(--text-secondary))]">
              {english ? "Use the provider's documentation for custom IDs. Unknown IDs default to text only." : "已知模型按 ID 匹配能力。自定义名称默认仅支持文本，请按服务商文档填写。"}
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {(["tools", "vision"] as const).map((key) => (
                <label className="text-xs" key={key}>
                  {key === "tools" ? (english ? "Tool calls" : "工具调用") : (english ? "Vision" : "视觉理解")}
                  <select className="input mt-1 w-full" value={String(form[key] ?? "")} onChange={(event) => update(key, event.target.value ? event.target.value === "true" : undefined)}>
                    <option value="">{english ? "Auto" : "按模型 ID 匹配"}</option>
                    <option value="true">{english ? "Enabled" : "开启"}</option>
                    <option value="false">{english ? "Disabled" : "关闭"}</option>
                  </select>
                </label>
              ))}
              <label className="text-xs sm:col-span-2">
                {english ? "Context window (tokens)" : "上下文窗口（tokens）"}
                <input type="number" min={8192} max={10000000} className="input mt-1 w-full" value={form.window ?? ""} placeholder={english ? "Auto" : "留空按模型 ID 匹配"} onChange={(event) => update("window", event.target.value)} />
              </label>
            </div>
          </details>
          <div className="flex flex-wrap items-center gap-3 border-t border-[hsl(var(--border-color))] pt-4">
            {save.error && <p className="text-sm text-[hsl(var(--error-text))]" role="alert">{handleApiError(save.error)}</p>}
            {save.isSuccess && (
              <p className="text-sm text-[hsl(var(--success-text))]" role="status">
                {save.data.api_key_set
                  ? (english ? "Connection settings saved." : "模型连接已保存。")
                  : (english ? "Settings saved. Add an API key to use this model in chat." : "设置已保存。填写 API Key 后即可在对话中使用此模型。")}
              </p>
            )}
            {dirty && <Button type="button" variant="ghost" onClick={() => switchForm(connectionId)}>{english ? "Reset" : "重置"}</Button>}
            <Button className="ml-auto" type="submit" disabled={!canSave} isLoading={save.isPending} leftIcon={!save.isPending ? <Save size={15} /> : undefined}>{buttonText}</Button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}
