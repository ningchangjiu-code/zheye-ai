import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { expect, test, type Route } from '@playwright/test'
import { mockResponsiveApp } from './fixtures-responsive'

async function multipart(route: Route) {
  const request = route.request()
  return new Response(request.postDataBuffer(), {
    headers: { 'content-type': request.headers()['content-type'] },
  }).formData()
}

test('resumes a million-character TXT without repeating acknowledged chunks or leaking it into another chat', async ({ page }) => {
  await mockResponsiveApp(page)
  const project = 'responsive-project-0'
  const chats = ['伏笔分析', '后续剧情'].map((title, index) => ({
    title, id: 'thread-' + index, user_id: 'responsive-user', project_id: project, message_count: 0,
  }))
  await page.addInitScript(({ project, chats }) => {
    const key = 'folio:threads:responsive-user:' + project
    if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify({ id: chats[0].id, tabs: chats }))
  }, { project, chats })
  await page.route(`**/api/v1/chat/session/${project}/history/thread-*`, route => {
    const id = route.request().url().split('/').at(-1)
    return route.fulfill({ json: chats.find(chat => chat.id === id) })
  })
  await page.route('**/api/v1/chat/session/*/history/*/recent**', route => route.fulfill({ json: [] }))
  const novel = '铜铃响过六次，林岚从塔楼拾起旧钥匙。\n'.repeat(61_000) + '书末的灯塔'
  const raw = Buffer.from(novel)
  const hash = (value: Buffer) => createHash('sha256').update(value).digest('hex')
  const size = 512 * 1024
  const received = new Map<number, Buffer>()
  const attempts: number[] = []
  let resumeCount = 0
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const fileName = '海边旧信.txt'
  await page.route('**/api/v1/uploads', async route => {
    const body = route.request().postDataJSON()
    expect(body).toMatchObject({ filename: fileName, sha256: hash(raw), size: raw.length })
    expect(body.scope).toMatch(/^chat:responsive-project-0:[0-9a-f]{64}$/)
    resumeCount++
    await route.fulfill({ json: { id: 'staging', chunk_size: size, received: [...received.keys()] } })
  })
  await page.route('**/api/v1/uploads/staging/*', async route => {
    const index = Number(route.request().url().split('/').at(-1))
    attempts.push(index)
    if (index !== 0 && resumeCount === 1) return route.fulfill({ status: 503 })
    const body = await multipart(route)
    const file = body.get('file') as File
    const compressed = Buffer.from(await file.arrayBuffer())
    expect(body.get('compressed')).toBe('true')
    const piece = gunzipSync(compressed)
    expect(body.get('sha256')).toBe(hash(piece))
    expect(hash(piece)).toBe(hash(raw.subarray(index * size, (index + 1) * size)))
    if (index !== 0) await gate
    received.set(index, piece)
    await route.fulfill({ status: 204 })
  })
  let completed = 0
  await page.route('**/api/v1/projects/*/chat-attachments', async route => {
    const form = await multipart(route)
    expect(form.get('upload_id')).toBe('staging')
    expect((form.get('file') as File).size).toBe(0)
    const assembled = Buffer.concat([...received.keys()].sort((a, b) => a - b).map(i => received.get(i)!))
    expect(hash(assembled)).toBe(hash(raw))
    completed++
    await route.fulfill({ json: { id: 'uploaded', skipped: [], entries: [{ id: 'novel', path: fileName, chars: novel.length }] } })
  })
  await page.goto('/project/' + project)
  await page.getByTestId('chat-input').waitFor()
  await page.locator('input[type="file"][accept*=".zip"][accept*=".png"]').setInputFiles({
    name: fileName, mimeType: 'text/plain', buffer: raw,
  })
  await expect(page.getByRole('progressbar', { name: fileName })).toHaveAttribute('value', String(size))
  await page.getByRole('button', { name: '暂停上传' }).click()
  await expect(page.getByText(/已暂停/)).toBeVisible()
  await page.getByRole('button', { name: '继续上传' }).click()
  await expect(page.getByText(/断点续传/)).toBeVisible()
  const tabs = page.getByRole('navigation', { name: '打开的对话' })
  await tabs.getByTitle(chats[1].title).click()
  await expect(page.getByText(fileName)).toHaveCount(0)
  release()
  await expect.poll(() => completed).toBe(1)
  await expect(page.getByText(fileName)).toHaveCount(0)
  await tabs.getByTitle(chats[0].title).click()
  await expect(page.getByText('已解析 1 份')).toBeVisible()
  await page.reload()
  await expect(page.getByText('已解析 1 份')).toBeVisible()
  expect(resumeCount).toBe(2)
  expect(attempts.filter(part => part === 0)).toHaveLength(1)
  expect(received.size).toBe(Math.ceil(raw.length / size))
  expect(completed).toBe(1)
})
