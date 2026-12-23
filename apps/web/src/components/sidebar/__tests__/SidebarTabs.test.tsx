import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import zhEditor from '../../../../public/locales/zh/editor.json';
import enEditor from '../../../../public/locales/en/editor.json';
import { SidebarTabs } from '../SidebarTabs';

const mocks = vi.hoisted(() => ({
  activeTab: 'directory' as 'directory' | 'resources' | 'conversations',
  setActiveTab: vi.fn(),
  locale: 'zh' as 'zh' | 'en',
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      const locales = mocks.locale === 'zh' ? zhEditor : enEditor;
      const [, path] = key.split(':');
      const [section, field] = (path || key).split('.');
      const group = (locales as Record<string, Record<string, string>>)[section];
      return group?.[field] ?? key;
    },
  }),
}));

vi.mock('../../../stores/sidebarStore', () => ({
  useSidebarStore: () => ({
    activeTab: mocks.activeTab,
    setActiveTab: mocks.setActiveTab,
  }),
}));

vi.mock('../../../contexts/ProjectContext', () => ({
  useProject: () => ({ currentProject: { name: '书稿' } }),
}));

describe('SidebarTabs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.activeTab = 'directory';
    mocks.locale = 'zh';
  });

  it('offers directory, resources and conversations as workspace views', () => {
    render(<SidebarTabs />);
    expect(screen.getByText('书稿')).toBeVisible();

    expect(screen.getByRole('tab', { name: '目录' })).toHaveAttribute('aria-selected', 'true');
    const resources = screen.getByRole('tab', { name: '资料' });
    const conversations = screen.getByRole('tab', { name: '对话' });
    fireEvent.click(resources);
    expect(mocks.setActiveTab).toHaveBeenCalledWith('resources');
    fireEvent.click(conversations);
    expect(mocks.setActiveTab).toHaveBeenCalledWith('conversations');
  });

  it('uses concise localized labels in English', () => {
    mocks.locale = 'en';
    render(<SidebarTabs />);

    expect(screen.getByRole('tab', { name: 'Directory' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Resources' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Conversations' })).toBeInTheDocument();
  });
});
