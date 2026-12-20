import { expect, test } from '@playwright/test'

for (const width of [1280, 390]) {
  test('PDF search scrolls to the final action and recent ingests at width ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 })
    const items = Array.from({ length: 12 }, (_, i) => ({
      url: 'https://example.org/' + i + '.pdf',
      title: 'Document ' + i + ' ' + 'x'.repeat(90),
      snippet: 'User manual '.repeat(16),
    }))
    await page.route('**/vendors/graph-lemur/pdfs?*', route => route.fulfill({ json: { items } }))
    await page.goto('/ingestion/vendor-pdf')
    await page.getByTestId('vendor-pdf-search-input').fill('manual')
    await page.getByTestId('vendor-pdf-search-submit').click()
    const pane = page.getByTestId('ingestion-page')
    const last = pane.getByRole('button', { name: 'Save and review' }).last()
    await expect(last).toBeAttached()
    await expect(last).not.toBeInViewport()
    expect(await pane.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await pane.hover()
    await page.mouse.wheel(0, 10000)
    await expect(pane.getByTestId('vendor-pdf-recent')).toBeInViewport()
    await last.click({ trial: true })
    await expect(last).toBeInViewport({ ratio: 0.99 })
  })
}
