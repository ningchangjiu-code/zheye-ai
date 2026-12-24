import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { DIFF_DELETE, DIFF_EQUAL, DIFF_INSERT, diff_match_patch } from "diff-match-patch";
import type { DiffLine, VersionComparison } from "../types";

interface Row {
  before?: DiffLine;
  after?: DiffLine;
}

// Keep both sides in one grid row, even when only one line wraps.
function alignLines(lines: DiffLine[]): Row[] {
  const rows: Row[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line.type === "equal") {
      rows.push({ before: line, after: line });
      index++;
      continue;
    }
    const removed: DiffLine[] = [];
    const added: DiffLine[] = [];
    while (index < lines.length && lines[index].type !== "equal") {
      const change = lines[index++];
      if (change.type === "removed") removed.push(change);
      else added.push(change);
    }
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      rows.push({ before: removed[i], after: added[i] });
    }
  }
  return rows;
}

function highlight(before: string, after: string, differ: InstanceType<typeof diff_match_patch>) {
  const parts = differ.diff_main(before, after, false);
  // A UTF-16 diff can split an emoji between the two halves of its surrogate pair.
  if (parts.some(([, text]) => /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(text))) {
    return { original: <del>{before}</del>, revised: <ins>{after}</ins> };
  }
  const original = [];
  const revised = [];
  for (const [i, [op, text]] of parts.entries()) {
    if (op === DIFF_EQUAL) {
      original.push(text);
      revised.push(text);
    }
    if (op === DIFF_DELETE) original.push(<del key={i}>{text}</del>);
    if (op === DIFF_INSERT) revised.push(<ins key={i}>{text}</ins>);
  }
  return { original, revised };
}

export function SplitVersionDiff({ comparison, showUnchanged, showLineNumbers }: {
  comparison: VersionComparison;
  showUnchanged: boolean;
  showLineNumbers: boolean;
}) {
  const { t } = useTranslation("versions");
  const rows = useMemo(() => {
    const differ = new diff_match_patch();
    const aligned = alignLines(comparison.html_diff);
    // Divide the character diff time across rewrites. Insertions and deletions need no search.
    const rewrites = aligned.filter(({ before, after }) => before?.type === "removed" && after).length;
    differ.Diff_Timeout = 0.1 / Math.max(1, rewrites);
    return aligned.map(({ before, after }) => {
      const unchanged = before?.type === "equal";
      const text = unchanged
        ? { original: before.content, revised: before.content }
        : highlight(before?.content ?? "", after?.content ?? "", differ);
      return { before, after, unchanged, ...text };
    });
  }, [comparison]);
  const labels = [
    t("originalVersion", { version: comparison.version1.number }),
    t("revisedVersion", { version: comparison.version2.number }),
  ];
  return (
    <div className="text-[hsl(var(--text-primary))] text-sm">
      <div className="sticky top-0 z-10 hidden md:grid grid-cols-2 bg-[hsl(var(--bg-secondary))] border-b border-[hsl(var(--border-color))] text-xs font-semibold">
        <div className="px-4 py-3 text-[hsl(var(--error-text))]">− {labels[0]}</div>
        <div className="px-4 py-3 text-[hsl(var(--success-text))]">+ {labels[1]}</div>
      </div>
      {rows.map(({ before, after, original, revised, unchanged }, index) => {
        if (unchanged && !showUnchanged) return null;
        return (
          <div key={index} className={`grid md:grid-cols-2 ${unchanged ? "" : "border-b border-[hsl(var(--border-color))]"}`}>
            {[before, after].map((line, side) => {
              if (!line) return <div key={side} aria-hidden className="hidden md:block bg-[hsl(var(--bg-tertiary))]" />;
              const tone = side === 0
                ? "bg-[hsl(var(--error-text)/0.06)] [&_del]:bg-[hsl(var(--error-text)/0.2)]"
                : "bg-[hsl(var(--success-text)/0.06)] [&_ins]:bg-[hsl(var(--success-text)/0.2)]";
              return (
                <div key={side} className={`min-w-0 px-3 py-2 md:first:border-r border-[hsl(var(--border-color))] ${unchanged ? "last:hidden md:last:block" : tone}`}>
                  {!unchanged && (
                    <div className={`mb-1 text-xs font-medium md:hidden ${side === 0 ? "text-[hsl(var(--error-text))]" : "text-[hsl(var(--success-text))]"}`}>
                      {side === 0 ? "−" : "+"} {labels[side]}
                    </div>
                  )}
                  <div className="flex gap-3 leading-7">
                    {showLineNumbers && (
                      <span className="shrink-0 select-none tabular-nums text-xs leading-7 text-[hsl(var(--text-secondary))]">
                        {side === 0 ? line.old_line : line.new_line}
                      </span>
                    )}
                    <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] underline-offset-4">
                      {line.content ? (side === 0 ? original : revised) : "\u00a0"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
