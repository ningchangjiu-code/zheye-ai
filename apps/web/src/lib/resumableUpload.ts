import { authenticatedFetch, readApiError } from "./apiClient";

export const RESUMABLE_THRESHOLD = 256 * 1024;
export const MAX_TEXT_UPLOAD = 20 * 1024 * 1024;

export interface UploadProgress {
  name: string;
  total: number;
  loaded: number;
  bytesPerSecond: number;
  resumed: number;
  phase: "preparing" | "uploading" | "retrying" | "processing";
}

interface UploadReceipt {
  id: string;
  chunk_size: number;
  received: number[];
}

async function digest(payload: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", payload);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

function account() {
  try {
    return JSON.parse(localStorage.getItem("user") ?? "null")?.id;
  } catch {
    return undefined;
  }
}

// Only stage requests are retryable. The original endpoint performs the one-time
// import and may create a chapter tree or charge for a decomposition.
async function postPart(
  path: string,
  body: FormData | string,
  check: () => void,
  retry: () => void,
  signal: AbortSignal,
) {
  for (let attempt = 0; ; attempt++) {
    check();
    let response: Response | undefined;
    try {
      response = await authenticatedFetch(path, {
        method: "POST", body, signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
        headers: typeof body === "string" ? { "Content-Type": "application/json" } : undefined,
      }, { includeLanguage: true });
    } catch (error) {
      check();
      if (attempt >= 3) {
        throw new Error("连接中断。请重试或重新选择同一文件，24 小时内可从已确认的分片续传。", { cause: error });
      }
    }
    if (response?.ok) return response;
    if (response && (attempt >= 3 || (response.status < 500 && ![408, 429].includes(response.status)))) {
      const failure = await readApiError(response);
      throw new Error(failure.detailText || failure.message);
    }
    retry();
    await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
  }
}

export async function prepareUpload(
  file: File,
  scope: string,
  onProgress?: (progress: UploadProgress) => void,
  signal?: AbortSignal,
  fieldName = "file",
): Promise<FormData> {
  const form = new FormData();
  if (file.size < RESUMABLE_THRESHOLD) {
    form.append(fieldName, file);
    return form;
  }
  const [kind, project = ""] = scope.split(":");
  const maxBytes = kind === "tree" ? 64 * 1024 * 1024 : kind === "zip" ? 50 * 1024 * 1024 : MAX_TEXT_UPLOAD;
  if (file.size > maxBytes) throw new Error(`文件超过 ${maxBytes / 1024 / 1024} MB，请拆分后导入。`);
  const owner = account();
  const controller = new AbortController();
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const check = () => {
    combined.throwIfAborted();
    if (owner !== account()) throw new Error("账号已更换，请重新选择文件。");
  };

  let loaded = 0;
  let resumed = 0;
  let started = performance.now();
  const report = (phase: UploadProgress["phase"]) => {
    check();
    onProgress?.({
      name: file.name, total: file.size, phase, loaded, resumed,
      bytesPerSecond: (loaded - resumed) * 1000 / Math.max(1, performance.now() - started),
    });
  };
  const retry = () => report("retrying");
  report("preparing");
  const sha256 = await digest(await file.arrayBuffer());
  const scopeHash = await digest(new TextEncoder().encode(scope).buffer);
  const start = await postPart("/api/v1/uploads", JSON.stringify({
    filename: file.name, size: file.size, sha256, scope: `${kind}:${project}:${scopeHash}`,
  }), check, retry, combined);
  const { id, chunk_size: size, received }: UploadReceipt = await start.json();
  const count = Math.ceil(file.size / size);
  const completed = new Set(received);
  const queue: number[] = [];
  for (let part = 0; part < count; part++) {
    if (completed.has(part)) resumed += Math.min(size, file.size - part * size);
    else queue.push(part);
  }
  loaded = resumed;
  started = performance.now();
  report("uploading");
  const transfer = async () => {
    while (queue.length) {
      check();
      const part = queue.shift()!;
      const chunk = file.slice(part * size, (part + 1) * size);
      const data = new FormData();
      data.append("sha256", await digest(await chunk.arrayBuffer()));
      let payload = chunk;
      if (typeof CompressionStream !== "undefined" && /\.(txt|md|markdown|json|csv|yaml|yml|log)$/i.test(file.name)) {
        const compressed = await new Response(chunk.stream().pipeThrough(new CompressionStream("gzip"))).blob();
        if (compressed.size < chunk.size) {
          data.append("compressed", "true");
          payload = compressed;
        }
      }
      data.append("file", payload, "chunk");
      await postPart(`/api/v1/uploads/${encodeURIComponent(id)}/${part}`, data, check, retry, combined);
      loaded += chunk.size;
      report("uploading");
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(queue.length, 3) }, transfer));
    report("processing");
    form.append("upload_id", id);
    form.append(fieldName, new Blob([]), file.name);
    return form;
  } finally {
    controller.abort();
  }
}
