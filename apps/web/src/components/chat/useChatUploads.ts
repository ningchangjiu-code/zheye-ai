import { useCallback, useEffect, useRef, useState } from "react";
import type { ClipboardEvent, DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { authenticatedFetch, readApiError } from "../../lib/apiClient";
import { toast } from "../../lib/toast";

export type UploadEntry = {
  id: string;
  path: string;
  chars: number;
  preview: string;
  mime_type?: string;
};

type ParsedUpload = { id: string; entries: UploadEntry[]; skipped: string[] };

export type ChatUpload = {
  key: number;
  file: File;
  parsed?: ParsedUpload;
  error?: string;
};

function localFiles(event: DragEvent) {
  return Array.from(event.dataTransfer.types ?? []).includes("Files") || event.dataTransfer.files?.length > 0;
}

export function useChatUploads(projectId: string | null, userId: string | null) {
  const { i18n } = useTranslation();
  const english = i18n?.language?.startsWith("en");
  const [items, setItems] = useState<ChatUpload[]>([]);
  const [dragging, setDragging] = useState(false);
  const nextKey = useRef(0);
  const current = useRef<ChatUpload[]>([]);
  const pending = useRef(new Map<number, AbortController>());
  const root = `/api/v1/projects/${encodeURIComponent(projectId || "")}/chat-attachments`;

  const change = useCallback((next: ChatUpload[]) => {
    current.current = next;
    setItems(next);
  }, []);

  const reset = useCallback(() => {
    for (const controller of pending.current.values()) controller.abort();
    pending.current.clear();
    change([]);
    setDragging(false);
  }, [change]);

  useEffect(() => {
    reset();
    const requests = pending.current;
    return () => {
      for (const controller of requests.values()) controller.abort();
    };
  }, [projectId, userId, reset]);

  const discard = useCallback((id: string) => {
    // Abandoned uploads are also reclaimed on a subsequent upload after 24h.
    void authenticatedFetch(`${root}/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
  }, [root]);

  const pump = useCallback(function startNext() {
    for (const item of current.current) {
      if (pending.current.size >= 3) break;
      if (item.error || item.parsed || pending.current.has(item.key)) continue;
      const controller = new AbortController();
      pending.current.set(item.key, controller);
      const parse = async () => {
        const body = new FormData();
        body.append("file", item.file);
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
        change(current.current.map(entry => entry.key === item.key ? { ...entry, parsed } : entry));
      }).catch(error => {
        if (controller.signal.aborted) return;
        const reason = error instanceof Error ? error.message : english ? "Upload failed" : "上传失败";
        change(current.current.map(entry => entry.key === item.key ? { ...entry, error: reason } : entry));
      }).finally(() => {
        if (controller.signal.aborted) return;
        pending.current.delete(item.key);
        startNext();
      });
    }
  }, [change, root, english]);

  const add = useCallback((files: File[]) => {
    if (!projectId || !files.length) return;
    if (files.length + current.current.length > 20) {
      toast.info(english ? "Choose up to 20 attachments." : "一次最多添加 20 个附件，请分批选择。");
      return;
    }
    change([...current.current, ...files.map(file => ({
      key: ++nextKey.current, file,
      error: file.size > 20 * 1024 * 1024 ? (english ? "Exceeds 20 MB" : "超过 20 MB") : undefined,
    }))]);
    pump();
  }, [change, pump, projectId, english]);

  const remove = useCallback((item: ChatUpload) => {
    pending.current.get(item.key)?.abort();
    pending.current.delete(item.key);
    change(current.current.filter(entry => item.key !== entry.key));
    if (item.parsed) discard(item.parsed.id);
    pump();
  }, [change, discard, pump]);

  const clearSent = useCallback((ids: string[]) => {
    change(current.current.filter(entry => !entry.parsed || !ids.includes(entry.parsed.id)));
  }, [change]);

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
  return { items, events, dragging, reset, clearSent, add, remove, projectId };
}

export type ChatUploads = ReturnType<typeof useChatUploads>;
