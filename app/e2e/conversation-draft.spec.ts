import { expect, test, type Page } from '@playwright/test'

test('a tab owns the draft across manual and AI navigation', async ({ page, context }) => {
  const errors: string[] = []
  const writes: string[] = []
  async function start(tab: Page) {
    tab.on('pageerror', (err) => errors.push(err.message))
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
        if (route.request().method() !== 'GET') writes.push(path)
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
    await expect(tab.getByLabel('Draft plate layout')).toBeVisible({ timeout: 20000 })
  }
  await start(page)
  await page.getByLabel('Message', { exact: true }).fill('Unfinished')
  await page.getByLabel('Destination', { exact: true }).fill('My plate')
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('heading', { name: '/settings' })).toBeVisible()
  await page.getByText('Show draft layout').click()
  await expect(page.getByLabel('Destination', { exact: true })).toHaveValue('My plate')
  await page.getByText('Deliver AI action').click()
  await expect(page.getByRole('heading', { name: '/project/STU-demo' })).toBeVisible()
  await page.getByText('Show draft layout').click()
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
