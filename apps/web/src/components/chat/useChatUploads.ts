import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import type { ClipboardEvent, DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { authenticatedFetch, readApiError } from "../../lib/apiClient";
import { MAX_TEXT_UPLOAD, prepareUpload, RESUMABLE_THRESHOLD, type UploadProgress } from "../../lib/resumableUpload";
import { toast } from "../../lib/toast";

export type UploadEntry = {
  id: string;
  path: string;
  chars: number;
  preview?: string;
  mime_type?: string;
};

type ParsedUpload = { id: string; entries: UploadEntry[]; skipped: string[] };

export type ChatUpload = {
  key: number;
  file: File;
  parsed?: ParsedUpload;
  error?: string;
  progress?: UploadProgress;
  paused?: boolean;
  restored?: boolean;
};

function localFiles(event: DragEvent) {
  return Array.from(event.dataTransfer.types ?? []).includes("Files") || event.dataTransfer.files?.length > 0;
}

type UploadQueue = {
  items: ChatUpload[];
  pending: Map<number, AbortController>;
  listeners: Set<() => void>;
};

const queues = new Map<string, UploadQueue>();
let nextKey = 0;

function getQueue(key: string): UploadQueue {
  const existing = queues.get(key);
  if (existing) return existing;
  const queue: UploadQueue = { items: [], pending: new Map(), listeners: new Set() };
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (saved?.expires > Date.now() && Array.isArray(saved.attachments)) {
      queue.items = saved.attachments.map(({ name, parsed }: { name: string; parsed: ParsedUpload }) => ({
        key: ++nextKey, file: new File([], name), parsed, restored: true,
      }));
    }
  } catch {
    // A blocked session store only affects reloading, not live tab switches.
  }
  queues.set(key, queue);
  return queue;
}

function persistParsed(key: string, items: ChatUpload[]) {
  const attachments = items.flatMap(item => item.parsed ? [{
    name: item.file.name,
    parsed: {
      ...item.parsed,
      entries: item.parsed.entries.map(({ id, path, chars, mime_type }) => ({ id, path, chars, mime_type })),
    },
  }] : []);
  try {
    if (attachments.length) {
      sessionStorage.setItem(key, JSON.stringify({ attachments, expires: Date.now() + 24 * 3600_000 }));
    } else {
      sessionStorage.removeItem(key);
    }
  } catch {
    // The in-memory queue can still finish uploads when web storage is full.
  }
}

export function useChatUploads(projectId: string | null, userId: string | null, scopeKey?: string) {
  const { i18n } = useTranslation();
  const english = i18n?.language?.startsWith("en");
  const [dragging, setDragging] = useState(false);
  const key = "folio-attachments:" + JSON.stringify([userId, projectId, scopeKey]);
  const queue = useMemo(() => getQueue(key), [key]);
  const subscribe = useCallback((listener: () => void) => {
    queue.listeners.add(listener);
    return () => { queue.listeners.delete(listener); };
  }, [queue]);
  const items = useSyncExternalStore(subscribe, () => queue.items);
  const root = `/api/v1/projects/${encodeURIComponent(projectId || "")}/chat-attachments`;

  const change = useCallback((next: ChatUpload[], persist = true) => {
    queue.items = next;
    if (persist) persistParsed(key, next);
    queue.listeners.forEach(listener => listener());
  }, [queue, key]);

  const reset = useCallback(() => {
    for (const controller of queue.pending.values()) controller.abort();
    queue.pending.clear();
    change([]);
    setDragging(false);
  }, [change, queue]);

  const discard = useCallback((id: string) => {
    // Abandoned uploads are also reclaimed on a subsequent upload after 24h.
    void authenticatedFetch(`${root}/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
  }, [root]);

  const pump = useCallback(function startNext() {
    for (const item of queue.items) {
      if (queue.pending.size >= 3) break;
      if (item.paused || item.error || item.parsed || queue.pending.has(item.key)) continue;
      const controller = new AbortController();
      queue.pending.set(item.key, controller);
      const parse = async () => {
        let body: FormData;
        if (item.file.size < RESUMABLE_THRESHOLD) {
          body = new FormData();
          body.append("file", item.file);
        } else {
          body = await prepareUpload(item.file, `chat:${projectId}:${key}`, progress => {
            change(queue.items.map(entry => entry.key === item.key ? { ...entry, progress } : entry), false);
          }, controller.signal);
        }
        const response = await authenticatedFetch(root, {
          method: "POST", body, signal: controller.signal,
        }, { includeLanguage: true });
        if (!response.ok) {
          const failure = await readApiError(response);
          throw new Error(failure.detailText || failure.message);
        }
        return await response.json() as ParsedUpload;
      };
      void parse().then(parsed => {
        if (controller.signal.aborted) return;
        change(queue.items.map(entry => entry.key === item.key ? { ...entry, parsed, progress: undefined } : entry));
      }).catch(error => {
        if (controller.signal.aborted) return;
        const reason = error instanceof Error ? error.message : english ? "Upload failed" : "上传失败";
        change(queue.items.map(entry => entry.key === item.key ? { ...entry, error: reason } : entry));
      }).finally(() => {
        if (controller.signal.aborted) return;
        queue.pending.delete(item.key);
        startNext();
      });
    }
  }, [change, root, english, queue, projectId, key]);

  const add = useCallback((files: File[]) => {
    if (!projectId || !files.length) return;
    if (files.length + queue.items.length > 20) {
      toast.info(english ? "Choose up to 20 attachments." : "一次最多添加 20 个附件，请分批选择。");
      return;
    }
    change([...queue.items, ...files.map(file => ({
      key: ++nextKey, file,
      error: file.size > MAX_TEXT_UPLOAD ? (english ? "Exceeds 20 MB" : "超过 20 MB") : undefined,
    }))]);
    pump();
  }, [change, pump, projectId, english, queue]);

  const remove = useCallback((item: ChatUpload) => {
    queue.pending.get(item.key)?.abort();
    queue.pending.delete(item.key);
    change(queue.items.filter(entry => item.key !== entry.key));
    if (item.parsed) discard(item.parsed.id);
    pump();
  }, [change, discard, pump, queue]);

  const clearSent = useCallback((ids: string[]) => {
    change(queue.items.filter(entry => !entry.parsed || !ids.includes(entry.parsed.id)));
  }, [change, queue]);

  const togglePause = useCallback((item: ChatUpload) => {
    queue.pending.get(item.key)?.abort();
    queue.pending.delete(item.key);
    change(queue.items.map(entry => entry.key === item.key
      ? { ...entry, paused: !entry.paused && !entry.error, error: undefined }
      : entry), false);
    pump();
  }, [change, queue, pump]);

  const events = {
    onDragEnter(event: DragEvent) {
      if (!localFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragOver(event: DragEvent) {
      if (!localFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setDragging(true);
    },
    onDragLeave(event: DragEvent) {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      setDragging(false);
    },
    onDrop(event: DragEvent) {
      setDragging(false);
      if (!localFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      add(Array.from(event.dataTransfer.files));
    },
    onPaste(event: ClipboardEvent) {
      const clipboard = event.clipboardData;
      const files = Array.from(clipboard.files || []);
      if (!files.length) {
        for (const entry of Array.from(clipboard.items || [])) {
          const file = entry.kind === "file" && entry.getAsFile();
          if (file) files.push(file);
        }
      }
      if (!files.length) return;
      event.preventDefault();
      add(files);
    },
  };
  return { items, events, dragging, reset, clearSent, add, remove, togglePause, projectId };
}

export type ChatUploads = ReturnType<typeof useChatUploads>;
