import { test, expect } from '@playwright/test'
import { mockResponsiveApp } from './fixtures-responsive'

test('legacy model picker discovers ten IDs and keeps the clicked model through reload', async ({ page }) => {
  await mockResponsiveApp(page)
  const profile = {
    id: 'legacy', model: 'GPT', provider: 'gateway', base_url: 'https://models.example/v1',
    api_key_set: true, reasoning_efforts: [], available_models: {},
  }
  const models = Array.from({ length: 10 }, (_, index) => `example-${index}`)
  await page.route('**/api/auth/me/model-connection', route => route.fulfill({
    json: { active_id: profile.id, profiles: [profile] },
  }))
  let refreshes = 0
  await page.route('**/api/auth/me/model-connection/models', route => {
    refreshes++
    profile.available_models = Object.fromEntries(models.map(model => [model, {
      supports_tools: true, supports_vision: false, reasoning_efforts: ['low', 'high'],
    }]))
    return route.fulfill({ json: { models } })
  })
  let sent: unknown
  await page.route('**/api/v1/agent/stream', route => {
    sent = route.request().postDataJSON().metadata
    return route.fulfill({ contentType: 'text/event-stream', body: 'event: done\ndata: {}\n\n' })
  })
  await page.goto('/project/responsive-project-0')
  await page.getByRole('button', { name: /选择模型.*GPT/ }).click()
  await expect(page.getByRole('button', { name: /example-/ })).toHaveCount(10)
  await page.getByPlaceholder('搜索模型或服务商').fill('example-9')
  await page.getByRole('button', { name: /example-9/ }).click()
  await page.getByTestId('model-effort').selectOption('high')
  await page.reload()
  await page.getByRole('button', { name: /选择模型.*example-9/ }).click()
  await expect(page.getByTestId('model-effort')).toHaveValue('high')
  await page.keyboard.press('Escape')
  const input = page.getByTestId('chat-input')
  await input.fill('整理人物资料')
  await input.press('Enter')
  await expect.poll(() => sent).toMatchObject({
    model_connection_id: 'legacy', model_provider: 'gateway', model: 'example-9', reasoning_effort: 'high',
  })
  expect(refreshes).toBe(1)
})

test('creation prompts preserve drafts and records appear in the right project panels', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 850 })
  await mockResponsiveApp(page)
  const files = [
    { id: 'one', file_type: 'character', title: '林岚' },
    { id: 'two', file_type: 'lore', title: '守塔禁令' },
    { id: 'three', file_type: 'document', title: '雾夜构想' },
    { id: 'four', file_type: 'document', title: '旧约', metadata: {
      story_intelligence: { kind: 'relationship', from: '林岚', to: '沈舟', chapter: '第10章' },
    } },
    { id: 'five', file_type: 'document', title: '守塔', metadata: {
      story_intelligence: { kind: 'event', chapter: '第2章' },
    } },
  ]
  await page.route('**/api/v1/projects/*/file-tree', route => route.fulfill({ json: { tree: files } }))
  let sent = ''
  await page.route('**/api/v1/agent/stream', route => {
    sent = route.request().postDataJSON().message
    return route.fulfill({ contentType: 'text/event-stream', body: 'event: done\ndata: {}\n\n' })
  })
  await page.goto('/project/responsive-project-0')
  const input = page.getByTestId('chat-input')
  await input.fill('冬至时林岚独自守塔。')
  const panel = page.locator('.fy-right-panel')
  for (const [tab, title] of [['人物资料', '林岚'], ['创作笔记', '雾夜构想'], ['故事设定', '守塔禁令']]) {
    await panel.getByRole('tab', { name: tab }).click()
    await expect(panel.locator('.fy-reference-row')).toHaveText([title])
  }
  await panel.getByRole('button', { name: '用 AI 创建' }).click()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue(/^冬至时林岚独自守塔。\n.*创建.*故事设定/)
  expect(sent).toBe('')
  await input.press('Enter')
  await expect.poll(() => sent).toContain('故事设定')
  await panel.getByRole('tab', { name: '剧情与伏笔' }).click()
  await panel.getByRole('tab', { name: '时间线' }).click()
  await expect(panel.locator('.fy-story-timeline-row strong')).toHaveText(['守塔', '旧约'])
  await panel.getByRole('tab', { name: '关系图' }).click()
  await expect(panel.getByRole('img', { name: '包含 2 个角色和 1 条关系' })).toBeVisible()
  await panel.getByRole('button', { name: '用 AI 创建' }).click()
  await expect(input).toHaveValue(/人物关系图/)
})

test('editing a saved question forks it with original references and current model', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 850 })
  await mockResponsiveApp(page)
  const project = 'responsive-project-0'
  const base = `**/api/v1/chat/session/${project}`
  const session = { id: 'old', project_id: project, title: '旧设定', message_count: 2 }
  const messages = [
    { id: 'u', role: 'user', content: '谁在守塔？' },
    { id: 'a', role: 'assistant', content: '林岚在守塔。' },
  ].map(row => ({ ...row, session_id: session.id, created_at: new Date().toISOString() }))
  await page.route(base, route => route.fulfill({ json: session }))
  await page.route(`${base}/history/old/recent**`, route => route.fulfill({ json: messages }))
  await page.route(`${base}/history/fork/recent**`, route => route.fulfill({ json: [] }))
  await page.route('**/api/auth/me/model-connection', route => route.fulfill({ json: {
    profiles: [
      { id: 'one', provider: 'A', model: 'first', reasoning_efforts: [], api_key_set: true },
      { id: 'two', provider: 'B', model: 'second', reasoning_efforts: ['low', 'high'], api_key_set: true },
    ],
  } }))
  let branch: unknown
  await page.route(`${base}/history/old/branch`, route => {
    branch = route.request().postDataJSON()
    return route.fulfill({ json: { session: { ...session, id: 'fork', message_count: 0 },
      question: messages[0].content, references: { selected_text: '原始选段', attached_file_ids: ['draft-0'] } } })
  })
  let sent: unknown
  await page.route('**/api/v1/agent/stream', route => {
    sent = route.request().postDataJSON()
    return route.fulfill({ contentType: 'text/event-stream', body: 'event: done\ndata: {"session_id":"fork"}\n\n' })
  })
  await page.goto(`/project/${project}`)
  await page.getByRole('button', { name: /选择模型.*first/ }).click()
  await page.getByRole('button', { name: /second/ }).click()
  await page.getByTestId('model-effort').selectOption('high')
  await page.keyboard.press('Escape')
  await page.getByTitle('编辑消息并创建分支').click()
  await page.getByLabel('编辑消息', { exact: true }).fill('守塔人和船长是什么关系？')
  await page.getByRole('button', { name: '在新分支发送' }).click()
  await expect.poll(() => sent).toMatchObject({
    session_id: 'fork', selected_text: '原始选段', message: '守塔人和船长是什么关系？',
    metadata: { model_connection_id: 'two', model_provider: 'B', model: 'second', reasoning_effort: 'high', attached_file_ids: ['draft-0'] },
  })
  expect(branch).toMatchObject({ mode: 'retry', message_id: 'u' })
})

test('dropping onto conversation history and pasting into the composer submits both parsed files', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 850 })
  await mockResponsiveApp(page)
  let count = 0
  await page.route('**/api/v1/projects/*/chat-attachments', route => {
    count++
    return route.fulfill({ json: { id: 'upload-' + count, skipped: [], entries: [
      { id: 'doc-' + count, path: '资料/人物.md', preview: '林岚', chars: 2 },
    ] } })
  })
  let ids: string[] = []
  await page.route('**/api/v1/agent/stream', route => {
    ids = route.request().postDataJSON().metadata.chat_attachment_ids
    return route.fulfill({ contentType: 'text/event-stream', body: 'event: done\ndata: {}\n\n' })
  })
  await page.goto('/project/responsive-project-0')
  const feed = page.getByTestId('message-list')
  const input = page.getByTestId('chat-input')
  await input.waitFor()
  const files = await page.evaluateHandle(() => {
    const data = new DataTransfer()
    data.items.add(new File(['林岚'], '人物.md', { type: 'text/markdown' }))
    return data
  })
  await feed.dispatchEvent('dragenter', { dataTransfer: files })
  await expect(page.getByText('松开鼠标，添加到当前对话')).toBeVisible()
  await feed.dispatchEvent('drop', { dataTransfer: files })
  await expect(page.getByText('已解析 1 份')).toBeVisible()
  await input.evaluate(element => {
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File(['林岚改稿'], '人物改稿.md', { type: 'text/markdown' }))
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(page.getByText('人物改稿.md')).toBeVisible()
  await expect(page.getByText('已解析 1 份')).toHaveCount(2)
  await input.fill('比较两个版本')
  await input.press('Enter')
  await expect.poll(() => ids).toEqual(['upload-1', 'upload-2'])
})
test('preview opens the full archive member and validation returns the draft with attachments', async ({ page }) => {
  await mockResponsiveApp(page)
  const path = '**/api/v1/projects/*/chat-attachments'
  await page.route(path, route => route.fulfill({ json: {
    id: 'archive', skipped: ['unsupported.bin'], entries: [
      { id: 'chapter', path: '正文/01.md', preview: '开头', chars: 2300 },
      { id: 'note', path: '设定/人物.md', preview: '人物', chars: 22 },
    ],
  } }))
  await page.route(path + '/chapter?content=true', route => route.fulfill({ body: '开头和末尾原文' }))
  await page.route(path + '/note?content=true', route => route.fulfill({ body: '守塔人的笔记' }))
  let attempts = 0
  await page.route('**/api/v1/agent/stream', route => {
    attempts++
    return route.fulfill({ status: 422, json: {
      error_code: 'ERR_VALIDATION_ERROR', error_detail: '所选模型不支持视觉理解，请切换视觉模型后重试。',
    } })
  })
  await page.goto('/project/responsive-project-0')
  const input = page.getByTestId('chat-input')
  await input.waitFor()
  await page.locator('input[type="file"][accept*=".zip"][accept*=".png"]').setInputFiles({
    name: '资料.zip', mimeType: 'application/zip', buffer: Buffer.from('archive'),
  })
  await page.getByText('资料.zip').click()
  await expect(page.getByText('开头和末尾原文')).toBeVisible()
  await page.getByLabel('包内路径').selectOption('note')
  await expect(page.getByText('守塔人的笔记')).toBeVisible()
  await page.keyboard.press('Escape')
  await input.fill('分析人物关系')
  await input.press('Enter')
  await expect(page.getByText(/所选模型不支持视觉理解/)).toBeVisible()
  await expect(input).toHaveValue('分析人物关系')
  await expect(page.getByText('资料.zip')).toBeVisible()
  expect(attempts).toBe(1)
})

test('focus restores the same conversation and both panel preferences',async({page})=>{
  await page.setViewportSize({width:1440,height:860})
  await mockResponsiveApp(page)
  await page.goto('/project/responsive-project-0')
  const input=page.getByTestId('chat-input')
  await input.waitFor()
  await input.fill('还没决定要不要写这个情节')
  const files=page.locator('#workbench-sidebar')
  await page.getByTestId('folio-files').click()
  await expect(files).toBeHidden()
  await page.keyboard.press('F8')
  await expect(input).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(input).toHaveValue('还没决定要不要写这个情节')
  await expect(files).toBeHidden()
  await page.getByTestId('folio-files').click()
  await expect(files).toBeVisible()
  await page.getByTestId('folio-chat').click()
  await page.getByTestId('empty-state-ask-ai').click()
  await expect(input).toBeVisible()
  await page.setViewportSize({width:390,height:840})
  await page.locator('#chat-tab').click()
  await expect(input).toHaveValue('还没决定要不要写这个情节')
})
test('changing view keeps an open manuscript and renders a single writing column',async({page})=>{
  await page.setViewportSize({width:1280,height:800})
  await mockResponsiveApp(page)
  const body='我爸死后的第三年，开始给我寄明信片。'
  await page.route('**/api/v1/files/draft-0*',route=>route.fulfill({json:{id:'draft-0',project_id:'responsive-project-0',title:'第一章　明日来信',file_type:'draft',content:body,parent_id:'folder-drafts',metadata:null,version:1,updated_at:new Date().toISOString()}}))
  await page.goto('/project/responsive-project-0?file=draft-0')
  const text=page.locator('textarea.editor-content')
  await expect(text).toHaveValue(body,{timeout:12500})
  await page.getByTestId('folio-focus').click()
  await expect(page.locator('#workbench-editor')).toBeVisible()
  await expect(page.getByTestId('chat-input')).toBeHidden()
  await expect(page.locator('#workbench-sidebar')).toBeHidden()
  await expect(text).toHaveValue(body)
  await page.getByTestId('folio-theme').click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  expect((await text.boundingBox())!.width).toBeGreaterThan(620)
  await page.keyboard.press('Escape')
  await expect(text).toHaveValue(body)
})

test('wide workspace balances legacy splits, remembers resizing and previews the live draft', async ({ page }) => {
  await page.setViewportSize({ width: 2030, height: 980 })
  await mockResponsiveApp(page)
  await page.addInitScript(() => {
    const key = 'folio-panel-layout:responsive-user:responsive-project-0:desktop'
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      'workbench-sidebar': 23.4, 'workbench-editor': 44.6, 'workbench-chat': 32,
    }))
  })
  await page.route('**/api/v1/files/draft-0*', route => route.fulfill({ json: {
    id: 'draft-0', project_id: 'responsive-project-0', title: '第一章', file_type: 'draft',
    content: '旧稿', parent_id: 'folder-drafts', revision: 1, updated_at: new Date().toISOString(),
  } }))
  await page.goto('/project/responsive-project-0?file=draft-0')
  const text = page.locator('textarea.editor-content')
  const files = page.locator('#workbench-sidebar')
  const assistant = page.locator('#workbench-chat')
  await expect(text).toHaveValue('旧稿')
  expect((await files.boundingBox())!.width).toBeLessThanOrEqual(305)
  expect((await page.locator('#workbench-editor').boundingBox())!.width).toBeGreaterThan(1200)
  const initialWidth = (await assistant.boundingBox())!.width
  expect(initialWidth).toBeLessThanOrEqual(481)
  await page.getByTestId('folio-files').click()
  await expect(files).toBeHidden()
  expect(Math.abs((await assistant.boundingBox())!.width - initialWidth)).toBeLessThan(2)
  await page.getByTestId('folio-files').click()
  await page.locator('.fy-split-chat').press('ArrowLeft')
  const resized = (await assistant.boundingBox())!.width
  expect(resized).toBeGreaterThan(initialWidth)
  await page.reload()
  await expect(text).toHaveValue('旧稿')
  expect(Math.abs((await assistant.boundingBox())!.width - resized)).toBeLessThan(2)
  await text.fill('新增内容，尚未保存。')
  const preview = assistant.getByRole('tab', { name: '阅读预览' })
  await preview.click()
  await expect(preview.locator('span')).toBeVisible()
  const reading = page.getByRole('region', { name: '阅读正文' })
  await expect(reading).toContainText('新增内容，尚未保存。')
  expect((await reading.getByRole('article').boundingBox())!.width).toBeGreaterThan(resized - 50)
  await page.getByRole('button', { name: '增大预览字号' }).click()
  await expect(reading.getByRole('article')).toHaveCSS('font-size', '18px')
})
