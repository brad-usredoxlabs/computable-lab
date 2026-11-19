import { test, expect } from '@playwright/test'

// Full routed app with synthetic server state. Every mutation is intercepted.
// In particular, these tests never replace the scientist's real server session.
test('returning focus keeps the mounted editor, draft and history when the workspace is unchanged', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  const runId = 'RUN-focus-fixture', graphId = 'EVG-focus-fixture', threadId = 'thread-focus-fixture'
  const stamp = '2026-11-19T00:00:00Z'
  const tab = { id: `run:${runId}`, kind: 'run', runId, title: 'Focus test' }
  let tabs: unknown[] = [{ kind: 'run', runId, title: 'Focus test', activeRightPaneMode: 'ai' }]
  let gets = 0, puts = 0, recordReads = 0
  const thread = { endpoint: 'event-editor', userId: 'USR-BRAD', mentions: [], updatedAt: stamp, messages: Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `Earlier turn ${i}: ${'Conversation to keep in place. '.repeat(8)}`, createdAt: stamp })) }
  await page.addInitScript(({ runId, threadId, tab }) => {
    localStorage.setItem('cl.currentUserId', 'USR-BRAD')
    localStorage.setItem('cl-open-tabs:USR-BRAD', JSON.stringify({ tabs: [{ tab, activeRightPaneMode: 'ai', breadcrumb: [], contentHistory: [{ id: 'splash:earlier', kind: 'splash', title: 'Earlier' }, tab], contentCursor: 1 }], activeTabId: tab.id, history: [tab.id], historyCursor: 0 }))
    sessionStorage.setItem('cl.ai-thread-tab-ids', JSON.stringify({ [runId]: threadId }))
    sessionStorage.setItem('cl.ai-active-conversation', JSON.stringify({ endpoint: 'event-editor', scope: runId }))
  }, { runId, threadId, tab })
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname
    if (path === '/api/session') {
      if (request.method() === 'PUT') { puts++; tabs = request.postDataJSON().tabs }
      else { gets++; await new Promise(resolve => setTimeout(resolve, 50)) }
      // A newer timestamp with exactly the same content used to rebuild tabs
      // and echo another PUT, creating a cross-client refresh loop.
      return route.fulfill({ json: { session: { version: 1, userId: 'USR-BRAD', tabs, activeTabId: tab.id, updatedAt: new Date(Date.now() + gets * 60_000).toISOString() } } })
    }
    const run = { recordId: runId, schemaId: 'run', payload: { kind: 'run', recordId: runId, title: 'Focus test', studyId: 'STU-scratch', methodEventGraphId: graphId, status: 'planned', methodPlatform: 'manual', createdAt: stamp, createdBy: 'USR-BRAD' }, meta: { contentSha: 'run-r1' } }
    if (path === `/api/ui/record/${runId}`) { recordReads++; return route.fulfill({ json: { record: run, uiSpec: null, schema: null } }) }
    if (path === `/api/records/${runId}`) { recordReads++; return route.fulfill({ json: { record: run } }) }
    if (path === `/api/records/${graphId}`) { recordReads++; return route.fulfill({ json: { record: { recordId: graphId, schemaId: 'event-graph', payload: { kind: 'event-graph', id: graphId, runId, status: 'draft', events: [], labwares: [], links: { runId, studyId: 'STU-scratch' } }, meta: { contentSha: 'graph-r1' } } } }) }
    if (path.startsWith('/api/ai/threads/')) return route.fulfill({ json: path.endsWith('/threads') ? { threads: [{ threadId, title: 'Focus conversation', updatedAt: stamp, messageCount: thread.messages.length }] } : thread })
    if (request.method() !== 'GET') return route.fulfill({ json: {} })
    return route.continue()
  })
  await page.goto(`/runs/${runId}`)
  const deck = page.getByRole('main', { name: 'Deck stage' })
  const log = page.getByRole('log', { name: 'Conversation' })
  const input = page.getByRole('textbox', { name: 'Message', exact: true })
  await expect(deck).toBeVisible()
  await expect(log).toContainText('Earlier turn 19')
  await input.fill('Keep this unfinished instruction')
  await log.evaluate(el => { el.scrollTop = 100; el.dispatchEvent(new Event('scroll')) })
  await expect(page.getByRole('button', { name: 'Latest messages' })).toBeVisible()
  await page.evaluate(() => {
    (window as any).focusProof = { deck: document.querySelector('main[aria-label="Deck stage"]'), log: document.querySelector('[role="log"]'), input: document.querySelector('textarea'), scrollTop: document.querySelector('[role="log"]')!.scrollTop }
  })
  // Let the ordinary initial save debounce settle, outside the measurement.
  await page.waitForTimeout(650)
  const readsBefore = recordReads, putsBefore = puts
  for (let round = 0; round < 3; round++) {
    const getBefore = gets
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/session' && response.request().method() === 'GET'),
      page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')) }),
    ])
    await page.waitForTimeout(650)
    expect(gets).toBe(getBefore + 1)
    expect(puts).toBe(putsBefore)
    expect(recordReads).toBe(readsBefore)
    expect(await page.evaluate(() => {
      const saved = (window as any).focusProof
      return saved.deck === document.querySelector('main[aria-label="Deck stage"]') && saved.log === document.querySelector('[role="log"]') && saved.input === document.querySelector('textarea') && saved.scrollTop === saved.log.scrollTop
    })).toBe(true)
    await expect(input).toHaveValue('Keep this unfinished instruction')
  }
  // Actual changes from a second client still update the strip exactly once.
  tabs = [...tabs, { kind: 'record-edit', recordId: 'DOC-remote-focus', title: 'Remote addition', activeRightPaneMode: 'ai' }]
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('tab', { name: /Remote addition/ })).toBeVisible()
  await page.waitForTimeout(650)
  expect(puts).toBe(putsBefore)
  await context.close()
})
