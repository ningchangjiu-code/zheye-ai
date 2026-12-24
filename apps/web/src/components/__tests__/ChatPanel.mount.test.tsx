import React from 'react'
import { BrowserRouter, Link } from 'react-router-dom'
import { setUnprotectedDeletedDraft } from '../../lib/fileRemovalEvents'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render as rtlRender, screen, waitFor, fireEvent, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const mockFirstWork = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'test-user' } }) }))
const mockReportActivationEvent = vi.hoisted(() => vi.fn())
vi.mock('../../lib/activationEvents', () => ({ reportActivationEvent: mockReportActivationEvent }))
vi.mock('../../lib/firstWorkApi', async (importOriginal) => ({ ...await importOriginal<typeof import('../../lib/firstWorkApi')>(), firstWorkApi: mockFirstWork }))
const inactiveFirstWork = { status: 'ineligible', project_id: null, file_id: null, available: false, static_guidance: false, opened_at: null, first_manual_write_at: null, first_ai_requested_at: null }

const mockDraft = vi.hoisted(() => ({ draft: '', saveDraft: vi.fn(), clearDraft: vi.fn() }))
const mockStop = vi.hoisted(() => vi.fn())
const mockReset = vi.hoisted(() => vi.fn())
const mockWhenStreamClosed = vi.hoisted(() => vi.fn(async () => {}))
const mockClearError = vi.hoisted(() => vi.fn())

const mockQuota = vi.hoisted(() => ({
  value: { ai_conversations: { used: 2, limit: 10, reset_at: null } } as {
    ai_conversations: { used: number; limit: number; reset_at: string | null }
  },
}))

const mockProjectState = vi.hoisted(() => ({
  currentProjectId: 'project-1' as string | null,
  selectedItem: null as { id: string; type: string; title: string } | null,
  currentProject: { id: 'project-1', name: '外卖小哥看见倒计时' } as { id: string; name: string } | null,
  refreshProjects: vi.fn(async () => {}),
  refreshProject: vi.fn(async (_projectId: string) => {}),
  triggerFileTreeRefresh: vi.fn(),
  triggerEditorRefresh: vi.fn(),
  setSelectedItem: vi.fn(),
  setIsChatStreaming: vi.fn(),
  pendingAgentUiAction: null as {
    id: number
    projectId: string
    action: 'natural_polish'
    fileId: string
    fileType?: string
    fileTitle?: string
    selectedText?: string
  } | null,
  consumeAgentUiAction: vi.fn(),
  fileTreeVersion: 0,
}))

const mockStartStream = vi.hoisted(() => vi.fn())
const mockScrollToBottom = vi.hoisted(() => vi.fn())
const mockRollback = vi.hoisted(() => vi.fn())
const mockGetProgress = vi.hoisted(() => vi.fn(async () => [] as unknown[]))
const mockGetFile = vi.hoisted(() => vi.fn())

let testQueryClient: QueryClient
// ChatPanel is memoized without props and these tests mock its contexts as plain hooks, so
// rerendering the same element would not re-run it; a changing throwaway prop makes it read the
// updated mock state now instead of whenever some unrelated async update happens to land.
const RevisionedChatPanel = ChatPanel as unknown as React.ComponentType<{ revision: number }>
let chatPanelRevision = 0
const nextChatPanel = () => (
  <QueryClientProvider client={testQueryClient}><RevisionedChatPanel revision={++chatPanelRevision} /></QueryClientProvider>
)
const render = (ui: React.ReactElement) => {
  testQueryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return rtlRender(<QueryClientProvider client={testQueryClient}>{ui}</QueryClientProvider>)
}

const mockAgentStreamState = vi.hoisted(() => ({
  isStreaming: false,
  isThinking: false,
  thinkingContent: '',
  error: null as string | null,
  errorCode: null as string | null,
  retryable: false,
}))

const capturedUseAgentStream = vi.hoisted(() => ({
  options: null as Record<string, unknown> | null,
}))

const chatPanelTranslations: Record<string, string> = {
  'chat:starter.quota': '今天还能免费发 {{count}} 条',
  'chat:panel.quotaExceededTitle': '今天的免费 AI 消息用完了',
  'chat:panel.quotaExceededHint': '北京时间明天 00:00 恢复。想接着写，可以开通 Pro，AI 消息不限条数。',
  'chat:panel.networkQuotaExceededTitle': '当前网络今日免费体验额度已用完',
  'chat:panel.networkQuotaExceededHint': '请明天再试（北京时间 00:00 恢复），或开通 Pro 接着写。',
  'chat:panel.notCharged': '这一轮没有改动文件，不计入今日 AI 消息。',
  'chat:panel.notChargedError': '这次出错不计入今日 AI 消息。',
  'chat:panel.notChargedStopped': '已停止，AI 还没开始生成，不计入今日 AI 消息。',
  'chat:panel.resend': '重新发送',
  'chat:panel.unanswered': '这条消息没有收到回复。',
  'chat:nextStep.novel.message': '按大纲写第一章正文',
  'dashboard:billing.ctaUpgradePro': '升级专业版',
  'home:pricingTeaser.viewPricing': '查看套餐权益',
  'chat:input.placeholderQuotaExhausted': '可先记下灵感，留在这里稍后发送…',
  'chat:input.placeholderWhileProcessing': '正在写作中，可先记下新想法…',
  'chat:tool.undo_edit': '撤销这次修改',
  'chat:actions.undo': '撤销',
  'common:cancel': '取消',
}

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; [name: string]: unknown } | string) => {
      const template = chatPanelTranslations[key] ?? (typeof options === 'string' ? options : options?.defaultValue ?? key)
      if (!options || typeof options === 'string') return template
      return template.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(options[name] ?? ''))
    },
    i18n: { language: 'zh-CN' },
  }),
}))

vi.mock('../../contexts/ProjectContext', () => ({
  useProject: () => ({
    currentProjectId: mockProjectState.currentProjectId,
    currentProject: mockProjectState.currentProject,
    refreshProjects: mockProjectState.refreshProjects,
    refreshProject: mockProjectState.refreshProject,
    selectedItem: mockProjectState.selectedItem,
    fileTreeVersion: mockProjectState.fileTreeVersion,
    triggerFileTreeRefresh: mockProjectState.triggerFileTreeRefresh,
    triggerEditorRefresh: mockProjectState.triggerEditorRefresh,
    setIsChatStreaming: mockProjectState.setIsChatStreaming,
    pendingAgentUiAction: mockProjectState.pendingAgentUiAction,
    consumeAgentUiAction: mockProjectState.consumeAgentUiAction,
    setSelectedItem: mockProjectState.setSelectedItem,
    appendFileContent: vi.fn(),
    finishFileStreaming: vi.fn(),
    startFileStreaming: vi.fn(),
    streamingFileId: null,
  }),
}))

vi.mock('../../lib/subscriptionApi', () => ({
  subscriptionApi: {
    getQuota: vi.fn(async () => mockQuota.value),
    getStatus: vi.fn(async () => ({ tier: 'free' })),
  },
  subscriptionQueryKeys: {
    status: () => ['subscription-status', 'test-user'],
    quota: () => ['subscription-quota', 'test-user'],
    quotaLite: () => ['quota', 'test-user'],
  },
}))

const mockLayout = vi.hoisted(() => ({ isMobile: false, switchToEditor: vi.fn(), focusChatInput: vi.fn() }))
vi.mock('../../contexts/MobileLayoutContext', () => ({
  useMobileLayout: () => mockLayout,
}))

const mockAttachments = vi.hoisted(() => ({ fileIds: [] as string[], clearMaterials: vi.fn(), clearQuotes: vi.fn() }))

vi.mock('../../contexts/MaterialAttachmentContext', () => ({
  useMaterialAttachment: () => ({
    attachedFileIds: mockAttachments.fileIds,
    attachedLibraryMaterials: [],
    clearMaterials: mockAttachments.clearMaterials,
  }),
}))

vi.mock('../../contexts/TextQuoteContext', () => ({
  useTextQuote: () => ({
    quotes: [],
    clearQuotes: mockAttachments.clearQuotes,
  }),
}))

const mockStreamSnapshot = vi.hoisted(() => ({ items: [] as Array<Record<string, unknown>> }))

const streamCallbacks = {
  onStart: vi.fn(),
  onContext: vi.fn(),
  onThinking: vi.fn(),
  onThinkingContent: vi.fn(),
  onSegmentStart: vi.fn(),
  onSegmentUpdate: vi.fn(),
  onSegmentUpdateToolCalls: vi.fn(),
  onComplete: vi.fn(async () => {}),
  onError: vi.fn(),
  onToolResult: vi.fn(),
  onFileCreated: vi.fn(),
  onFileContent: vi.fn(),
  onFileContentEnd: vi.fn(),
  onFileEditStart: vi.fn(),
  onFileEditApplied: vi.fn(),
  onFileEditEnd: vi.fn(),
  onSkillMatched: vi.fn(),
  onIterationExhausted: vi.fn(),
  onWorkflowStopped: vi.fn(),
  onSessionStarted: vi.fn(),
  onSteeringReceived: vi.fn(),
}

const mockGetStreamCallbacks = vi.fn((_deps: {
  onProjectRenamed?: (projectId: string) => void
}) => streamCallbacks)

vi.mock('../../hooks/useChatStreaming', () => ({
  useChatStreaming: () => ({
    streamRenderItems: [],
    getStreamItemsSnapshot: () => mockStreamSnapshot.items.slice(),
    clearStreamItems: vi.fn(),
    editProgress: null,
    setEditProgress: vi.fn(),
    aiSuggestions: [],
    setAiSuggestions: vi.fn(),
    isRefreshingSuggestions: false,
    setIsRefreshingSuggestions: vi.fn(),
    matchedSkills: [],
    setMatchedSkills: vi.fn(),
    getStreamCallbacks: mockGetStreamCallbacks,
    clearIdleTimer: vi.fn(),
  }),
}))

vi.mock('../../hooks/useAgentStream', () => ({
  useAgentStream: (_projectId: string, options?: Record<string, unknown>) => {
    capturedUseAgentStream.options = options ?? null
    return ({
    state: {},
    startStream: mockStartStream,
    cancel: vi.fn(),
    stop: mockStop,
    isStopping: false,
    reset: mockReset,
    whenStreamClosed: mockWhenStreamClosed,
    isStreaming: mockAgentStreamState.isStreaming,
    isThinking: mockAgentStreamState.isThinking,
    thinkingContent: mockAgentStreamState.thinkingContent,
    error: mockAgentStreamState.error,
    errorCode: mockAgentStreamState.errorCode,
    retryable: mockAgentStreamState.retryable,
    clearError: mockClearError,
  })
  },
}))

vi.mock('../../hooks/useDraftPersistence', () => ({
  useDraftPersistence: () => ({
    draft: mockDraft.draft,
    saveDraft: mockDraft.saveDraft,
    clearDraft: mockDraft.clearDraft,
  }),
}))

vi.mock('../../lib/chatApi', () => ({
  getRecentMessages: vi.fn(async () => []),
  createNewSession: vi.fn(async () => ({ id: 'session-1' })),
  submitMessageFeedback: vi.fn(),
}))

vi.mock('../../lib/agentApi', () => ({
  fetchSuggestions: vi.fn(async () => []),
  // The panel asks after loading history whether a round is still running: nothing is.
  fetchAgentRunStatus: vi.fn(async () => ({ state: 'idle', run: null })),
}))

vi.mock('../../lib/api', () => ({
  fileVersionApi: { rollback: mockRollback },
  projectApi: { getProgress: mockGetProgress },
  fileApi: { get: mockGetFile },
}))

type MockMessageInputProps = {
  hideSuggestions?: boolean
  externalDraft?: string
  aiSuggestions?: string[]
  suggestionDisplayState?: string
  onSend: (message: string, selectedSkillIds: string[]) => void | Promise<void>
  disabled?: boolean
  sendDisabled?: boolean
  onBlockedSend?: () => void
  placeholder?: string
  onCancel?: () => void
  isStopping?: boolean
}

const mockMessageList = vi.fn((_props: unknown) => <div data-testid="mock-message-list" />)
const mockProjectStatusDialog = vi.hoisted(() => vi.fn())
const mockMessageInput = vi.fn((props: MockMessageInputProps) => (
  <div data-testid="mock-message-input">
    {props.onCancel && (
      <button type="button" data-testid="mock-stop-button" onClick={props.onCancel}>
        stop
      </button>
    )}
    {/* Mirrors MessageInput: drafting follows `disabled`, sending follows `sendDisabled`. */}
    <textarea data-testid="mock-input-textarea" disabled={props.disabled} placeholder={props.placeholder} />
  </div>
))
const lastMessageInputProps = () => mockMessageInput.mock.calls.at(-1)?.[0] as MockMessageInputProps

vi.mock('../MessageList', async () => {
  const { UndoBlockedContext } = await vi.importActual<typeof import('../../lib/undoneEdits')>('../../lib/undoneEdits')
  return {
    MessageList: React.forwardRef((props: unknown, ref) => {
      React.useImperativeHandle(ref, () => ({ scrollToBottom: mockScrollToBottom }))
      // The undo-blocked set ChatPanel provides to the cards (the real cards read it from context).
      const undoBlocked = React.useContext(UndoBlockedContext)
      return mockMessageList({ ...(props as object), undoBlocked })
    }),
  }
})

vi.mock('../MessageInput', () => ({
  MessageInput: (props: MockMessageInputProps) => mockMessageInput(props),
}))

vi.mock('../ToolResultCard', () => ({
  ToolResultCard: () => <div data-testid="mock-tool-result-card" />,
}))

vi.mock('../ProjectStatusDialog', () => ({
  ProjectStatusDialog: (props: { initialSection?: string; onClose: () => void }) => {
    mockProjectStatusDialog(props)
    return (
      <div data-testid="mock-project-status-dialog" data-initial-section={props.initialSection ?? ''}>
        <button type="button" onClick={props.onClose}>close-memory</button>
      </div>
    )
  },
}))

vi.mock('../subscription/QuotaBadge', () => ({
  QuotaBadge: ({ compact }: { compact?: boolean }) => (
    <div data-testid="mock-quota-badge" data-compact={String(Boolean(compact))} />
  ),
}))

const mockTrackEvent = vi.hoisted(() => vi.fn())
vi.mock('../../lib/analytics', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/analytics')>(),
  trackEvent: mockTrackEvent,
}))

vi.mock('../../lib/toast', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}))

import { ChatPanel, mergeEarlierHistoryMessages } from '../ChatPanel'
import type { Message } from '../MessageList'
import { bookKey, useWorkspaces } from '../../stores/threads'
import { createNewSession, getRecentMessages, type ChatSession } from '../../lib/chatApi'

/** An earlier exchange in the current session. */
function withEarlierTurn() {
  vi.mocked(getRecentMessages).mockResolvedValueOnce([{
    id: 'msg-earlier', session_id: 'session-1', role: 'assistant', content: '上一轮的回复',
    tool_calls: null, created_at: '2026-10-05T10:00:00Z', metadata: null,
  }] as never)
}

import { fetchSuggestions } from '../../lib/agentApi'
import { toast } from '../../lib/toast'
import { subscriptionApi } from '../../lib/subscriptionApi'
import { notifyEditorContentSaved, setOpenEditorFlush } from '../../lib/editorSaveTracker'

describe('ChatPanel mount smoke', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mockFirstWork.get.mockReset().mockResolvedValue(inactiveFirstWork)
    // clearAllMocks keeps queued *Once values, so a lookup left over from one test cannot leak into the next.
    mockGetFile.mockReset()
    capturedUseAgentStream.options = null
    mockStreamSnapshot.items = []
    mockAgentStreamState.isStreaming = false
    mockAgentStreamState.isThinking = false
    mockAgentStreamState.thinkingContent = ''
    mockAgentStreamState.error = null
    mockAgentStreamState.errorCode = null
    mockAgentStreamState.retryable = false
    localStorage.removeItem('zenstory_suggestions_cache_project-1')
    localStorage.removeItem('zenstory_inspiration_project-1')
    localStorage.removeItem('zenstory_next_step_dismissed_project-1')
    mockQuota.value = { ai_conversations: { used: 2, limit: 10, reset_at: null } }
    mockProjectState.currentProjectId = 'project-1'
    mockProjectState.selectedItem = null
    mockProjectState.currentProject = { id: 'project-1', name: '外卖小哥看见倒计时' }
    mockDraft.draft = ''
    mockDraft.saveDraft.mockReturnValue(true)
    mockAttachments.fileIds = []
    // 进度 mock 每个用例重置，避免中途失败的用例把排队的返回值留给下一个。
    mockGetProgress.mockReset()
    mockGetProgress.mockResolvedValue([])
  })

  it.each(['project-1', null])('asks before navigation with a memory-only draft even when current project is %s', async activeProject => {
    const previousProject = mockProjectState.currentProjectId
    mockProjectState.currentProjectId = activeProject
    const originalPath = window.location.pathname
    setUnprotectedDeletedDraft('previous-project-with-memory-draft', true)
    const view = render(<BrowserRouter><Link to="/protected-draft-leave">leave-project</Link><ChatPanel /></BrowserRouter>)
    try {
      fireEvent.click(screen.getByText('leave-project'))
      expect(await screen.findByRole('dialog')).toHaveTextContent('editor:deletedFile.leaveMessage')
      expect(window.location.pathname).toBe(originalPath)
      fireEvent.click(screen.getByTestId('leave-dialog-stay'))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(window.location.pathname).toBe(originalPath)
    } finally {
      act(() => setUnprotectedDeletedDraft('previous-project-with-memory-draft', false))
      view.unmount()
      mockProjectState.currentProjectId = previousProject
    }
  })

  it.each([false, true])('opens the exact file using existing selection while streaming (mobile=%s)', async isMobile => {
    mockLayout.isMobile = isMobile
    mockAgentStreamState.isStreaming = true
    mockDraft.draft = 'Keep my chat draft'
    try {
      render(<ChatPanel />)
      await waitFor(() => expect(mockMessageList).toHaveBeenCalled())
      const props = mockMessageList.mock.calls.at(-1)?.[0] as { onOpenFile?: (id: string, fileType: string, title: string) => void }
      expect(props.onOpenFile).toBeTypeOf('function')
      const previousScrolls = mockScrollToBottom.mock.calls.length
      act(() => props.onOpenFile?.('exact-file', 'script', 'My script'))
      expect(mockProjectState.setSelectedItem).toHaveBeenCalledWith({ id: 'exact-file', type: 'script', title: 'My script' })
      expect(mockLayout.switchToEditor).toHaveBeenCalledTimes(isMobile ? 1 : 0)
      expect(mockStartStream).not.toHaveBeenCalled()
      expect(mockStop).not.toHaveBeenCalled()
      expect(mockDraft.clearDraft).not.toHaveBeenCalled()
      expect(mockDraft.draft).toBe('Keep my chat draft')
      expect(mockScrollToBottom).toHaveBeenCalledTimes(previousScrolls)
    } finally { mockLayout.isMobile = false }
  })

  it('opens a receipt file whose type the receipt does not carry by the file\'s own type', async () => {
    mockGetFile.mockResolvedValueOnce({ id: 'ep-1', title: '第1集', file_type: 'script' })
    mockAgentStreamState.isStreaming = true
    render(<ChatPanel />)
    await waitFor(() => expect(mockMessageList).toHaveBeenCalled())
    const props = mockMessageList.mock.calls.at(-1)?.[0] as { onOpenFile?: (id: string, fileType: string, title: string) => void }
    act(() => props.onOpenFile?.('ep-1', '', '第1集'))
    await waitFor(() => expect(mockProjectState.setSelectedItem).toHaveBeenCalledWith({ id: 'ep-1', type: 'script', title: '第1集' }))
    expect(mockGetFile).toHaveBeenCalledWith('ep-1')

    // The lookup fails for another reason (offline): still open it the ordinary way.
    mockGetFile.mockRejectedValueOnce(new Error('offline'))
    act(() => props.onOpenFile?.('ch-1', '', '第一章'))
    await waitFor(() => expect(mockProjectState.setSelectedItem).toHaveBeenCalledWith({ id: 'ch-1', type: 'draft', title: '第一章' }))
  })

  it('opens a renamed receipt file under its current title', async () => {
    mockGetFile.mockResolvedValueOnce({ id: 'ch-1', title: '第一章 雨夜', file_type: 'draft' })
    mockAgentStreamState.isStreaming = true
    render(<ChatPanel />)
    await waitFor(() => expect(mockMessageList).toHaveBeenCalled())
    const props = mockMessageList.mock.calls.at(-1)?.[0] as { onOpenFile?: (id: string, fileType: string, title: string) => void }
    act(() => props.onOpenFile?.('ch-1', '', '第一章'))
    await waitFor(() => expect(mockProjectState.setSelectedItem).toHaveBeenCalledWith({ id: 'ch-1', type: 'draft', title: '第一章 雨夜' }))
  })

  it.each([
    [404, 'ERR_NOT_FOUND'],
    [403, 'ERR_FORBIDDEN'],
  ])('still opens a receipt file whose lookup fails with %i so the editor shows its own load error', async (status, code) => {
    const { ApiError } = await import('../../lib/apiClient')
    mockGetFile.mockRejectedValueOnce(new ApiError(status, code))
    mockAgentStreamState.isStreaming = true
    render(<ChatPanel />)
    await waitFor(() => expect(mockMessageList).toHaveBeenCalled())
    const props = mockMessageList.mock.calls.at(-1)?.[0] as { onOpenFile?: (id: string, fileType: string, title: string) => void }
    act(() => props.onOpenFile?.('ch-gone', '', '第一章'))
    await waitFor(() => expect(mockProjectState.setSelectedItem).toHaveBeenCalledWith({ id: 'ch-gone', type: 'draft', title: '第一章' }))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('does not take the selection back when the author picks another file during the lookup', async () => {
    let resolveFile: (file: { id: string; title: string; file_type: string }) => void = () => {}
    mockGetFile.mockReturnValueOnce(new Promise((resolve) => { resolveFile = resolve }))
    mockAgentStreamState.isStreaming = true
    const { rerender } = render(<ChatPanel />)
    await waitFor(() => expect(mockMessageList).toHaveBeenCalled())
    const props = mockMessageList.mock.calls.at(-1)?.[0] as { onOpenFile?: (id: string, fileType: string, title: string) => void }
    act(() => props.onOpenFile?.('ch-1', '', '第一章'))
    expect(mockGetFile).toHaveBeenCalledWith('ch-1')
    expect(mockProjectState.setSelectedItem).not.toHaveBeenCalled()

    mockProjectState.selectedItem = { id: 'other', type: 'draft', title: '别的文件' }
    rerender(nextChatPanel())
    await act(async () => { resolveFile({ id: 'ch-1', title: '第一章', file_type: 'draft' }) })
    expect(mockProjectState.setSelectedItem).not.toHaveBeenCalled()
  })

  it('keeps the existing selection object when opening the same file', async () => {
    mockAgentStreamState.isStreaming = true
    mockProjectState.selectedItem = { id: 'already-open', type: 'draft', title: 'Unsaved title' }
    render(<ChatPanel />)
    await waitFor(() => expect(mockMessageList).toHaveBeenCalled())
    const props = mockMessageList.mock.calls.at(-1)?.[0] as { onOpenFile?: (id: string, fileType: string, title: string) => void }
    act(() => props.onOpenFile?.('already-open', 'draft', 'Older server title'))
    expect(mockProjectState.setSelectedItem).not.toHaveBeenCalled()
  })

  it('preserves directory selection instead of treating it as an editable draft', async () => {
    mockAgentStreamState.isStreaming = true
    render(<ChatPanel />)
    await waitFor(() => expect(mockMessageList).toHaveBeenCalled())
    const props = mockMessageList.mock.calls.at(-1)?.[0] as { onOpenFile?: (id: string, fileType: string, title: string) => void }
    act(() => props.onOpenFile?.('folder-1', 'folder', 'Drafts'))
    expect(mockProjectState.setSelectedItem).toHaveBeenCalledWith({ id: 'folder-1', type: 'folder', title: 'Drafts' })
  })

  it('rejects an old title callback after switching projects', async () => {
    mockAgentStreamState.isStreaming = true
    const { rerender } = render(<ChatPanel />)
    await waitFor(() => expect(mockMessageList).toHaveBeenCalled())
    const props = mockMessageList.mock.calls.at(-1)?.[0] as { onOpenFile?: (id: string, fileType: string, title: string) => void }
    mockProjectState.currentProjectId = 'project-2'
    mockProjectState.currentProject = { id: 'project-2', name: 'Another project' }
    rerender(nextChatPanel())
    act(() => props.onOpenFile?.('old-file', 'draft', 'Old project file'))
    expect(mockProjectState.setSelectedItem).not.toHaveBeenCalled()
  })

  it('does not expose file opening without a confirmed current project', async () => {
    mockProjectState.currentProject = null
    mockAgentStreamState.isStreaming = true
    render(<ChatPanel />)
    await waitFor(() => expect(mockMessageList).toHaveBeenCalled())
    expect((mockMessageList.mock.calls.at(-1)?.[0] as { onOpenFile?: unknown }).onOpenFile).toBeUndefined()
  })

  it('opens Writing Conventions when a remembered-note card asks to edit memory', async () => {
    withEarlierTurn()
    render(<ChatPanel />)
    await waitFor(() => expect(mockMessageList).toHaveBeenCalled())

    const props = mockMessageList.mock.calls.at(-1)?.[0] as { onOpenAIMemory?: () => void }
    act(() => props.onOpenAIMemory?.())

    expect(await screen.findByTestId('mock-project-status-dialog')).toHaveAttribute('data-initial-section', 'writing-agreements')
    expect(mockProjectStatusDialog.mock.calls.at(-1)?.[0]).toMatchObject({ initialSection: 'writing-agreements' })
  })

  it('opens AI Memory from the header without forcing a field section', async () => {
    render(<ChatPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'chat:panel.aiMemory' }))

    expect(await screen.findByTestId('mock-project-status-dialog')).toHaveAttribute('data-initial-section', '')
    expect(mockProjectStatusDialog.mock.calls.at(-1)?.[0]).toMatchObject({ initialSection: undefined })
  })

  it('mounts without runtime initialization errors', async () => {
    expect(() => render(<ChatPanel />)).not.toThrow()

    await waitFor(() => {
      expect(screen.getByTestId('message-list')).toBeInTheDocument()
    })

    expect(screen.getByTestId('mock-message-input')).toBeInTheDocument()
  })

  it('hydrates historical tool cards and status cards into message list', async () => {
    vi.mocked(getRecentMessages).mockResolvedValueOnce([
      {
        id: 'msg-1',
        session_id: 'session-1',
        role: 'assistant',
        content: '仅正文保留',
        tool_calls: '[{"id":"tool-1","name":"query_files","arguments":"{}","status":"success","result":{"items":[]}}]',
        created_at: '2026-03-01T12:00:00Z',
        metadata: '{"status_cards":[{"type":"workflow_stopped","reason":"clarification_needed","question":"请确认主角姓名"}]}',
      },
    ] as never)

    render(<ChatPanel />)

    await waitFor(() => {
      expect(mockMessageList).toHaveBeenCalled()
    })

    const calls = mockMessageList.mock.calls;
    const lastProps = calls[calls.length - 1]?.[0] as {
      messages?: Array<{
        toolCalls?: unknown[];
        toolResults?: unknown[];
        statusCards?: unknown[];
        content: string;
      }>;
    };
    expect(lastProps.messages?.[0]?.content).toBe('仅正文保留')
    expect(lastProps.messages?.[0]?.toolCalls).toEqual([])
    expect(lastProps.messages?.[0]?.toolResults).toHaveLength(1)
    expect(lastProps.messages?.[0]?.statusCards).toHaveLength(1)
  })

  it('hydrates ordered metadata using final tool results rather than grouping categories', async () => {
    vi.mocked(getRecentMessages).mockResolvedValueOnce([{
      id: 'ordered-backend', session_id: 'session-1', role: 'assistant', content: 'BeforeAfter',
      tool_calls: JSON.stringify([{ id: 'tool-1', name: 'query_files', arguments: {}, status: 'success', result: { items: [] } }]),
      metadata: JSON.stringify({ display_events: [
        { type: 'content', content: 'Before' }, { type: 'tool_call', tool_call_index: 0 },
        { type: 'content', content: 'After' }, { type: 'agent_selected', data: { agent_type: 'writer', agent_name: 'Writer' } },
      ] }), created_at: '2026-10-05T10:00:00Z',
    }] as never)
    render(<ChatPanel />)
    await waitFor(() => {
      const props = mockMessageList.mock.calls.at(-1)?.[0] as { messages?: Array<{ displayItems?: Array<{ type: string; toolCalls?: Array<{ status: string }> }> }> }
      expect(props.messages?.[0]?.displayItems?.map(item => item.type)).toEqual(['content', 'tool_calls', 'content', 'agent_selected'])
      expect(props.messages?.[0]?.displayItems?.[1].toolCalls?.[0].status).toBe('success')
    })
  })

  it('preserves the synchronous stream buffer on completion including handoff events', async () => {
    const timestamp = new Date()
    mockStreamSnapshot.items = [
      { type: 'content', id: 'before', content: 'Before', timestamp },
      { type: 'thinking_status', id: 'handoff', content: 'Handing off', timestamp },
      { type: 'content', id: 'after', content: 'After', timestamp },
    ]
    render(<ChatPanel />)
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
    await act(async () => {
      const options = capturedUseAgentStream.options as { onComplete: (segments: unknown[]) => Promise<void> }
      await options.onComplete([{ type: 'content', id: 'before', content: 'Before' }, { type: 'content', id: 'after', content: 'After' }])
    })
    await waitFor(() => {
      const props = mockMessageList.mock.calls.at(-1)?.[0] as { messages?: Array<{ displayItems?: unknown[] }> }
      expect(props.messages?.at(-1)?.displayItems).toEqual(mockStreamSnapshot.items)
    })
    await waitFor(() => expect(vi.mocked(getRecentMessages).mock.calls.length).toBeGreaterThanOrEqual(2))
    expect(vi.mocked(getRecentMessages).mock.calls.at(-1)).toEqual(['project-1', 50, { sessionId: undefined, messageId: undefined }])
  })

  it('a finished reply drops 正在组装上下文 / 正在思考 but keeps the handoff line and text', async () => {
    const timestamp = new Date()
    mockStreamSnapshot.items = [
      { type: 'thinking_status', id: 'ctx', content: '正在组装上下文...', transient: true, timestamp },
      { type: 'thinking_status', id: 'think', content: "正在思考…", transient: true, timestamp },
      { type: 'thinking_status', id: 'handoff', content: '接下来由内容创作者继续', timestamp },
      { type: 'content', id: 'reply', content: '大纲写好了', timestamp },
    ]
    render(<ChatPanel />)
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
    await act(async () => {
      await roundOptions().onComplete([{ type: 'content', id: 'reply', content: '大纲写好了' }])
    })
    await waitFor(() => {
      const props = mockMessageList.mock.calls.at(-1)?.[0] as { messages?: Array<{ displayItems?: Array<{ id: string }> }> }
      expect(props.messages?.at(-1)?.displayItems?.map((item) => item.id)).toEqual(['handoff', 'reply'])
    })
  })

  it('a confirmed refund puts the cached count back to the pre-round value at once, then refetches', async () => {
    const quotaKey = ['subscription-quota', 'test-user']
    const cachedUsed = () =>
      testQueryClient.getQueryData<{ ai_conversations: { used: number } }>(quotaKey)?.ai_conversations.used
    mockQuota.value = { ai_conversations: { used: 1, limit: 10, reset_at: null } }
    render(<ChatPanel />)
    await waitFor(() => expect(cachedUsed()).toBe(1))
    await waitFor(() => expect(lastMessageInputProps()?.onSend).toBeTypeOf('function'))
    await act(async () => { await lastMessageInputProps().onSend('写第一章', []) })

    // 服务端开轮时预扣：这一轮进行中徽标是 2/10。
    mockQuota.value = { ai_conversations: { used: 2, limit: 10, reset_at: null } }
    act(() => (capturedUseAgentStream.options as { onSessionStarted: (id: string) => void }).onSessionStarted('session-1'))
    await waitFor(() => expect(cachedUsed()).toBe(2))

    // 退还后的重拉要几百毫秒到几秒才回来；这段时间里说明已写「不计入」，徽标不能还停在 2/10。
    const pending: Array<(value: unknown) => void> = []
    vi.mocked(subscriptionApi.getQuota).mockImplementation(
      () => new Promise((resolve) => { pending.push(resolve) }) as never,
    )
    try {
      const callsBefore = vi.mocked(subscriptionApi.getQuota).mock.calls.length
      act(() => roundOptions().onQuotaRefunded('stopped'))
      expect(cachedUsed()).toBe(1)
      // 同一轮重复的退还帧不会再减一次。
      act(() => roundOptions().onQuotaRefunded('stopped'))
      expect(cachedUsed()).toBe(1)
      // 仍然去拉真值（别的设备同时用了额度时由它纠正）。
      await waitFor(() => expect(vi.mocked(subscriptionApi.getQuota).mock.calls.length).toBeGreaterThan(callsBefore))
      await act(async () => {
        pending.forEach((resolve) => resolve({ ai_conversations: { used: 1, limit: 10, reset_at: null } }))
      })
      await waitFor(() => expect(cachedUsed()).toBe(1))
    } finally {
      vi.mocked(subscriptionApi.getQuota).mockImplementation(async () => mockQuota.value as never)
    }
  })

  it('assigns backendMessageId for status-only completions using done metadata', async () => {
    vi.mocked(getRecentMessages)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'assistant-other',
          session_id: 'session-1',
          role: 'assistant',
          content: '旧服务可能仍返回附近消息',
          tool_calls: null,
          created_at: '2026-03-01T12:00:04Z',
          metadata: null,
        },
        {
          id: 'assistant-backend-1',
          session_id: 'session-1',
          role: 'assistant',
          content: '',
          tool_calls: null,
          created_at: '2026-03-01T12:00:05Z',
          metadata: '{"status_cards":[{"type":"workflow_stopped","reason":"clarification_needed","question":"请确认设定"}]}',
        },
      ] as never)

    render(<ChatPanel />)

    await waitFor(() => {
      expect(capturedUseAgentStream.options).not.toBeNull()
    })

    const options = capturedUseAgentStream.options as {
      onWorkflowStopped?: (data: Record<string, unknown>) => void;
      onComplete?: (segments: unknown[], meta?: Record<string, unknown>) => void;
    }

    act(() => {
      options.onWorkflowStopped?.({
        reason: 'clarification_needed',
        question: '请确认设定',
      })
    })

    await act(async () => {
      options.onComplete?.([], {
        assistantMessageId: 'assistant-backend-1',
        sessionId: 'session-1',
      })
    })

    await waitFor(() => {
      expect(vi.mocked(getRecentMessages)).toHaveBeenLastCalledWith(
        'project-1',
        50,
        { sessionId: 'session-1', messageId: 'assistant-backend-1' },
      )
      const calls = mockMessageList.mock.calls
      const lastProps = calls[calls.length - 1]?.[0] as {
        messages?: Array<{ backendMessageId?: string; statusCards?: unknown[] }>
      }
      expect(lastProps.messages?.[0]?.backendMessageId).toBe('assistant-backend-1')
      expect(lastProps.messages?.[0]?.statusCards).toHaveLength(1)
    })
  })

  it('skips post-turn getRecentMessages hydration when SSE done already provides assistantMessageId and createdAt', async () => {
    render(<ChatPanel />)

    await waitFor(() => {
      expect(vi.mocked(getRecentMessages)).toHaveBeenCalledTimes(1)
      expect(capturedUseAgentStream.options).not.toBeNull()
    })

    const options = capturedUseAgentStream.options as {
      onComplete?: (
        segments: Array<{ id: string; type: 'content'; content: string }>,
        meta?: { assistantMessageId?: string; createdAt?: string; sessionId?: string },
      ) => void
    }

    await act(async () => {
      options.onComplete?.(
        [{ id: 'seg-1', type: 'content', content: '直接完成的回复' }],
        {
          assistantMessageId: 'assistant-direct-1',
          createdAt: '2026-12-06T03:05:00Z',
          sessionId: 'session-1',
        },
      )
    })

    await waitFor(() => {
      const calls = mockMessageList.mock.calls
      const lastProps = calls[calls.length - 1]?.[0] as {
        messages?: Array<{ backendMessageId?: string; timestamp?: Date; content?: string }>
      }
      const msg = lastProps.messages?.find((m) => m.backendMessageId === 'assistant-direct-1')
      expect(msg).toBeDefined()
      expect(msg?.timestamp?.toISOString()).toBe('2026-12-06T03:05:00.000Z')
    })

    // Only the initial mount history load happened — no redundant post-turn hydration call.
    expect(vi.mocked(getRecentMessages)).toHaveBeenCalledTimes(1)
  })

  it('names the file getting its text in the waiting line, through a refused step and the correction rerun', async () => {
    mockAgentStreamState.isStreaming = true
    render(<ChatPanel />)
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
    const options = capturedUseAgentStream.options as {
      onStart?: () => void;
      onToolResult?: (toolName: string, status: string, result?: Record<string, unknown>, error?: string) => void;
      onFileContent?: (fileId: string, chunk: string) => void;
      onFileContentEnd?: (fileId: string) => void;
    }
    act(() => {
      options.onStart?.()
      options.onToolResult?.('create_file', 'success', { data: { id: 'ch-1', title: '第一章', file_type: 'draft', content: '', awaiting_body: true } })
      options.onToolResult?.('edit_file', 'error', { status: 'error', error_type: 'file_body_pending' }, 'internal')
      options.onFileContentEnd?.('ch-1')
    })
    await waitFor(() => expect(screen.getByTestId('stream-activity-line')).toHaveTextContent('chat:activity.preparingBody'), { timeout: 2500 })

    act(() => {
      options.onFileContent?.('ch-1', '林舟推开门。')
    })
    await waitFor(() => expect(screen.getByTestId('stream-activity-line')).toHaveTextContent('chat:activity.writingBodyWords'), { timeout: 2500 })
    expect(streamCallbacks.onFileContentEnd).toHaveBeenCalledWith('ch-1')
  })

  it('keeps the time-limit reason on a live pause card and its saved status card', async () => {
    render(<ChatPanel />)
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())

    const options = capturedUseAgentStream.options as {
      onIterationExhausted?: (...args: unknown[]) => void;
      onComplete?: (segments: unknown[], meta?: Record<string, unknown>) => void;
    }
    act(() => {
      options.onIterationExhausted?.('tool_call', 30, 120, 'internal reason', 'writer', 'wall_clock')
    })
    expect(streamCallbacks.onIterationExhausted).toHaveBeenCalledWith('tool_call', 30, 120, 'internal reason', 'writer', 'wall_clock')

    await act(async () => {
      options.onComplete?.([], { assistantMessageId: 'assistant-time', sessionId: 'session-1' })
    })
    await waitFor(() => {
      const calls = mockMessageList.mock.calls
      const lastProps = calls[calls.length - 1]?.[0] as { messages?: Array<{ statusCards?: Array<{ limit?: string }> }> }
      expect(lastProps.messages?.[0]?.statusCards?.[0]?.limit).toBe('wall_clock')
    })
  })

  it('forwards mutation and partial completion metadata to snapshot finalization', async () => {
    render(<ChatPanel />)
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())

    const options = capturedUseAgentStream.options as {
      onComplete?: (segments: unknown[], meta?: Record<string, unknown>) => void;
    }
    await act(async () => {
      options.onComplete?.([], {
        confirmedFileMutation: false,
        partial: true,
      })
    })

    expect(streamCallbacks.onComplete).toHaveBeenCalledWith([], {
      confirmedFileMutation: false,
      partial: true,
    })
  })

  it('offers the same upgrade path when the daily cost backstop trips, without revealing a second quota', async () => {
    const originalLocation = window.location
    const assignMock = vi.fn()
    Object.defineProperty(window, 'location', {
      value: { ...originalLocation, assign: assignMock },
      writable: true,
      configurable: true,
    })

    try {
      mockAgentStreamState.errorCode = 'ERR_QUOTA_AI_DAILY_COST_EXCEEDED'
      mockAgentStreamState.error = '今日 AI 额度已用完'
      // The cached count still shows room (2/10) and the framework is ready for chapter 1.
      mockGetProgress.mockResolvedValue([
        { project_id: 'project-1', written_units: 0, word_count: 0, framework_ready: true },
      ])
      render(<ChatPanel />)
      // 成本兜底和每日条数用同一个标题与说明；错误码文案本身不再重复显示。
      const card = await screen.findByRole('alert')
      await waitFor(() => expect(card).toHaveTextContent('今天的免费 AI 消息用完了'))
      expect(card).toHaveTextContent(/北京时间明天 00:00 恢复/)
      // No count it cannot back up (the badge says 2/10), and no second limit.
      expect(card).not.toHaveTextContent(/\d+ 条/)
      expect(screen.queryByText('今日 AI 额度已用完')).not.toBeInTheDocument()
      // Treated like the used-up day: no chapter-1 offer, and Send explains instead of sending.
      await waitFor(() => expect(mockGetProgress).toHaveBeenCalled())
      await act(async () => {})
      expect(screen.queryByTestId('next-step-card')).not.toBeInTheDocument()
      expect(lastMessageInputProps().onBlockedSend).toBeTypeOf('function')
      expect(lastMessageInputProps().placeholder).toBe('可先记下灵感，留在这里稍后发送…')
      await act(async () => { await lastMessageInputProps().onSend('按大纲写第一章正文', []) })
      expect(mockStartStream).not.toHaveBeenCalled()
      expect(mockDraft.saveDraft).toHaveBeenCalledWith('按大纲写第一章正文')

      within(card).getByRole('button', { name: '升级专业版' }).click()
      expect(assignMock).toHaveBeenCalledWith('/dashboard/billing?source=chat_quota_blocked')
    } finally {
      mockGetProgress.mockResolvedValue([])
      Object.defineProperty(window, 'location', {
        value: originalLocation,
        writable: true,
        configurable: true,
      })
    }
  })

  it('does not tell the author to reply 继续 when a round times out on the last AI message of the day', async () => {
    mockQuota.value = { ai_conversations: { used: 3, limit: 3, reset_at: null } }
    mockAgentStreamState.errorCode = 'ERR_AGENT_RUN_TIMEOUT'
    mockAgentStreamState.error = '这一轮写得太久，先停下了。回复「继续」就能接着写。'
    mockAgentStreamState.retryable = true
    withEarlierTurn()
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageInputProps().onBlockedSend).toBeTypeOf('function'))
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('chat:panel.streamErrorTitle')
    expect(alert).toHaveTextContent('chat:panel.streamErrorQuotaPaused')
    expect(alert).not.toHaveTextContent('继续')
    expect(within(alert).queryByRole('button')).not.toBeInTheDocument()
    // Pause cards in the list stop offering 继续完成 too.
    expect(mockMessageList.mock.calls.at(-1)?.[0]).toMatchObject({ nextStepsBlocked: true })
  })

  it('keeps the 继续 hint on a timed-out round while today still has AI messages', async () => {
    mockAgentStreamState.errorCode = 'ERR_AGENT_RUN_TIMEOUT'
    mockAgentStreamState.error = '这一轮写得太久，先停下了。回复「继续」就能接着写。'
    withEarlierTurn()
    render(<ChatPanel />)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('回复「继续」就能接着写')
    expect(screen.queryByTestId('chat-quota-card')).not.toBeInTheDocument()
    expect(mockMessageList.mock.calls.at(-1)?.[0]).toMatchObject({ nextStepsBlocked: false })
  })

  it('clears the quota error at Beijing midnight so yesterday\'s card does not come back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      // 23:59:58 Beijing time.
      vi.setSystemTime(new Date('2026-10-09T15:59:58Z'))
      mockAgentStreamState.errorCode = 'ERR_QUOTA_AI_DAILY_COST_EXCEEDED'
      mockAgentStreamState.error = 'cost backstop'
      render(<ChatPanel />)
      expect(await screen.findByRole('alert')).toHaveTextContent('今天的免费 AI 消息用完了')
      expect(mockClearError).not.toHaveBeenCalled()
      await act(async () => {
        vi.advanceTimersByTime(3000)
      })
      expect(mockClearError).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a send held back by the used-up day, and a send the server refused for it', async () => {
    mockQuota.value = { ai_conversations: { used: 3, limit: 3, reset_at: null } }
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageInputProps().onBlockedSend).toBeTypeOf('function'))
    expect(mockReportActivationEvent).not.toHaveBeenCalled()

    await act(async () => { await lastMessageInputProps().onSend('按大纲写第一章正文', []) })
    expect(mockStartStream).not.toHaveBeenCalled()
    expect(mockReportActivationEvent).toHaveBeenLastCalledWith('test-user', {
      event_name: 'ai_send_blocked_quota',
      surface: 'chat',
      project_id: 'project-1',
      server_refused: false,
      is_mobile: false,
    })

    const options = capturedUseAgentStream.options as { onError: (message: string, code?: string, retryable?: boolean) => void }
    act(() => { options.onError('quota exceeded', 'ERR_QUOTA_AI_CONVERSATIONS_EXCEEDED', false) })
    expect(mockReportActivationEvent).toHaveBeenLastCalledWith('test-user', expect.objectContaining({
      event_name: 'ai_send_blocked_quota',
      server_refused: true,
    }))
  })

  it('opens quota upgrade modal when quota error code is returned', async () => {
    mockAgentStreamState.errorCode = 'ERR_QUOTA_AI_CONVERSATIONS_EXCEEDED'
    mockAgentStreamState.error = 'quota exceeded'

    render(<ChatPanel />)

    await waitFor(() => {
      expect(screen.getAllByText('今天的免费 AI 消息用完了').length).toBeGreaterThan(0)
    })
    // 同一件事不在一张卡片里说三遍：额度错误不再渲染原始 {error}。
    expect(screen.queryByText('quota exceeded')).not.toBeInTheDocument()
  })

  it('tells the author a round was not charged only after the backend confirms the refund', async () => {
    vi.mocked(getRecentMessages).mockResolvedValueOnce([{
      id: 'user-1', session_id: 'session-1', role: 'user', content: '写第五章',
      created_at: '2026-10-05T10:00:00Z',
    }] as never)
    render(<ChatPanel />)
    await waitFor(() => expect(screen.getByTestId('mock-message-list')).toBeInTheDocument())
    expect(screen.queryByTestId('chat-quota-refund-note')).not.toBeInTheDocument()

    const options = () => capturedUseAgentStream.options as {
      onQuotaRefunded: (kind: 'no_progress' | 'no_change' | 'error') => void
      onStart: () => void
    }
    act(() => options().onQuotaRefunded('no_progress'))
    expect(await screen.findByText('这一轮没有改动文件，不计入今日 AI 消息。')).toBeInTheDocument()

    act(() => options().onQuotaRefunded('no_change'))
    expect(await screen.findByText('这一轮没有改动文件，不计入今日 AI 消息。')).toBeInTheDocument()

    act(() => options().onQuotaRefunded('error'))
    expect(await screen.findByText('这次出错不计入今日 AI 消息。')).toBeInTheDocument()

    // 下一轮开始就清掉，不把上一轮的说明带过去。
    act(() => options().onStart())
    await waitFor(() => expect(screen.queryByTestId('chat-quota-refund-note')).not.toBeInTheDocument())
  })

  it('consumes pendingAgentUiAction for natural_polish with structured ui_action and does not leak it to the next message', async () => {
    mockProjectState.consumeAgentUiAction.mockImplementation((id: number) => {
      if (mockProjectState.pendingAgentUiAction?.id === id) {
        mockProjectState.pendingAgentUiAction = null
      }
    })
    try {
      const { rerender } = render(<ChatPanel />)
      await waitFor(() => expect(screen.getByTestId('mock-message-input')).toBeInTheDocument())
      await waitFor(() => expect(lastMessageInputProps()?.onSend).toBeTypeOf('function'))

      mockProjectState.pendingAgentUiAction = {
        id: 7,
        projectId: 'project-1',
        action: 'natural_polish',
        fileId: 'file-ch1',
        fileType: 'draft',
        fileTitle: '第一章',
        selectedText: '他心头一紧。',
      }
      rerender(nextChatPanel())

      await waitFor(() => expect(mockStartStream).toHaveBeenCalledTimes(1))
      expect(mockProjectState.consumeAgentUiAction).toHaveBeenCalledWith(7)
      expect(mockStartStream).toHaveBeenLastCalledWith(expect.objectContaining({
        ui_action: 'natural_polish',
        selected_text: '他心头一紧。',
        metadata: expect.objectContaining({
          current_file_id: 'file-ch1',
          current_file_type: 'draft',
          current_file_title: '第一章',
          entry: 'editor_natural_polish',
        }),
      }))

      // Wait for startRound's same-tick double-click lock to release, then send a normal follow-up message: ui_action must NOT leak.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      rerender(nextChatPanel())
      await act(async () => { await lastMessageInputProps().onSend('第二段再收紧一点') })
      await waitFor(() => expect(mockStartStream).toHaveBeenCalledTimes(2))
      const secondCall = mockStartStream.mock.calls[1][0] as { ui_action?: string; message: string }
      expect(secondCall.message).toBe('第二段再收紧一点')
      expect(secondCall.ui_action).toBeUndefined()
    } finally {
      mockProjectState.pendingAgentUiAction = null
      mockProjectState.consumeAgentUiAction.mockReset()
    }
  })

  type RoundOptions = {
    onQuotaRefunded: (kind: 'no_progress' | 'error' | 'stopped', removedFiles?: Array<{ id: string; title: string }>) => void
    onComplete: (segments: unknown[], meta?: Record<string, unknown>) => Promise<void>
  }
  const roundOptions = () => capturedUseAgentStream.options as unknown as RoundOptions
  const userBubbles = () =>
    ((mockMessageList.mock.calls.at(-1)?.[0] as { messages?: Array<{ role: string; content: string }> })?.messages ?? [])
      .filter((message) => message.role === 'user')

  it('after a stop that wrote nothing, resends the same round with its skills and attachments', async () => {
    mockAttachments.fileIds = ['file-outline']
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageInputProps()?.onSend).toBeTypeOf('function'))

    await act(async () => { await lastMessageInputProps().onSend('写第五章', ['skill-suspense']) })
    act(() => roundOptions().onQuotaRefunded('stopped'))
    expect(await screen.findByText(/已停止，AI 还没开始生成，不计入今日 AI 消息/)).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('chat-resend-after-stop'))
    await waitFor(() => expect(mockStartStream).toHaveBeenCalledTimes(2))
    const [original, resent] = mockStartStream.mock.calls.map((call) => call[0]) as Array<{
      message: string
      selected_skill_ids?: string[]
      metadata: Record<string, unknown>
    }>
    expect(resent.message).toBe('写第五章')
    expect(resent.selected_skill_ids).toEqual(['skill-suspense'])
    expect(resent.metadata.attached_file_ids).toEqual(['file-outline'])
    expect(resent.metadata).toEqual({ ...original.metadata, resent_after_stop: true })
    await waitFor(() => expect(userBubbles().map((m) => m.content)).toEqual(['写第五章', '写第五章']))
  })

  it('starts one round, with one bubble, when 重新发送 is pressed twice in the same tick', async () => {
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageInputProps()?.onSend).toBeTypeOf('function'))
    await act(async () => { await lastMessageInputProps().onSend('写第五章', []) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    act(() => roundOptions().onQuotaRefunded('stopped'))
    const resend = await screen.findByTestId('chat-resend-after-stop')

    act(() => {
      resend.click()
      resend.click()
    })

    expect(mockStartStream).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(userBubbles()).toHaveLength(2))
  })

  it('quietly cleans up blank files after a refunded stop and refreshes the file tree', async () => {
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageInputProps()?.onSend).toBeTypeOf('function'))
    await act(async () => { await lastMessageInputProps().onSend('写第一章', []) })

    act(() => roundOptions().onQuotaRefunded('stopped', [{ id: 'ch-1', title: '第1章 最后一页' }]))

    const note = await screen.findByTestId('chat-quota-refund-note')
    expect(note).toHaveTextContent('已停止，AI 还没开始生成，不计入今日 AI 消息。')
    expect(note).not.toHaveTextContent('第1章 最后一页')
    expect(mockProjectState.triggerFileTreeRefresh).toHaveBeenCalled()
  })

  it('asks for no suggestions after a stop that wrote nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(<ChatPanel />)
      await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
      await act(async () => {
        vi.advanceTimersByTime(20000)
      })
      const suggestionRequests = vi.mocked(fetchSuggestions).mock.calls.length
      mockStreamSnapshot.items = [
        { type: 'workflow_stopped', id: 'stop', reason: 'user_stopped', timestamp: new Date() },
      ]
      await act(async () => {
        await roundOptions().onComplete([], {
          stoppedByAuthor: true,
          producedOutput: false,
          assistantMessageId: 'assistant-stopped',
        })
      })
      await act(async () => {
        vi.advanceTimersByTime(20000)
      })
      expect(vi.mocked(fetchSuggestions).mock.calls.length).toBe(suggestionRequests)
    } finally {
      vi.useRealTimers()
    }
  })

  it('binds a stopped round only by its own id and never guesses an older message', async () => {
    vi.mocked(getRecentMessages).mockResolvedValue([
      // An older stopped round that is still "unassigned" in the panel.
      { id: 'older-stopped', session_id: 's', role: 'assistant', content: '', created_at: '2026-10-09T05:29:41Z' },
    ] as never)
    render(<ChatPanel />)
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
    const historyLoads = vi.mocked(getRecentMessages).mock.calls.length
    mockStreamSnapshot.items = [{ type: 'content', id: 'c', content: '第一段', timestamp: new Date() }]

    // The stop fell back to dropping the connection: no id arrived.
    await act(async () => {
      await roundOptions().onComplete([{ type: 'content', id: 'c', content: '第一段' }], { partial: true })
    })

    const last = (mockMessageList.mock.calls.at(-1)?.[0] as {
      messages: Array<{ backendMessageId?: string; feedbackUnavailable?: boolean }>
    }).messages.at(-1)
    expect(last?.backendMessageId).toBeUndefined()
    // No "消息还在保存" forever: feedback is simply not offered for this bubble.
    expect(last?.feedbackUnavailable).toBe(true)
    expect(vi.mocked(getRecentMessages).mock.calls.length).toBe(historyLoads)
    vi.mocked(getRecentMessages).mockResolvedValue([] as never)
  })

  it('leaves no empty 「正在组装上下文…」 bubble when the first round fails', async () => {
    render(<ChatPanel />)
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
    await act(async () => { await lastMessageInputProps().onSend('写一个短篇', []) })
    mockStreamSnapshot.items = [{ type: 'thinking_status', id: 't', content: '正在组装上下文...', timestamp: new Date() }]

    await act(async () => {
      await roundOptions().onComplete([], { partial: true })
    })

    const messages = (mockMessageList.mock.calls.at(-1)?.[0] as { messages: Array<{ role: string }> }).messages
    expect(messages.map((m) => m.role)).toEqual(['user'])
  })

  it('shows how a stopped round ended after the history is reloaded', async () => {
    vi.mocked(getRecentMessages).mockResolvedValueOnce([
      { id: 'u', session_id: 's', role: 'user', content: '写第一章', created_at: '2026-10-09T05:29:00Z' },
      {
        id: 'a', session_id: 's', role: 'assistant', content: '', created_at: '2026-10-09T05:29:41Z',
        metadata: JSON.stringify({
          stop_reason: 'user_stopped',
          stop_outcome: { reason: 'user_stopped', charged: false, saved_output: false, removed_files: ['第1章'] },
        }),
      },
    ] as never)
    render(<ChatPanel />)

    await waitFor(() => {
      const props = mockMessageList.mock.calls.at(-1)?.[0] as {
        messages?: Array<{ stopOutcome?: unknown }>
        showDailyCount?: boolean
      }
      expect(props.messages?.[1]?.stopOutcome).toEqual({
        reason: 'user_stopped', charged: false, savedOutput: false, removedFiles: ['第1章'], writtenFiles: [],
      })
      expect(props.showDailyCount).toBe(false)
    })
  })

  it('does not mention today\'s count on round-end notes while the quota is still loading', async () => {
    vi.mocked(subscriptionApi.getQuota).mockReturnValueOnce(new Promise(() => {}))
    vi.mocked(getRecentMessages).mockResolvedValueOnce([
      { id: 'u', session_id: 's', role: 'user', content: '写第一章', created_at: '2026-10-09T05:29:00Z' },
    ] as never)
    render(<ChatPanel />)
    await waitFor(() => expect(screen.getByTestId('mock-message-list')).toBeInTheDocument())
    const props = mockMessageList.mock.calls.at(-1)?.[0] as { showDailyCount?: boolean }
    expect(props.showDailyCount).toBe(false)
  })

  it('offers to resend a message that never got a reply, reusing it instead of adding another', async () => {
    vi.mocked(getRecentMessages).mockResolvedValueOnce([
      { id: 'u', session_id: 's', role: 'user', content: '写一个短篇', created_at: '2026-10-09T04:52:00Z' },
    ] as never)
    render(<ChatPanel />)

    expect(await screen.findByTestId('chat-unanswered-note')).toHaveTextContent('这条消息没有收到回复。')
    fireEvent.click(screen.getByTestId('chat-retry-unanswered'))

    await waitFor(() => expect(mockStartStream).toHaveBeenCalledTimes(1))
    const request = mockStartStream.mock.calls[0][0] as { message: string; metadata: Record<string, unknown> }
    expect(request.message).toBe('写一个短篇')
    expect(request.metadata.retry_unanswered).toBe(true)
    expect(request.metadata).not.toHaveProperty('generation_mode')
    // Still the work's first message: the retry keeps the server's first-message hint.
    expect(request.metadata.entry).toBe('first_message')
    expect(userBubbles()).toHaveLength(1)
  })

  it('resends an unanswered message after an earlier reply without the first-message hint', async () => {
    vi.mocked(getRecentMessages).mockResolvedValueOnce([
      { id: 'a', session_id: 's', role: 'assistant', content: '上一轮的回复', created_at: '2026-10-09T04:50:00Z' },
      { id: 'u', session_id: 's', role: 'user', content: '接着写', created_at: '2026-10-09T04:52:00Z' },
    ] as never)
    render(<ChatPanel />)

    fireEvent.click(await screen.findByTestId('chat-retry-unanswered'))

    await waitFor(() => expect(mockStartStream).toHaveBeenCalledTimes(1))
    const request = mockStartStream.mock.calls[0][0] as { metadata: Record<string, unknown> }
    expect(request.metadata.retry_unanswered).toBe(true)
    expect(request.metadata).not.toHaveProperty('entry')
  })

  it.each(['no_progress', 'error'] as const)('offers no resend for a %s refund', async (kind) => {
    vi.mocked(getRecentMessages).mockResolvedValueOnce([{
      id: 'user-1', session_id: 'session-1', role: 'user', content: '写第五章',
      created_at: '2026-10-05T10:00:00Z',
    }] as never)
    render(<ChatPanel />)
    await waitFor(() => expect(screen.getByTestId('mock-message-list')).toBeInTheDocument())
    const options = () => capturedUseAgentStream.options as {
      onQuotaRefunded: (kind: 'no_progress' | 'error' | 'stopped') => void
    }
    act(() => options().onQuotaRefunded(kind))
    expect(await screen.findByTestId('chat-quota-refund-note')).toBeInTheDocument()
    expect(screen.queryByTestId('chat-resend-after-stop')).not.toBeInTheDocument()
  })

  it('leaves chapter creation to the author when the framework is ready', async () => {
    mockGetProgress.mockResolvedValue([{ project_id: 'project-1', framework_ready: true }])
    render(<ChatPanel />)
    await waitFor(() => expect(mockGetProgress).toHaveBeenCalledWith('project-1'))
    expect(screen.queryByTestId('next-step-card')).not.toBeInTheDocument()
    expect(mockStartStream).not.toHaveBeenCalled()
    await act(async () => { await lastMessageInputProps().onSend('按大纲写第一章正文', []) })
    expect(mockStartStream).toHaveBeenCalledTimes(1)
    expect(mockStartStream.mock.calls[0][0].metadata.entry).not.toBe('next_step')
  })

  it('continues a partial round in its session without repeating the initial request or changing focus', async () => {
    // One completed character sheet makes framework_ready true even if the
    // interrupted round left its second character file empty.
    mockGetProgress.mockResolvedValue([
      { project_id: 'project-1', written_units: 0, word_count: 0, framework_ready: true },
    ])
    render(<ChatPanel />)
    await screen.findByTestId('mock-message-input')
    await act(async () => { await lastMessageInputProps().onSend('补齐两个角色小传', []) })
    const toolCalls = [
      { id: 'created-1', name: 'create_file', status: 'success', result: { status: 'success', data: { id: 'filled', title: '林舟', file_type: 'character', content: '林舟的角色小传。' } } },
      { id: 'created-2', name: 'create_file', status: 'success', result: { status: 'success', data: { id: 'empty', title: '周念', file_type: 'character', content: '' } } },
    ]
    mockAgentStreamState.error = '生成回复时发生错误，请重试\n未确认保存《周念》'
    mockAgentStreamState.errorCode = 'ERR_AGENT_RUN_FAILED'
    mockAgentStreamState.retryable = true
    await act(async () => {
      streamOptions().onSessionStarted('partial-session')
      await streamOptions().onComplete([{ id: 'files', type: 'tool_calls', toolCalls }], {
        partial: true, sessionId: 'partial-session', interruptedRunId: 'partial-run',
      })
    })

    expect(screen.getByRole('alert')).toHaveTextContent('chat:panel.continueAvailable')
    expect(screen.getByRole('alert')).toHaveTextContent('未确认保存《周念》')
    expect(screen.getByRole('alert')).not.toHaveTextContent('请重试')
    expect(screen.queryByRole('button', { name: 'common:retry' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('next-step-card')).not.toBeInTheDocument()
    expect(lastMessageInputProps().sendDisabled).toBe(false)
    const props = mockMessageList.mock.calls.at(-1)?.[0] as {
      messages: Array<{ toolResults?: unknown[] }>
      onOpenFile: (id: string, type: string, title: string) => void
    }
    expect(props.messages.at(-1)?.toolResults).toHaveLength(2)
    act(() => props.onOpenFile('empty', 'character', '周念'))
    expect(mockProjectState.setSelectedItem).toHaveBeenCalledWith({ id: 'empty', type: 'character', title: '周念' })

    // The real stream hook clears its error when a new round starts.
    mockStartStream.mockImplementationOnce(() => {
      mockAgentStreamState.error = null
      mockAgentStreamState.retryable = false
    })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    fireEvent.click(screen.getByRole('button', { name: 'chat:workflow.actionContinue' }))
    expect(mockStartStream).toHaveBeenCalledTimes(2)
    const continuation = mockStartStream.mock.calls[1][0]
    expect(continuation.session_id).toBe('partial-session')
    expect(continuation.message).toBe('chat:workflow.actionPrompt.continue')
    expect(continuation.metadata.resume_from).toBe('partial-run')
    expect(continuation.metadata.retry_unanswered).toBeUndefined()
    expect(continuation.metadata.allow_project_memory_write).toBeUndefined()
    expect(continuation.ui_action).toBeUndefined()
    expect(lastMessageListProps().messages?.filter(message => message.content === '补齐两个角色小传')).toHaveLength(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('resumes a saved interruption in place from the loaded reply ID', async () => {
    vi.mocked(getRecentMessages).mockResolvedValueOnce([{
      id: 'saved-reply', session_id: 'session-1', role: 'assistant', content: '已读完两份资料',
      tool_calls: null, created_at: '2026-10-05T10:00:00Z',
      metadata: JSON.stringify({ stop_outcome: { reason: 'error', charged: true, saved_output: false } }),
    }] as never)
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageListProps().messages?.at(-1)?.content).toBe('已读完两份资料'))
    const props = mockMessageList.mock.calls.at(-1)?.[0] as {
      onConversationAction: (action: 'continue', id: string) => Promise<boolean>
    }
    await act(async () => { await props.onConversationAction('continue', 'saved-reply') })
    expect(mockStartStream).toHaveBeenCalledWith(expect.objectContaining({
      session_id: 'session-1', metadata: expect.objectContaining({ resume_from: 'saved-reply' }),
    }))
  })

  it('offers one explicit resend after a refunded stop with no output', async () => {
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))
    await act(async () => { await lastMessageInputProps().onSend('按大纲写第一章正文', []) })
    act(() => roundOptions().onQuotaRefunded('stopped'))
    expect(await screen.findByTestId('chat-resend-after-stop')).toBeInTheDocument()
    expect(screen.queryByTestId('chat-retry-unanswered')).not.toBeInTheDocument()
    expect(mockStartStream).toHaveBeenCalledTimes(1)
  })

  const clarificationTurn = (id: string, created: string) => ({
    id, session_id: 'session-1', role: 'assistant', content: '第一章现在还写不了，问题出在大纲本身。',
    created_at: created,
    metadata: '{"status_cards":[{"type":"workflow_stopped","reason":"clarification_needed","question":"要我按默认设定先写第一章吗？"}]}',
  })

  it('does not offer chapter 1 while the AI is waiting for the author to answer its question (history)', async () => {
    mockGetProgress.mockResolvedValue([
      { project_id: 'project-1', written_units: 0, word_count: 0, framework_ready: true },
    ])
    vi.mocked(getRecentMessages).mockResolvedValueOnce([
      { id: 'u-1', session_id: 'session-1', role: 'user', content: '按大纲写第一章正文', created_at: '2026-10-10T03:55:17Z' },
      clarificationTurn('a-1', '2026-10-10T03:55:18Z'),
    ] as never)
    render(<ChatPanel />)

    await waitFor(() => expect(mockGetProgress).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByTestId('mock-message-list')).toBeInTheDocument())
    await act(async () => {})
    expect(screen.queryByTestId('next-step-card')).not.toBeInTheDocument()
    mockGetProgress.mockResolvedValue([])
  })

  it('waits for the history before offering chapter 1, so a pending question is known first', async () => {
    mockGetProgress.mockResolvedValue([
      { project_id: 'project-1', written_units: 0, word_count: 0, framework_ready: true },
    ])
    let resolveHistory: (value: unknown) => void = () => {}
    vi.mocked(getRecentMessages).mockImplementationOnce(() => new Promise((resolve) => { resolveHistory = resolve }) as never)
    render(<ChatPanel />)

    await waitFor(() => expect(mockGetProgress).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.queryByTestId('next-step-card')).not.toBeInTheDocument()

    await act(async () => { resolveHistory([clarificationTurn('a-1', '2026-10-10T03:55:18Z')]) })
    await act(async () => {})
    expect(screen.queryByTestId('next-step-card')).not.toBeInTheDocument()
    mockGetProgress.mockResolvedValue([])
  })

  it.each(['project-1', 'other-project', ''])('never starts a suggested task when saving a draft in %s', async project => {
    mockGetProgress.mockResolvedValue([{ project_id: 'project-1', framework_ready: true }])
    mockDraft.draft = '尚未发出的要求'
    render(<ChatPanel />)
    await screen.findByTestId('mock-message-input')
    await act(async () => { notifyEditorContentSaved(project) })
    expect(mockDraft.clearDraft).not.toHaveBeenCalled()
    expect(screen.queryByTestId('next-step-card')).not.toBeInTheDocument()
    expect(mockStartStream).not.toHaveBeenCalled()
    expect(fetchSuggestions).not.toHaveBeenCalled()
  })

  describe('after the author clicks 停止生成', () => {
    type StopOptions = {
      onStart: () => void
      onSessionStarted: (sessionId: string) => void
      onToolResult: (toolName: string, status: string, result?: Record<string, unknown>, error?: string) => void
      onSegmentUpdate: (segmentId: string, content: string) => void
      onToolCall: (toolName: string, args: Record<string, unknown>) => void
      onComplete: (segments: unknown[], meta?: Record<string, unknown>) => Promise<void>
    }
    const stopOptions = () => capturedUseAgentStream.options as StopOptions

    const runRoundThenStop = async (
      round: (options: StopOptions) => void,
      doneMeta: Record<string, unknown> = {},
    ) => {
      vi.mocked(getRecentMessages).mockResolvedValueOnce([{
        id: 'user-1', session_id: 'session-1', role: 'user', content: '写第五章',
        created_at: '2026-10-05T10:00:00Z',
      }] as never)
      mockAgentStreamState.isStreaming = true
      render(<ChatPanel />)
      await waitFor(() => expect(screen.getByTestId('mock-message-list')).toBeInTheDocument())
      await waitFor(() => expect(testQueryClient.getQueryData(['subscription-quota', 'test-user'])).toBeDefined())
      act(() => {
        stopOptions().onStart()
        round(stopOptions())
      })
      fireEvent.click(screen.getByTestId('mock-stop-button'))
      // The note waits for the done that says the author stopped this round.
      expect(screen.queryByTestId('chat-user-stop-note')).not.toBeInTheDocument()
      mockAgentStreamState.isStreaming = false
      await act(async () => {
        await stopOptions().onComplete([], { stoppedByAuthor: true, ...doneMeta })
      })
      return screen.findByTestId('chat-user-stop-note')
    }

    it('says what was written is saved and that the message counts, when both are true', async () => {
      const note = await runRoundThenStop((options) => {
        options.onSessionStarted('session-stop')
        options.onToolResult('edit_file', 'success', { data: { id: 'file-1' } })
      })
      expect(note).toHaveTextContent('已停止 · 已写入的内容已保存 · 本条计入今日 AI 消息')
    })

    it('names the files the server says were written, right after the stop (as after a refresh)', async () => {
      const note = await runRoundThenStop((options) => {
        options.onSessionStarted('session-stop')
        options.onToolResult('create_file', 'success', { data: { id: 'ch-1', title: '雨夜', content: '雨还在下。' } })
      }, { producedOutput: true, writtenFiles: [{ title: '雨夜', words: 1039 }] })
      expect(note).toHaveTextContent('已停止 · 已保存《雨夜》1,039 字 · 本条计入今日 AI 消息')
      expect(screen.getAllByTestId('chat-user-stop-note')).toHaveLength(1)
    })

    it('names unwritten empty files right after the stop even when no file body was saved', async () => {
      const note = await runRoundThenStop((options) => {
        options.onSessionStarted('session-stop')
        options.onToolResult('create_file', 'success', { data: { id: 'f-1', title: '世界观设定', content: '' } })
      }, { charged: true, producedOutput: false, unwrittenFiles: [{ title: '世界观设定', words: null }] })
      expect(note).toHaveTextContent(/^已停止 · 未确认保存《世界观设定》 · 本条计入今日 AI 消息$/)
      expect(note).not.toHaveTextContent('已写入')
    })

    it('never claims a file write when only lookups and an empty chapter happened, while still counting the started round', async () => {
      const note = await runRoundThenStop((options) => {
        options.onSessionStarted('session-stop')
        options.onToolResult('query_files', 'success', {})
        options.onToolResult('edit_file', 'error', {})
        options.onToolResult('create_file', 'success', { id: 'ch-1', title: '第1章', content: '' })
        options.onToolResult('rename_file', 'success', { id: 'ch-1', mutation_applied: false })
      }, { charged: true, producedOutput: false })
      expect(note).toHaveTextContent(/^已停止 · 本条计入今日 AI 消息$/)
      expect(note).not.toHaveTextContent('已写入')
    })

    it('does not mention today\'s count before the server started the round', async () => {
      const early = await runRoundThenStop(() => {})
      expect(early).toHaveTextContent(/^已停止$/)
    })

    it('leaves out the daily count for unlimited plans', async () => {
      mockQuota.value = { ai_conversations: { used: 12, limit: -1, reset_at: null } }
      const note = await runRoundThenStop((options) => {
        options.onSessionStarted('session-stop')
        options.onToolResult('write_chapter', 'success', { mutation_applied: true })
      })
      expect(note).toHaveTextContent('已停止 · 已写入的内容已保存')
      expect(note).not.toHaveTextContent('今日 AI 消息')
    })

    it('saves the text typed in the editor before stopping, so the server keeps that chapter', async () => {
      let finishSave: () => void = () => {}
      const flush = vi.fn(() => new Promise<string>((resolve) => { finishSave = () => resolve('saved') }))
      setOpenEditorFlush(flush)
      try {
        await runRoundThenStop((options) => options.onSessionStarted('session-stop'))
        expect(flush).toHaveBeenCalledTimes(1)
        expect(mockStop).not.toHaveBeenCalled()
        // Waiting for the save does not hide how the round ended.

        // A second click while the save is in flight sends no second stop (which would drop the stream).
        const stopHandlers = mockMessageInput.mock.calls.map(([props]) => props.onCancel).filter(Boolean)
        act(() => stopHandlers.at(-1)?.())
        expect(flush).toHaveBeenCalledTimes(1)

        await act(async () => {
          finishSave()
        })
        expect(mockStop).toHaveBeenCalledTimes(1)
      } finally {
        setOpenEditorFlush(null)
      }
    })

    it("names the open file in the stop when the editor could not save the author's text", async () => {
      const flush = vi.fn(async () => 'failed')
      setOpenEditorFlush(flush, null, () => 'ch-typed')
      try {
        await runRoundThenStop((options) => options.onSessionStarted('session-stop'))
        await waitFor(() => expect(mockStop).toHaveBeenCalledTimes(1))
        // The server then keeps that chapter even if the round is refunded.
        expect(mockStop).toHaveBeenCalledWith({ keepFileIds: ['ch-typed'] })
      } finally {
        setOpenEditorFlush(null)
      }
    })

    it('does not name the open file when its text was saved before stopping', async () => {
      const flush = vi.fn(async () => 'saved')
      setOpenEditorFlush(flush, null, () => 'ch-typed')
      try {
        await runRoundThenStop((options) => options.onSessionStarted('session-stop'))
        await waitFor(() => expect(mockStop).toHaveBeenCalledTimes(1))
        expect(mockStop).toHaveBeenCalledWith(undefined)
      } finally {
        setOpenEditorFlush(null)
      }
    })

    it.each(['saved', 'failed', 'no-editor'])('keeps the server round running after navigating away (%s)', async result => {
      const flush = vi.fn(async () => result)
      if (result !== 'no-editor') setOpenEditorFlush(flush, null, () => 'ch-typed')
      mockAgentStreamState.isStreaming = true
      const view = render(<ChatPanel />)
      try {
        await screen.findByTestId('mock-stop-button')
        act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state: null })) })
        expect(screen.queryByTestId('leave-dialog-leave')).not.toBeInTheDocument()
        view.unmount()
        expect(mockStop).not.toHaveBeenCalled()
      } finally {
        setOpenEditorFlush(null)
        mockAgentStreamState.isStreaming = false
      }
    })

    it('stops right away when no editor is open', async () => {
      await runRoundThenStop((options) => options.onSessionStarted('session-stop'))
      expect(mockStop).toHaveBeenCalledTimes(1)
    })

    it('shows the stop note when a stop before run_started ends the round inside stop()', async () => {
      vi.mocked(getRecentMessages).mockResolvedValueOnce([{
        id: 'user-1', session_id: 'session-1', role: 'user', content: '写第五章',
        created_at: '2026-10-05T10:00:00Z',
      }] as never)
      mockAgentStreamState.isStreaming = true
      render(<ChatPanel />)
      await waitFor(() => expect(testQueryClient.getQueryData(['subscription-quota', 'test-user'])).toBeDefined())
      act(() => stopOptions().onStart())
      // No runId yet: the hook drops the connection and completes the round synchronously.
      mockStop.mockImplementationOnce(() => {
        mockAgentStreamState.isStreaming = false
        void stopOptions().onComplete([], { partial: true })
      })
      await act(async () => {
        fireEvent.click(screen.getByTestId('mock-stop-button'))
      })
      expect(mockStop).toHaveBeenCalledTimes(1)
      const note = await screen.findByTestId('chat-user-stop-note')
      expect(note).toHaveTextContent(/^已停止$/)
    })

    it('never mentions today\'s count in a refund note for unlimited plans', async () => {
      mockQuota.value = { ai_conversations: { used: 12, limit: -1, reset_at: null } }
      await runRoundThenStop((options) => options.onSessionStarted('session-stop'))
      const refund = (kind: 'no_progress' | 'error' | 'stopped', removed?: Array<{ id: string; title: string }>) =>
        act(() => (capturedUseAgentStream.options as {
          onQuotaRefunded: (k: typeof kind, r?: typeof removed) => void
        }).onQuotaRefunded(kind, removed))

      refund('stopped', [{ id: 'ch-1', title: '第1章' }])
      const note = await screen.findByTestId('chat-quota-refund-note')
      expect(note).toHaveTextContent('已停止，这一轮还没有开始生成。')
      expect(note).not.toHaveTextContent('第1章')
      expect(note).not.toHaveTextContent('今日 AI 消息')

      refund('no_progress')
      await waitFor(() => expect(screen.queryByTestId('chat-quota-refund-note')).not.toBeInTheDocument())
      refund('error')
      expect(screen.queryByTestId('chat-quota-refund-note')).not.toBeInTheDocument()
    })

    it('clears the note when the next round starts', async () => {
      await runRoundThenStop((options) => options.onSessionStarted('session-stop'))
      act(() => stopOptions().onStart())
      await waitFor(() => expect(screen.queryByTestId('chat-user-stop-note')).not.toBeInTheDocument())
    })

    it('shows only the refund note when the server refunds the stop, never "计入" next to "不计入"', async () => {
      await runRoundThenStop((options) => options.onSessionStarted('session-stop'), { charged: false })
      act(() => (capturedUseAgentStream.options as {
        onQuotaRefunded: (kind: 'no_progress' | 'error' | 'stopped') => void
      }).onQuotaRefunded('stopped'))
      expect(await screen.findByText(/已停止，AI 还没开始生成，不计入今日 AI 消息/)).toBeInTheDocument()
      expect(screen.queryByTestId('chat-user-stop-note')).not.toBeInTheDocument()
      expect(screen.queryByText(/本条计入/)).not.toBeInTheDocument()
    })

    it('says nothing about a stop when the round finished on its own before the stop took effect', async () => {
      vi.mocked(getRecentMessages).mockResolvedValueOnce([{
        id: 'user-1', session_id: 'session-1', role: 'user', content: '写第五章',
        created_at: '2026-10-05T10:00:00Z',
      }] as never)
      mockAgentStreamState.isStreaming = true
      render(<ChatPanel />)
      await waitFor(() => expect(testQueryClient.getQueryData(['subscription-quota', 'test-user'])).toBeDefined())
      act(() => {
        stopOptions().onStart()
        stopOptions().onSessionStarted('session-stop')
        stopOptions().onToolResult('edit_file', 'success', { data: { id: 'file-1' } })
      })
      fireEvent.click(screen.getByTestId('mock-stop-button'))
      mockAgentStreamState.isStreaming = false
      // A normal done (no stop_reason): the reply completed and was charged as completed.
      await act(async () => {
        await stopOptions().onComplete([], { assistantMessageId: 'assistant-done' })
      })
      expect(screen.queryByTestId('chat-user-stop-note')).not.toBeInTheDocument()
      expect(screen.queryByText(/已停止/)).not.toBeInTheDocument()
    })

    it('still counts a stopped round after model start when short narration segments are split by a tool call', async () => {
      // 40 visible characters before a later tool call, 30 after it: not substantial prose, yet model started so round counts.
      const note = await runRoundThenStop((options) => {
        options.onSessionStarted('session-stop')
        options.onSegmentUpdate('seg-1', '甲'.repeat(40))
        options.onToolCall('query_files', {})
        options.onSegmentUpdate('seg-1', '甲'.repeat(40) + '乙'.repeat(30))
      }, { charged: true, producedOutput: false })
      expect(note).toHaveTextContent(/^已停止 · 本条计入今日 AI 消息$/)
      expect(note).not.toHaveTextContent('已写入')
    })

    it('counts one uninterrupted segment of 60 visible characters as real prose', async () => {
      const note = await runRoundThenStop((options) => {
        options.onSessionStarted('session-stop')
        options.onSegmentUpdate('seg-1', '甲'.repeat(40))
        options.onSegmentUpdate('seg-1', '甲'.repeat(60))
      })
      expect(note).toHaveTextContent('已停止 · 本条计入今日 AI 消息')
    })

    it.each([
      // New server receipt: charged=true counts even with no output.
      [{ charged: true, producedOutput: false }, false, '已停止 · 本条计入今日 AI 消息'],
      // New server receipt: charged=false does not count even if local prose arrived.
      [{ charged: false, producedOutput: false }, true, '已停止'],
      // Legacy server without done.charged: no output falls back to not counted.
      [{ producedOutput: false }, false, '已停止'],
      // Legacy server without done.charged: substantial output falls back to counted.
      [{ producedOutput: true }, true, '已停止 · 本条计入今日 AI 消息'],
    ])(
      "prioritizes done.charged over legacy output fallback (%j, streamProse=%s -> %s)",
      async (doneMeta, streamProse, expectedText) => {
        const note = await runRoundThenStop((options) => {
          options.onSessionStarted('session-stop')
          if (streamProse) {
            options.onSegmentUpdate('seg-1', '甲'.repeat(70))
          }
        }, doneMeta)
        expect(note).toHaveTextContent(new RegExp(`^${expectedText}$`))
      },
    )
  })

  it.each([true, false])('opens an independent thread without stopping the previous round (streaming=%s)', async running => {
    const book = bookKey('test-user', 'project-1')
    const first = { id: 'one', project_id: 'project-1', user_id: 'test-user', title: '第一轮' } as ChatSession
    const second = { ...first, id: 'two', title: '新的对话' }
    useWorkspaces.setState({ [book]: { owner: 'test-user', project: 'project-1', tabs: [first], active: first, full: false } })
    vi.mocked(createNewSession).mockResolvedValueOnce(second)
    mockAgentStreamState.isStreaming = running
    const view = render(<ChatPanel />)
    try {
      const button = await screen.findByRole('button', { name: 'chat:panel.newSession' })
      fireEvent.click(button)
      await waitFor(() => expect(useWorkspaces.getState()[book].active?.id).toBe('two'))
      expect(useWorkspaces.getState()[book].tabs.map(tab => tab.id)).toEqual(['one', 'two'])
      expect(createNewSession).toHaveBeenCalledTimes(1)
      expect(mockStop).not.toHaveBeenCalled()
      expect(mockStartStream).not.toHaveBeenCalled()
      expect(fetchSuggestions).not.toHaveBeenCalled()
    } finally {
      view.unmount()
      useWorkspaces.setState({}, true)
      localStorage.removeItem(book)
      mockAgentStreamState.isStreaming = false
    }
  })

  it('never pairs a refund note with the used-up card, which would hint at a second limit', async () => {
    mockAgentStreamState.errorCode = 'ERR_QUOTA_AI_DAILY_COST_EXCEEDED'
    mockAgentStreamState.error = 'cost backstop'
    render(<ChatPanel />)
    expect((await screen.findAllByText('今天的免费 AI 消息用完了')).length).toBeGreaterThan(0)

    const options = () => capturedUseAgentStream.options as {
      onQuotaRefunded: (kind: 'no_progress' | 'error') => void
    }
    act(() => options().onQuotaRefunded('error'))
    expect(screen.queryByTestId('chat-quota-refund-note')).not.toBeInTheDocument()
    expect(screen.queryByText('这次出错不计入今日 AI 消息。')).not.toBeInTheDocument()
  })

  it.each(['ERR_QUOTA_AI_CONVERSATIONS_EXCEEDED', 'ERR_QUOTA_AI_DAILY_COST_EXCEEDED'])(
    'keeps %s inline without a modal or a retry', async code => {
      mockAgentStreamState.errorCode = code
      mockAgentStreamState.error = '额度不足'
      render(<ChatPanel />)
      expect(await screen.findByRole('alert')).toHaveTextContent('今天的免费 AI 消息用完了')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.queryByText('common:retry')).not.toBeInTheDocument()
    },
  )

  it.each(['completed', 'incomplete', 'error', 'client_disconnected', 'user_stopped'])(
    'shows saved %s receipts without background suggestions or automatic continuation', async reason => {
      const cache = 'zenstory_suggestions_cache_project-1'
      localStorage.setItem(cache, JSON.stringify({ suggestions: ['自动写新一章'], updatedAt: Date.now() }))
      vi.mocked(getRecentMessages).mockResolvedValueOnce([{
        id: 'old', session_id: 'session-1', role: 'assistant', content: '要继续吗？',
        tool_calls: null, created_at: '2026-10-05T10:00:00Z',
        metadata: JSON.stringify({ stop_outcome: { reason, charged: true, saved_output: true,
          written_files: [{ id: 'ch-1', title: '第一章', words: 100 }] } }),
      }] as never)
      render(<ChatPanel />)
      await waitFor(() => expect(lastMessageListProps().messages?.at(-1)).toMatchObject({
        stopOutcome: { reason, writtenFiles: [expect.objectContaining({ id: 'ch-1' })] },
      }))
      expect(lastMessageInputProps().hideSuggestions).toBe(true)
      expect(fetchSuggestions).not.toHaveBeenCalled()
      expect(mockStartStream).not.toHaveBeenCalled()
    },
  )

  it.each([false, true])('does not suggest or submit another request after the live reply (partial=%s)', async partial => {
    withEarlierTurn()
    render(<ChatPanel />)
    await screen.findByTestId('mock-message-list')
    await act(async () => { await lastMessageInputProps().onSend('读一下大纲', []) })
    await act(async () => {
      await streamOptions().onComplete([{ type: 'content', id: 'answer', content: '要写下一章吗？' }], { partial })
    })
    expect(lastMessageInputProps().hideSuggestions).toBe(true)
    expect(fetchSuggestions).not.toHaveBeenCalled()
    expect(mockStartStream).toHaveBeenCalledTimes(1)
  })
})

type CapturedStreamOptions = {
  onComplete: (segments: unknown[], meta?: Record<string, unknown>) => Promise<void>
  onSessionStarted: (sessionId: string) => void
  onError: (message?: string, code?: string, retryable?: boolean) => void
  onQuotaRefunded: (kind: 'no_progress' | 'error') => void
}
const streamOptions = () => capturedUseAgentStream.options as unknown as CapturedStreamOptions
const lastUndoBlocked = () =>
  (mockMessageList.mock.calls.at(-1)?.[0] as { undoBlocked: ReadonlySet<string> }).undoBlocked
const lastMessageListProps = () => mockMessageList.mock.calls.at(-1)?.[0] as {
  messages?: Array<{ role: string; content: string }>
  onUndo?: (target: { fileId: string; beforeVersionNumber: number; expectedAfterUpdatedAt: string }) => void
}

describe('ChatPanel new-author flow', () => {
  beforeEach(() => {
    mockFirstWork.get.mockReset().mockResolvedValue(inactiveFirstWork)
    vi.clearAllMocks()
    sessionStorage.clear()
    capturedUseAgentStream.options = null
    mockStreamSnapshot.items = []
    mockAgentStreamState.isStreaming = false
    mockAgentStreamState.isThinking = false
    mockAgentStreamState.thinkingContent = ''
    mockAgentStreamState.error = null
    mockAgentStreamState.errorCode = null
    mockAgentStreamState.retryable = false
    localStorage.removeItem('zenstory_suggestions_cache_project-1')
    localStorage.removeItem('zenstory_inspiration_project-1')
    mockQuota.value = { ai_conversations: { used: 2, limit: 10, reset_at: null } }
    mockProjectState.currentProjectId = 'project-1'
    mockProjectState.selectedItem = null
    mockProjectState.currentProject = { id: 'project-1', name: '外卖小哥看见倒计时' }
    mockDraft.draft = ''
    mockDraft.saveDraft.mockReturnValue(true)
  })

  it.each([1, 20000, 20001])('does not auto-submit a stored dashboard idea of length %i', async length => {
    const key = 'zenstory_inspiration_project-1'
    const stored = JSON.stringify({ content: '文'.repeat(length), timestamp: Date.now() })
    localStorage.setItem(key, stored)
    mockDraft.draft = '当前对话的草稿'
    render(<ChatPanel />)
    await waitFor(() => expect(getRecentMessages).toHaveBeenCalled())
    expect(mockStartStream).not.toHaveBeenCalled()
    expect(mockDraft.clearDraft).not.toHaveBeenCalled()
    expect(localStorage.getItem(key)).toBe(stored)
    expect(lastMessageInputProps().externalDraft).toBe(mockDraft.draft)
  })

  it('does not tag ordinary sends from the input box', async () => {
    render(<ChatPanel />)
    await waitFor(() => expect(screen.getByTestId('mock-message-input')).toBeInTheDocument())

    await act(async () => { await lastMessageInputProps().onSend('写第二章', []) })

    const request = mockStartStream.mock.calls[0][0] as { message: string; metadata: Record<string, unknown> }
    expect(request.message).toBe('写第二章')
    expect(request.metadata).not.toHaveProperty('entry')
  })

  it('jumps back to the latest message after sending, even when the author had scrolled up', async () => {
    vi.mocked(getRecentMessages).mockResolvedValueOnce([
      { id: 'u-1', session_id: 'session-1', role: 'user', content: '写第一章', created_at: '2026-10-08T10:00:00Z' },
      { id: 'a-1', session_id: 'session-1', role: 'assistant', content: '第一章写好了', created_at: '2026-10-08T10:01:00Z' },
    ] as never)
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageListProps()?.messages).toHaveLength(2))

    // The author scrolls up to re-read the first chapter.
    const scroller = screen.getByTestId('message-list')
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 2000 })
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 400 })
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, writable: true, value: 0 })
    fireEvent.scroll(scroller)
    expect(screen.getByRole('button', { name: 'chat:panel.jumpToLatest' })).toBeInTheDocument()
    mockScrollToBottom.mockClear()

    await act(async () => { await lastMessageInputProps().onSend('继续写第二章', []) })

    await waitFor(() => expect(mockScrollToBottom).toHaveBeenCalledWith(false))
    expect(screen.queryByRole('button', { name: 'chat:panel.jumpToLatest' })).not.toBeInTheDocument()
  })

  it('keeps following the bottom while loaded history finishes rendering, until the author touches the list', async () => {
    // Lazily rendered Markdown grows the list after the first scroll-to-bottom; reloads used to stop
    // one round short of the latest reply (2026-10-12 production audit).
    const resizeCallbacks: Array<(entries: Array<{ target: Element }>) => void> = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: (entries: Array<{ target: Element }>) => void) { resizeCallbacks.push(callback) }
      observe() {}
      disconnect() {}
    })
    try {
      vi.mocked(getRecentMessages).mockResolvedValueOnce([
        { id: 'u-1', session_id: 'session-1', role: 'user', content: '写第一章', created_at: '2026-10-08T10:00:00Z' },
        { id: 'a-1', session_id: 'session-1', role: 'assistant', content: '第一章写好了', created_at: '2026-10-08T10:01:00Z' },
      ] as never)
      render(<ChatPanel />)
      await waitFor(() => expect(lastMessageListProps()?.messages).toHaveLength(2))
      expect(resizeCallbacks.length).toBeGreaterThan(0)
      const content = screen.getByTestId('message-list').firstElementChild!
      const contentGrows = () => act(() => resizeCallbacks.forEach((callback) => callback([{ target: content }])))

      mockScrollToBottom.mockClear()
      contentGrows()
      expect(mockScrollToBottom).toHaveBeenCalledWith(false)

      // The author starts scrolling: later growth no longer drags the list down.
      fireEvent.wheel(screen.getByTestId('message-list'))
      mockScrollToBottom.mockClear()
      contentGrows()
      expect(mockScrollToBottom).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps a reader at the bottom when the list gets shorter, e.g. when the chips appear above the input', async () => {
    // Reopening a work: the chips row appeared after the first scroll-to-bottom and pushed the
    // latest reply out of view (2026-10-20 new-user audit, 3 of 3 reopens).
    const resize: Array<(entries: Array<{ target: Element }>) => void> = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: (entries: Array<{ target: Element }>) => void) { resize.push(callback) }
      observe() {}
      disconnect() {}
    })
    try {
      vi.mocked(getRecentMessages).mockResolvedValueOnce([
        { id: 'u-1', session_id: 'session-1', role: 'user', content: '写第一章', created_at: '2026-10-08T10:00:00Z' },
        { id: 'a-1', session_id: 'session-1', role: 'assistant', content: '第一章写好了', created_at: '2026-10-08T10:01:00Z' },
      ] as never)
      render(<ChatPanel />)
      await waitFor(() => expect(lastMessageListProps()?.messages).toHaveLength(2))
      const scroller = screen.getByTestId('message-list')
      Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 2000 })
      Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 400 })
      Object.defineProperty(scroller, 'scrollTop', { configurable: true, writable: true, value: 1600 })
      fireEvent.scroll(scroller)
      // History has settled (the author touched the list): content growth alone is no longer followed.
      fireEvent.wheel(scroller)
      const listShrinks = () => act(() => resize.forEach((callback) => callback([{ target: scroller }])))

      mockScrollToBottom.mockClear()
      listShrinks()
      expect(mockScrollToBottom).toHaveBeenCalledWith(false)

      // A reader who scrolled up to re-read is left where they are.
      scroller.scrollTop = 0
      fireEvent.scroll(scroller)
      mockScrollToBottom.mockClear()
      listShrinks()
      expect(mockScrollToBottom).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('leaves composing available but keeps blocked requests in drafts', async () => {
    mockQuota.value = { ai_conversations: { used: 3, limit: 3, reset_at: null } }
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageInputProps().onBlockedSend).toBeTypeOf('function'))
    expect(screen.getByTestId('mock-input-textarea')).not.toBeDisabled()
    await act(async () => { await lastMessageInputProps().onSend('保留这条要求', []) })
    expect(mockDraft.saveDraft).toHaveBeenCalledWith('保留这条要求')
    expect(mockStartStream).not.toHaveBeenCalled()
    expect(mockDraft.clearDraft).not.toHaveBeenCalled()
  })

  it('puts a message the server refused for the daily limit back into the input', async () => {
    vi.mocked(getRecentMessages).mockResolvedValueOnce([{
      id: 'assistant-1', session_id: 'session-1', role: 'assistant', content: '大纲写好了',
      created_at: '2026-10-09T10:00:00Z',
    }] as never)
    render(<ChatPanel />)
    await waitFor(() => expect(screen.getByTestId('mock-message-list')).toBeInTheDocument())
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
    await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))

    await act(async () => {
      await lastMessageInputProps().onSend('写第二章', [])
    })
    expect(mockStartStream).toHaveBeenCalledTimes(1)
    expect(lastMessageListProps().messages?.some((m) => m.content === '写第二章')).toBe(true)

    act(() => streamOptions().onError('quota exceeded', 'ERR_QUOTA_AI_CONVERSATIONS_EXCEEDED', false))

    expect(mockDraft.saveDraft).toHaveBeenCalledWith('写第二章')
    expect(lastMessageListProps().messages?.some((m) => m.content === '写第二章')).toBe(false)
  })

  it('keeps what the author typed after sending when the server refuses the round for the daily limit', async () => {
    render(<ChatPanel />)
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
    await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))

    // The box was emptied by the send; the author starts the next request right away.
    mockDraft.draft = '再补一句：主角怕水'
    await act(async () => {
      await lastMessageInputProps().onSend('写第二章', [])
    })
    act(() => streamOptions().onError('quota exceeded', 'ERR_QUOTA_AI_CONVERSATIONS_EXCEEDED', false))

    expect(mockDraft.saveDraft).toHaveBeenCalledTimes(1)
    expect(mockDraft.saveDraft).toHaveBeenCalledWith('写第二章\n\n再补一句：主角怕水')
  })

  describe('a round the server refused because the network allowance is used up', () => {
    const code = 'ERR_QUOTA_FREE_NETWORK_DAILY_EXCEEDED'
    const copy = '当前网络今日免费体验额度已用完，请明天再试或升级。'

    const refuse = () => act(() => {
      mockAgentStreamState.error = copy
      mockAgentStreamState.errorCode = code
      mockAgentStreamState.retryable = true
      streamOptions().onError(copy, code, true)
    })

    afterEach(() => {
      mockAgentStreamState.error = null
      mockAgentStreamState.errorCode = null
      mockAgentStreamState.retryable = false
    })

    it('explains neutrally, returns the words, offers upgrade, and keeps sending available', async () => {
      render(<ChatPanel />)
      await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
      await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))

      await act(async () => {
        await lastMessageInputProps().onSend('写第二章', ['skill-1'])
      })
      expect(mockStartStream).toHaveBeenCalledTimes(1)
      refuse()

      const panel = await screen.findByRole('alert')
      expect(panel).toHaveTextContent('当前网络今日免费体验额度已用完')
      expect(panel).toHaveTextContent('请明天再试')
      expect(panel).not.toHaveTextContent(/\d+\s*条|\d+\s*个账号|¥|成本|预算|作弊|滥用/)
      // It says nothing about this account's own messages, and shows no used-up-account card.
      expect(screen.queryByTestId('chat-quota-card')).not.toBeInTheDocument()
      expect(screen.queryByText('今天的免费 AI 消息用完了')).not.toBeInTheDocument()
      expect(within(panel).queryByRole('button', { name: 'common:retry' })).not.toBeInTheDocument()
      expect(within(panel).getByRole('button', { name: '升级专业版' })).toBeInTheDocument()
      // The words come back; the server decides the next send (the author may change networks).
      expect(lastMessageInputProps().refusedSend).toEqual(expect.objectContaining({ message: '写第二章', skillIds: ['skill-1'] }))
      expect(lastMessageListProps().messages?.some((m) => m.content === '写第二章')).toBe(false)
      expect(lastMessageInputProps().onBlockedSend).toBeUndefined()
      expect(mockStartStream).toHaveBeenCalledTimes(1)
      // The account's own messages are not used up: this must not count as that in the funnel.
      expect(mockReportActivationEvent).not.toHaveBeenCalledWith('test-user', expect.objectContaining({
        event_name: 'ai_send_blocked_quota',
      }))
    })

    it('keeps the staged attachments when a first send is refused', async () => {
      render(<ChatPanel />)
      await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
      await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))
      mockAttachments.fileIds = ['file-outline']
      mockAttachments.clearMaterials.mockClear()
      await act(async () => {
        await lastMessageInputProps().onSend('写第二章', [])
      })
      refuse()
      await act(async () => {
        await (capturedUseAgentStream.options as { onComplete: (segments: unknown[]) => Promise<void> }).onComplete([])
      })
      expect(mockAttachments.clearMaterials).not.toHaveBeenCalled()
      mockAttachments.fileIds = []
    })

    it('keeps a manual retry, with its request, when there is no bubble to give back', async () => {
      render(<ChatPanel />)
      await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
      await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))
      mockAgentStreamState.error = 'failed'
      mockAgentStreamState.retryable = true
      await act(async () => {
        await lastMessageInputProps().onSend('写第二章', [])
      })
      await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'common:retry' })) })
      expect(mockStartStream).toHaveBeenCalledTimes(2)
      mockDraft.saveDraft.mockClear()
      refuse()
      // The mocked hook does not re-render on its own the way the real one does.
      act(() => { (capturedUseAgentStream.options as { onStart: () => void }).onStart() })

      const panel = await screen.findByRole('alert')
      expect(panel).toHaveTextContent('当前网络今日免费体验额度已用完')
      expect(panel).not.toHaveTextContent('输入框')
      expect(mockDraft.saveDraft).not.toHaveBeenCalled()
      expect(lastMessageListProps().messages?.some((m) => m.content === '写第二章')).toBe(true)
      await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'common:retry' })) })
      expect(mockStartStream).toHaveBeenCalledTimes(3)
    })

    it('drops the refusal once the account turns out to have no daily limit', async () => {
      render(<ChatPanel />)
      await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
      await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))
      await act(async () => {
        await lastMessageInputProps().onSend('写第二章', [])
      })
      mockClearError.mockClear()
      mockQuota.value = { ai_conversations: { used: 0, limit: -1, reset_at: null } }
      refuse()
      await waitFor(() => expect(mockClearError).toHaveBeenCalled())
    })

    it('clears the refusal at the next Beijing midnight', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        vi.setSystemTime(new Date('2026-10-09T15:59:58Z'))
        render(<ChatPanel />)
        await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
        await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))
        await act(async () => {
          await lastMessageInputProps().onSend('写第二章', [])
        })
        refuse()
        expect(await screen.findByRole('alert')).toBeInTheDocument()
        mockClearError.mockClear()
        await act(async () => {
          vi.advanceTimersByTime(3000)
        })
        expect(mockClearError).toHaveBeenCalledTimes(1)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('a round the server refused because the account is busy', () => {
    const code = 'ERR_ACCOUNT_RUNS_BUSY'

    const refuse = () => act(() => {
      mockAgentStreamState.error = '已有任务正在进行，请等待完成或停止当前任务后再试。'
      mockAgentStreamState.errorCode = code
      mockAgentStreamState.retryable = true
      streamOptions().onError(mockAgentStreamState.error, code, true)
    })

    afterEach(() => {
      mockAgentStreamState.error = null
      mockAgentStreamState.errorCode = null
      mockAgentStreamState.retryable = false
    })

    it('puts the words back, drops the bubble, explains, and does not send again', async () => {
      render(<ChatPanel />)
      await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
      await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))

      await act(async () => {
        await lastMessageInputProps().onSend('写第二章', ['skill-1'])
      })
      refuse()

      expect(mockDraft.saveDraft).toHaveBeenCalledWith('写第二章')
      expect(lastMessageListProps().messages?.some((m) => m.content === '写第二章')).toBe(false)
      expect(lastMessageInputProps().refusedSend?.message).toBe('写第二章')
      expect(mockStartStream).toHaveBeenCalledTimes(1)
      const alert = await screen.findByRole('alert')
      expect(within(alert).getByText('已有任务正在进行，请等待完成或停止当前任务后再试。')).toBeVisible()
      expect(within(alert).getByText('chat:panel.accountRunsBusyTitle')).toBeVisible()
      // The words are back in the input: a retry button would send a second, bubble-less copy.
      expect(within(alert).queryByRole('button', { name: 'common:retry' })).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('leaves staged attachments and quotes in place when the refused round finishes', async () => {
      render(<ChatPanel />)
      await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
      await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))
      mockAttachments.fileIds = ['file-outline']
      mockAttachments.clearMaterials.mockClear()
      await act(async () => {
        await lastMessageInputProps().onSend('写第二章', [])
      })
      refuse()
      // The hook finishes the refused round through onComplete, as it does for any error.
      await act(async () => {
        await (capturedUseAgentStream.options as { onComplete: (...args: unknown[]) => Promise<void> })
          .onComplete([])
      })
      expect(mockAttachments.clearMaterials).not.toHaveBeenCalled()
    })

    it('keeps the bubble, the request and the manual retry when a retry of a stored message is refused', async () => {
      render(<ChatPanel />)
      await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
      await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))
      // An earlier round failed after it was stored: the panel offers the manual retry.
      mockAgentStreamState.error = 'failed'
      mockAgentStreamState.retryable = true
      await act(async () => {
        await lastMessageInputProps().onSend('写第二章', [])
      })
      const retry = await screen.findByRole('button', { name: 'common:retry' })
      await act(async () => { fireEvent.click(retry) })
      expect(mockStartStream).toHaveBeenCalledTimes(2)
      mockDraft.saveDraft.mockClear()
      refuse()
      expect(mockDraft.saveDraft).not.toHaveBeenCalled()
      expect(lastMessageListProps().messages?.some((m) => m.content === '写第二章')).toBe(true)
      expect(await screen.findByRole('button', { name: 'common:retry' })).toBeVisible()
      expect(mockStartStream).toHaveBeenCalledTimes(2)
    })

    it('keeps what the author typed after sending', async () => {
      render(<ChatPanel />)
      await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
      await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))
      mockDraft.draft = '再补一句：主角怕水'
      await act(async () => {
        await lastMessageInputProps().onSend('写第二章', [])
      })
      refuse()
      expect(mockDraft.saveDraft).toHaveBeenCalledTimes(1)
      expect(mockDraft.saveDraft).toHaveBeenCalledWith('写第二章\n\n再补一句：主角怕水')
    })
  })

  it('treats a plan without daily AI messages (limit 0) like the home page does: never "used up"', async () => {
    mockQuota.value = { ai_conversations: { used: 0, limit: 0, reset_at: null } }
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryByTestId('chat-quota-card')).not.toBeInTheDocument()
    expect(screen.queryByText(/今天的 0 条/)).not.toBeInTheDocument()
    expect(lastMessageInputProps().onBlockedSend).toBeUndefined()
  })

  it('keeps the bubble when an accepted round fails for another reason', async () => {
    vi.mocked(getRecentMessages).mockResolvedValueOnce([{
      id: 'assistant-1', session_id: 'session-1', role: 'assistant', content: '大纲写好了',
      created_at: '2026-10-09T10:00:00Z',
    }] as never)
    render(<ChatPanel />)
    await waitFor(() => expect(screen.getByTestId('mock-message-list')).toBeInTheDocument())
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
    await waitFor(() => expect(lastMessageInputProps().sendDisabled).toBe(false))

    await act(async () => {
      await lastMessageInputProps().onSend('写第三章', [])
    })
    act(() => streamOptions().onSessionStarted('session-3'))
    act(() => streamOptions().onError('boom', 'ERR_INTERNAL', true))

    expect(mockDraft.saveDraft).not.toHaveBeenCalledWith('写第三章')
    expect(lastMessageListProps().messages?.some((m) => m.content === '写第三章')).toBe(true)
  })

  it.each([
    ['quota remains', { used: 9, limit: 10 }],
    ['Pro (limit -1)', { used: 999, limit: -1 }],
  ])('lets the author send when %s', async (_label, usage) => {
    mockQuota.value = { ai_conversations: { ...usage, reset_at: null } }
    render(<ChatPanel />)
    await waitFor(() => expect(testQueryClient.getQueryData(['subscription-quota', 'test-user'])).toBeDefined())
    await act(async () => {})

    expect(lastMessageInputProps().sendDisabled).toBe(false)
    expect(lastMessageInputProps().placeholder).toBeUndefined()
  })

  it('refreshes the quota pill when the server charges, finishes, fails or refunds a round', async () => {
    render(<ChatPanel />)
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())
    const invalidate = vi.spyOn(testQueryClient, 'invalidateQueries')
    const expectQuotaInvalidated = () => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['subscription-quota', 'test-user'] })
      const quotaInvalidations = invalidate.mock.calls.filter(([filters]) => {
        const key = filters?.queryKey
        return Array.isArray(key) && (key[0] === 'subscription-quota' || key[0] === 'quota')
      })
      expect(quotaInvalidations).toEqual([[{ queryKey: ['subscription-quota', 'test-user'] }]])
      invalidate.mockClear()
    }

    act(() => streamOptions().onSessionStarted('session-9'))
    expectQuotaInvalidated()

    await act(async () => {
      await streamOptions().onComplete([{ type: 'content', id: 'c', content: '写好了' }])
    })
    expectQuotaInvalidated()

    act(() => streamOptions().onError('boom', 'ERR_INTERNAL', true))
    expectQuotaInvalidated()

    act(() => streamOptions().onQuotaRefunded('error'))
    expectQuotaInvalidated()
  })

  it('keeps the header on one line in a narrow right panel without subscription badges', async () => {
    render(<div style={{ width: 300 }}><ChatPanel /></div>)
    await screen.findByTestId('chat-panel-header-title')

    const titleGroup = screen.getByTestId('chat-panel-header-title')
    expect(titleGroup).toHaveClass('min-w-0')
    expect(titleGroup.firstElementChild).toHaveClass('min-w-0', 'truncate', 'whitespace-nowrap')
    expect(screen.getByTestId('chat-panel-header-actions')).toHaveClass('shrink-0')
    expect(screen.queryByTestId('mock-quota-badge')).not.toBeInTheDocument()
  })

  it('asks for confirmation in an in-app dialog before undoing an AI edit', async () => {
    const nativeConfirm = vi.fn(() => true)
    vi.stubGlobal('confirm', nativeConfirm)
    mockRollback.mockResolvedValue({ snapshot_created: true })
    vi.mocked(getRecentMessages).mockResolvedValueOnce([
      { id: 'a-1', session_id: 'session-1', role: 'assistant', content: '改好了', created_at: '2026-10-08T10:01:00Z' },
    ] as never)
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageListProps()?.onUndo).toBeTypeOf('function'))
    const target = { fileId: 'file-1', beforeVersionNumber: 3, expectedAfterUpdatedAt: '2026-10-08T10:01:00Z' }

    act(() => lastMessageListProps().onUndo?.(target))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('撤销这次 AI 修改？正文会换回修改前的内容，已有的历史版本都会保留。')
    expect(nativeConfirm).not.toHaveBeenCalled()

    // Cancelling leaves the text alone.
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mockRollback).not.toHaveBeenCalled()

    act(() => lastMessageListProps().onUndo?.(target))
    await screen.findByRole('dialog')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    })
    expect(mockRollback).toHaveBeenCalledWith('file-1', 3, '2026-10-08T10:01:00Z', { chatMessageId: undefined, toolUseId: undefined })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mockProjectState.triggerEditorRefresh).toHaveBeenCalledWith('file-1')
    vi.unstubAllGlobals()
  })

  it('keeps a replacement card waiting until the later edit to the same file is undone, then undoes it by content', async () => {
    const { undoneEditKey } = await import('../../lib/undoneEdits')
    mockRollback.mockResolvedValue({ snapshot_created: true })
    const hash = 'c'.repeat(64)
    const replaceUndo = { before_version_number: 2, expected_after_updated_at: '2026-11-16T10:00:00.000001+00:00', expected_after_content_sha256: hash }
    const editUndo = { before_version_number: 3, expected_after_updated_at: '2026-11-16T10:00:00.000002+00:00' }
    vi.mocked(getRecentMessages).mockResolvedValueOnce([{
      id: 'a-1', session_id: 'session-1', role: 'assistant', content: '改好了', created_at: '2026-11-16T10:00:01Z', metadata: null,
      tool_calls: JSON.stringify([
        { id: 'wc-1', name: 'write_chapter', arguments: {}, status: 'success', result: { data: {
          id: 'ch-1', action: 'replaced', body_saved: true, mutation_applied: true, chapter: 1, undo: replaceUndo,
        } } },
        { id: 'ed-1', name: 'edit_file', arguments: {}, status: 'success', result: { data: { id: 'ch-1', undo: editUndo, details: [] } } },
      ]),
    }] as never)
    render(<ChatPanel />)
    const replaceTarget = { fileId: 'ch-1', beforeVersionNumber: 2, expectedAfterUpdatedAt: replaceUndo.expected_after_updated_at, expectedAfterContentSha256: hash }
    const editTarget = { fileId: 'ch-1', beforeVersionNumber: 3, expectedAfterUpdatedAt: editUndo.expected_after_updated_at }
    await waitFor(() => expect([...lastUndoBlocked()]).toEqual([undoneEditKey(replaceTarget)]))

    act(() => lastMessageListProps().onUndo?.(editTarget))
    await screen.findByRole('dialog')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    })
    await waitFor(() => expect(lastUndoBlocked().size).toBe(0))

    act(() => lastMessageListProps().onUndo?.(replaceTarget))
    await screen.findByRole('dialog')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    })
    expect(mockRollback).toHaveBeenLastCalledWith('ch-1', 2, replaceUndo.expected_after_updated_at, expect.objectContaining({
      expectedAfterContentSha256: hash,
    }))
  })

  it('offers the earlier card again once the later card turns out to be stale', async () => {
    const { undoneEditKey } = await import('../../lib/undoneEdits')
    const { ApiError } = await import('../../lib/apiClient')
    const hash = 'c'.repeat(64)
    const replaceUndo = { before_version_number: 2, expected_after_updated_at: '2026-11-16T10:00:00.000001+00:00', expected_after_content_sha256: hash }
    const editUndo = { before_version_number: 3, expected_after_updated_at: '2026-11-16T10:00:00.000002+00:00' }
    // The later edit was undone where its card was not recorded, so after a reload it still looks in place.
    vi.mocked(getRecentMessages).mockResolvedValueOnce([{
      id: 'a-1', session_id: 'session-1', role: 'assistant', content: '改好了', created_at: '2026-11-16T10:00:01Z', metadata: null,
      tool_calls: JSON.stringify([
        { id: 'wc-1', name: 'write_chapter', arguments: {}, status: 'success', result: { data: {
          id: 'ch-1', action: 'replaced', body_saved: true, mutation_applied: true, chapter: 1, undo: replaceUndo,
        } } },
        { id: 'ed-1', name: 'edit_file', arguments: {}, status: 'success', result: { data: { id: 'ch-1', undo: editUndo, details: [] } } },
      ]),
    }] as never)
    mockRollback.mockRejectedValueOnce(new ApiError(409, 'ERR_RESOURCE_CONFLICT', { reason: 'stale_write', file_id: 'ch-1' }))
    render(<ChatPanel />)
    const replaceTarget = { fileId: 'ch-1', beforeVersionNumber: 2, expectedAfterUpdatedAt: replaceUndo.expected_after_updated_at, expectedAfterContentSha256: hash }
    const editTarget = { fileId: 'ch-1', beforeVersionNumber: 3, expectedAfterUpdatedAt: editUndo.expected_after_updated_at }
    await waitFor(() => expect([...lastUndoBlocked()]).toEqual([undoneEditKey(replaceTarget)]))

    act(() => lastMessageListProps().onUndo?.(editTarget))
    await screen.findByRole('dialog')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    })
    expect(toast.error).toHaveBeenCalledWith('versions:undoStaleWrite')
    // The server decides the earlier undo (by token or content); the chat no longer holds it back.
    await waitFor(() => expect(lastUndoBlocked().size).toBe(0))
  })

  it('points to the version history when the file changed after the AI edit, instead of 请刷新后重试', async () => {
    const { ApiError } = await import('../../lib/apiClient')
    mockRollback.mockRejectedValue(new ApiError(409, 'ERR_RESOURCE_CONFLICT', {
      reason: 'stale_write', file_id: 'file-1',
      current_updated_at: '2026-10-08T10:05:00+00:00', base_updated_at: '2026-10-08T10:01:00+00:00',
    }))
    vi.mocked(getRecentMessages).mockResolvedValueOnce([
      { id: 'a-1', session_id: 'session-1', role: 'assistant', content: '改好了', created_at: '2026-10-08T10:01:00Z' },
    ] as never)
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageListProps()?.onUndo).toBeTypeOf('function'))
    act(() => lastMessageListProps().onUndo?.({ fileId: 'file-1', beforeVersionNumber: 3, expectedAfterUpdatedAt: '2026-10-08T10:01:00Z' }))
    await screen.findByRole('dialog')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    })
    expect(toast.error).toHaveBeenCalledWith('versions:undoStaleWrite')
    expect(toast.error).toHaveBeenCalledTimes(1)
    // Nothing was undone: the editor keeps the newer text and the card is not marked undone.
    expect(mockProjectState.triggerEditorRefresh).not.toHaveBeenCalled()
  })

  it('does not reload the project list when a round completes, even under a default name', async () => {
    // refreshProjects flips ProjectContext.loading, and ProjectEditor then swaps
    // the whole workspace (this panel included) for a page loader.
    mockProjectState.currentProject = { id: 'project-1', name: '我的短篇' }
    render(<ChatPanel />)
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())

    await act(async () => {
      await streamOptions().onComplete([{ type: 'content', id: 'c', content: '大纲好了' }])
    })

    expect(mockProjectState.refreshProjects).not.toHaveBeenCalled()
    expect(mockProjectState.refreshProject).not.toHaveBeenCalled()
  })

  it('re-reads only the renamed project when update_project reports a rename', async () => {
    mockProjectState.currentProject = { id: 'project-1', name: '我的短篇' }
    render(<ChatPanel />)
    await waitFor(() => expect(capturedUseAgentStream.options).not.toBeNull())

    const deps = mockGetStreamCallbacks.mock.calls.at(-1)?.[0]
    expect(deps?.onProjectRenamed).toBeTypeOf('function')
    act(() => deps?.onProjectRenamed?.('project-1'))

    expect(mockProjectState.refreshProject).toHaveBeenCalledTimes(1)
    expect(mockProjectState.refreshProject).toHaveBeenCalledWith('project-1')
    expect(mockProjectState.refreshProjects).not.toHaveBeenCalled()
  })
  it('waits for first-work status and suppresses every automatic suggestion for static work', async () => {
    let resolve!: (value: typeof inactiveFirstWork) => void
    mockFirstWork.get.mockReturnValue(new Promise(yes => { resolve = yes }))
    render(<ChatPanel />)
    await waitFor(() => expect(getRecentMessages).toHaveBeenCalled())
    expect(fetchSuggestions).not.toHaveBeenCalled()
    expect(mockStartStream).not.toHaveBeenCalled()
    await act(async () => resolve({ ...inactiveFirstWork, status: 'created', project_id: 'project-1', file_id: 'first-file', available: true, static_guidance: true } as typeof inactiveFirstWork))
    await new Promise(resolve => setTimeout(resolve, 650))
    expect(fetchSuggestions).not.toHaveBeenCalled()
    expect(mockStartStream).not.toHaveBeenCalled()
    expect(screen.getByTestId('mock-message-input')).toBeInTheDocument()
  })

  it.each(['created', 'ineligible'])('requires a manual send for a %s work even with saved inspiration', async status => {
    mockFirstWork.get.mockResolvedValue({ ...inactiveFirstWork, status, project_id: 'project-1' })
    localStorage.setItem('zenstory_inspiration_project-1', JSON.stringify({ content: '旧想法', timestamp: Date.now() }))
    render(<ChatPanel />)
    await screen.findByTestId('mock-message-input')
    expect(mockStartStream).not.toHaveBeenCalled()
    await act(async () => { await lastMessageInputProps().onSend('新的要求', []) })
    expect(mockStartStream).toHaveBeenCalledTimes(1)
    expect(mockStartStream.mock.calls[0][0].message).toBe('新的要求')
  })
})

describe('ChatPanel workspace layout and history', () => {

  beforeEach(() => {
    mockFirstWork.get.mockReset().mockResolvedValue(inactiveFirstWork)
    vi.clearAllMocks()
    sessionStorage.clear()
    capturedUseAgentStream.options = null
    mockStreamSnapshot.items = []
    mockAgentStreamState.isStreaming = false
    mockAgentStreamState.isThinking = false
    mockAgentStreamState.thinkingContent = ''
    mockAgentStreamState.error = null
    mockAgentStreamState.errorCode = null
    mockAgentStreamState.retryable = false
    localStorage.removeItem('zenstory_suggestions_cache_project-1')
    localStorage.removeItem('zenstory_inspiration_project-1')
    mockQuota.value = { ai_conversations: { used: 2, limit: 3, reset_at: null } }
    mockProjectState.currentProjectId = 'project-1'
    mockProjectState.selectedItem = null
    mockProjectState.currentProject = { id: 'project-1', name: '外卖小哥看见倒计时' }
    mockDraft.draft = ''
    mockDraft.saveDraft.mockReturnValue(true)
    mockProjectState.fileTreeVersion = 0
    mockGetProgress.mockReset().mockResolvedValue([])
  })

  it.each([0, 3])('opens the composer directly for a work with %i chapters', async chapters => {
    mockGetProgress.mockResolvedValue([{ project_id: 'project-1', written_units: chapters, word_count: chapters * 500 }])
    mockDraft.draft = '草稿'
    render(<ChatPanel />)
    await waitFor(() => expect(lastMessageInputProps().disabled).toBe(false))
    expect(screen.queryByTestId('starter-cards')).not.toBeInTheDocument()
    expect(screen.queryByTestId('starter-pending')).not.toBeInTheDocument()
    expect(lastMessageInputProps().externalDraft).toBe('草稿')
    expect(lastMessageInputProps().hideSuggestions).toBe(true)
    expect(mockStartStream).not.toHaveBeenCalled()
    expect(fetchSuggestions).not.toHaveBeenCalled()
  })

  it('renders Jump-to-Latest outside the scrollable message-list with 44px mobile touch height', async () => {
    withEarlierTurn()
    render(<ChatPanel />)
    await screen.findByTestId('mock-message-list')

    const scroller = screen.getByTestId('message-list')
    Object.defineProperty(scroller, 'scrollHeight', { value: 1200, configurable: true })
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(scroller, 'scrollTop', { value: 100, writable: true, configurable: true })
    fireEvent.scroll(scroller)

    const jumpBtn = await screen.findByRole('button', { name: 'chat:panel.jumpToLatest' })
    expect(scroller.contains(jumpBtn)).toBe(false)
    expect(jumpBtn.className).toContain('min-h-11')
  })

  it('exposes a horizontal separator role on the desktop input resize handle and hides it on mobile', async () => {
    const { rerender } = render(<ChatPanel />)
    await waitFor(() => expect(screen.getByTestId('message-list')).toBeInTheDocument())
    const separator = screen.getByRole('separator', { name: 'chat:panel.resizeHandle' })
    expect(separator).toHaveAttribute('aria-orientation', 'horizontal')

    mockLayout.isMobile = true
    try {
      rerender(nextChatPanel())
      await waitFor(() => {
        expect(screen.queryByRole('separator', { name: 'chat:panel.resizeHandle' })).not.toBeInTheDocument()
      })
    } finally {
      mockLayout.isMobile = false
    }
  })

  it('hydrates initial chat history from /bootstrap handoff without duplicate recent GET and loads older messages on click', async () => {
    const { workbenchBootstrapQueryKey } = await import('../../lib/workbenchBootstrap')
    const bootMessages = [
      {
        id: 'boot-msg-1',
        session_id: 'session-boot',
        role: 'user' as const,
        content: '从 bootstrap 带来的消息',
        created_at: '2026-11-26T08:00:00Z',
      },
    ]
    const seededClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    seededClient.setQueryData(workbenchBootstrapQueryKey('test-user', 'project-1'), {
      userId: 'test-user',
      projectId: 'project-1',
      requestedFileId: null,
      startedAt: Date.now(),
      promise: Promise.resolve({
        data: {
          project: { id: 'project-1', name: '测试作品' },
          files: [],
          initial_file: null,
          chat_session: {
            id: 'session-boot',
            user_id: 'test-user',
            project_id: 'project-1',
            title: 'AI 助手对话',
            is_active: true,
            message_count: 25,
            created_at: '2026-11-26T07:00:00Z',
            updated_at: '2026-11-26T08:00:00Z',
          },
          recent_messages: bootMessages,
          has_more_messages: true,
        },
        usedFallback: false,
        fileTreeReady: true,
        chatReady: true,
      }),
      fileTreeConsumed: false,
      chatConsumed: false,
    })

    rtlRender(<QueryClientProvider client={seededClient}><ChatPanel /></QueryClientProvider>)

    const loadEarlierBtn = await screen.findByTestId('chat-load-earlier-messages')
    expect(loadEarlierBtn).toBeInTheDocument()
    // Zero duplicate GET /chat/session/project-1/recent calls on initial boot!
    expect(vi.mocked(getRecentMessages)).not.toHaveBeenCalled()

    const expandedHistory = Array.from({ length: 35 }, (_, index) => ({
      id: `older-msg-${index}`,
      session_id: 'session-boot',
      role: 'user' as const,
      content: `更早的对话消息 ${index}`,
      created_at: `2026-11-26T07:${String(index).padStart(2, '0')}:00Z`,
    }))
    vi.mocked(getRecentMessages).mockResolvedValueOnce(expandedHistory as never)

    fireEvent.click(loadEarlierBtn)

    await waitFor(() => {
      expect(vi.mocked(getRecentMessages)).toHaveBeenCalledTimes(1)
      expect(vi.mocked(getRecentMessages)).toHaveBeenCalledWith('project-1', 51, { beforeId: 'boot-msg-1', sessionId: 'session-boot' })
    })
    await waitFor(() => {
      const lastProps = mockMessageList.mock.calls.at(-1)?.[0] as { messages?: Array<{ id: string }> }
      expect(lastProps.messages).toHaveLength(36)
      expect(lastProps.messages?.[0]?.id).toBe('older-msg-0')
      expect(lastProps.messages?.[35]?.id).toBe('boot-msg-1')
    })
    // Exactly 35 older messages returned (< 36), so button disappears cleanly with no spurious extra page.
    await waitFor(() => {
      expect(screen.queryByTestId('chat-load-earlier-messages')).not.toBeInTheDocument()
    })
  })

  it('disables Load earlier messages while streaming so active/optimistic messages cannot be clobbered', async () => {
    const { workbenchBootstrapQueryKey } = await import('../../lib/workbenchBootstrap')
    const seededClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    seededClient.setQueryData(workbenchBootstrapQueryKey('test-user', 'project-1'), {
      userId: 'test-user',
      projectId: 'project-1',
      requestedFileId: null,
      startedAt: Date.now(),
      promise: Promise.resolve({
        data: {
          project: { id: 'project-1', name: '测试作品' },
          files: [],
          initial_file: null,
          chat_session: null,
          recent_messages: [
            {
              id: 'boot-msg-1',
              session_id: 'session-boot',
              role: 'user' as const,
              content: '已有消息',
              created_at: '2026-11-26T08:00:00Z',
            },
          ],
          has_more_messages: true,
        },
        usedFallback: false,
        fileTreeReady: true,
        chatReady: true,
        initialFileStatus: 'missing',
      }),
      settled: true,
      fileTreeConsumed: false,
      chatConsumed: false,
    })

    mockAgentStreamState.isStreaming = true
    try {
      rtlRender(<QueryClientProvider client={seededClient}><ChatPanel /></QueryClientProvider>)

      const loadEarlierBtn = await screen.findByTestId('chat-load-earlier-messages')
      expect(loadEarlierBtn).toBeDisabled()
      fireEvent.click(loadEarlierBtn)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(vi.mocked(getRecentMessages)).not.toHaveBeenCalled()
    } finally {
      mockAgentStreamState.isStreaming = false
    }
  })

  it('invalidates an in-flight Load earlier messages request when startRound sends a new message (P1-2)', async () => {
    const { workbenchBootstrapQueryKey } = await import('../../lib/workbenchBootstrap')
    const seededClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    seededClient.setQueryData(workbenchBootstrapQueryKey('test-user', 'project-1'), {
      userId: 'test-user',
      projectId: 'project-1',
      requestedFileId: null,
      startedAt: Date.now(),
      promise: Promise.resolve({
        data: {
          project: { id: 'project-1', name: '测试作品' },
          files: [],
          initial_file: null,
          chat_session: null,
          recent_messages: [
            {
              id: 'boot-msg-1',
              session_id: 'session-boot',
              role: 'assistant' as const,
              content: '已有最新回复',
              created_at: '2026-11-26T08:00:00Z',
            },
          ],
          has_more_messages: true,
        },
        usedFallback: false,
        fileTreeReady: true,
        chatReady: true,
        initialFileStatus: 'missing',
      }),
      settled: true,
      fileTreeConsumed: false,
      chatConsumed: false,
    })

    let resolveOlder!: (messages: unknown[]) => void
    vi.mocked(getRecentMessages).mockImplementationOnce(
      () => new Promise((resolve) => { resolveOlder = resolve }) as never,
    )

    rtlRender(<QueryClientProvider client={seededClient}><ChatPanel /></QueryClientProvider>)

    const loadEarlierBtn = await screen.findByTestId('chat-load-earlier-messages')
    fireEvent.click(loadEarlierBtn)

    await waitFor(() => {
      expect(vi.mocked(getRecentMessages)).toHaveBeenCalledWith('project-1', 51, { beforeId: 'boot-msg-1', sessionId: 'session-boot' })
    })

    // User sends a new message while Load earlier messages is still in flight; startRound runs
    // and sendLockRef clears after setTimeout(0) (simulating a fast round completion/error).
    await act(async () => {
      await lastMessageInputProps().onSend('刚发出的新指令', [])
      await new Promise((resolve) => setTimeout(resolve, 10))
    })

    await waitFor(() => {
      const props = mockMessageList.mock.calls.at(-1)?.[0] as { messages?: Array<{ content: string }> }
      expect(props.messages?.map((m) => m.content)).toEqual(['已有最新回复', '刚发出的新指令'])
    })

    // Stale in-flight Load earlier response finally resolves without the new user message -> MUST be ignored!
    await act(async () => {
      resolveOlder([
        {
          id: 'older-msg-0',
          session_id: 'session-boot',
          role: 'user',
          content: '更早的旧消息',
          created_at: '2026-11-26T07:00:00Z',
        },
        {
          id: 'boot-msg-1',
          session_id: 'session-boot',
          role: 'assistant',
          content: '已有最新回复',
          created_at: '2026-11-26T08:00:00Z',
        },
      ])
      await Promise.resolve()
    })

    const afterLateProps = mockMessageList.mock.calls.at(-1)?.[0] as { messages?: Array<{ content: string }> }
    expect(afterLateProps.messages?.map((m) => m.content)).toEqual(['已有最新回复', '刚发出的新指令'])

    // Subsequent click on Load earlier messages merges older history by prepending while preserving the new user message!
    vi.mocked(getRecentMessages).mockResolvedValueOnce([
      {
        id: 'older-msg-0',
        session_id: 'session-boot',
        role: 'user',
        content: '更早的旧消息',
        created_at: '2026-11-26T07:00:00Z',
      },
      {
        id: 'boot-msg-1',
        session_id: 'session-boot',
        role: 'assistant',
        content: '已有最新回复',
        created_at: '2026-11-26T08:00:00Z',
      },
    ] as never)

    fireEvent.click(screen.getByTestId('chat-load-earlier-messages'))

    await waitFor(() => {
      const mergedProps = mockMessageList.mock.calls.at(-1)?.[0] as { messages?: Array<{ content: string }> }
      expect(mergedProps.messages?.map((m) => m.content)).toEqual([
        '更早的旧消息',
        '已有最新回复',
        '刚发出的新指令',
      ])
    })
  })

  it('clears currentAgentSessionIdRef when switching to a session-less project so backend message hydration does not filter by the previous project session', async () => {
    const { workbenchBootstrapQueryKey } = await import('../../lib/workbenchBootstrap')
    testQueryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    testQueryClient.setQueryData(workbenchBootstrapQueryKey('test-user', 'project-1'), {
      userId: 'test-user',
      projectId: 'project-1',
      requestedFileId: null,
      startedAt: Date.now(),
      promise: Promise.resolve({
        data: {
          project: { id: 'project-1', name: '有会话作品' },
          files: [],
          initial_file: null,
          chat_session: {
            id: 'session-project-1',
            user_id: 'test-user',
            project_id: 'project-1',
            title: 'AI 助手对话',
            is_active: true,
            message_count: 1,
            created_at: '2026-11-26T07:00:00Z',
            updated_at: '2026-11-26T08:00:00Z',
          },
          recent_messages: [
            {
              id: 'p1-msg-1',
              session_id: 'session-project-1',
              role: 'assistant' as const,
              content: '项目1历史',
              created_at: '2026-11-26T08:00:00Z',
            },
          ],
          has_more_messages: false,
        },
        usedFallback: false,
        fileTreeReady: true,
        chatReady: true,
        initialFileStatus: 'missing',
      }),
      settled: true,
      fileTreeConsumed: false,
      chatConsumed: false,
    })

    const { rerender } = rtlRender(nextChatPanel())
    await waitFor(() => {
      const props = mockMessageList.mock.calls.at(-1)?.[0] as { messages?: Array<{ id: string }> }
      expect(props.messages?.map((m) => m.id)).toEqual(['p1-msg-1'])
    })

    // Switch to project-2 which has NO chat_session yet
    testQueryClient.setQueryData(workbenchBootstrapQueryKey('test-user', 'project-2'), {
      userId: 'test-user',
      projectId: 'project-2',
      requestedFileId: null,
      startedAt: Date.now(),
      promise: Promise.resolve({
        data: {
          project: { id: 'project-2', name: '空白新作品' },
          files: [],
          initial_file: null,
          chat_session: null,
          recent_messages: [],
          has_more_messages: false,
        },
        usedFallback: false,
        fileTreeReady: true,
        chatReady: true,
        initialFileStatus: 'missing',
      }),
      settled: true,
      fileTreeConsumed: false,
      chatConsumed: false,
    })

    mockProjectState.currentProjectId = 'project-2'
    mockProjectState.currentProject = { id: 'project-2', name: '空白新作品' }
    rerender(nextChatPanel())

    await waitFor(() => {
      expect(capturedUseAgentStream.options).not.toBeNull()
    })

    vi.mocked(getRecentMessages).mockResolvedValueOnce([
      {
        id: 'p2-backend-assistant',
        session_id: 'session-project-2',
        role: 'assistant',
        content: '项目2首条回复',
        tool_calls: null,
        metadata: null,
        created_at: '2026-11-26T09:00:00Z',
      },
    ] as never)

    await act(async () => {
      const options = capturedUseAgentStream.options as {
        onComplete?: (segments: unknown[]) => Promise<void>
      }
      await options.onComplete?.([{ type: 'content', id: 'seg-1', content: '项目2首条回复' }])
    })

    await waitFor(() => {
      const props = mockMessageList.mock.calls.at(-1)?.[0] as {
        messages?: Array<{ backendMessageId?: string; content: string }>
      }
      expect(props.messages?.at(-1)?.backendMessageId).toBe('p2-backend-assistant')
    })
  })
})

describe('mergeEarlierHistoryMessages', () => {
  const makeMsg = (
    id: string,
    iso: string,
    overrides: Partial<Message> = {},
  ): Message => ({
    id,
    role: 'user',
    content: id,
    timestamp: new Date(iso),
    ...overrides,
  })

  it('prepends strictly earlier messages anchored to currentMessages[0]', () => {
    const current = [
      makeMsg('m3', '2026-11-26T08:03:00Z', { backendMessageId: 'm3' }),
      makeMsg('m4', '2026-11-26T08:04:00Z', { backendMessageId: 'm4' }),
    ]
    const fetched = [
      makeMsg('m1', '2026-11-26T08:01:00Z', { backendMessageId: 'm1' }),
      makeMsg('m2', '2026-11-26T08:02:00Z', { backendMessageId: 'm2' }),
      makeMsg('m3', '2026-11-26T08:03:00Z', { backendMessageId: 'm3' }),
      makeMsg('m4', '2026-11-26T08:04:00Z', { backendMessageId: 'm4' }),
    ]

    const merged = mergeEarlierHistoryMessages(fetched, current)
    expect(merged.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4'])
  })

  it('matches currentMessages[0] via backendMessageId when local id differs', () => {
    const current = [
      makeMsg('local-ai-1', '2026-11-26T08:03:00Z', { role: 'assistant', backendMessageId: 'db-3' }),
      makeMsg('user-opt-4', '2026-11-26T08:04:00Z'),
    ]
    const fetched = [
      makeMsg('db-1', '2026-11-26T08:01:00Z', { backendMessageId: 'db-1' }),
      makeMsg('db-2', '2026-11-26T08:02:00Z', { backendMessageId: 'db-2' }),
      makeMsg('db-3', '2026-11-26T08:03:00Z', { role: 'assistant', backendMessageId: 'db-3' }),
    ]

    const merged = mergeEarlierHistoryMessages(fetched, current)
    expect(merged.map((m) => m.id)).toEqual(['db-1', 'db-2', 'local-ai-1', 'user-opt-4'])
  })

  it('returns currentMessages unchanged when >35 new messages push currentMessages[0] outside the fetched window', () => {
    const current = [
      makeMsg('m1', '2026-11-26T08:01:00Z', { backendMessageId: 'm1' }),
      makeMsg('user-opt-40', '2026-11-26T08:40:00Z'),
      makeMsg('local-ai-41', '2026-11-26T08:41:00Z', { role: 'assistant', backendMessageId: 'db-41' }),
    ]
    // Fetched window (e.g. last 50) no longer contains m1; it starts at db-40 (which has a different ID from user-opt-40)
    // and overlaps at db-41. Must NOT slice at db-41 and prepend db-40 ahead of m1!
    const fetched = [
      makeMsg('db-40', '2026-11-26T08:40:00Z', { backendMessageId: 'db-40' }),
      makeMsg('db-41', '2026-11-26T08:41:00Z', { role: 'assistant', backendMessageId: 'db-41' }),
    ]

    const merged = mergeEarlierHistoryMessages(fetched, current)
    expect(merged).toBe(current)
    expect(merged.map((m) => m.id)).toEqual(['m1', 'user-opt-40', 'local-ai-41'])
  })

  it('returns currentMessages unchanged when fetchedHistory has zero overlap and is not strictly older', () => {
    const current = [
      makeMsg('m1', '2026-11-26T08:01:00Z', { backendMessageId: 'm1' }),
      makeMsg('user-opt-55', '2026-11-26T08:55:00Z'),
    ]
    const fetchedNewer = [
      makeMsg('db-55', '2026-11-26T08:55:00Z', { backendMessageId: 'db-55' }),
      makeMsg('db-56', '2026-11-26T08:56:00Z', { backendMessageId: 'db-56' }),
    ]
    expect(mergeEarlierHistoryMessages(fetchedNewer, current)).toBe(current)

    const fetchedEqualTs = [
      makeMsg('db-eq', '2026-11-26T08:01:00Z', { backendMessageId: 'db-eq' }),
    ]
    expect(mergeEarlierHistoryMessages(fetchedEqualTs, current)).toBe(current)

    const fetchedInvalidTs = [
      makeMsg('db-bad', 'invalid-date', { backendMessageId: 'db-bad' }),
    ]
    expect(mergeEarlierHistoryMessages(fetchedInvalidTs, current)).toBe(current)
  })

  it('prepends disjoint fetchedHistory only when every fetched message is strictly older than currentMessages[0]', () => {
    const current = [
      makeMsg('user-opt-10', '2026-11-26T08:10:00Z'),
    ]
    const strictlyOlder = [
      makeMsg('db-1', '2026-11-26T08:01:00Z', { backendMessageId: 'db-1' }),
      makeMsg('db-2', '2026-11-26T08:02:00Z', { backendMessageId: 'db-2' }),
    ]

    const merged = mergeEarlierHistoryMessages(strictlyOlder, current)
    expect(merged.map((m) => m.id)).toEqual(['db-1', 'db-2', 'user-opt-10'])
  })

  it('handles empty currentMessages or empty fetchedHistory safely', () => {
    const sample = [makeMsg('m1', '2026-11-26T08:01:00Z')]
    expect(mergeEarlierHistoryMessages(sample, [])).toBe(sample)
    expect(mergeEarlierHistoryMessages([], sample)).toBe(sample)
  })
})
