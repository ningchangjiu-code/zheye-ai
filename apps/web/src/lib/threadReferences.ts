export type Source = { project?: string; id: string; title: string };
export type References = { sources: Source[]; query: string; memory?: boolean };

export function referenceMetadata({ sources, query, memory }: References) {
  const history = sources.filter(item => !item.project).map(item => item.id);
  const files = sources.filter(item => item.project).map(item => ({ project_id: item.project, file_id: item.id }));
  return {
    ...(memory ? { allow_project_memory_write: true } : {}),
    ...(history.length ? { history_session_ids: history, history_query: query.trim() || undefined } : {}),
    ...(files.length ? { cross_project_files: files } : {}),
  };
}
