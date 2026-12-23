import { CaseSensitive, MessageCircleMore, Minimize, Moon, PanelLeft, Scan, Smartphone, Sun } from "lucide-react";
import { useTheme } from "../contexts/ThemeContext";
import type { useFolio } from "./useFolio";

type Props = {
  state: ReturnType<typeof useFolio>;
  en?: boolean;
  readingTheme?: "paper" | "white" | "dark" | "eye";
  onCycleTheme?: () => void;
  hasDocument?: boolean;
};

export function FolioTools(props: Props) {
  return <FolioToolbar {...props} themeOverride={useTheme()} />;
}

export function FolioToolbar({
  state, en = false, themeOverride, readingTheme = "paper", onCycleTheme, hasDocument,
}: Props & { themeOverride: Pick<ReturnType<typeof useTheme>, "theme" | "setTheme"> }) {
  const { theme, setTheme } = themeOverride;
  const dark = theme === "dark";
  const focus = state.focus ? (en ? "Exit focus" : "退出专注") : (en ? "Focus" : "专注");
  const files = en ? "Manuscripts" : "作品目录";
  const chat = en ? "Assistant" : "AI 对话";
  const preview = en ? "Phone preview" : "手机预览";
  const layout = en ? "Typography" : "排版";
  const themeLabel = {
    paper: en ? "Warm paper" : "暖白纸张", white: en ? "Pure white" : "纯白纸张",
    dark: en ? "Dark reading" : "深色阅读", eye: en ? "Eye comfort" : "护眼阅读",
  }[readingTheme];
  const toggleChat = () => {
    const showingAuxiliaryView = document.querySelector(".fy-right-panel:not([data-view=ai])");
    if (hasDocument !== undefined && (state.chat || showingAuxiliaryView)) {
      window.dispatchEvent(new Event("folio:chat"));
    } else {
      state.toggle("chat");
    }
  };

  return (
    <div className="fy-tools">
      <button type="button" data-testid="folio-files" aria-pressed={!state.files} aria-label={files} title={files}
        onClick={() => state.toggle("files")}><PanelLeft /></button>
      {hasDocument && (
        <button type="button" aria-label={layout} title={layout} onClick={() => window.dispatchEvent(new Event("folio:settings"))}>
          <CaseSensitive />
        </button>
      )}
      <button type="button" className="fy-focus" data-testid="folio-focus" title={focus + " · F8"}
        aria-pressed={state.focus} onClick={() => state.toggle("focus")}>
        {state.focus ? <Minimize /> : <Scan />}{focus}
      </button>
      {hasDocument && (
        <button type="button" aria-label={preview} title={preview} onClick={() => window.dispatchEvent(new Event("folio:preview"))}>
          <Smartphone /><span>{preview}</span>
        </button>
      )}
      <button type="button" data-testid="folio-chat" aria-pressed={!state.chat} aria-label={chat} title={chat} onClick={toggleChat}>
        <MessageCircleMore /><span>{en ? "Chat" : "对话"}</span>
      </button>
      <button type="button" data-testid="folio-theme" aria-label={themeLabel} title={themeLabel}
        onClick={() => onCycleTheme ? onCycleTheme() : setTheme(dark ? "light" : "dark")}>
        {dark ? <Sun /> : <Moon />}
      </button>
    </div>
  );
}
