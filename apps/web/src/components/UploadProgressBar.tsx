import { useTranslation } from "react-i18next";
import type { UploadProgress } from "../lib/resumableUpload";

function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + " MB";
  return Math.ceil(bytes / 1024) + " KB";
}

export function UploadProgressBar({ progress }: { progress?: UploadProgress | null }) {
  const { i18n } = useTranslation();
  if (!progress) return null;
  const english = i18n?.language?.startsWith("en");
  const { name, loaded, total, resumed, bytesPerSecond, phase } = progress;
  const percent = Math.floor(100 * loaded / total);
  const label = {
    preparing: english ? "Checking file" : "校验文件",
    uploading: resumed ? (english ? "Resuming" : "断点续传") : (english ? "Uploading" : "上传中"),
    retrying: english ? "Retrying" : "网络波动，重试中",
    processing: english ? "Processing" : "传输完成，解析中",
  }[phase];
  return (
    <span className="block min-w-0 py-1 text-xs leading-5 tabular-nums text-[hsl(var(--text-secondary))]" title={name}>
      <span>{label} · {percent}% · {formatSize(loaded)} / {formatSize(total)}</span>
      {phase === "uploading" && bytesPerSecond > 0 && <span> · {formatSize(bytesPerSecond)}/s</span>}
      <progress className="block h-1 w-full accent-[hsl(var(--accent-primary))]" aria-label={name} max={total} value={loaded} />
    </span>
  );
}
