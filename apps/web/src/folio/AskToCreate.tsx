import { MessageSquarePlus } from "lucide-react";
import { useMobileLayout } from "../contexts/MobileLayoutContext";

export function AskToCreate({ prompt }: { prompt: string }) {
  const { focusChatInput } = useMobileLayout();
  return (
    <button
      type="button"
      className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[hsl(var(--accent-primary))] hover:bg-[hsl(var(--accent-primary)/0.08)] max-md:min-h-11"
      title="到对话框补充要求后发送，写入作品需要支持工具调用的模型"
      onClick={() => {
        window.dispatchEvent(new CustomEvent("folio:chat", { detail: { prompt } }));
        focusChatInput();
      }}
    >
      <MessageSquarePlus size={15} aria-hidden="true" />
      用 AI 创建
    </button>
  );
}
