import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

const { mockNavigate, mockCreateProject, mockUploadDraft, mockGetProgress, mockFirstWork } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockCreateProject: vi.fn(),
  mockUploadDraft: vi.fn(),
  mockGetProgress: vi.fn(async () => []),
  mockFirstWork: { get: vi.fn(), initialize: vi.fn() },
}))
let mockUser = { id: 'user-1', username: 'tester', nickname: null as string | null, email: 'tester@example.com' }
let mockProjects: Array<{ id: string; name: string; description?: string; project_type: 'novel' | 'short' | 'screenplay'; updated_at?: string | null }> = []
let mockIsMobile = false
let mockIsTablet = false
let mockProjectsLoading = false

const firstWorkState = (status = 'ineligible') => ({
  status, project_id: null, file_id: null, available: false, static_guidance: false,
  opened_at: null, first_manual_write_at: null, first_ai_requested_at: null,
})

vi.mock('../../lib/agentApi', () => ({
  fetchAgentRunStatus: async () => ({ state: 'idle', run: null, runs: [] }),
}))
vi.mock('../../lib/chatApi', () => ({
  recentConversations: async () => ({ sessions: [], has_more: false }),
}))
vi.mock('../../lib/firstWorkApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/firstWorkApi')>(),
  firstWorkApi: mockFirstWork,
}))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => mockNavigate }
})
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; name?: string } | string) => {
      const fallback = typeof options === 'string' ? options : options?.defaultValue
      const values: Record<string, string> = {
        'hero.greeting': `你好，${typeof options === 'object' ? options?.name : ''}`,
        'hero.defaultName': '作者', 'hero.question': '今天想创作些什么呢？',
        'inspiration.title': '灵感', 'projects.recent': '最近项目',
        'projects.empty': '还没有任何项目', 'projects.emptyHint': '在上方输入灵感，点击「开始创作」创建你的第一个项目',
        'common.createButton': '开始创作', 'common.creatingProject': '正在创建项目…',
        'common.retry': '重试', 'common:retry': '重试', 'common:operationFailed': '操作失败',
        'defaults.untitled': '我的小说',
        'firstWork.title': '你的第一部作品已备好', 'firstWork.open': '打开作品',
        'dashboard:inspiration.freeformPlaceholder': '写下一点灵感，也可以直接开始写作',
        'importDrafts': '导入稿件', 'projects.deleteProject': '删除项目',
        'projects.deleteConfirm': '确定删除？', 'common:cancel': '取消', 'common:delete': '删除',
        'chat:input.tooLong': '消息过长', 'dashboard:projectProgress.chapters': '章节',
        'dashboard:projectProgress.frameworkReady': '大纲已就绪',
      }
      return values[key] || fallback || key
    },
    i18n: { language: 'zh-CN', resolvedLanguage: 'zh-CN' },
  }),
}))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }))
vi.mock('../../contexts/ProjectContext', () => ({
  useProject: () => ({ projects: mockProjects, loading: mockProjectsLoading, createProject: mockCreateProject, deleteProject: vi.fn(), refreshProjects: vi.fn(async () => {}) }),
}))
vi.mock('../../hooks/useMediaQuery', () => ({ useIsMobile: () => mockIsMobile, useIsTablet: () => mockIsTablet }))
vi.mock('../../lib/api', () => ({
  projectApi: { getProgress: mockGetProgress, getTemplates: vi.fn().mockResolvedValue(null) },
  fileApi: { uploadDraft: mockUploadDraft },
}))
vi.mock('../../lib/announcementApi', () => ({ announcementApi: { getCurrent: vi.fn().mockResolvedValue(null) } }))
vi.mock('../../lib/activationEvents', () => ({ reportActivationEvent: vi.fn() }))

import DashboardHome from '../DashboardHome'

const renderHome = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><DashboardHome /></MemoryRouter></QueryClientProvider>)

describe('DashboardHome freeform creation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUser = { id: 'user-1', username: 'tester', nickname: null, email: 'tester@example.com' }
    mockProjects = []
    mockIsMobile = false
    mockIsTablet = false
    mockProjectsLoading = false
    mockFirstWork.get.mockResolvedValue(firstWorkState())
    mockCreateProject.mockResolvedValue({ id: 'project-created' })
    localStorage.clear()
  })

  it('creates a generic project from an idea and persists the pending message', async () => {
    renderHome()
    fireEvent.change(screen.getByTestId('dashboard-inspiration-input'), { target: { value: '失忆侦探发现自己就是凶手' } })
    fireEvent.click(screen.getByTestId('create-project-button'))
    await waitFor(() => expect(mockCreateProject).toHaveBeenCalledWith('我的小说', undefined, 'novel'))
    expect(localStorage.getItem('zenstory_inspiration_project-created')).toContain('失忆侦探发现自己就是凶手')
    expect(mockNavigate).toHaveBeenCalledWith('/project/project-created')
  })

  it('starts an empty generic project without format selectors or quota UI', async () => {
    renderHome()
    expect(screen.getByTestId('dashboard-inspiration-input')).toHaveAttribute('placeholder', '写下一点灵感，也可以直接开始写作')
    expect(screen.queryByRole('button', { name: /长篇小说|短篇|短剧/ })).not.toBeInTheDocument()
    expect(screen.queryByTestId('quota-badge')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('create-project-button'))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/project/project-created'))
  })

  it('does not submit while an IME composition is active', () => {
    renderHome()
    const input = screen.getByTestId('dashboard-inspiration-input')
    fireEvent.change(input, { target: { value: '灯塔守夜人' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true, keyCode: 229 })
    expect(mockCreateProject).not.toHaveBeenCalled()
    expect(input).toHaveValue('灯塔守夜人')
  })

  it('imports a draft into a generic project and opens the first imported file', async () => {
    mockUploadDraft.mockResolvedValueOnce({ files: [{ id: 'chapter-1', title: '第一章', file_type: 'draft' }], total: 1, errors: [] })
    renderHome()
    fireEvent.change(screen.getByTestId('dashboard-import-input'), { target: { files: [new File(['第一章\n雨夜'], '重生.txt', { type: 'text/plain' })] } })
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/project/project-created?file=chapter-1'))
    expect(mockCreateProject).toHaveBeenCalledWith('重生', undefined, 'novel')
    expect(mockUploadDraft).toHaveBeenCalledWith('project-created', expect.any(File))
  })

  it('opens an untouched first work and keeps the idea in that work', async () => {
    mockFirstWork.get.mockResolvedValue({ ...firstWorkState('created'), project_id: 'first-project', file_id: 'first-file', project_type: 'screenplay', available: true, static_guidance: true })
    renderHome()
    await screen.findByRole('button', { name: '打开作品' })
    fireEvent.change(screen.getByTestId('dashboard-inspiration-input'), { target: { value: '灯塔守夜人' } })
    fireEvent.click(screen.getByTestId('create-project-button'))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/project/first-project?file=first-file'))
    expect(localStorage.getItem('zenstory_inspiration_first-project')).toContain('灯塔守夜人')
    expect(mockCreateProject).not.toHaveBeenCalled()
  })

  it('keeps oversized ideas editable and prevents creation', () => {
    renderHome()
    const input = screen.getByTestId('dashboard-inspiration-input')
    fireEvent.change(input, { target: { value: '文'.repeat(20001) } })
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByTestId('create-project-button')).toBeDisabled()
    expect(mockCreateProject).not.toHaveBeenCalled()
  })
})
