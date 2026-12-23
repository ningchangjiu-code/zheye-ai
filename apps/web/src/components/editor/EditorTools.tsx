import React, { useEffect, useRef, useState } from "react";
import {
  BookOpenText,
  CaseSensitive,
  ChevronDown,
  Expand,
  Focus,
  Minus,
  Mic,
  MessageSquareText,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Modal } from "../ui/Modal";
import type {
  EditorFontFamily,
  EditorLayoutMode,
  EditorPaperTone,
  EditorPreferences,
  EditorTitleAlignment,
} from "./editorPreferences";

const labels = (english: boolean) => english ? {
  tools: "Editor tools", layout: "Typography", focus: "Focus mode", preview: "Reading preview",
  dictation: "Dictation", stopDictation: "Stop dictation", listen: "Read aloud", stopListen: "Stop reading",
  textTools: "Text tools", findReplace: "Find and replace", annotations: "Notes and highlights", settings: "Editor settings", close: "Close",
  fonts: "Manuscript font", songti: "Chinese serif", serif: "Serif", sans: "Sans serif",
  fontSize: "Font size", lineHeight: "Line spacing", paragraphSpacing: "Paragraph spacing",
  indentation: "First-line indent", width: "Text width", sideMargin: "Side margin", pageMargin: "Page margin",
  heading: "Chapter title", centered: "Centered", left: "Left aligned", paperTone: "Page tone",
  white: "White", warm: "Warm paper", sage: "Eye care", night: "Night", layoutMode: "Reading layout",
  pages: "Paper", continuous: "Continuous", reset: "Reset settings", find: "Find", replaceWith: "Replace with",
  replace: "Replace", replaceAll: "Replace all", done: "Done", noMatch: "No matches", matches: "matches",
  previewHint: "Live chapter preview", closePreview: "Close preview", chapter: "Chapter",
} : {
  tools: "编辑工具", layout: "排版", focus: "专注模式", preview: "阅读预览",
  dictation: "听写", stopDictation: "停止听写", listen: "朗读", stopListen: "停止朗读",
  textTools: "文本工具", findReplace: "查找与替换", annotations: "批注与高亮", settings: "编辑器设置", close: "关闭",
  fonts: "正文用字", songti: "宋体", serif: "衬线体", sans: "无衬线体",
  fontSize: "字号", lineHeight: "行距", paragraphSpacing: "段间距", indentation: "首行缩进",
  width: "版心宽度", sideMargin: "左右页边距", pageMargin: "上下页边距", heading: "章节标题",
  centered: "居中", left: "左对齐", paperTone: "稿纸底色", white: "纯白", warm: "暖白纸张",
  sage: "护眼", night: "深色", layoutMode: "阅读布局", pages: "纸张", continuous: "连续滚动",
  reset: "恢复默认设置", find: "查找内容", replaceWith: "替换为", replace: "替换当前",
  replaceAll: "全部替换", done: "完成", noMatch: "没有匹配项", matches: "处匹配",
  previewHint: "实时章节预览", closePreview: "关闭预览", chapter: "章节",
};

interface EditorFloatingToolbarProps {
  english: boolean;
  readAloud: boolean;
  dictating: boolean;
  disabled: boolean;
  onToggleFocus?: () => void;
  onOpenPreview: () => void;
  onToggleDictation: () => void;
  onToggleReadAloud: () => void;
  onOpenFindReplace: () => void;
  onOpenAnnotations: () => void;
  annotationCount: number;
  onToggleSettings: () => void;
}

export function EditorFloatingToolbar(props: EditorFloatingToolbarProps) {
  const t = labels(props.english);
  const [textToolsOpen, setTextToolsOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!textToolsOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setTextToolsOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [textToolsOpen]);
  return (
    <div className="fy-editor-toolbar-wrap">
      <div className="fy-editor-toolbar" role="toolbar" aria-label={t.tools}>
        <button type="button" aria-label={t.layout} title={t.layout} onClick={props.onToggleSettings} disabled={props.disabled}>
          <CaseSensitive aria-hidden="true" /><span>{t.layout}</span>
        </button>
        {props.onToggleFocus && <button type="button" aria-label={t.focus} title={t.focus} onClick={props.onToggleFocus}>
          <Focus aria-hidden="true" /><span>{t.focus}</span>
        </button>}
        <button type="button" aria-label={t.preview} title={t.preview} onClick={props.onOpenPreview}>
          <BookOpenText aria-hidden="true" /><span>{t.preview}</span>
        </button>
        <button type="button" aria-label={props.dictating ? t.stopDictation : t.dictation} title={props.dictating ? t.stopDictation : t.dictation} onClick={props.onToggleDictation} disabled={props.disabled} aria-pressed={props.dictating}>
          <Mic aria-hidden="true" /><span>{props.dictating ? t.stopDictation : t.dictation}</span>
        </button>
        <button type="button" aria-label={props.readAloud ? t.stopListen : t.listen} title={props.readAloud ? t.stopListen : t.listen} onClick={props.onToggleReadAloud} disabled={props.disabled} aria-pressed={props.readAloud}>
          {props.readAloud ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}<span>{props.readAloud ? t.stopListen : t.listen}</span>
        </button>
        <div className="fy-editor-toolbar-menu" ref={menu} onKeyDown={(event) => {
          if (event.key === "Escape" && textToolsOpen) {
            event.preventDefault();
            setTextToolsOpen(false);
            menu.current?.querySelector("button")?.focus();
          }
        }}>
          <button type="button" aria-label={t.textTools} title={t.textTools} aria-expanded={textToolsOpen} onClick={() => setTextToolsOpen((open) => !open)}>
            <span>{t.textTools}</span><ChevronDown size={13} aria-hidden="true" />
          </button>
          {textToolsOpen && (
            <div className="fy-editor-toolbar-popover" role="menu" aria-label={t.textTools}>
              <button type="button" role="menuitem" disabled={props.disabled} onClick={() => { setTextToolsOpen(false); props.onOpenFindReplace(); }}>
                <CaseSensitive size={15} aria-hidden="true" />{t.findReplace}
              </button>
              <button type="button" role="menuitem" onClick={() => { setTextToolsOpen(false); props.onOpenAnnotations(); }}>
                <MessageSquareText size={15} aria-hidden="true" />{t.annotations}{props.annotationCount ? ` · ${props.annotationCount}` : ""}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface EditorAnnotationDialogProps {
  open: boolean;
  english: boolean;
  quote: string;
  onClose: () => void;
  onSave: (note: string) => void;
}

export function EditorAnnotationDialog({ open, english, quote, onClose, onSave }: EditorAnnotationDialogProps) {
  const [note, setNote] = useState("");
  return (
    <Modal open={open} onClose={onClose} title={english ? "Add note" : "添加批注"} size="sm">
      <Modal.Header>{english ? "Add note" : "添加批注"}</Modal.Header>
      <Modal.Body>
        <blockquote className="fy-annotation-quote">{quote}</blockquote>
        <label className="fy-annotation-input-label">{english ? "Note" : "批注"}
          <textarea autoFocus data-modal-autofocus rows={4} value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
      </Modal.Body>
      <Modal.Footer>
        <button type="button" className="fy-editor-dialog-secondary" onClick={onClose}>{english ? "Cancel" : "取消"}</button>
        <button type="button" className="fy-editor-dialog-primary" disabled={!note.trim()} onClick={() => onSave(note.trim())}>{english ? "Save note" : "保存批注"}</button>
      </Modal.Footer>
    </Modal>
  );
}

interface EditorAnnotationPanelProps {
  open: boolean;
  english: boolean;
  annotations: Array<{ id: string; kind: "comment" | "highlight"; quote: string; note: string }>;
  onClose: () => void;
  onDelete: (id: string) => void;
}

export function EditorAnnotationPanel({ open, english, annotations, onClose, onDelete }: EditorAnnotationPanelProps) {
  const t = labels(english);
  if (!open) return null;
  return (
    <aside className="fy-editor-settings fy-annotation-panel" aria-label={t.annotations}>
      <header><strong>{t.annotations} · {annotations.length}</strong><button type="button" aria-label={t.close} onClick={onClose}><X size={16} /></button></header>
      <div className="fy-editor-settings-body">
        {annotations.length === 0 ? <p className="fy-annotation-empty">{english ? "Select a passage to add a note or highlight." : "选中一段文字，可以添加批注或高亮。"}</p> : annotations.map((annotation) => (
          <article className="fy-annotation-item" key={annotation.id}>
            <div className="fy-annotation-item-heading"><span>{annotation.kind === "highlight" ? (english ? "Highlight" : "高亮") : (english ? "Note" : "批注")}</span><button type="button" aria-label={`${english ? "Delete" : "删除"} ${annotation.note || annotation.quote.slice(0, 18)}`} onClick={() => onDelete(annotation.id)}><Trash2 size={14} /></button></div>
            <blockquote>{annotation.quote}</blockquote>
            {annotation.note && <p>{annotation.note}</p>}
          </article>
        ))}
      </div>
    </aside>
  );
}

interface EditorSettingsPanelProps {
  english: boolean;
  preferences: EditorPreferences;
  onChange: (next: EditorPreferences) => void;
  onReset: () => void;
  onClose: () => void;
}

function RangeControl({ label, min, max, step, value, suffix, onChange }: {
  label: string; min: number; max: number; step: number; value: number; suffix: string; onChange: (value: number) => void;
}) {
  return (
    <label className="fy-editor-range">
      <span>{label}<output>{Number.isInteger(value) ? value : value.toFixed(1)}{suffix}</output></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.currentTarget.value))} />
    </label>
  );
}

export function EditorSettingsPanel({ english, preferences, onChange, onReset, onClose }: EditorSettingsPanelProps) {
  const t = labels(english);
  const patch = <K extends keyof EditorPreferences>(key: K, value: EditorPreferences[K]) => onChange({ ...preferences, [key]: value });
  return (
    <section className="fy-editor-settings" aria-label={t.settings}>
      <header><strong>{t.layout}</strong><button type="button" aria-label={t.close} onClick={onClose}><X size={16} /></button></header>
      <div className="fy-editor-settings-body">
        <label className="fy-editor-select"><span>{t.fonts}</span><select value={preferences.fontFamily} onChange={(event) => patch("fontFamily", event.target.value as EditorFontFamily)}>
          <option value="songti">{t.songti}</option><option value="serif">{t.serif}</option><option value="sans">{t.sans}</option>
        </select></label>
        <div className="fy-editor-range-grid">
          <RangeControl label={t.fontSize} min={16} max={28} step={1} value={preferences.fontSize} suffix=" px" onChange={(value) => patch("fontSize", value)} />
          <RangeControl label={t.lineHeight} min={1.4} max={2.6} step={0.1} value={preferences.lineHeight} suffix="" onChange={(value) => patch("lineHeight", value)} />
          <RangeControl label={t.paragraphSpacing} min={0} max={2} step={0.1} value={preferences.paragraphSpacing} suffix=" em" onChange={(value) => patch("paragraphSpacing", value)} />
          <RangeControl label={t.indentation} min={0} max={2} step={1} value={preferences.firstLineIndent} suffix=" em" onChange={(value) => patch("firstLineIndent", value)} />
          <RangeControl label={t.width} min={560} max={1040} step={20} value={preferences.contentWidth} suffix=" px" onChange={(value) => patch("contentWidth", value)} />
          <RangeControl label={t.sideMargin} min={32} max={160} step={4} value={preferences.horizontalMargin} suffix=" px" onChange={(value) => patch("horizontalMargin", value)} />
          <RangeControl label={t.pageMargin} min={24} max={120} step={4} value={preferences.verticalMargin} suffix=" px" onChange={(value) => patch("verticalMargin", value)} />
        </div>
        <label className="fy-editor-select"><span>{t.heading}</span><select value={preferences.titleAlignment} onChange={(event) => patch("titleAlignment", event.target.value as EditorTitleAlignment)}>
          <option value="center">{t.centered}</option><option value="left">{t.left}</option>
        </select></label>
        <label className="fy-editor-select"><span>{t.paperTone}</span><select value={preferences.paperTone} onChange={(event) => patch("paperTone", event.target.value as EditorPaperTone)}>
          <option value="white">{t.white}</option><option value="warm">{t.warm}</option><option value="sage">{t.sage}</option><option value="night">{t.night}</option>
        </select></label>
        <label className="fy-editor-select"><span>{t.layoutMode}</span><select value={preferences.layoutMode} onChange={(event) => patch("layoutMode", event.target.value as EditorLayoutMode)}>
          <option value="paper">{t.pages}</option><option value="continuous">{t.continuous}</option>
        </select></label>
      </div>
      <footer><button type="button" onClick={onReset}><Minus size={14} aria-hidden="true" />{t.reset}</button></footer>
    </section>
  );
}

interface FindReplaceDialogProps {
  open: boolean;
  english: boolean;
  matchCount: number;
  onClose: () => void;
  onReplace: (find: string, replacement: string, all: boolean) => void;
  onFindChange: (find: string) => void;
}

export function FindReplaceDialog({ open, english, matchCount, onClose, onReplace, onFindChange }: FindReplaceDialogProps) {
  const t = labels(english);
  const [find, setFind] = useState("");
  const [replacement, setReplacement] = useState("");
  return (
    <Modal open={open} onClose={onClose} title={t.findReplace} size="sm">
      <Modal.Header>{t.findReplace}</Modal.Header>
      <Modal.Body>
        <div className="fy-find-replace-fields">
          <label>{t.find}<input autoFocus data-modal-autofocus value={find} onChange={(event) => { setFind(event.target.value); onFindChange(event.target.value); }} /></label>
          <label>{t.replaceWith}<input value={replacement} onChange={(event) => setReplacement(event.target.value)} /></label>
          <p role="status">{find ? matchCount ? `${matchCount} ${t.matches}` : t.noMatch : ""}</p>
        </div>
      </Modal.Body>
      <Modal.Footer>
        <button type="button" className="fy-editor-dialog-secondary" onClick={onClose}>{t.done}</button>
        <button type="button" className="fy-editor-dialog-secondary" disabled={!find || !matchCount} onClick={() => onReplace(find, replacement, false)}>{t.replace}</button>
        <button type="button" className="fy-editor-dialog-primary" disabled={!find || !matchCount} onClick={() => onReplace(find, replacement, true)}>{t.replaceAll}</button>
      </Modal.Footer>
    </Modal>
  );
}

interface PhonePreviewProps {
  open: boolean;
  english: boolean;
  title: string;
  content: string;
  preferences: EditorPreferences;
  onClose: () => void;
}

export function PhonePreview({ open, english, title, content, preferences, onClose }: PhonePreviewProps) {
  const t = labels(english);
  const [width, setWidth] = useState(390);
  const [night, setNight] = useState(() => document.documentElement.classList.contains("dark"));
  const family = preferences.fontFamily === "sans" ? "var(--font-sans)" : "var(--font-manuscript, Georgia, 'Songti SC', serif)";
  return (
    <Modal open={open} onClose={onClose} title={t.preview} size="md" className="fy-phone-preview-modal">
      <Modal.Header>{t.preview}</Modal.Header>
      <Modal.Body>
        <div className="fy-phone-preview-controls">
          <label>{english ? "Device width" : "设备宽度"}<input type="range" min="320" max="430" step="10" value={width} onChange={(event) => setWidth(Number(event.target.value))} /><output>{width}px</output></label>
          <button type="button" aria-pressed={night} onClick={() => setNight((value) => !value)}>{night ? t.white : t.night}</button>
        </div>
        <p className="fy-phone-preview-hint">{t.previewHint}</p>
        <div className={`fy-phone-frame ${night ? "is-night" : ""}`} style={{ width: `min(${width}px, 100%)` }}>
          {open && <article className="fy-phone-page" style={{ fontFamily: family, fontSize: `${Math.max(16, preferences.fontSize - 1)}px`, lineHeight: preferences.lineHeight }}>
            <h2 style={{ textAlign: preferences.titleAlignment }}>{title || t.chapter}</h2>
            <div className="fy-phone-copy">{content.split("\n").map((paragraph, index) => <p key={`${index}-${paragraph.slice(0, 12)}`} style={{ textIndent: `${preferences.firstLineIndent}em`, marginBlockEnd: `${preferences.paragraphSpacing}em` }}>{paragraph || "\u00a0"}</p>)}</div>
          </article>}
        </div>
      </Modal.Body>
      <Modal.Footer><button type="button" className="fy-editor-dialog-secondary" onClick={onClose}><Expand size={14} />{t.closePreview}</button></Modal.Footer>
    </Modal>
  );
}
