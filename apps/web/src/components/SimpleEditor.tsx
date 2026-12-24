import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { LazyMarkdown } from "./LazyMarkdown";
import { DiffToolbar } from "./DiffToolbar";
import { EditorStreamingBanner, EditorStreamingCanvasWaiting } from "./EditorStreamingWaiting";
import { SelectionToolbar } from "./SelectionToolbar";
import { useTextQuote } from "../contexts/TextQuoteContext";
import { useMobileLayout } from "../contexts/MobileLayoutContext";
import { usePinchZoom } from "../hooks/useGestures";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { EditorStatusBar } from "./editor/EditorStatusBar";
import { EditorTitleBar } from "./editor/EditorTitleBar";
import {
  EditorAnnotationDialog,
  EditorAnnotationPanel,
  EditorToolsMenu,
  EditorSettingsPanel,
  FindReplaceDialog,
  PhonePreview,
} from "./editor/EditorTools";
import {
  DEFAULT_EDITOR_PREFERENCES,
  readEditorPreferences,
  writeEditorPreferences,
} from "./editor/editorPreferences";
import { readEditorAnnotations, type EditorAnnotationKind, type EditorAnnotationRecord } from "./editor/editorAnnotations";
import type { EditorPreferences } from "./editor/editorPreferences";
import { toast } from "../lib/toast";
import "./editor/editorSurface.css";
import { useEditorPersistence } from "./editor/useEditorPersistence";
import { useEditorSelection } from "./editor/useEditorSelection";
import {
  SIMPLE_EDITOR_MIN_HEIGHT_PX,
  useEditorTextareaLayout,
} from "./editor/useEditorTextareaLayout";
import type { SimpleEditorProps } from "./editor/types";

export type { SaveOutcome, SaveResult, SaveSubmission } from "./editor/types";
import { useNaturalPolish } from "./editor/useNaturalPolish";
import { hasNonWhitespace } from "../lib/documentChunker";

const FileVersionHistory = lazy(() =>
  import("./FileVersionHistory").then((m) => ({ default: m.FileVersionHistory }))
);
const DiffReviewSplitView = lazy(() =>
  import("./DiffReviewSplitView").then((m) => ({ default: m.DiffReviewSplitView }))
);

interface EditorEmptyHintProps {
  renderHint: (focusEditor: () => void) => React.ReactNode;
  onFocusEditor: () => void;
}

const EditorEmptyHint = ({ renderHint, onFocusEditor }: EditorEmptyHintProps) => (
  <>{renderHint(onFocusEditor)}</>
);

export const SimpleEditor = ({
  emptyHint,
  userId,
  fileId,
  projectId,
  fileType,
  fileTitle,
  fileMetadata,
  baseRevision,
  baseUpdatedAt,
  savedContent,
  title,
  content,
  streamingContent,
  onTitleChange,
  onContentChange,
  onSave,
  onHistoryRestore,
  onFlushReady,
  serverBaseline,
  getReviewLeaveDraft,
  readOnly = false,
  isStreaming = false,
  isChatStreaming = false,
  isAiEditing = false,
  recoveredDraft,
  onNaturalPolish,
  onSelectionPrompt,
  onDiscussFile,
  onSaveAnnotation,
  onDeleteAnnotation,
  autoFocusTitle = false,
  onAutoFocusConsumed,
  diffReviewState,
  onAcceptEdit,
  onRejectEdit,
  onResetEdit,
  onAcceptAllEdits,
  onRejectAllEdits,
  onFinishReview,
}: SimpleEditorProps) => {
  const displayContent = isStreaming ? streamingContent ?? content : content;
  const { t } = useTranslation(["editor"]);
  const { addQuote } = useTextQuote();
  const { isMobile, activePanel, switchToChat } = useMobileLayout();

  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const isVersionHistoryOpen = showVersionHistory && Boolean(fileId);
  const { isMounted: isVersionHistoryMounted } = useAnimatedPresence(isVersionHistoryOpen, 150);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const contentAreaRef = useRef<HTMLDivElement>(null);
  const isComposingRef = useRef(false);

  // Check if in diff review mode
  const isReviewMode = Boolean(diffReviewState?.isReviewing && diffReviewState.fileId === fileId);

  const english = /^en(?:-|$)/i.test(typeof document !== "undefined" ? document.documentElement.lang : "");
  const [preferences, setPreferences] = useState<EditorPreferences>(() => readEditorPreferences(projectId));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const isResource = Boolean(fileType && fileType !== "draft" && fileType !== "script");
  const [previewFile, setPreviewFile] = useState<string | null>(null);
  const previewResource = isResource && previewFile === fileId;
  const [previewOpen, setPreviewOpen] = useState(false);
  const [findReplaceOpen, setFindReplaceOpen] = useState(false);
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const [annotationDialogOpen, setAnnotationDialogOpen] = useState(false);
  const [annotationKind, setAnnotationKind] = useState<EditorAnnotationKind>("comment");
  const [readAloud, setReadAloud] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [findMatchCount, setFindMatchCount] = useState(0);
  const [annotationRecords, setAnnotationRecords] = useState<EditorAnnotationRecord[]>(() => readEditorAnnotations(fileMetadata));
  const [annotationQuote, setAnnotationQuote] = useState("");
  const recognitionRef = useRef<{ start: () => void; stop: () => void; abort: () => void; lang: string; continuous: boolean; interimResults: boolean; onresult: ((event: unknown) => void) | null; onend: (() => void) | null; onerror: ((event: unknown) => void) | null } | null>(null);

  useEffect(() => {
    setPreferences(readEditorPreferences(projectId));
  }, [projectId]);

  useEffect(() => {
    setAnnotationRecords(readEditorAnnotations(fileMetadata));
  }, [fileId, fileMetadata]);

  useEffect(() => {
    if (!fileId) return;
    const emit = () => {
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("folio:editor-content", { detail: { fileId, content: displayContent, title } }));
    };
    emit();
    window.addEventListener("folio:request-preview", emit);
    return () => window.removeEventListener("folio:request-preview", emit);
  }, [fileId, displayContent, title]);

  useEffect(() => {
    const handleOpenHistory = (event: Event) => {
      const detail = (event as CustomEvent<{ fileId?: string }>).detail;
      if (!detail?.fileId || detail.fileId === fileId) setShowVersionHistory(true);
    };
    window.addEventListener("folio:open-history", handleOpenHistory);
    return () => window.removeEventListener("folio:open-history", handleOpenHistory);
  }, [fileId]);

  useEffect(() => {
    if (isReviewMode) return;
    const showPreview = () => setPreviewOpen(true);
    const toggleSettings = () => setSettingsOpen((open) => !open);
    window.addEventListener("folio:preview", showPreview);
    window.addEventListener("folio:settings", toggleSettings);
    return () => {
      window.removeEventListener("folio:preview", showPreview);
      window.removeEventListener("folio:settings", toggleSettings);
    };
  }, [isReviewMode]);

  const focusEditorBody = useCallback(() => {
    setPreviewFile(null);
    textareaRef.current?.focus();
  }, []);

  // Pinch-to-zoom gesture support
  const { zoom, bind: bindPinchZoom, resetZoom } = usePinchZoom(1, 0.5, 2.5);
  useEffect(() => {
    resetZoom();
  }, [fileId, resetZoom]);

  const { adjustTextareaHeight, handleContentScroll, resetAutoScroll } = useEditorTextareaLayout({
    textareaRef,
    contentAreaRef,
    displayContent,
    isStreaming,
    isReviewMode,
    zoom,
  });

  const {
    selectedText,
    selectionPosition,
    mirrorRef,
    selectionRangeRef,
    isSelectionToolbarOpen,
    isSelectionToolbarMounted,
    clearSelectionState,
    dropSelection,
    handleSelection,
    closeSelectionToolbar,
    handleAddQuote,
  } = useEditorSelection({
    textareaRef,
    fileId,
    fileTitle,
    title,
    isMobile,
    activePanel,
    addQuote,
  });

  const handleFileSwitch = useCallback(
    (didFileChange: boolean) => {
      adjustTextareaHeight(true);
      resetAutoScroll();
      if (didFileChange) {
        clearSelectionState();
      }
    },
    [adjustTextareaHeight, clearSelectionState, resetAutoScroll]
  );

  const handleReviewExitHeightAdjust = useCallback(() => {
    adjustTextareaHeight(true);
  }, [adjustTextareaHeight]);

  const {
    isSaving,
    lastSaved,
    isDirty,
    dirtyRef,
    suppressRecoveredAutoSaveRef,
    latestContentRef,
    latestTitleRef,
    latestFileIdRef,
    isMountedRef,
    handleSave,
    handleSaveRef,
    markTitleChanged,
    markContentChanged,
    prepareHistoryRollback,
    handleRollback,
  } = useEditorPersistence({
    userId,
    fileId,
    projectId,
    baseRevision,
    baseUpdatedAt,
    savedContent,
    title,
    content,
    onTitleChange,
    onContentChange,
    onSave,
    onHistoryRestore,
    onFlushReady,
    serverBaseline,
    getReviewLeaveDraft,
    isStreaming,
    isAiEditing,
    isReviewMode,
    diffReviewState,
    recoveredDraft,
    showVersionHistory,
    onFileSwitch: handleFileSwitch,
    onReviewExitHeightAdjust: handleReviewExitHeightAdjust,
  });

  const {
    isLimitedAiQuota,
    isFlushingNaturalPolish,
    isNaturalPolishBusy,
    hasPolishableContent,
    startNaturalPolish,
  } = useNaturalPolish({
    projectId,
    fileId,
    fileType,
    fileTitle,
    displayContent,
    readOnly,
    isStreaming,
    isChatStreaming,
    isAiEditing,
    isReviewMode,
    textareaRef,
    selectionRangeRef,
    latestContentRef,
    latestTitleRef,
    latestFileIdRef,
    dirtyRef,
    suppressRecoveredAutoSaveRef,
    isMountedRef,
    handleSaveRef,
    dropSelection,
    switchToChat,
    onNaturalPolish,
  });

  const updatePreferences = useCallback((next: EditorPreferences) => {
    setPreferences(next);
    if (projectId && !writeEditorPreferences(projectId, next)) {
      toast.error(english ? "Could not save typography settings" : "排版设置无法保存到浏览器");
    }
  }, [projectId, english]);

  useEffect(() => {
    adjustTextareaHeight(true);
  }, [adjustTextareaHeight, preferences]);

  const stopReadAloud = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    setReadAloud(false);
  }, []);

  const toggleReadAloud = useCallback(() => {
    if (readAloud) { stopReadAloud(); return; }
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      toast.info(english ? "Read aloud is unavailable in this browser" : "当前浏览器不支持朗读");
      return;
    }
    const utterance = new SpeechSynthesisUtterance(displayContent);
    utterance.lang = english ? "en-US" : "zh-CN";
    utterance.onend = () => setReadAloud(false);
    utterance.onerror = () => setReadAloud(false);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    setReadAloud(true);
  }, [displayContent, english, readAloud, stopReadAloud]);

  const toggleDictation = useCallback(() => {
    if (dictating) { recognitionRef.current?.stop(); return; }
    if (typeof window === "undefined") return;
    type SpeechRecognitionLike = { start: () => void; stop: () => void; abort: () => void; lang: string; continuous: boolean; interimResults: boolean; onresult: ((event: unknown) => void) | null; onend: (() => void) | null; onerror: ((event: unknown) => void) | null };
    const host = window as Window & { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
    const SpeechRecognitionCtor = host.SpeechRecognition ?? host.webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) { toast.info(english ? "Dictation is unavailable in this browser" : "当前浏览器不支持听写"); return; }
    const recognition = new SpeechRecognitionCtor();
    recognition.lang = english ? "en-US" : "zh-CN";
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.onresult = (event: unknown) => {
      if (recognitionRef.current !== recognition || latestFileIdRef.current !== fileId) return;
      const resultEvent = event as { resultIndex?: number; results?: ArrayLike<{ 0?: { transcript?: string } }> };
      const transcript = Array.from(resultEvent.results ?? []).slice(resultEvent.resultIndex ?? 0)
        .map((item) => item[0]?.transcript ?? "").join("").trim();
      if (!transcript) return;
      const current = textareaRef.current?.value ?? latestContentRef.current;
      const next = `${current}${current && !/[\\s\\n]$/.test(current) ? " " : ""}${transcript}`;
      markContentChanged(next);
      adjustTextareaHeight(false, next);
    };
    recognition.onend = () => setDictating(false);
    recognition.onerror = () => setDictating(false);
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setDictating(true);
    } catch {
      recognitionRef.current = null;
      toast.error(english ? "Could not start dictation" : "听写启动失败，请检查麦克风权限");
    }
  }, [adjustTextareaHeight, dictating, english, latestContentRef, markContentChanged, latestFileIdRef, fileId]);

  useEffect(() => () => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    recognition?.abort();
    setDictating(false);
    stopReadAloud();
  }, [fileId, readOnly, isStreaming, stopReadAloud]);

  const currentSelection = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return null;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    if (start === end) return null;
    const quote = textarea.value.slice(start, end).trim();
    if (!quote) return null;
    return { quote, start, end, prefix: textarea.value.slice(Math.max(0, start - 48), start), suffix: textarea.value.slice(end, Math.min(textarea.value.length, end + 48)) };
  }, []);

  const selectionAnnotation = useCallback((kind: EditorAnnotationKind) => {
    const selection = currentSelection();
    setAnnotationQuote(selection?.quote ?? "");
    setAnnotationKind(kind);
    setAnnotationDialogOpen(true);
  }, [currentSelection]);

  const saveAnnotation = useCallback(async (note: string) => {
    const selection = currentSelection();
    if (!selection || !onSaveAnnotation || !fileId) return;
    const record: EditorAnnotationRecord = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, version: 1, kind: annotationKind,
      quote: selection.quote, prefix: selection.prefix, suffix: selection.suffix, start: selection.start, end: selection.end,
      revision: baseRevision, createdAt: new Date().toISOString(), note,
    };
    try {
      await onSaveAnnotation(record);
      setAnnotationRecords((records) => [...records, record].sort((a, b) => a.start - b.start));
      setAnnotationDialogOpen(false);
    } catch {
      toast.error(english ? "The note could not be saved" : "批注保存失败，请重试");
    }
  }, [annotationKind, baseRevision, currentSelection, english, fileId, onSaveAnnotation]);

  const deleteAnnotation = useCallback(async (id: string) => {
    if (!onDeleteAnnotation) return;
    try {
      await onDeleteAnnotation(id);
      setAnnotationRecords((records) => records.filter((record) => record.id !== id));
    } catch {
      toast.error(english ? "The note could not be deleted" : "批注删除失败，请重试");
    }
  }, [english, onDeleteAnnotation]);

  const replaceText = useCallback((find: string, replacement: string, all: boolean) => {
    if (!find || isStreaming || readOnly || isReviewMode) return;
    const current = textareaRef.current?.value ?? latestContentRef.current;
    if (!current.includes(find)) return;
    const next = all ? current.split(find).join(replacement) : current.replace(find, () => replacement);
    markContentChanged(next);
    setFindMatchCount(next.split(find).length - 1);
  }, [latestContentRef, markContentChanged, isStreaming, readOnly, isReviewMode]);

  const updateFindMatches = useCallback((find: string) => {
    if (!find) { setFindMatchCount(0); return; }
    const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const current = textareaRef.current?.value ?? latestContentRef.current;
    setFindMatchCount((current.match(new RegExp(escaped, "g")) ?? []).length);
  }, [latestContentRef]);

  const askSelection = useCallback(() => {
    const selection = currentSelection();
    if (!selection || !onSelectionPrompt || !fileId) return;
    onSelectionPrompt({
      projectId: projectId ?? "",
      fileId,
      fileType,
      fileTitle: fileTitle || title,
      selectedText: selection.quote,
      prompt: english ? "Discuss this selected passage with me." : "请和我讨论这段选中的文字。",
    });
    switchToChat();
  }, [currentSelection, english, fileId, fileTitle, fileType, onSelectionPrompt, projectId, switchToChat, title]);

  // Handle keyboard shortcuts
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape" && (settingsOpen || annotationsOpen)) {
      e.preventDefault();
      setSettingsOpen(false);
      setAnnotationsOpen(false);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void handleSave();
      return;
    }

    // Diff review mode shortcuts
    // In review mode, we should not start new natural polish requests.
    if (isReviewMode) {
      if (e.shiftKey && (e.key === "y" || e.key === "Y")) {
        e.preventDefault();
        onAcceptAllEdits?.();
        return;
      }
      if (e.shiftKey && (e.key === "n" || e.key === "N")) {
        e.preventDefault();
        onRejectAllEdits?.();
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        onFinishReview?.();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onRejectAllEdits?.();
        setTimeout(() => onFinishReview?.(), 50);
        return;
      }
      return;
    }

    // Cmd/Ctrl + Shift + Q: Add selection to quote
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "q" || e.key === "Q")) {
      e.preventDefault();
      const textarea = textareaRef.current;
      if (textarea && fileId) {
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const text = textarea.value.substring(start, end).trim();
        if (text) {
          const displayTitle = fileTitle || title;
          addQuote(text, fileId, displayTitle);
          window.dispatchEvent(new Event("folio:chat"));
        }
      }
      return;
    }

    // Cmd/Ctrl + Shift + R: Natural polish selection or whole open chapter via Agent
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "r" || e.key === "R")) {
      e.preventDefault();
      void startNaturalPolish();
    }
  };

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    markTitleChanged(e.target.value);
  };

  const handleContentChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextValue = e.target.value;
    markContentChanged(nextValue);
    // During IME composition (e.g. Chinese Pinyin), avoid resizing on each intermediate update.
    // We'll resize on `compositionend` / effect instead.
    if (!isComposingRef.current) {
      adjustTextareaHeight(false, nextValue);
    }
  };

  const handleContentBlur = () => {
    adjustTextareaHeight(true);
  };

  const handleOpenVersionHistory = useCallback(() => {
    setShowVersionHistory(true);
  }, []);

  const handleStartNaturalPolish = useCallback(() => {
    void startNaturalPolish();
  }, [startNaturalPolish]);

  const handleStatusBarSave = useCallback(() => {
    void handleSave();
  }, [handleSave]);

  const discussFile = async () => {
    if (!fileId || !onDiscussFile) return;
    const saved = !dirtyRef.current || (
      !suppressRecoveredAutoSaveRef.current && await handleSaveRef.current() === "saved"
    );
    if (!isMountedRef.current || fileId !== latestFileIdRef.current) return;
    if (!saved || dirtyRef.current) {
      toast.info(english ? "Save your changes before attaching this file." : "请先保存当前修改，再引用这份资料。");
      return;
    }
    onDiscussFile();
  };

  return (
    <div
      className="fy-editor relative flex flex-col h-full bg-[hsl(var(--bg-canvas))]"
      onKeyDown={handleKeyDown}
    >
      {/* Diff Review Toolbar - shown when in review mode */}
      {isReviewMode && diffReviewState && onAcceptAllEdits && onRejectAllEdits && onFinishReview && (
        <DiffToolbar
          pendingEdits={diffReviewState.pendingEdits}
          onAcceptAll={onAcceptAllEdits}
          onRejectAll={onRejectAllEdits}
          onFinish={onFinishReview}
        />
      )}

      {/* Streaming indicator banner (kept mounted for symmetric exit) */}
      <EditorStreamingBanner
        open={isStreaming && !isReviewMode}
        isWaitingForFirstToken={!displayContent}
        title={title}
      />

      <div
        className="fy-manuscript-stage flex-1 overflow-auto"
        ref={contentAreaRef}
        data-editor-scroll-container="true"
        onScroll={handleContentScroll}
        data-resource={isResource}
        data-paper-tone={preferences.paperTone}
        data-layout={preferences.layoutMode}
        data-font={preferences.fontFamily}
        style={{
          "--fy-page-width": `${preferences.contentWidth}px`,
          "--fy-page-margin-x": `${preferences.horizontalMargin}px`,
          "--fy-page-margin-y": `${preferences.verticalMargin}px`,
          "--fy-manuscript-size": `${preferences.fontSize * zoom}px`,
          "--fy-manuscript-leading": preferences.lineHeight,
          "--fy-manuscript-indent": `${preferences.firstLineIndent}em`,
          "--fy-title-alignment": fileType === "draft" || fileType === "script" ? preferences.titleAlignment : "left",
        } as React.CSSProperties}
      >
        <div className="fy-manuscript-paper">
      {!isReviewMode && isResource && (
        <div className="fy-resource-kind flex items-center justify-between gap-2">
          <span>{t(`common:fileTypes.${fileType}`, { defaultValue: t(`editor:resourceExplorer.typeNames.${fileType}`) })}</span>
          {fileId && <button
            type="button" disabled={dictating}
            aria-pressed={previewResource}
            onClick={() => {
              dropSelection();
              setPreviewFile(previewResource ? null : fileId);
            }}
          >
            {previewResource ? (english ? "Edit source" : "编辑源码") : (english ? "Markdown preview" : "Markdown 预览")}
          </button>}
          {onDiscussFile && fileId && <button
            type="button" data-testid="discuss-resource"
            className="rounded-full border border-current px-3 py-1 text-sm hover:bg-[hsl(var(--accent-primary)/0.06)] disabled:opacity-50"
            disabled={isStreaming || isSaving || isAiEditing}
            onClick={() => void discussFile()}
          >{english ? "Discuss with AI" : "和 AI 讨论"}</button>}
        </div>
      )}

      <EditorTitleBar
        fileId={fileId}
        title={title}
        disabled={readOnly || isStreaming || isReviewMode}
        isReviewMode={isReviewMode}
        autoFocusTitle={autoFocusTitle}
        onAutoFocusConsumed={onAutoFocusConsumed}
        onTitleChange={handleTitleChange}
        onFocusBody={focusEditorBody}
      />

      {/* Content area - switch between normal editor and diff review */}
      {isReviewMode && diffReviewState && onAcceptEdit && onRejectEdit && onResetEdit ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center text-[hsl(var(--text-secondary))]">
              <Loader2 size={24} className="animate-spin" />
            </div>
          }
        >
          <DiffReviewSplitView
            originalContent={diffReviewState.originalContent}
            modifiedContent={diffReviewState.modifiedContent}
            pendingEdits={diffReviewState.pendingEdits}
            onAcceptEdit={onAcceptEdit}
            onRejectEdit={onRejectEdit}
            onResetEdit={onResetEdit}
          />
        </Suspense>
      ) : (
        <div {...bindPinchZoom()}>
          <div className="fy-copy px-4 sm:px-6 py-4">
            {!hasNonWhitespace(content) && !readOnly && !isStreaming && emptyHint && (
              <EditorEmptyHint renderHint={emptyHint} onFocusEditor={focusEditorBody} />
            )}
            {previewResource && <LazyMarkdown className="fy-resource-prose" skipHtml>{displayContent}</LazyMarkdown>}
            <div className="relative" hidden={previewResource}>
              <textarea
                ref={textareaRef}
                value={displayContent}
                onChange={handleContentChange}
                onSelect={(event) => handleSelection(event.currentTarget)}
                onMouseUp={(event) => handleSelection(event.currentTarget)}
                onBlur={handleContentBlur}
                onCompositionStart={() => {
                  isComposingRef.current = true;
                }}
                onCompositionEnd={() => {
                  isComposingRef.current = false;
                  // Resize after IME commits the final text.
                  requestAnimationFrame(() => adjustTextareaHeight());
                }}
                disabled={readOnly || isStreaming}
                aria-label={t("editor:placeholder.contentPlaceholder")}
                placeholder={
                  isStreaming && !displayContent ? "" : t("editor:placeholder.contentPlaceholder")
                }
                className={`editor-content block font-[family-name:var(--font-body)] w-full overflow-y-hidden bg-transparent text-[hsl(var(--text-primary))] placeholder-[hsl(var(--text-secondary))] outline-none border-none resize-none leading-relaxed text-base ${isStreaming ? "cursor-default" : ""}`}
                style={{ minHeight: `${SIMPLE_EDITOR_MIN_HEIGHT_PX}px` }}
              />
              {/* Calm editorial waiting state before the first streamed character arrives */}
              {isStreaming && !displayContent && <EditorStreamingCanvasWaiting />}
              {/* Mirror div for calculating selection position */}
              <div
                ref={mirrorRef}
                aria-hidden="true"
                data-testid="editor-selection-mirror"
                style={{ display: "none" }}
              />
              {/* Typing cursor for streaming */}
              {isStreaming && displayContent && (
                <span
                  className="inline-block w-0.5 h-5 bg-[hsl(var(--accent-primary))] ml-0.5 animate-pulse absolute"
                  style={{ transform: "translateY(-1px)" }}
                />
              )}
            </div>
          </div>
        </div>
      )}

        </div>
      </div>

      {!isReviewMode && settingsOpen && (
        <EditorSettingsPanel
          english={english}
          preferences={preferences}
          onChange={updatePreferences}
          onReset={() => updatePreferences(DEFAULT_EDITOR_PREFERENCES)}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {!isReviewMode && (
        <EditorAnnotationPanel
          open={annotationsOpen}
          english={english}
          annotations={annotationRecords}
          onClose={() => setAnnotationsOpen(false)}
          onDelete={(id) => void deleteAnnotation(id)}
        />
      )}
      <FindReplaceDialog
        open={findReplaceOpen}
        english={english}
        matchCount={findMatchCount}
        onClose={() => setFindReplaceOpen(false)}
        onReplace={replaceText}
        onFindChange={updateFindMatches}
      />
      <PhonePreview
        open={previewOpen}
        resource={isResource}
        english={english}
        title={title}
        content={displayContent}
        preferences={preferences}
        onClose={() => setPreviewOpen(false)}
      />
      <EditorAnnotationDialog
        key={annotationDialogOpen ? "editing" : "closed"}
        open={annotationDialogOpen}
        english={english}
        quote={annotationQuote}
        onClose={() => setAnnotationDialogOpen(false)}
        onSave={(note) => void saveAnnotation(note)}
      />

      {/* Status bar - hide during review mode */}
      {!isReviewMode && (
        <EditorStatusBar
          fileId={fileId}
          projectId={projectId}
          displayContent={displayContent}
          zoom={zoom}
          readOnly={readOnly}
          isStreaming={isStreaming}
          isSaving={isSaving}
          isDirty={isDirty}
          lastSaved={lastSaved}
          selectedText={selectedText}
          isLimitedAiQuota={isLimitedAiQuota}
          isFlushingNaturalPolish={isFlushingNaturalPolish}
          isNaturalPolishBusy={isNaturalPolishBusy}
          hasPolishableContent={hasPolishableContent}
          onResetZoom={resetZoom}
          onOpenVersionHistory={handleOpenVersionHistory}
          onStartNaturalPolish={handleStartNaturalPolish}
          onSave={handleStatusBarSave}
        >
          <EditorToolsMenu
            english={english}
            readAloud={readAloud}
            dictating={dictating}
            disabled={readOnly || isStreaming}
            mobile={isMobile}
            onOpenPreview={() => setPreviewOpen(true)}
            onToggleDictation={() => { setPreviewFile(null); toggleDictation(); }}
            onToggleReadAloud={toggleReadAloud}
            onOpenFindReplace={() => { setPreviewFile(null); setFindReplaceOpen(true); }}
            onOpenAnnotations={() => setAnnotationsOpen((open) => !open)}
            annotationCount={annotationRecords.length}
            onToggleSettings={() => setSettingsOpen((open) => !open)}
          />
        </EditorStatusBar>
      )}

      {/* Version History Modal */}
      {isVersionHistoryMounted && fileId && (
        <Suspense fallback={null}>
          <FileVersionHistory
            open={isVersionHistoryOpen}
            fileId={fileId}
            fileTitle={title}
            hasUnsavedChanges={isDirty}
            onClose={() => setShowVersionHistory(false)}
            onBeforeRollback={prepareHistoryRollback}
            onRollback={handleRollback}
          />
        </Suspense>
      )}

      {/* Selection Toolbar (mounted during symmetric exit in browsers, unmounted immediately in tests) */}
      {isSelectionToolbarMounted && (
        <SelectionToolbar
          open={isSelectionToolbarOpen}
          text={selectedText}
          position={selectionPosition}
          onAdd={handleAddQuote}
          onAsk={onSelectionPrompt ? askSelection : undefined}
          onPolish={hasPolishableContent ? () => void startNaturalPolish() : undefined}
          onAnnotate={onSaveAnnotation ? (kind) => { selectionAnnotation(kind); } : undefined}
          onClose={closeSelectionToolbar}
        />
      )}
    </div>
  );
};
