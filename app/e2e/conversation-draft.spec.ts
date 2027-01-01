import { expect, test, type Page } from '@playwright/test'

test('a tab owns the draft across manual and AI navigation', async ({ page, context }) => {
  const errors: string[] = []
  const writes: string[] = []
  let observed: unknown
  async function start(tab: Page) {
    tab.on('pageerror', (err) => {
      console.error(err.stack)
      errors.push(err.message)
    })
    await tab.route('**/src/agent/HarnessChatPane.tsx*', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: "export { HarnessChatPane } from '/e2e/fixtures/design-chat.tsx'",
      }),
    )
    await tab.route('**/src/main.tsx*', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: "import '/e2e/fixtures/conversation-draft.tsx'",
      }),
    )
    await tab.route(
      (url) => url.pathname.startsWith('/api/'),
      (route) => {
        const path = new URL(route.request().url()).pathname
        // Definition lookup uses POST for a read-only search.
        if (path === '/api/labware-definitions/search') return route.fulfill({ json: { hits: [] } })
        if (path === '/api/ai/assist/stream') {
          observed = route.request().postDataJSON().context
          return route.fulfill({
            contentType: 'text/event-stream',
            body: 'data: {"type":"done","result":{"success":true,"events":[]}}\n\n',
          })
        }
        if (route.request().method() !== 'GET') writes.push(path)
        if (path === '/api/platforms')
          return route.fulfill({
            json: {
              platforms: [
                {
                  id: 'manual',
                  label: 'Manual',
                  toolTypeIds: [],
                  allowedVocabIds: [],
                  defaultVariant: 'manual_freeform',
                  variants: [
                    {
                      id: 'manual_freeform',
                      title: 'Manual bench',
                      slots: [],
                      surface: { kind: 'lawn', widthMm: 1200, heightMm: 800 },
                    },
                  ],
                },
              ],
            },
          })
        if (path.endsWith('/workspace'))
          return route.fulfill({
            json: {
              state: {
                version: 3,
                studyId: 'STU-demo',
                activeTabId: 'details:STU-demo',
                tabs: [{ id: 'details:STU-demo', kind: 'project-details', title: 'Project' }],
                rightPaneMode: 'ai',
                rightPaneCollapsed: false,
                paneWidths: { left: 0.6, right: 0.4 },
              },
            },
          })
        return route.fulfill({
          json:
            path === '/api/surfaces'
              ? {
                  surfaces: [
                    {
                      id: 'project',
                      label: 'Project',
                      path: '/project/:studyId',
                      params: { studyId: 'project' },
                      objectTypes: ['project'],
                      selectableKinds: [],
                    },
                  ],
                }
              : { messages: [], threads: [] },
        })
      },
    )
    await tab.goto('/lab/labware/new')
    await expect(tab.getByLabel('Deck stage')).toBeVisible({ timeout: 40000 })
    await expect(tab).toHaveURL(/project\/STU-demo/)
    await tab.locator('[data-ghost=true]').first().click()
    await expect(tab.getByLabel('Labware focus')).toBeVisible()
    await expect(tab.getByText(/Design draft · Blue/)).toBeVisible()
    await expect(tab.locator('[data-well-id]')).toHaveCount(96)
    await expect(tab.locator('[data-preview=true]')).toHaveCount(2)
    await expect(tab.getByRole('button', { name: /Accept|Execute/ })).toHaveCount(0)
    await tab.getByText('Review containers and contents', { exact: false }).click()
  }
  await start(page)
  await page.getByLabel('Message', { exact: true }).fill('Unfinished')
  await page.locator('[data-well-id="B2"]').click()
  await page.getByRole('button', { name: 'Add 1 well to chat' }).click()
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue(/^Unfinished.*B2/s)
  await page.getByLabel('Destination', { exact: true }).fill('My plate')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByLabel('Destination', { exact: true })).toHaveValue('96-well plate')
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await page.getByTestId('right-pane-tab-details').click()
  await expect(page.getByText('Deferred until inventory matching · 1')).toBeVisible()
  await expect(page.getByText(/Selecting a goal grants no approval/)).toBeVisible()
  await page.getByTestId('right-pane-tab-protocol').click()
  await page.getByRole('button', { name: 'Step 1 · transfer' }).click()
  await expect(page.locator('[data-preview=true]')).toHaveCount(1)
  await expect(page.locator('[data-well-id="C3"]')).not.toHaveAttribute('data-preview', 'true')
  await page.getByRole('button', { name: 'All steps', exact: true }).click()
  await expect(page.locator('[data-preview=true]')).toHaveCount(2)
  await page.getByTestId('right-pane-tab-search').click()
  await expect(page.getByTestId('search-tab')).toBeVisible()
  await page.getByTestId('right-pane-tab-ai').click()
  await expect(page.getByLabel('Labware focus')).toBeVisible()
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue(/^Unfinished.*B2/s)
  await expect(page.getByRole('button', { name: /Accept|Execute|Apply/ })).toHaveCount(0)
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('heading', { name: '/settings' })).toBeVisible()
  await page.getByText('Show draft layout').click()
  await expect(page.getByLabel('Destination', { exact: true })).toHaveValue('My plate')
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await page.getByText('Deliver AI action').click()
  await expect(page).toHaveURL(/project\/STU-demo/)
  await page.getByText('Show draft layout').click()
  await page.getByText('Review containers and contents', { exact: false }).click()
  await page.getByText('Add corrections to chat').click()
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue(/^Unfinished.*My plate/s)
  const other = await context.newPage()
  await start(other)
  await expect(other.getByLabel('Message', { exact: true })).toHaveValue('')
  await expect(other.getByLabel('Destination', { exact: true })).toHaveValue('96-well plate')
  await expect(page.getByLabel('Destination', { exact: true })).toHaveValue('My plate')
  expect(writes).toEqual([])
  await other.locator('[data-well-id="B2"]').click()
  await other.getByRole('button', { name: 'Inspect draft context' }).click()
  await expect
    .poll(() => observed)
    .toMatchObject({
      draftDeck: {
        messageId: 'review-one',
        containers: [
          {
            name: '96-well plate',
            focused: true,
            selection: ['B2'],
            rows: 8,
            columns: 12,
          },
        ],
      },
    })
  expect(observed).not.toHaveProperty('eventGraphId')
  expect(errors).toEqual([])
  // Sending a message can persist the thread. No experiment or workspace writes are allowed.
  expect(writes.filter(path => path !== "/api/ai/threads/browser")).toEqual([])
})
