export type EditorAnnotationKind = "comment" | "highlight";

export interface EditorAnnotationRecord {
  id: string;
  version: 1;
  kind: EditorAnnotationKind;
  quote: string;
  prefix: string;
  suffix: string;
  start: number;
  end: number;
  revision?: number;
  createdAt: string;
  note: string;
  deleted?: boolean;
}

export const EDITOR_ANNOTATION_PREFIX = "editor_annotation_";

function isAnnotation(value: unknown): value is EditorAnnotationRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Partial<EditorAnnotationRecord>;
  return row.version === 1 && typeof row.id === "string" &&
    (row.kind === "comment" || row.kind === "highlight") &&
    typeof row.quote === "string" && typeof row.note === "string" &&
    typeof row.start === "number" && typeof row.end === "number" &&
    typeof row.createdAt === "string";
}

export function readEditorAnnotations(raw: string | null | undefined): EditorAnnotationRecord[] {
  if (!raw) return [];
  try {
    const metadata: unknown = JSON.parse(raw);
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return [];
    return Object.entries(metadata as Record<string, unknown>)
      .filter(([key]) => key.startsWith(EDITOR_ANNOTATION_PREFIX))
      .map(([, value]) => value)
      .filter(isAnnotation)
      .filter((annotation) => !annotation.deleted)
      .sort((a, b) => a.start - b.start || a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}
