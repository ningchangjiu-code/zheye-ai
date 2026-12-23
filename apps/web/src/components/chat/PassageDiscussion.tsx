import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { getConversation, type ChatSession } from "../../lib/chatApi";
import { appendDraftForProject } from "../../hooks/useDraftPersistence";
import { draftKey, newThread, showThread } from "../../stores/threads";
import { toast } from "../../lib/toast";
import { Modal } from "../ui/Modal";

export function PassageDiscussion({ book, thread, feed }: {
  book: string; thread?: ChatSession; feed: RefObject<HTMLElement | null>;
}) {
  const [selection, setSelection] = useState<{ x: number; y: number; text: string }>();
  const [action, setAction] = useState<"ask" | "return">();
  const [text, setText] = useState("");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const parent = thread?.parent_session_id;

  useEffect(() => {
    const read = () => {
      const selected = window.getSelection();
      if (!selected?.rangeCount || !feed.current?.contains(selected.getRangeAt(0).commonAncestorContainer)
        || !selected.toString().trim()) return setSelection(undefined);
      const rect = selected.getRangeAt(0).getBoundingClientRect();
      setSelection({ text: selected.toString().trim(),
        x: Math.max(8, Math.min(innerWidth - 200, rect.left)), y: rect.top > 50 ? rect.top - 44 : rect.bottom + 6 });
    };
    const clear = () => setSelection(undefined);
    const root = feed.current;
    document.addEventListener("selectionchange", read);
    root?.addEventListener("scroll", clear);
    return () => {
      document.removeEventListener("selectionchange", read);
      root?.removeEventListener("scroll", clear);
    };
  }, [feed]);

  const begin = (mode: "ask" | "return") => {
    setText(selection?.text || "");
    setQuestion("");
    setAction(mode);
    setSelection(undefined);
    window.getSelection()?.removeAllRanges();
  };
  const submit = async () => {
    if (busy || !text.trim() || !thread) return;
    setBusy(true);
    try {
      if (action === "ask") {
        await newThread(book, {
          message: question.trim() || "请帮我分析这段文字。", selected_text: text,
        }, ("选段 · " + text.trim()).slice(0, 48));
      } else if (parent) {
        const target = await getConversation(thread.project_id, parent);
        if (target.archived || target.deleted) return toast.info("请先恢复原对话");
        if (!appendDraftForProject(draftKey(book, parent), `【来自${thread.title}】\n${text.trim()}`)) {
          return toast.error("草稿保存失败，请复制后带回");
        }
        showThread(book, target);
        toast.info("已加入原对话草稿");
      }
    } catch { toast.error("操作失败，请检查原对话是否可用"); }
    finally { setBusy(false); }
  };

  if (!thread) return null;
  return <>
    {selection && !action && createPortal(<div className="fy-passage" style={{ left: selection.x, top: selection.y }}
      onMouseDown={event => event.preventDefault()}>
      <button onClick={() => begin("ask")}>独立讨论</button>
      {parent && <button onClick={() => begin("return")}>带回原对话</button>}
    </div>, document.body)}
    {parent && <button type="button" className="fy-return" onClick={() => begin("return")}>带回成果</button>}
    {action && <Modal open onClose={() => setAction(undefined)} size="md"
      title={action === "ask" ? "独立讨论选段" : "加入原对话草稿"}>
      <div className="fy-sources">
        <textarea aria-label="讨论内容" rows={5} value={text} onChange={event => setText(event.target.value)}
          placeholder="填写采纳的内容或总结，也可以先选中回复中的文字再带回" />
        {action === "ask" && <textarea autoFocus rows={3} placeholder="想追问什么？" value={question}
          onChange={event => setQuestion(event.target.value)} />}
        <button className="fy-confirm" disabled={busy || !text.trim()} onClick={() => void submit()}>
          {action === "ask" ? "开始临时讨论" : "带回草稿"}
        </button>
      </div>
    </Modal>}
  </>;
}
