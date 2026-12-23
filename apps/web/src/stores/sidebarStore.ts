import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type SidebarTab = 'directory' | 'resources' | 'conversations';

function migrateSidebarTab(persistedState: unknown): SidebarState {
  const previous = persistedState as { activeTab?: string } | undefined;
  let activeTab: SidebarTab = 'directory';

  if (previous?.activeTab === 'materials' || previous?.activeTab === 'resources') {
    activeTab = 'resources';
  } else if (previous?.activeTab === 'conversations') {
    activeTab = 'conversations';
  }

  return { ...previous, activeTab } as SidebarState;
}

interface SidebarState {
  activeTab: SidebarTab;
  setActiveTab: (tab: SidebarTab) => void;
}

export const useSidebarStore = create<SidebarState>()(
  persist(
    (set) => ({
      activeTab: 'directory',
      setActiveTab: (tab) => set({ activeTab: tab }),
    }),
    {
      name: 'zenstory-sidebar-tab',
      version: 2,
      migrate: migrateSidebarTab,
    }
  )
);
