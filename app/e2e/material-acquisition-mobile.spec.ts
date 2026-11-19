import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

const materials = JSON.parse(readFileSync(new URL('./fixtures/material-mobile.json', import.meta.url), 'utf8'))

for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }, { width: 390, height: 400 }, { width: 844, height: 390 }]) {
  test(`material confirmation stays reachable at ${size.width}x${size.height}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: size, isMobile: true, hasTouch: true })
    const page = await context.newPage()
    await page.route('**/api/materials/search*', route => route.fulfill({ json: materials }))
    await page.route('**/api/materials/formulations/summary*', route => route.fulfill({ json: { items: [] } }))
    await page.route('**/api/resolve', route => route.fulfill({ json: { candidates: [] } }))
    await page.route('**/api/vendor/exa/search*', route => route.fulfill({ json: { items: [] } }))
    await page.goto('/ingestion/materials?prefillName=DMEM')
    const search = page.getByRole('textbox', { name: 'Search materials', exact: true })
    await search.focus()
    await page.locator('.material-search-page button').filter({ hasText: 'DMEM mobile layout fixture 01' }).tap()
    const confirm = page.getByRole('button', { name: 'Use material', exact: true })
    await expect(confirm).toBeEnabled()
    await expect(confirm).toBeInViewport({ ratio: 1 })
    const box = await confirm.boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
    await expect(search).not.toBeFocused()
    await confirm.tap({ trial: true })
    // Even a long review and late search results cannot cover the action.
    const review = page.getByRole('region', { name: 'Review selected material' })
    await expect(review).toBeVisible()
    await page.locator('.material-acquisition__content').evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect(confirm).toBeInViewport({ ratio: 1 })
    if (size.width <= 768) {
      await page.getByRole('button', { name: 'Show panel', exact: true }).tap()
      await page.getByRole('button', { name: 'Hide panel', exact: true }).tap()
      await expect(confirm).toBeInViewport({ ratio: 1 })
      await confirm.tap({ trial: true })
    }
    await context.close()
  })
}

test('a short result list keeps confirmation at the bottom of the phone pane', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await page.route('**/api/materials/search*', route => route.fulfill({ json: { items: [materials.items[1]] } }))
  await page.route('**/api/materials/formulations/summary*', route => route.fulfill({ json: { items: [] } }))
  await page.route('**/api/resolve', route => route.fulfill({ json: { candidates: [] } }))
  await page.route('**/api/vendor/exa/search*', route => route.fulfill({ json: { items: [] } }))
  await page.goto('/ingestion/materials?prefillName=DMEM')
  await page.locator('.material-search-page button').filter({ hasText: 'DMEM mobile layout fixture 02' }).tap()
  const confirm = page.getByRole('button', { name: 'Use material', exact: true })
  await expect(confirm).toBeInViewport({ ratio: 1 })
  const box = await confirm.boundingBox()
  expect(box!.y + box!.height).toBeGreaterThan(844 - 32)
  await confirm.tap({ trial: true })
  await context.close()
})
