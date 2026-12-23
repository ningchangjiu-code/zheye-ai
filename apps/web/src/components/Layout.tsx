/**
 * @fileoverview Layout component - Main application layout with responsive three-panel design.
 *
 * This component provides the primary layout structure for the application, featuring:
 * - Desktop: Three-panel layout (Sidebar, Editor, Chat) with resizable panels
 * - Mobile: Single-panel layout with bottom tab navigation and swipe gestures
 * - Global keyboard shortcuts (Cmd/Ctrl+K for file search)
 * - Scroll position memory for mobile panel switching
 * - Panel state preservation across navigation
 *
 * The layout automatically adapts between desktop and mobile views based on screen size,
 * using the useIsMobile hook for responsive behavior.
 *
 * @module components/Layout
 */
import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useCallback, useState } from "react";
import { Panel, Group, Separator, type GroupImperativeHandle } from "react-resizable-panels";
import { Loader2 } from "lucide-react";
import { useFolio } from "../folio/useFolio";
import { useSidebarStore } from "../stores/sidebarStore";
import { Header } from "./Header";
import { BottomTabs } from "./BottomTabs";
import type { MobilePanel } from "./BottomTabs";
import { Sidebar } from "./sidebar/Sidebar";

const MobileFileTree = lazy(() =>
  import("./MobileFileTree").then((m) => ({ default: m.MobileFileTree })),
);
import { useIsMobile, useIsTablet } from "../hooks/useMediaQuery";
import { useScrollMemory } from "../hooks/useScrollMemory";
import { useSwipeGestures } from "../hooks/useGestures";
import {
  MobileLayoutProvider,
  useMobileLayout,
} from "../contexts/MobileLayoutContext";
import { useFileSearchContext } from "../contexts/FileSearchContext";
import { bookKey, useWorkspaces } from "../stores/threads";
import { useProject } from "../contexts/ProjectContext";
import { hasPendingInspiration, takeChatOnOpen } from "../lib/pendingInspiration";
import { useAuth } from "../contexts/AuthContext";
import { useTheme } from "../contexts/ThemeContext";
import { WorkbenchDocumentTabs, WorkbenchRightPanel } from "../folio/WorkbenchChrome";
import { WritingStatusBar } from "../folio/WritingStatusBar";

/**
 * Props for the Layout component and its internal layouts.
 *
 * @interface LayoutProps
 */
interface LayoutProps {
  /**
   * Content for the middle panel (Editor).
   * Contains the main content editing interface.
   */
  middle: React.ReactNode;

  /**
   * Content for the right panel (Chat).
   * Contains the AI chat interface for conversations.
   */
  right: React.ReactNode;
}

const MOBILE_KEYBOARD_HEIGHT_THRESHOLD_PX = 120;
const MOBILE_VIEWPORT_NOISE_PX = 16;
const MOBILE_BOTTOM_TABS_HEIGHT_PX = 56;
const MOBILE_PANEL_ORDER: MobilePanel[] = ["files", "editor", "chat"];

const isEditableActiveElement = (element: Element | null): boolean => {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;

  const tagName = element.tagName;
  if (tagName === "TEXTAREA") return true;
  if (tagName !== "INPUT") return false;

  const inputType = (element as HTMLInputElement).type;
  const nonTextTypes = new Set(["button", "checkbox", "radio", "range", "submit", "reset", "file", "image"]);
  return !nonTextTypes.has(inputType);
};

type SplitLayoutVariant = "desktop" | "tablet";

const SPLIT_PANEL_IDS = {
  sidebar: "workbench-sidebar",
  editor: "workbench-editor",
  chat: "workbench-chat",
} as const;

interface SplitLayoutPreset {
  containerClassName: string;
  sidebar: { defaultSize: string; minSize: number | string; maxSize?: number };
  editor: { defaultSize: string; minSize: string };
  chat: { defaultSize: string; minSize: number; maxSize?: number };
  layout: Record<string, number>;
}

const SPLIT_LAYOUT_PRESETS: Record<SplitLayoutVariant, SplitLayoutPreset> = {
  desktop: {
    containerClassName:
      "h-dvh overflow-hidden bg-[hsl(var(--bg-primary))] text-[hsl(var(--text-primary))] flex flex-col fixed inset-0",
    sidebar: { defaultSize: "18%", minSize: 220, maxSize: 440 },
    editor: { defaultSize: "53%", minSize: "38%" },
    chat: { defaultSize: "29%", minSize: 340, maxSize: 760 },
    layout: {
      [SPLIT_PANEL_IDS.sidebar]: 18,
      [SPLIT_PANEL_IDS.editor]: 53,
      [SPLIT_PANEL_IDS.chat]: 29,
    },
  },
  tablet: {
    containerClassName:
      "viewport-shell h-dvh overflow-hidden bg-[hsl(var(--bg-primary))] text-[hsl(var(--text-primary))] flex flex-col fixed inset-0",
    sidebar: { defaultSize: "25%", minSize: "20%" },
    editor: { defaultSize: "40%", minSize: "30%" },
    chat: { defaultSize: "35%", minSize: 280 },
    layout: {
      [SPLIT_PANEL_IDS.sidebar]: 25,
      [SPLIT_PANEL_IDS.editor]: 40,
      [SPLIT_PANEL_IDS.chat]: 35,
    },
  },
};

type ReadingTheme = "paper" | "white" | "dark" | "eye";

const READING_THEMES: ReadingTheme[] = ["paper", "dark", "white", "eye"];

function panelLayout(key: string, variant: SplitLayoutVariant, width: number): Record<string, number> {
  const preset = SPLIT_LAYOUT_PRESETS[variant];
  const { sidebar, editor, chat } = SPLIT_PANEL_IDS;
  let left = preset.layout[sidebar];
  let right = preset.layout[chat];
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Record<string, unknown> | null;
    const savedLeft = Number(saved?.[sidebar]);
    const savedCenter = Number(saved?.[editor]);
    const savedRight = Number(saved?.[chat]);
    const total = savedLeft + savedCenter + savedRight;
    if ([savedLeft, savedCenter, savedRight].every((size) => size > 0 && size < 100) && Math.abs(total - 100) < 0.5) {
      if (variant === "tablet") return { [sidebar]: savedLeft, [editor]: savedCenter, [chat]: savedRight };
      // Manual splits keep their pixel widths on larger screens. Shrink them together on smaller screens.
      const savedWidth = Number(saved?.width);
      if (savedWidth > 0 && Number.isFinite(savedWidth)) {
        const scale = Math.min(1, savedWidth / width);
        left = savedLeft * scale;
        right = savedRight * scale;
        return { [sidebar]: left, [editor]: 100 - left - right, [chat]: right };
      }
      // Earlier versions also saved the initial 20/48/32 split as a user preference.
      if (Math.abs(savedLeft - 20) > 0.1 || Math.abs(savedRight - 32) > 0.1) {
        left = savedLeft;
        right = savedRight;
      }
    }
  } catch {
    // A stale or unavailable preference falls back to this screen's balanced layout.
  }
  if (variant === "tablet") return preset.layout;
  left = Math.min(left, 304 / width * 100);
  right = Math.min(right, 480 / width * 100);
  return { [sidebar]: left, [editor]: 100 - left - right, [chat]: right };
}

const MOBILE_CONTAINER_CLASS =
  "viewport-shell h-dvh overflow-hidden bg-[hsl(var(--bg-primary))] text-[hsl(var(--text-primary))] flex flex-col fixed inset-0";
const MOBILE_PANEL_BASE_CLASS =
  "absolute inset-x-0 top-0 bg-[hsl(var(--bg-primary))] transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] motion-reduce:transition-none";
const SEPARATOR_CLASS = "panel-resize-handle";

const getMobilePanelClassName = (isActive: boolean, overflowClass: "overflow-auto" | "overflow-hidden"): string =>
  `${MOBILE_PANEL_BASE_CLASS} ${overflowClass} ${
    isActive ? "opacity-100 z-10" : "opacity-0 z-0 pointer-events-none"
  }`;

/**
 * Unified responsive workbench layout for mobile (< 768px), tablet (768px-1023px),
 * and desktop (>= 1024px).
 *
 * Keeps a single stable React tree (`Group > Panel > wrapper`) across every breakpoint
 * so resizing or rotating across 768px or 1024px never unmounts `middle` (Editor) or
 * `right` (ChatPanel) and never aborts an active AI stream.
 */
const WorkbenchLayoutContent: React.FC<
  LayoutProps & { isMobile: boolean; splitVariant: SplitLayoutVariant }
> = ({ isMobile, splitVariant, middle, right }) => {
  const { activePanel, setActivePanel, chatFocusRequest } = useMobileLayout();
  const folio=useFolio(isMobile);
  const reveal=folio.open;
  const lastRequest=useRef(chatFocusRequest);
  useLayoutEffect(()=>{
    if(chatFocusRequest!==lastRequest.current) {
      lastRequest.current=chatFocusRequest;
      window.dispatchEvent(new Event("folio:chat"));
    }
  },[chatFocusRequest]);
  useEffect(()=>{
    const showChat = () => {
      reveal("chat");
      if (isMobile) setActivePanel("chat");
    };
    window.addEventListener("folio:chat",showChat);
    return ()=>window.removeEventListener("folio:chat",showChat);
  },[isMobile, reveal, setActivePanel]);
  const { currentProjectId } = useProject();
  const { user } = useAuth();
  const expanded = useWorkspaces(all => all[bookKey(user?.id, currentProjectId)]?.full);
  const { theme, setTheme, accentColor } = useTheme();
  const { saveScrollPosition, restoreScrollPosition } = useScrollMemory(currentProjectId || "default");
  const [isMobileKeyboardOpen, setIsMobileKeyboardOpen] = useState(false);
  const groupRef = useRef<GroupImperativeHandle | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const isUserResizing = useRef(false);
  const filesPanelRef = useRef<HTMLDivElement>(null);
  const editorPanelRef = useRef<HTMLDivElement>(null);
  const chatPanelRef = useRef<HTMLDivElement>(null);

  const workspaceLayoutKey = `folio-panel-layout:${user?.id ?? "guest"}:${currentProjectId ?? ""}:${splitVariant}`;
  const [lightTheme, setLightTheme] = useState<ReadingTheme>(() => {
    try {
      const saved = localStorage.getItem(`folio-reading-theme:${user?.id ?? "guest"}`);
      return saved === "white" || saved === "eye" ? saved : "paper";
    } catch {
      return "paper";
    }
  });

  const readingTheme = theme === "dark" ? "dark" : lightTheme;

  useEffect(() => {
    try {
      localStorage.setItem(`folio-reading-theme:${user?.id ?? "guest"}`, readingTheme);
    } catch {
      // The current palette remains applied if browser storage is unavailable.
    }
  }, [readingTheme, user?.id]);

  const cycleReadingTheme = useCallback(() => {
    const next = READING_THEMES[(READING_THEMES.indexOf(readingTheme) + 1) % READING_THEMES.length];
    if (next !== "dark") setLightTheme(next);
    setTheme(next === "dark" ? "dark" : "light");
  }, [readingTheme, setTheme]);

  const preset = SPLIT_LAYOUT_PRESETS[splitVariant];
  const initialLayout = React.useMemo(() => {
    if (isMobile || typeof window === "undefined") return undefined;
    return panelLayout(workspaceLayoutKey, splitVariant, window.innerWidth);
  }, [isMobile, splitVariant, workspaceLayoutKey]);
  const mobileKeyboardOpen = isMobile && isMobileKeyboardOpen;

  // The editor takes exactly the hidden panel's space, preserving the visible side's width.
  const syncEditorWidth = useCallback((layout: Record<string, number>) => {
    const style = mainRef.current?.style;
    style?.setProperty("--fy-editor-with-files", String(100 - layout[SPLIT_PANEL_IDS.sidebar]));
    style?.setProperty("--fy-editor-with-chat", String(100 - layout[SPLIT_PANEL_IDS.chat]));
  }, []);

  useEffect(() => {
    if (isMobile) return;
    let lastWidth = 0;
    const restoreLayout = () => {
      const width = window.innerWidth;
      if (width === lastWidth) return;
      lastWidth = width;
      isUserResizing.current = false;
      const applied = groupRef.current?.setLayout(panelLayout(workspaceLayoutKey, splitVariant, width));
      if (applied) syncEditorWidth(applied);
    };
    restoreLayout();
    window.addEventListener("resize", restoreLayout);
    return () => window.removeEventListener("resize", restoreLayout);
  }, [isMobile, splitVariant, workspaceLayoutKey, syncEditorWidth]);

  const persistPanelLayout = useCallback((layout: Record<string, number>) => {
    if (isMobile || !isUserResizing.current) return;
    isUserResizing.current = false;
    try {
      localStorage.setItem(workspaceLayoutKey, JSON.stringify({ ...layout, width: window.innerWidth }));
    } catch {
      // Resizing remains available for this session when browser storage is full.
    }
  }, [isMobile, workspaceLayoutKey]);

  const markUserResize = useCallback(() => { isUserResizing.current = true; }, []);

  // Opened from the dashboard with an idea (the first message is about to be sent) or just
  // created there without one (the starter cards are the next step): land on the AI tab
  // instead of the empty editor.
  useLayoutEffect(() => {
    if (!isMobile) return;
    if (hasPendingInspiration(currentProjectId) || takeChatOnOpen(currentProjectId)) {
      setActivePanel("chat");
    }
  }, [currentProjectId, isMobile, setActivePanel]);

  const mobilePanelBottomInset = mobileKeyboardOpen
    ? "0px"
    : `calc(${MOBILE_BOTTOM_TABS_HEIGHT_PX}px + env(safe-area-inset-bottom, 0px))`;

  // Panel order for swipe navigation: files -> editor -> chat
  // Handle swipe gestures for panel switching
  const handleSwipe = useCallback(
    ({ direction }: { direction: "left" | "right" | "up" | "down" }) => {
      const currentIndex = MOBILE_PANEL_ORDER.indexOf(activePanel);

      if (direction === "left") {
        // Swipe left: go to next panel (files -> editor -> chat)
        const nextIndex = Math.min(currentIndex + 1, MOBILE_PANEL_ORDER.length - 1);
        setActivePanel(MOBILE_PANEL_ORDER[nextIndex]);
      } else if (direction === "right") {
        // Swipe right: go to previous panel (chat -> editor -> files)
        const prevIndex = Math.max(currentIndex - 1, 0);
        setActivePanel(MOBILE_PANEL_ORDER[prevIndex]);
      }
    },
    [activePanel, setActivePanel]
  );

  // Initialize swipe gesture detection
  const { bind } = useSwipeGestures(handleSwipe, {
    swipeThreshold: 75,
    swipeVelocity: 0.2,
    preventDefaultTouch: false, // Allow scrolling to work normally
  });

  // Track visual viewport changes on mobile to avoid keyboard/input overlap.
  useEffect(() => {
    if (!isMobile) return;

    const getViewportHeight = () =>
      window.visualViewport
        ? window.visualViewport.height * window.visualViewport.scale
        : window.innerHeight;
    let baselineViewportHeight = getViewportHeight();

    const updateMobileViewportState = () => {
      const viewportHeight = getViewportHeight();

      const heightDelta = baselineViewportHeight - viewportHeight;
      const keyboardLikelyOpen =
        isEditableActiveElement(document.activeElement) &&
        heightDelta > MOBILE_KEYBOARD_HEIGHT_THRESHOLD_PX;

      setIsMobileKeyboardOpen(keyboardLikelyOpen);

      // Refresh baseline once keyboard is closed or viewport stabilizes.
      if (!keyboardLikelyOpen && viewportHeight > baselineViewportHeight - MOBILE_VIEWPORT_NOISE_PX) {
        baselineViewportHeight = viewportHeight;
      }
    };

    let frameId: number | null = null;
    const scheduleMobileViewportUpdate = () => {
      if (frameId !== null) return;
      frameId = requestAnimationFrame(() => {
        frameId = null;
        updateMobileViewportState();
      });
    };

    updateMobileViewportState();

    const visualViewport = window.visualViewport;
    visualViewport?.addEventListener("resize", scheduleMobileViewportUpdate, { passive: true });
    visualViewport?.addEventListener("scroll", scheduleMobileViewportUpdate, { passive: true });
    window.addEventListener("resize", scheduleMobileViewportUpdate, { passive: true });
    document.addEventListener("focusin", updateMobileViewportState);
    document.addEventListener("focusout", updateMobileViewportState);

    return () => {
      if (frameId !== null) cancelAnimationFrame(frameId);
      visualViewport?.removeEventListener("resize", scheduleMobileViewportUpdate);
      visualViewport?.removeEventListener("scroll", scheduleMobileViewportUpdate);
      window.removeEventListener("resize", scheduleMobileViewportUpdate);
      document.removeEventListener("focusin", updateMobileViewportState);
      document.removeEventListener("focusout", updateMobileViewportState);
    };
  }, [isMobile]);

  // Restore scroll when panel becomes active on mobile
  useEffect(() => {
    if (!isMobile) return;
    const refs: Record<MobilePanel, React.RefObject<HTMLDivElement | null>> = {
      files: filesPanelRef,
      editor: editorPanelRef,
      chat: chatPanelRef,
    };
    restoreScrollPosition(activePanel, refs[activePanel]?.current || null);
  }, [activePanel, currentProjectId, isMobile, restoreScrollPosition]);

  const handleScroll = useCallback(
    (panelId: string) => (e: React.UIEvent<HTMLDivElement>) => {
      saveScrollPosition(panelId, e.currentTarget.scrollTop);
    },
    [saveScrollPosition]
  );

  const containerClassName = isMobile ? MOBILE_CONTAINER_CLASS : preset.containerClassName;
  const mainClassName = isMobile
    ? `flex-1 overflow-hidden min-h-0 ${mobileKeyboardOpen ? "pb-safe-or-2" : "pb-14 safe-area-bottom"}`
    : "flex-1 overflow-hidden min-h-0";

  return (
    <div className={containerClassName+" fy-app"} data-conversation={expanded && !isMobile ? "full" : "side"} data-reading-theme={readingTheme} data-custom-accent={accentColor && accentColor !== "#316955"} data-files={folio.files?"off":"on"} data-chat={folio.chat?"off":"on"} data-focus={folio.focus} data-testid="app-layout">
      <Header folio={folio} readingTheme={readingTheme} onCycleTheme={cycleReadingTheme} />
      <WorkbenchDocumentTabs />

      <main ref={mainRef} className={mainClassName}>
        <Group
          groupRef={groupRef}
          defaultLayout={initialLayout}
          onLayoutChange={syncEditorWidth}
          onLayoutChanged={persistPanelLayout}
          orientation="horizontal"
          disabled={isMobile}
          disableCursor={isMobile}
          className={isMobile ? "h-full relative" : "h-full"}
          {...(isMobile ? bind() : undefined)}
        >
          <Panel
            id={SPLIT_PANEL_IDS.sidebar}
            defaultSize={isMobile ? undefined : preset.sidebar.defaultSize}
            minSize={isMobile ? "0%" : preset.sidebar.minSize}
            maxSize={isMobile ? undefined : preset.sidebar.maxSize}
          >
            <div
              id={isMobile ? "files-panel" : undefined}
              ref={filesPanelRef}
              onScroll={isMobile ? handleScroll("files") : undefined}
              className={
                isMobile
                  ? getMobilePanelClassName(activePanel === "files", "overflow-auto")
                  : "h-full overflow-hidden"
              }
              style={isMobile ? { bottom: mobilePanelBottomInset } : undefined}
              aria-hidden={isMobile ? activePanel !== "files" : undefined}
              aria-labelledby={isMobile ? "files-tab" : undefined}
              role={isMobile ? "tabpanel" : undefined}
              inert={isMobile && activePanel !== "files" ? true : undefined}
            >
              {isMobile ? (
                <Suspense
                  fallback={
                    <div className="h-full flex items-center justify-center text-[hsl(var(--text-secondary))]">
                      <Loader2 size={24} className="animate-spin" />
                    </div>
                  }
                >
                  <MobileFileTree />
                </Suspense>
              ) : (
                <Sidebar />
              )}
            </div>
          </Panel>

          {!isMobile && <Separator onPointerDownCapture={markUserResize} onKeyDownCapture={markUserResize} className={SEPARATOR_CLASS+" fy-split-files"} />}

          <Panel
            id={SPLIT_PANEL_IDS.editor}
            defaultSize={isMobile ? undefined : preset.editor.defaultSize}
            minSize={isMobile ? "0%" : preset.editor.minSize}
          >
            {/* data-testid: editor-panel - Editor panel for content editing tests */}
            <div
              id={isMobile ? "editor-panel" : undefined}
              data-testid={isMobile ? undefined : "editor-panel"}
              ref={editorPanelRef}
              onScroll={isMobile ? handleScroll("editor") : undefined}
              className={
                isMobile
                  ? getMobilePanelClassName(activePanel === "editor", "overflow-hidden")
                  : "h-full overflow-hidden"
              }
              style={isMobile ? { bottom: mobilePanelBottomInset } : undefined}
              aria-hidden={isMobile ? activePanel !== "editor" : undefined}
              aria-labelledby={isMobile ? "editor-tab" : undefined}
              role={isMobile ? "tabpanel" : undefined}
              inert={isMobile && activePanel !== "editor" ? true : undefined}
            >
              {middle}
            </div>
          </Panel>

          {!isMobile && <Separator onPointerDownCapture={markUserResize} onKeyDownCapture={markUserResize} className={SEPARATOR_CLASS+" fy-split-chat"} />}

          <Panel
            id={SPLIT_PANEL_IDS.chat}
            defaultSize={isMobile ? undefined : preset.chat.defaultSize}
            minSize={isMobile ? "0%" : preset.chat.minSize}
            maxSize={isMobile ? undefined : preset.chat.maxSize}
          >
            {/* data-testid: chat-panel - Chat panel for AI interaction tests */}
            <div
              id={isMobile ? "chat-panel" : undefined}
              data-testid={isMobile ? undefined : "chat-panel"}
              ref={chatPanelRef}
              onScroll={isMobile ? handleScroll("chat") : undefined}
              className={
                isMobile
                  ? getMobilePanelClassName(activePanel === "chat", "overflow-hidden")
                  : "h-full overflow-hidden"
              }
              style={isMobile ? { bottom: mobilePanelBottomInset } : undefined}
              aria-hidden={isMobile ? activePanel !== "chat" : undefined}
              aria-labelledby={isMobile ? "chat-tab" : undefined}
              role={isMobile ? "tabpanel" : undefined}
              inert={isMobile && activePanel !== "chat" ? true : undefined}
            >
              <WorkbenchRightPanel right={right} />
            </div>
          </Panel>
        </Group>
      </main>

      {!isMobile && <WritingStatusBar key={currentProjectId} />}

      {isMobile && !mobileKeyboardOpen && (
        <BottomTabs activeTab={activePanel} onTabChange={(panel) => {
          if (panel === "chat") window.dispatchEvent(new Event("folio:chat"));
          else setActivePanel(panel);
        }} />
      )}
    </div>
  );
};

/**
 * Main Layout component that provides responsive application structure.
 *
 * Automatically switches between desktop/tablet split layout and mobile single-panel
 * layout based on screen size without unmounting editor or chat subtrees:
 * - Desktop (>= 1024px) & Tablet (768px-1023px): Three-panel resizable layout
 * - Mobile (< 768px): Single-panel layout with bottom tabs
 *
 * Both layouts include:
 * - Global file search shortcut (Cmd+K / Ctrl+K)
 * - Header component with navigation and user menu
 * - MobileLayoutProvider context for responsive state
 *
 * @param props - Component props
 * @param props.middle - Editor content (required)
 * @param props.right - Chat panel content (required)
 * @returns The responsive layout JSX element
 *
 * @example
 * // Typical usage in App.tsx
 * <Layout
 *   middle={<Editor />}
 *   right={<ChatPanel />}
 * />
 */
export const Layout: React.FC<LayoutProps> = ({ middle, right }) => {
  const isMobile = useIsMobile();
  const isTablet = useIsTablet();
  const { toggleSearch } = useFileSearchContext();

  // Global keyboard shortcut for file search (Cmd+K on Mac, Ctrl+K on Windows/Linux).
  // Pressing it a second time toggles search closed.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || document.querySelector('[role="dialog"],dialog[open]')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!isMobile && useSidebarStore.getState().activeTab === "conversations") {
          useSidebarStore.getState().setActiveTab("resources");
        }
        toggleSearch();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobile, toggleSearch]);

  return (
    <MobileLayoutProvider isMobile={isMobile}>
      <WorkbenchLayoutContent
        isMobile={isMobile}
        splitVariant={isTablet ? "tablet" : "desktop"}
        middle={middle}
        right={right}
      />
    </MobileLayoutProvider>
  );
};
