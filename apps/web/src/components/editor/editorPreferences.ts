export type EditorPaperTone = "white" | "warm" | "sage" | "night";
export type EditorLayoutMode = "paper" | "continuous";
export type EditorTitleAlignment = "left" | "center";
export type EditorFontFamily = "serif" | "sans" | "songti";

export interface EditorPreferences {
  paperTone: EditorPaperTone;
  layoutMode: EditorLayoutMode;
  fontFamily: EditorFontFamily;
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  firstLineIndent: number;
  contentWidth: number;
  horizontalMargin: number;
  verticalMargin: number;
  titleAlignment: EditorTitleAlignment;
}

export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
  paperTone: "warm",
  layoutMode: "paper",
  fontFamily: "songti",
  fontSize: 19,
  lineHeight: 2,
  paragraphSpacing: 0.8,
  firstLineIndent: 2,
  contentWidth: 760,
  horizontalMargin: 72,
  verticalMargin: 56,
  titleAlignment: "center",
};

const isOneOf = <T extends string>(value: unknown, options: readonly T[]): value is T =>
  typeof value === "string" && options.includes(value as T);

const finiteNumber = (value: unknown, fallback: number, min: number, max: number): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
};

function normalizePreferences(value: unknown): EditorPreferences {
  const raw = value && typeof value === "object" ? value as Partial<EditorPreferences> : {};
  return {
    paperTone: isOneOf(raw.paperTone, ["white", "warm", "sage", "night"])
      ? raw.paperTone : DEFAULT_EDITOR_PREFERENCES.paperTone,
    layoutMode: isOneOf(raw.layoutMode, ["paper", "continuous"])
      ? raw.layoutMode : DEFAULT_EDITOR_PREFERENCES.layoutMode,
    fontFamily: isOneOf(raw.fontFamily, ["serif", "sans", "songti"])
      ? raw.fontFamily : DEFAULT_EDITOR_PREFERENCES.fontFamily,
    fontSize: finiteNumber(raw.fontSize, DEFAULT_EDITOR_PREFERENCES.fontSize, 16, 28),
    lineHeight: finiteNumber(raw.lineHeight, DEFAULT_EDITOR_PREFERENCES.lineHeight, 1.4, 2.6),
    paragraphSpacing: finiteNumber(raw.paragraphSpacing, DEFAULT_EDITOR_PREFERENCES.paragraphSpacing, 0, 2),
    firstLineIndent: finiteNumber(raw.firstLineIndent, DEFAULT_EDITOR_PREFERENCES.firstLineIndent, 0, 2),
    contentWidth: finiteNumber(raw.contentWidth, DEFAULT_EDITOR_PREFERENCES.contentWidth, 560, 1040),
    horizontalMargin: finiteNumber(raw.horizontalMargin, DEFAULT_EDITOR_PREFERENCES.horizontalMargin, 32, 160),
    verticalMargin: finiteNumber(raw.verticalMargin, DEFAULT_EDITOR_PREFERENCES.verticalMargin, 24, 120),
    titleAlignment: isOneOf(raw.titleAlignment, ["left", "center"])
      ? raw.titleAlignment : DEFAULT_EDITOR_PREFERENCES.titleAlignment,
  };
}

export function editorPreferencesStorageKey(projectId: string): string {
  return `zheye:editor-preferences:${projectId}`;
}

export function readEditorPreferences(projectId: string | undefined): EditorPreferences {
  if (!projectId || typeof localStorage === "undefined") return DEFAULT_EDITOR_PREFERENCES;
  try {
    const stored = localStorage.getItem(editorPreferencesStorageKey(projectId));
    return stored ? normalizePreferences(JSON.parse(stored)) : DEFAULT_EDITOR_PREFERENCES;
  } catch {
    return DEFAULT_EDITOR_PREFERENCES;
  }
}

export function writeEditorPreferences(projectId: string | undefined, preferences: EditorPreferences): boolean {
  if (!projectId || typeof localStorage === "undefined") return false;
  try {
    localStorage.setItem(editorPreferencesStorageKey(projectId), JSON.stringify(preferences));
    return true;
  } catch {
    return false;
  }
}
