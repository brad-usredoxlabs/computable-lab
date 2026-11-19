import { test, expect } from '@playwright/test'

const runId = 'RUN-chat-layout-fixture'
const graphId = 'EVG-chat-layout-fixture'
const threadId = 'thread-chat-layout-fixture'
const stamp = '2026-11-19T01:00:00Z'
const run = { recordId: runId, schemaId: 'https://computable-lab.com/schema/computable-lab/run.schema.yaml', payload: { kind: 'run', recordId: runId, title: 'Phone conversation layout', studyId: 'STU-scratch', methodEventGraphId: graphId, status: 'planned', methodPlatform: 'manual', createdAt: stamp, createdBy: 'USR-BRAD' }, meta: { contentSha: 'run-layout-r1' } }
const graph = { recordId: graphId, schemaId: 'https://computable-lab.com/schema/computable-lab/event-graph.schema.yaml', payload: { kind: 'event-graph', id: graphId, runId, name: 'Phone conversation layout', status: 'draft', events: [], labwares: [], links: { runId, studyId: 'STU-scratch' } }, meta: { contentSha: 'graph-layout-r1' } }

for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }, { width: 390, height: 400 }]) {
  test(`conversation owns the phone pane at ${size.width}x${size.height}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: size, isMobile: true, hasTouch: true })
    const page = await context.newPage()
    const messages = [
      ...Array.from({ length: 14 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: `Earlier turn ${index}. ${'An earlier exchange about the experiment. '.repeat(5)}`, createdAt: stamp })),
      { role: 'system', content: 'Accepted 1 event', createdAt: stamp },
      { role: 'user', content: 'add 1ul of 1 mM clofibrate in DMSO', createdAt: stamp },
      { role: 'assistant', content: 'Which clofibrate stock should I use? Your selected wells are retained.', createdAt: stamp },
    ]
    const thread = { endpoint: 'event-editor', userId: 'USR-BRAD', messages, mentions: [], updatedAt: stamp }
    await page.addInitScript(({ runId, threadId }) => {
      sessionStorage.setItem('cl.ai-thread-tab-ids', JSON.stringify({ [runId]: threadId }))
      sessionStorage.setItem('cl.ai-active-conversation', JSON.stringify({ endpoint: 'event-editor', scope: runId }))
      localStorage.setItem('cl.currentUserId', 'USR-BRAD')
    }, { runId, threadId })
    // Real routed components, read-only synthetic API state; never mutate lab records.
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
      if (path === `/api/ui/record/${runId}`) return route.fulfill({ json: { record: run, uiSpec: null, schema: null } })
      if (path === `/api/records/${runId}`) return route.fulfill({ json: { record: run } })
      if (path === `/api/records/${graphId}`) return route.fulfill({ json: { record: graph } })
      if (path.startsWith('/api/ai/threads/')) {
        if (path.endsWith('/threads')) return route.fulfill({ json: { threads: [{ threadId, title: 'Clofibrate conversation', updatedAt: stamp, messageCount: messages.length }] } })
        return route.fulfill({ json: thread })
      }
      if (route.request().method() !== 'GET') return route.fulfill({ json: {} })
      return route.continue()
    })
    await page.goto(`/runs/${runId}`)
    // Wait for the native editor, beyond the route's temporary loading shell.
    await expect(page.getByRole('main', { name: 'Deck stage' })).toBeVisible()
    await expect(page.getByTestId('surface-focus-header')).toContainText('Working focus')
    const pane = page.getByTestId('harness-chat-pane')
    const log = page.getByRole('log', { name: 'Conversation' })
    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    await expect(log).toContainText('Which clofibrate stock should I use?')
    await page.getByRole('button', { name: 'Show panel', exact: true }).tap()
    await expect(page.getByRole('button', { name: 'Hide panel', exact: true })).toBeVisible()
    await expect(page.locator('.cl-workspace__toolbar')).toHaveCount(0)
    await expect(page.getByTestId('mode-toggle')).not.toBeVisible()
    await expect(page.getByTestId('sources-strip-add')).toHaveCount(0)
    await expect(page.getByText(/Open a viewer in/)).toHaveCount(0)
    await page.getByRole('button', { name: 'Open menu', exact: true }).tap()
    await page.getByText('Run controls', { exact: true }).tap()
    await expect(page.getByTestId('mode-toggle')).toBeVisible()
    await page.getByRole('button', { name: 'Close menu', exact: true }).tap()
    const box = await pane.boundingBox()
    const logBox = await log.boundingBox()
    const inputBox = await composer.boundingBox()
    expect(logBox!.height / box!.height).toBeGreaterThan(size.height >= 568 ? .6 : .45)
    expect(inputBox!.height).toBeLessThanOrEqual(80)
    await expect(composer).toBeInViewport({ ratio: 1 })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    const resume = page.getByRole('button', { name: 'Resume instruction', exact: true })
    const newThread = page.getByRole('button', { name: 'New thread', exact: true })
    await expect(send).toBeInViewport({ ratio: 1 })
    await expect(resume).toBeInViewport({ ratio: 1 })
    await expect(newThread).toBeInViewport({ ratio: 1 })
    const sendBox = await send.boundingBox()
    const resumeBox = await resume.boundingBox()
    expect(resumeBox!.height).toBeLessThanOrEqual(44)
    expect(Math.abs(sendBox!.y - resumeBox!.y)).toBeLessThan(2)
    await resume.tap()
    await expect(composer).toHaveValue('add 1ul of 1 mM clofibrate in DMSO')
    await page.getByLabel('Conversation history', { exact: true }).tap()
    await expect(page.getByRole('combobox', { name: 'Threads', exact: true })).toBeVisible()
    await page.getByLabel('Conversation history', { exact: true }).tap()
    // Scrolling earlier messages never moves the compact input/actions off screen.
    await log.evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')) })
    await expect(composer).toBeInViewport({ ratio: 1 })
    await expect(send).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: 'Latest messages' }).tap()
    await expect.poll(() => log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2)
    await test.info().attach('phone-layout', { body: JSON.stringify({ pane: box, conversation: logBox, input: inputBox }), contentType: 'application/json' })
    await page.screenshot({ path: test.info().outputPath('phone-chat.png') })
    await context.close()
  })
}
