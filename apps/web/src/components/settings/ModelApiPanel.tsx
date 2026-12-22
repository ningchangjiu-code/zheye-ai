import React, { useState } from "react";
import { Eye, EyeOff, KeyRound, LoaderCircle, Save, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { authApi, type ModelConnectionPreferences } from "../../lib/api";
import { handleApiError } from "../../lib/errorHandler";
import { Button } from "../ui/Button";

type FormState = {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  clearApiKey: boolean;
};

const emptyForm: FormState = { provider: "", baseUrl: "", model: "", apiKey: "", clearApiKey: false };

function formFromPreferences(value: ModelConnectionPreferences): FormState {
  return {
    provider: value.provider ?? "",
    baseUrl: value.base_url ?? "",
    model: value.model ?? "",
    apiKey: "",
    clearApiKey: false,
  };
}

export function ModelApiPanel() {
  const { i18n } = useTranslation("settings");
  const english = (i18n.resolvedLanguage ?? i18n.language).startsWith("en");
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<FormState | null>(null);
  const [showKey, setShowKey] = useState(false);
  const query = useQuery({
    queryKey: ["model-connection-preferences"],
    queryFn: authApi.getModelConnection,
  });

  const form = draft ?? (query.data ? formFromPreferences(query.data) : emptyForm);

  const save = useMutation({
    mutationFn: () => authApi.updateModelConnection({
      provider: form.provider.trim(),
      base_url: form.baseUrl.trim(),
      model: form.model.trim(),
      ...(form.apiKey.trim() ? { api_key: form.apiKey.trim() } : {}),
      clear_api_key: form.clearApiKey,
    }),
    onSuccess: (value) => {
      queryClient.setQueryData(["model-connection-preferences"], value);
      setDraft(formFromPreferences(value));
    },
  });

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => setDraft((current) => ({ ...(current ?? form), [key]: value }));
  const buttonText = english ? "Save model connection" : "保存模型连接";

  if (query.isLoading) return <div className="flex items-center gap-2 py-8 text-sm text-[hsl(var(--text-secondary))]" role="status"><LoaderCircle size={16} className="animate-spin" />{english ? "Loading settings…" : "正在读取设置…"}</div>;
  if (query.error) return <div className="space-y-3 py-4"><p className="text-sm text-[hsl(var(--error-text))]" role="alert">{handleApiError(query.error)}</p><Button variant="secondary" onClick={() => void query.refetch()}>{english ? "Retry" : "重试"}</Button></div>;

  return (
    <section className="max-w-2xl space-y-5" aria-labelledby="model-api-title">
      <header>
        <h2 id="model-api-title" className="text-base font-medium text-[hsl(var(--text-primary))]">{english ? "Model API" : "模型 API"}</h2>
        <p className="mt-1 text-sm leading-6 text-[hsl(var(--text-secondary))]">
          {english ? "Save an OpenAI-compatible connection to your account. The API key is encrypted on the server and never returned to this page." : "将兼容 OpenAI 的连接资料保存到账号。API Key 在服务器加密保存，不会再次返回到页面。"}
        </p>
      </header>

      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block text-xs font-medium text-[hsl(var(--text-secondary))]">
            {english ? "Provider" : "服务商"}
            <input required maxLength={64} value={form.provider} onChange={(event) => update("provider", event.target.value)} placeholder={english ? "OpenAI-compatible" : "OpenAI 兼容服务"} className="input mt-1.5 w-full" autoComplete="off" />
          </label>
          <label className="block text-xs font-medium text-[hsl(var(--text-secondary))]">
            {english ? "Model" : "模型名称"}
            <input required maxLength={200} value={form.model} onChange={(event) => update("model", event.target.value)} placeholder={english ? "Model identifier" : "服务商提供的模型 ID"} className="input mt-1.5 w-full" autoComplete="off" />
          </label>
        </div>
        <label className="block text-xs font-medium text-[hsl(var(--text-secondary))]">
          {english ? "Base URL" : "Base URL"}
          <input required type="url" maxLength={500} value={form.baseUrl} onChange={(event) => update("baseUrl", event.target.value)} placeholder="https://api.example.com/v1" className="input mt-1.5 w-full" autoComplete="url" />
        </label>
        <div>
          <label htmlFor="model-api-key" className="block text-xs font-medium text-[hsl(var(--text-secondary))]">API Key</label>
          <div className="mt-1.5 flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <KeyRound size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[hsl(var(--text-secondary))]" />
              <input id="model-api-key" type={showKey ? "text" : "password"} value={form.apiKey} onChange={(event) => setDraft((current) => ({ ...(current ?? form), apiKey: event.target.value, clearApiKey: false }))} placeholder={query.data?.api_key_set ? `${english ? "Saved" : "已保存"} ${query.data.api_key_hint ?? "••••"}` : english ? "Enter API key" : "输入 API Key"} className="input w-full pl-9 pr-10" autoComplete="new-password" />
              <button type="button" className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center text-[hsl(var(--text-secondary))]" aria-label={showKey ? (english ? "Hide key" : "隐藏密钥") : (english ? "Show key" : "显示密钥")} onClick={() => setShowKey((value) => !value)}>{showKey ? <EyeOff size={15} /> : <Eye size={15} />}</button>
            </div>
            {query.data?.api_key_set && <Button type="button" variant="ghost" size="sm" onClick={() => { update("clearApiKey", !form.clearApiKey); update("apiKey", ""); }} aria-pressed={form.clearApiKey} leftIcon={<Trash2 size={14} />}>{form.clearApiKey ? (english ? "Keep" : "保留") : (english ? "Clear" : "清除")}</Button>}
          </div>
          {query.data?.api_key_set && <p className="mt-1.5 text-xs text-[hsl(var(--text-secondary))]">{form.clearApiKey ? (english ? "The saved key will be removed." : "保存时将移除当前密钥。") : english ? "Leave blank to keep the saved key." : "留空会保留已保存的密钥。"}</p>}
        </div>

        {save.error && <p className="text-sm text-[hsl(var(--error-text))]" role="alert">{handleApiError(save.error)}</p>}
        {save.isSuccess && <p className="text-sm text-[hsl(var(--success-text))]" role="status">{english ? "Connection settings saved." : "模型连接已保存。"}</p>}
        <div className="flex justify-end border-t border-[hsl(var(--border-color))] pt-4">
          <Button type="submit" disabled={!form.provider.trim() || !form.baseUrl.trim() || !form.model.trim() || save.isPending} isLoading={save.isPending} leftIcon={!save.isPending ? <Save size={15} /> : undefined}>{buttonText}</Button>
        </div>
      </form>
    </section>
  );
}
