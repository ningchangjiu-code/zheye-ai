## Problem

The writing workbench needs trustworthy manuscript totals, daily author and AI word counts, writing speed, daily goals, and dependable imports and full-project search. File versions preserve content and provenance, but consecutive author saves coalesce and therefore do not retain every save time. Imported/restored text also must not be presented as words newly authored today. The file model already supports arbitrary folder trees, soft deletion, optimistic revisions, and file-level version history.

## Proposal

- Record each changed prose save's added countable word tokens in a compact per-project/file/source UTC-minute bucket, in the same transaction as the file body. Use token-sequence alignment, the existing Unicode word-count unit definition, and trusted origin at each writer entry point. Folder moves, metadata-only writes, imports, and version restore do not count as new writing.
- Compute the current book total from active prose files and today's author/AI total from Beijing-day bucket boundaries. Calculate author speed from the last five minutes of author buckets. Keep a zero-by-default daily goal in the existing canonical draft-folder metadata.
- Add login-authenticated, project-owner-scoped endpoints for the writing statistics and goal, the deleted-subtree roots, full-project lexical search, and bounded UTF-8 tree/ZIP imports. File mutations reuse the existing structural validation, ownership, soft-delete, and version mechanisms.
- Add a versioned default plot folder while preserving existing stable canonical folder IDs and leaving screenplay templates intact. Create only root folders, with no empty manuscript files.

## Alternatives considered

- Derive today's writing speed from file-version timestamps. This is the smallest change, but coalesced author versions intentionally keep their original timestamp and version snapshots can be omitted at the version quota, so the result would omit actual saves or misstate their time.
- Store the daily goal in project notes. Notes are author/AI context and have no typed goal contract, so mixing application state into them risks altering prompt context and user content.
- Rebuild the whole file tree on import with browser-only folder operations. This avoids server endpoints, but fails persistence, ownership and concurrent structural validation.

## Consequences

- Saved prose changes retain a compact factual writing ledger independent of file-version quota. Counts represent newly added word-count units, including replacements with new words, rather than the net difference in manuscript length.
- New deployments need the activity-bucket table migration. Existing history remains unchanged and is not backfilled as today's writing.
- Tree and ZIP import validate paths, file types, counts, and uncompressed sizes. Imported files share the existing file tree and become independently versioned files.
