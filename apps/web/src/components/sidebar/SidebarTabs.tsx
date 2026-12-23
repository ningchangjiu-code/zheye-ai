import React from "react";
import { useTranslation } from "react-i18next";
import { BookOpenText, Library, MessagesSquare } from "lucide-react";
import { useSidebarStore } from "../../stores/sidebarStore";
import { useProject } from "../../contexts/ProjectContext";
import { Landscape } from "../../folio/Landscape";

const tabs = [
  { id: 'directory' as const, icon: BookOpenText },
  { id: 'resources' as const, icon: Library },
  { id: 'conversations' as const, icon: MessagesSquare },
];

export const SidebarTabs: React.FC = () => {
  const { t } = useTranslation(['editor']);
  const { activeTab, setActiveTab } = useSidebarStore();
  const { currentProject } = useProject();

  const activeIndex = Math.max(0, tabs.findIndex((tab) => tab.id === activeTab));

  return (
    <>
    {currentProject?.name && (
      <div className="fy-book-heading">
        <div className="fy-book-cover"><Landscape /></div>
        <strong>{currentProject.name}</strong>
      </div>
    )}
    <div
      role="tablist"
      aria-label={t('editor:sidebar.workbench')}
      className="relative flex h-11 shrink-0 border-b border-[hsl(var(--separator-color))]"
    >
      {/* GPU-composited sliding active indicator */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-0 h-0.5 motion-tab-indicator"
        style={{
          width: `${100 / tabs.length}%`,
          transform: `translate3d(${activeIndex * 100}%, 0, 0)`,
        }}
      ><span className="block h-full w-8 mx-auto rounded-full bg-[hsl(var(--accent-primary))]" /></span>
      {tabs.map((tab) => {
        const isActive = activeTab === tab.id;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => setActiveTab(tab.id)}
            className={`flex-1 flex items-center justify-center gap-1.5 h-full transition-colors duration-[var(--duration-instant)] ease-[var(--ease-standard)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--accent-primary)/0.6)] ${
              isActive
                ? "text-[hsl(var(--accent-primary))]"
                : "text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--text-primary))]"
            }`}
          >
            <Icon size={14} aria-hidden="true" />
            <span className="text-[12px] leading-none whitespace-nowrap">
              {t(`editor:sidebar.${tab.id}`)}
            </span>
          </button>
        );
      })}
    </div>
    </>
  );
};
