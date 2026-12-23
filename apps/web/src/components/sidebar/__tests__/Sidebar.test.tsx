import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  activeTab: 'directory' as 'directory' | 'resources' | 'conversations',
  currentProjectId: 'project-1' as string | null,
  getChatSessions: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'zh', resolvedLanguage: 'zh' },
    t: (key: string) => {
      const translations: Record<string, string> = {
        'editor:sidebar.workbench': '工作区',
        'editor:sidebar.directory': '目录',
        'editor:sidebar.resources': '资料',
        'editor:sidebar.conversations': '对话',
        'editor:resourceExplorer.noProject': '打开作品后查看',
        'chat:panel.noConversations': '还没有对话',
        'chat:panel.sessionListFailed': '无法加载对话',
        'common:retry': '重试',
        'chat:panel.newChat': '新对话',
      };
      return translations[key] ?? key;
    },
  }),
}));

vi.mock('../../../stores/sidebarStore', () => ({
  useSidebarStore: (selector?: (state: { activeTab: typeof mocks.activeTab }) => unknown) => {
    const state = { activeTab: mocks.activeTab, setActiveTab: vi.fn() };
    return selector ? selector(state) : state;
  },
}));

vi.mock('../../../contexts/ProjectContext', () => ({
  useProject: () => ({
    currentProject: { name: '测试作品' },
    currentProjectId: mocks.currentProjectId,
  }),
}));

vi.mock('../../../lib/chatApi', () => ({
  chatApi: { getChatSessions: mocks.getChatSessions },
}));

vi.mock('../ResourceExplorer', () => ({
  ResourceExplorer: ({ view }: { view: string }) => <div data-testid={`resource-explorer-${view}`}>{view}</div>,
}));

vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
vi.mock('../../chat/ThreadActivity', () => ({ ThreadActivity: () => null }));

import { bookKey, useWorkspaces } from '../../../stores/threads';
import { Sidebar } from '../Sidebar';

describe('Sidebar', () => {
  beforeEach(() => {
    mocks.activeTab = 'directory';
    mocks.currentProjectId = 'project-1';
    mocks.getChatSessions.mockReset();
    mocks.getChatSessions.mockResolvedValue({
      has_more: false,
      sessions: [{
        id: 'session-1',
        user_id: 'user-1',
        project_id: 'project-1',
        title: '关于雨夜的讨论',
        is_active: false,
        message_count: 5,
        created_at: '2026-12-21T08:00:00Z',
        updated_at: '2026-12-22T08:30:00Z',
      }],
    });
  });

  it.each([
    ['directory', 'chapters'],
    ['resources', 'all'],
  ] as const)('routes the %s tab to the %s resource view', (activeTab, view) => {
    mocks.activeTab = activeTab;
    render(<Sidebar />);

    expect(screen.getByTestId(`resource-explorer-${view}`)).toBeInTheDocument();
  });

  it('loads real conversation history and opens the selected session', async () => {
    mocks.activeTab = 'conversations';
    const chatEvent = vi.fn();
    const book = bookKey('user-1', 'project-1');
    useWorkspaces.setState({ [book]: { owner: 'user-1', project: 'project-1', tabs: [], full: false } });
    window.addEventListener('folio:chat', chatEvent);
    render(<Sidebar />);

    const conversation = await screen.findByRole('button', { name: /^关于雨夜的讨论/ });
    expect(mocks.getChatSessions).toHaveBeenCalledWith('project-1', 50, 0, expect.any(AbortSignal), '', 'active');
    fireEvent.click(conversation);

    await waitFor(() => expect(useWorkspaces.getState()[book].active?.id).toBe('session-1'));
    expect(chatEvent).toHaveBeenCalledTimes(1);
    window.removeEventListener('folio:chat', chatEvent);
  });

  it('reports an empty conversation list from the API response', async () => {
    mocks.activeTab = 'conversations';
    mocks.getChatSessions.mockResolvedValueOnce({ sessions: [], has_more: false });
    render(<Sidebar />);

    expect(await screen.findByText('还没有对话')).toBeInTheDocument();
  });
});
