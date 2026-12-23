import type { FileTreeNode } from "../types";
import { prepareUpload, RESUMABLE_THRESHOLD, type UploadProgress } from "../lib/resumableUpload";
import { api, authenticatedFetch, readApiError } from "../lib/apiClient";

export interface ResourceSearchResult {
  id: string;
  title: string;
  file_type: string;
  parent_id: string | null;
  snippet: string;
}

export interface DeletedResource {
  id: string;
  title: string;
  file_type: string;
  parent_id: string | null;
  deleted_at: string | null;
}

export interface ImportedResource {
  id: string;
  title: string;
  file_type: string;
  parent_id: string | null;
}

interface ImportResult {
  files: ImportedResource[];
}

export const resourceExplorerApi = {
  search: (projectId: string, query: string, limit = 50) =>
    api.post<{ results: ResourceSearchResult[] }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/files/search`,
      { query, limit },
    ),

  getTrash: (projectId: string) =>
    api.get<{ files: DeletedResource[] }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/trash`,
    ),

  move: (fileId: string, targetParentId: string | null) =>
    api.post(
      `/api/v1/files/${encodeURIComponent(fileId)}/move`,
      { target_parent_id: targetParentId },
      { headers: { "Content-Type": "application/json" } },
    ),

  reorder: (projectId: string, orderedIds: string[]) =>
    api.post(
      `/api/v1/projects/${encodeURIComponent(projectId)}/files/reorder`,
      { ordered_ids: orderedIds },
    ),

  importTree: async (projectId: string, parentId: string | null, entries: Array<{
    path: string;
    content: string;
    file_type?: string;
  }>, onProgress?: (p: UploadProgress) => void) => {
    const root = `/api/v1/projects/${encodeURIComponent(projectId)}/files`;
    const payload = { parent_id: parentId, entries };
    const bundle = new File([JSON.stringify(payload)], "tree.json", { type: "application/json" });
    if (bundle.size < RESUMABLE_THRESHOLD) return api.post<ImportResult>(`${root}/import-tree`, payload);
    const body = await prepareUpload(bundle, `tree:${projectId}:${parentId ?? ""}`, onProgress);
    const response = await authenticatedFetch(`${root}/import-bundle`, { method: "POST", body }, { includeLanguage: true });
    if (!response.ok) throw await readApiError(response);
    return (await response.json()) as ImportResult;
  },

  importZip: async (
    projectId: string,
    file: File,
    parentId: string | null,
    defaultFileType = "document",
    onProgress?: (p: UploadProgress) => void,
  ) => {
    const body = await prepareUpload(file, `zip:${projectId}:${parentId ?? ""}:${defaultFileType}`, onProgress);
    if (parentId) body.append("parent_id", parentId);
    body.append("default_file_type", defaultFileType);

    const response = await authenticatedFetch(
      `/api/v1/projects/${encodeURIComponent(projectId)}/files/import-zip`,
      { method: "POST", body },
      { includeLanguage: true },
    );
    if (!response.ok) throw await readApiError(response);
    return (await response.json()) as ImportResult;
  },
};

export function collectFolders(nodes: FileTreeNode[]): FileTreeNode[] {
  const folders: FileTreeNode[] = [];
  for (const node of nodes) {
    if (node.file_type === "folder") {
      folders.push(node);
      folders.push(...collectFolders(node.children ?? []));
    }
  }
  return folders;
}

export function collectDescendantIds(node: FileTreeNode): Set<string> {
  const ids = new Set<string>([node.id]);
  const stack = [...(node.children ?? [])];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || ids.has(current.id)) continue;
    ids.add(current.id);
    stack.push(...(current.children ?? []));
  }
  return ids;
}
