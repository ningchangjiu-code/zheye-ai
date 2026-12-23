import { test, expect } from '@playwright/test'
import { mockResponsiveApp } from './fixtures-responsive'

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
  await page.route(`${base}/recent**`, route => route.fulfill({ json: messages }))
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
