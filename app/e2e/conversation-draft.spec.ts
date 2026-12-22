import { expect, test, type Page } from '@playwright/test'

test('a tab owns the draft across manual and AI navigation', async ({ page, context }) => {
  const errors: string[] = []
  const writes: string[] = []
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
    await expect(tab.locator('[data-preview=true]')).toHaveCount(1)
    await expect(tab.getByRole('button', { name: /Accept|Execute/ })).toHaveCount(0)
    await tab.getByText('Review containers and contents', { exact: false }).click()
  }
  await start(page)
  await page.getByLabel('Message', { exact: true }).fill('Unfinished')
  await page.locator('[data-well-id="B2"]').click()
  await page.getByRole('button', { name: 'Add 1 well to chat' }).click()
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue(/^Unfinished.*B2/s)
  await page.getByLabel('Destination', { exact: true }).fill('My plate')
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
  expect(errors).toEqual([])
  expect(writes).toEqual([])
})
