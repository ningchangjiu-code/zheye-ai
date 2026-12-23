import React, { Suspense, useContext, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { QueryClientContext, skipToken, useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, Cpu, RefreshCw, ScanEye, Settings2, Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";
import { usageKey, useCurrentModel, type ModelUsage } from "../../lib/modelSelection";

const SettingsDialog = React.lazy(() => import("../SettingsDialog"));

type Props = { isMobile: boolean; sessionId?: string | null };

export function ModelPicker(props: Props) {
  const client = useContext(QueryClientContext);
  return client ? <ConnectedPicker {...props} /> : null;
}

const effortLabels: Record<string, string> = {
  none: "关闭", minimal: "最低", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高",
};

function ConnectedPicker({ isMobile, sessionId }: Props) {
  const { i18n } = useTranslation();
  const english = (i18n?.resolvedLanguage ?? i18n?.language ?? "zh").startsWith("en");
  const { models, current, effort, select, catalog, refresh, missing } = useCurrentModel(sessionId);
  const { data: usage } = useQuery<ModelUsage>({ queryKey: usageKey(sessionId), queryFn: skipToken });
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const id = useId();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [settings, setSettings] = useState(false);
  const requestedCatalog = useRef(new Set<string>());
  const label = current?.model ?? (english ? "Model" : "选择模型");
  const selected = (entry: typeof models[number]) => entry === current;
  const [filter, setFilter] = useState("");
  const visibleModels = models.filter((entry) =>
    `${entry.provider} ${entry.model}`.toLowerCase().includes(filter.trim().toLowerCase())
  );
  // Older saved connections only contain the manually entered ID. Discover once
  // when the author opens the picker, including when the catalog loads late.
  React.useEffect(() => {
    if (!anchor || !current?.base_url || !current.api_key_set || missing || refresh.isPending) return;
    if (requestedCatalog.current.has(current.id) || Object.keys(current.available_models ?? {}).length) return;
    requestedCatalog.current.add(current.id);
    refresh.mutate(current);
  }, [anchor, current, missing, refresh]);
  const windowSize = current?.context_window;
  const percent = usage?.tokens && windowSize && usage.model === current?.model
    ? Math.round(usage.tokens / windowSize * 1000) / 10 : undefined;

  React.useEffect(() => {
    if (!anchor) return;
    const reposition = () => setAnchor(trigger.current?.getBoundingClientRect() ?? null);
    const outside = (event: Event) => {
      if (!dialog.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) {
        setAnchor(null);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setAnchor(null);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("resize", reposition);
    dialog.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", reposition);
    };
  }, [anchor]);

  return <>
    <button
      type="button"
      ref={trigger}
      aria-haspopup="dialog"
      aria-controls={anchor ? id : undefined}
      aria-expanded={!!anchor}
      aria-label={`${english ? "Choose model" : "选择模型"} · ${label}`}
      title={current ? `${current.provider} / ${label}` : label}
      onClick={(event) => {
        setFilter("");
        setAnchor(anchor ? null : event.currentTarget.getBoundingClientRect());
      }}
      className={`flex min-w-0 items-center gap-1 rounded-lg px-1.5 text-sm text-[hsl(var(--text-primary))] hover:bg-[hsl(var(--bg-tertiary))] ${isMobile ? "h-11 w-11 justify-center" : "mr-auto h-8"}`}
    >
      {isMobile ? <Cpu size={17} /> : <>
        <span className="truncate">{label}</span>
        {current?.supports_tools === false && <span className="shrink-0 text-xs text-[hsl(var(--warning-text))]">
          {english ? "Chat only" : "仅对话"}
        </span>}
        {effort && <span className="shrink-0 text-xs text-[hsl(var(--text-secondary))]">{english ? effort : effortLabels[effort]}</span>}
        <ChevronDown size={14} className="shrink-0" />
      </>}
    </button>
    {anchor && createPortal(
      <div
        id={id}
        role="dialog"
        ref={dialog}
        tabIndex={-1}
        aria-label={english ? "Chat model" : "对话模型"}
        className="fixed z-[90] w-80 max-w-[calc(100vw-24px)] space-y-2 overflow-y-auto rounded-2xl border border-[hsl(var(--border-color))] bg-[hsl(var(--bg-secondary))] p-3 text-sm text-[hsl(var(--text-primary))] shadow-lg outline-none"
        style={{
          left: Math.max(12, Math.min(anchor.left, window.innerWidth - 332)),
          bottom: Math.max(12, window.innerHeight - anchor.top + 6),
          maxHeight: Math.max(130, anchor.top - 20),
        }}
      >
        {current?.base_url && current.api_key_set && <>
          <button type="button" data-testid="model-refresh" disabled={refresh.isPending}
            className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 text-left hover:bg-[hsl(var(--bg-tertiary))]"
            onClick={() => { setFilter(""); refresh.mutate(current); }}
          >
            <RefreshCw size={15} className={refresh.isPending ? "animate-spin" : ""} />
            <span className="truncate">{english ? "Refresh models" : "刷新模型列表"} · {current.provider}</span>
          </button>
          {refresh.variables?.id === current.id && refresh.error && <p role="alert">{english ? "Refresh failed. Check the endpoint and key." : "刷新失败，请检查接口地址和密钥。"}</p>}
          {refresh.variables?.id === current.id && refresh.isSuccess && <p className="px-2 text-xs text-[hsl(var(--text-secondary))]" role="status">
            {refresh.data.models.length
              ? (english ? `Found ${refresh.data.models.length} models` : `已获取 ${refresh.data.models.length} 个模型`)
              : (english ? "No models returned. Enter an ID in settings." : "未返回列表，请在配置中手动填写模型 ID。")}
          </p>}
        </>}
        {models.length > 6 && <input className="input w-full" value={filter} placeholder={english ? "Search models or providers" : "搜索模型或服务商"} onChange={(event) => setFilter(event.target.value)} />}
        <div className="max-h-[30vh] space-y-1 overflow-y-auto">
          {filter && !visibleModels.length && <p role="status" className="p-2 text-sm text-[hsl(var(--text-secondary))]">
            {english ? "No matching models" : "没有匹配的模型"}
          </p>}
          {visibleModels.map((entry) => (
            <button
              type="button"
              key={`${entry.id}/${entry.model}`}
              aria-pressed={selected(entry)}
              disabled={!entry.api_key_set}
              onClick={() => select(entry)}
              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left hover:bg-[hsl(var(--bg-tertiary))] disabled:opacity-60 aria-pressed:bg-[hsl(var(--accent-primary)/0.10)]"
            >
              <span className="min-w-0">
                <span className="block break-all font-medium">{entry.model}</span>
                <span className="block break-all text-xs text-[hsl(var(--text-secondary))]">
                  {entry.provider}{!entry.api_key_set ? (english ? " · Missing API Key" : " · 缺少密钥") : ""}
                  {entry.unlisted && (english ? " · Manual ID" : " · 手动填写，未在列表中")}
                </span>
              </span>
              {entry.supports_tools && <Wrench size={14} className="ml-auto shrink-0" aria-label={english ? "Tools enabled" : "已启用工具调用"} />}
              {entry.supports_vision && <ScanEye size={14} className="shrink-0" aria-label={english ? "Vision enabled" : "已启用视觉理解"} />}
              {selected(entry) && <Check size={16} className="shrink-0" />}
            </button>
          ))}
        </div>
        {catalog.isLoading && <p role="status">{english ? "Loading…" : "正在读取模型…"}</p>}
        {catalog.error && <button type="button" onClick={() => void catalog.refetch()}>{english ? "Retry loading models" : "重新获取模型"}</button>}
        {missing && <p role="alert">{english ? "Choose a saved model again." : "配置已变更，请重新选择模型。"}</p>}
        {current && <div className="space-y-2 border-t border-[hsl(var(--border-color))] px-2 pt-2">
          {!!current.reasoning_efforts.length &&
            <label className="flex items-center justify-between">
              {english ? "Reasoning" : "推理强度"}
              <select
                className="input min-h-9 w-auto"
                data-testid="model-effort"
                value={effort ?? ""}
                onChange={(event) => select(current, event.target.value || undefined)}
              >
                <option value="">{english ? "Default" : "默认"}</option>
                {current.reasoning_efforts.map((value) => <option value={value} key={value}>{english ? value : effortLabels[value]}</option>)}
              </select>
            </label>}
          <div className="flex flex-wrap items-center gap-2 text-xs text-[hsl(var(--text-secondary))]">
            {current.base_url && <span>{english ? "Configured" : "当前配置"}</span>}
            <ScanEye size={14} /> {current.supports_vision ? (english ? "Vision" : "视觉理解") : (english ? "Text only" : "仅文本")}
            <Wrench size={14} /> {current.supports_tools ? (english ? "Tools" : "工具调用") : (english ? "No tools" : "工具关闭")}
          </div>
          {current.supports_tools === false && <p role="status" className="text-xs text-[hsl(var(--warning-text))]">
            {english ? "Chat only. This model cannot use tools to read or write project files." : "仅能对话，无法读写作品文件"}
          </p>}
          <div className="space-y-1 text-xs text-[hsl(var(--text-secondary))]">
            <div>{english ? "Context" : "上下文窗口"} · {windowSize?.toLocaleString() ?? (english ? "Unknown" : "未声明")} {windowSize ? "tokens" : ""}</div>
            {usage && <div>{english ? "Last call" : "上次调用"} · {usage.model} {usage.tokens?.toLocaleString()} {usage.tokens ? "tokens" : ""} {percent !== undefined ? `(${percent}%)` : ""}</div>}
          </div>
        </div>}
        <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 hover:bg-[hsl(var(--bg-tertiary))]" onClick={() => {
          setAnchor(null);
          trigger.current?.focus();
          setSettings(true);
        }}>
          <Settings2 size={16} />{english ? "Manage models" : "配置模型与 API"}
        </button>
      </div>, document.body)}
    {settings && <Suspense fallback={null}><SettingsDialog isOpen defaultTab="models" onClose={() => setSettings(false)} /></Suspense>}
  </>;
}
