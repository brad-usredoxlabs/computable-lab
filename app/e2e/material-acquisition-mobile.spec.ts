import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

const materials = JSON.parse(readFileSync(new URL('./fixtures/material-mobile.json', import.meta.url), 'utf8'))

test('phone material search shows vendor products and explains credential failures', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  let rejected = false
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/config') return route.fulfill({ json: { integrations: { exa: { enabled: true } } } })
    if (path === '/api/materials/search') return route.fulfill({ json: { items: [] } })
    if (path === '/api/materials/formulations/summary') return route.fulfill({ json: { items: [] } })
    if (path === '/api/resolve') return route.fulfill({ json: { candidates: [{ curie: 'CHEBI:3574', label: 'Clofibrate ontology fixture', namespace: 'chebi', tier: 3, level: 'unknown', score: 1, source: 'ols4' }] } })
    if (path === '/api/vendor/exa/search') return route.fulfill({ json: rejected
      ? { configured: false, reason: 'key_rejected', items: [] }
      : { configured: true, items: [{ id: 'clofibrate-vendor', title: 'Clofibrate vendor fixture', url: 'https://example.com/clofibrate', category: 'catalog', source: 'exa' }] } })
    if (route.request().method() !== 'GET') return route.fulfill({ json: {} })
    return route.continue()
  })
  await page.goto('/ingestion/materials?prefillName=clofibrate')
  const search = page.getByRole('textbox', { name: 'Search materials', exact: true })
  const surface = page.locator('.material-search-page')
  await expect(surface.getByRole('button').filter({ hasText: 'Clofibrate vendor fixture' })).toBeVisible()
  await expect(surface.getByRole('button').filter({ hasText: 'Clofibrate ontology fixture' })).toBeVisible()
  await expect(page.getByTestId('harness-chat-pane')).toBeAttached()
  rejected = true
  await search.fill('clofibrate again')
  await expect(surface.getByRole('status')).toContainText('API key was rejected')
  await expect(surface.getByRole('button').filter({ hasText: 'Clofibrate ontology fixture' })).toBeEnabled()
  await expect(surface.getByRole('button').filter({ hasText: 'Clofibrate vendor fixture' })).toHaveCount(0)
  await context.close()
})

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
