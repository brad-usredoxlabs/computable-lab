import { test, expect } from '@playwright/test'

const runId = 'RUN-fresh-conversation'
const stamp = '2026-11-19T19:00:00Z'
const run = {
  recordId: runId,
  schemaId: 'https://computable-lab.com/schema/computable-lab/run.schema.yaml',
  payload: { kind: 'run', recordId: runId, title: 'Fresh conversation', studyId: 'STU-scratch', status: 'planned', createdAt: stamp, createdBy: 'USR-BRAD' },
  meta: { contentSha: 'new-run-r1' },
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`a fresh run loads its conversation and can send at ${viewport.width}px`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport })
    const page = await context.newPage()
    const reads: string[] = [], posts: Array<{ scope?: string; content: string }> = []
    let requestBody: any
    const thread = { endpoint: 'event-editor', userId: 'USR-BRAD', messages: [] as any[], mentions: [], updatedAt: stamp }
    // A new laptop/tab has no saved active conversation or thread-id map.
    await page.addInitScript(() => localStorage.setItem('cl.currentUserId', 'USR-BRAD'))
    await page.route('**/api/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname
      if (path === `/api/ui/record/${runId}`) return route.fulfill({ json: { record: run, uiSpec: null, schema: null } })
      if (path === `/api/records/${runId}`) return route.fulfill({ json: { record: run } })
      if (path === '/api/session') return route.fulfill({ json: { session: null } })
      if (path.startsWith('/api/ai/threads/')) {
        if (path.endsWith('/threads')) return route.fulfill({ json: { threads: [] } })
        if (request.method() === 'GET') {
          if (path.endsWith('/event-editor')) reads.push(request.headers()['x-cl-thread-scope'])
        } else {
          const message = request.postDataJSON().message
          posts.push({ scope: request.headers()['x-cl-thread-scope'], content: message.content })
          thread.messages.push({ ...message, createdAt: stamp })
        }
        return route.fulfill({ json: thread })
      }
      if (path === '/api/ai/assist/stream') {
        requestBody = request.postDataJSON()
        const events = [{ type: 'text_delta', delta: 'Your new run is ready.' }, { type: 'done', result: { success: true, notes: ['Your new run is ready.'] } }]
        return route.fulfill({ contentType: 'text/event-stream', body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') })
      }
      if (request.method() !== 'GET') return route.fulfill({ json: {} })
      return route.continue()
    })
    await page.goto(`/runs/${runId}`)
    await expect(page.getByRole('main', { name: 'Deck stage' })).toBeVisible()
    if (viewport.width < 600) await page.getByRole('button', { name: 'Show panel', exact: true }).click()
    const input = page.getByRole('textbox', { name: 'Message', exact: true })
    await input.fill('Help me plan this new run')
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await expect(send).toBeEnabled()
    await expect(page.getByText('Loading conversation…', { exact: true })).toHaveCount(0)
    await expect.poll(() => reads).toContain(runId)
    await send.click()
    await expect.poll(() => requestBody?.context?.runId).toBe(runId)
    await expect(page.getByRole('log', { name: 'Conversation' })).toContainText('Your new run is ready.')
    await expect.poll(() => posts.some(post => post.scope === runId && post.content === 'Help me plan this new run')).toBe(true)
    await page.reload()
    if (viewport.width < 600) await page.getByRole('button', { name: 'Show panel', exact: true }).click()
    await expect(page.getByRole('log', { name: 'Conversation' })).toContainText('Help me plan this new run')
    await input.fill('Continue planning')
    await expect(send).toBeEnabled()
    await context.close()
  })
}
