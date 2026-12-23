import { useEffect, useRef, useState } from "react";
import { Check, CirclePlus, FileWarning, Loader2, Pause, Play, RotateCw, UploadCloud, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "../ui/IconButton";
import { Modal } from "../ui/Modal";
import type { ChatUploads } from "./useChatUploads";
import { UploadProgressBar } from "../UploadProgressBar";
import { authenticatedFetch } from "../../lib/apiClient";

export interface AttachmentTarget {
  id: string;
  title: string;
  projectId: string;
  directory: boolean;
  entries?: PreviewEntry[];
  skipped?: string[];
}

type PreviewEntry = { id: string; path: string };

export function AttachmentReader({ target, onClose }: { target: AttachmentTarget; onClose: () => void }) {
  const { i18n } = useTranslation();
  const english = i18n?.language?.startsWith("en");
  const root = `/api/v1/projects/${encodeURIComponent(target.projectId)}/chat-attachments/`;
  const [directory, setDirectory] = useState(target.entries
    ? { filename: target.title, entries: target.entries } : undefined);
  const [entryId, setEntryId] = useState(target.directory ? target.entries?.[0]?.id ?? "" : target.id);
  const [source, setSource] = useState<{ text?: string; image?: string }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url = "";
    const load = async () => {
      const path = entryId ? encodeURIComponent(entryId) + "?content=true" : encodeURIComponent(target.id);
      const response = await authenticatedFetch(root + path, { signal });
      if (!response.ok) throw new Error("Attachment unavailable");
      if (!entryId) {
        const index = await response.json();
        if (signal.aborted) return;
        setDirectory(index);
        setEntryId(index.entries[0].id);
      } else if (response.headers.get("content-type")?.startsWith("image/")) {
        const image = await response.blob();
        if (signal.aborted) return;
        url = URL.createObjectURL(image);
        setSource({ image: url });
      } else {
        const text = await response.text();
        if (!signal.aborted) setSource({ text });
      }
    };
    void load().catch(() => { if (!signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [root, entryId, target.id]);
  return (
    <Modal open onClose={onClose} title={directory?.filename || target.title} size="lg">
      {target.skipped?.map(reason => (
        <p key={reason} className="break-all text-sm text-[hsl(var(--warning-text))]">
          {english ? "Skipped" : "已跳过"} · {reason}
        </p>
      ))}
      {directory && directory.entries.length > 1 && (
        <select className="input mb-3 w-full" aria-label={english ? "File path" : "包内路径"} value={entryId}
          onChange={event => { setFailed(false); setSource(undefined); setEntryId(event.target.value); }}>
          {directory.entries.map(item => <option key={item.id} value={item.id}>{item.path}</option>)}
        </select>
      )}
      {failed ? <p role="alert">{english ? "Attachment unavailable" : "附件已失效或无法读取"}</p>
        : !source ? <Loader2 className="animate-spin" />
        : source.image ? <img className="mx-auto max-h-[60vh] object-contain" alt={target.title} src={source.image} />
        : <div className="ph-no-capture max-h-[60vh] overflow-auto whitespace-pre-wrap break-words text-sm leading-7">{source.text}</div>}
    </Modal>
  );
}

const accept = ".txt,.md,.markdown,.json,.csv,.yaml,.yml,.log,.zip,.pdf,.docx,.doc,.png,.jpg,.jpeg,.webp,.gif";

export function ChatUploadButton({ uploads, disabled }: { uploads: ChatUploads; disabled: boolean }) {
  const { i18n } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <IconButton
        label={i18n?.language?.startsWith("en") ? "Attach files" : "添加本机文件"}
        icon={<CirclePlus size={20} />}
        disabled={disabled}
        onClick={() => input.current?.click()}
      />
      <input ref={input} type="file" hidden multiple accept={accept} onChange={event => {
        uploads.add(Array.from(event.target.files ?? []));
        event.target.value = "";
      }} />
    </>
  );
}

export function ChatUploadOverlay() {
  const { i18n } = useTranslation();
  return (
    <div role="status" className="pointer-events-none absolute inset-2 z-30 grid place-items-center rounded-2xl border-2 border-dashed border-[hsl(var(--accent-primary))] bg-[hsl(var(--bg-secondary)/0.92)] text-[hsl(var(--text-primary))] backdrop-blur-sm motion-safe:motion-icon-pop">
      <div className="flex flex-col items-center gap-3 text-center">
        <UploadCloud size={34} className="text-[hsl(var(--accent-primary))]" />
        <strong>{i18n?.language?.startsWith("en") ? "Drop to attach to this chat" : "松开鼠标，添加到当前对话"}</strong>
        <span className="text-xs text-[hsl(var(--text-secondary))]">PDF · Word · TXT · Markdown · ZIP · PNG · JPG</span>
      </div>
    </div>
  );
}

export function ChatUploadTray({ uploads }: { uploads: ChatUploads }) {
  const { i18n } = useTranslation();
  const english = i18n?.language?.startsWith("en");
  const [previewKey, setPreviewKey] = useState<number | null>(null);
  const selected = uploads.items.find(item => item.key === previewKey);
  if (!uploads.items.length) return null;
  return (
    <div className="shrink-0 max-h-28 overflow-auto space-y-1 text-xs" aria-live="polite">
      {uploads.items.map(item => {
        const { parsed, error, file, progress, paused } = item;
        const warnings = parsed?.skipped.length ?? 0;
        const Icon = error || warnings ? FileWarning : parsed ? Check : paused ? Pause : Loader2;
        const status = parsed
          ? english ? `Ready · ${parsed.entries.length}` : `已解析 ${parsed.entries.length} 份`
          : english ? "Uploading and parsing…" : "上传解析中…";
        return (
          <div className="flex items-center gap-1 rounded-lg bg-[hsl(var(--bg-tertiary))] pl-2" key={item.key}>
            <Icon size={15} className={error || warnings ? "shrink-0 text-[hsl(var(--error-text))]" : parsed || paused ? "shrink-0" : "shrink-0 motion-safe:animate-spin"} />
            <button
              type="button" disabled={!parsed}
              className="min-w-0 flex-1 py-1.5 text-left enabled:hover:underline"
              onClick={() => setPreviewKey(item.key)}
              title={file.name}
            >
              <span className="block truncate font-medium">{file.name}</span>
              <span className={error ? "break-words text-[hsl(var(--error-text))]" : "text-[hsl(var(--text-secondary))]"}>
                {paused ? (english ? "Paused" : "已暂停") : error || (!progress && status)}
                {progress && !parsed && !error && !paused && <UploadProgressBar progress={progress} />}
                {(paused || error) && progress && <span> · {Math.floor(progress.loaded * 100 / progress.total)}%</span>}
                {warnings > 0 && (english ? ` · Skipped ${warnings}` : ` · 跳过 ${warnings} 份`)}
              </span>
            </button>
            {!parsed && progress && progress.phase !== "processing" && <IconButton
              label={paused || error ? (english ? "Resume" : "继续上传") : (english ? "Pause" : "暂停上传")}
              icon={paused || error ? <Play size={14} /> : <Pause size={14} />}
              onClick={() => uploads.togglePause(item)}
            />}
            {!item.restored && (parsed || (error && (!progress || progress.phase === "processing"))) && <IconButton
              label={english ? "Re-upload" : "重新上传"} icon={<RotateCw size={14} />}
              onClick={() => {
                uploads.remove(item);
                uploads.add([file]);
              }}
            />}
            <IconButton label={english ? "Remove" : "移除附件"} icon={<X size={15} />} onClick={() => uploads.remove(item)} />
          </div>
        );
      })}
      {selected?.parsed && uploads.projectId && (
        <AttachmentReader
          key={selected.key}
          onClose={() => setPreviewKey(null)}
          target={{
            projectId: uploads.projectId, title: selected.file.name,
            directory: true, id: selected.parsed.id,
            entries: selected.parsed.entries, skipped: selected.parsed.skipped,
          }}
        />
      )}
    </div>
  );
}
