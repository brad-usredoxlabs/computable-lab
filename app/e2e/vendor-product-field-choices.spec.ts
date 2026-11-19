import { expect, test } from '@playwright/test'
import { productIntakePolicy } from '../../server/src/vendor-products/policy'
import type { ProductCompiled, ProductReview } from '../src/types/vendorProductIntake'

const policy = productIntakePolicy()
const productId = 'VPR-PURITY-BROWSER', materialId = 'MAT-PURITY-BROWSER'
const facts = [
  ['material_name', 'Bezafibrate'], ['product_name', 'Bezafibrate'], ['vendor', 'Fixture supplier'],
  ['catalog_number', 'PURITY-FIXTURE'], ['grade', '97%'], ['grade', '98%'],
].map(([field, value], index) => ({ id: `fact-${index}`, field: field!, value: value!, evidence: { sourceId: 'VPDF-PURITY', page: 1, quote: `Source value: ${value}` } }))
const compiled: ProductCompiled = { draftId: 'DRAFT-purity', revision: 1, reviewHash: 'review-purity', canAccept: false, diagnostics: [{ message: 'Choose one value for grade' }], result: { materialId, productId, label: 'Bezafibrate' } }

for (const viewport of [{ width: 390, height: 844, theme: 'light' }, { width: 320, height: 568, theme: 'dark' }]) {
  test(`purity choice completes the original journey at ${viewport.width}px (${viewport.theme})`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport, isMobile: true, hasTouch: true })
    const page = await context.newPage()
    let extractions = 0, accepts = 0, review: ProductReview | undefined
    const checkpoint = { checkpointId: 'cp-purity', endpoint: 'event-editor', scope: 'RUN-purity', threadId: 'original-thread' }
    await page.addInitScript(theme => { localStorage.setItem('cl.currentUserId', 'USR-BRAD'); localStorage.setItem('cl-theme', theme) }, viewport.theme)
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/config') return route.fulfill({ json: { integrations: { exa: { enabled: true } } } })
      if (path === '/api/materials/search' || path === '/api/materials/formulations/summary') return route.fulfill({ json: { items: [] } })
      if (path === '/api/resolve') return route.fulfill({ json: { candidates: [] } })
      if (path === '/api/vendor/exa/search') return route.fulfill({ json: { configured: true, items: [{ id: 'purity-hit', title: 'Bezafibrate purity fixture', url: 'https://vendor.example/bezafibrate', category: 'catalog', source: 'exa' }] } })
      if (path === '/api/vendor-product-intake/policy') return route.fulfill({ json: policy })
      if (path === '/api/vendor-product-intake') {
        extractions++
        return route.fulfill({ json: { extractionId: 'XDR-purity', policy, candidate: { facts, warnings: [] }, warnings: [], sources: [{ id: 'VPDF-PURITY', title: 'Product sheet', documentKind: 'product_sheet', mediaType: 'text/html', sha256: 'a'.repeat(64), pages: [{ pageNumber: 1, text: facts.map(fact => fact.evidence.quote).join('\n') }] }], compiled } })
      }
      if (path === '/api/drafts/compile') {
        review = route.request().postDataJSON().intent
        expect(review!.mappings.filter(row => row.field === 'grade')).toEqual([{ factId: 'fact-5', field: 'grade', value: '98%' }])
        expect(review!.mappings).toContainEqual({ factId: 'fact-4', field: null, value: '97%' })
        return route.fulfill({ json: { ...compiled, canAccept: true, diagnostics: [], reviewHash: 'chosen-purity' } })
      }
      if (path === '/api/drafts/accept') {
        accepts++; expect(route.request().postDataJSON().reviewHash).toBe('chosen-purity')
        expect(review).toBeDefined()
        return route.fulfill({ json: compiled.result })
      }
      if (path === '/api/records/' + productId) return route.fulfill({ json: { record: { recordId: productId, payload: { kind: 'vendor-product', name: 'Bezafibrate', grade: '98%', material_ref: { kind: 'record', type: 'material', id: materialId } }, meta: { contentSha: 'purity-product-r1' } } } })
      if (path === '/api/records/' + materialId) return route.fulfill({ json: { record: { recordId: materialId, payload: { kind: 'material', name: 'Bezafibrate' }, meta: { contentSha: 'purity-material-r1' } } } })
      if (route.request().method() !== 'GET') return route.fulfill({ json: {} })
      return route.continue()
    })
    const params = new URLSearchParams({ prefillName: 'bezafibrate', pendingCheckpoint: JSON.stringify(checkpoint), returnTo: '/runs/RUN-purity', clarificationRequest: 'material-bezafibrate' })
    await page.goto(`/ingestion/materials?${params}`)
    await page.getByRole('button').filter({ hasText: 'Bezafibrate purity fixture' }).tap()
    const higher = page.getByRole('radio', { name: /98%/ }), lower = page.getByRole('radio', { name: /97%/ })
    await expect(higher).toBeVisible(); await expect(higher).not.toBeChecked(); await expect(lower).not.toBeChecked()
    expect(accepts).toBe(0)
    await expect(page.getByTestId('harness-chat-pane')).toBeAttached()
    await lower.check(); await higher.check()
    await expect(higher).toBeChecked(); await expect(lower).not.toBeChecked()
    await page.getByRole('group', { name: 'Grade or purity' }).getByText('Source quotation', { exact: true }).last().tap()
    await expect(page.getByRole('group', { name: 'Grade or purity' }).getByText('Source value: 98%', { exact: true })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath(`purity-choice-${viewport.theme}.png`) })
    const compile = page.getByRole('button', { name: 'Review mapped fields', exact: true })
    await expect(compile).toBeInViewport({ ratio: 1 }); await compile.tap()
    const save = page.getByRole('button', { name: 'Save product and return', exact: true })
    await expect(save).toBeEnabled(); await expect(save).toBeInViewport({ ratio: 1 }); await save.tap()
    await page.waitForURL(url => url.pathname === '/runs/RUN-purity' && url.searchParams.has('materialReturn'))
    const returned = JSON.parse(new URL(page.url()).searchParams.get('materialReturn')!)
    expect(returned).toMatchObject({ checkpoint, productId, materialId })
    expect(extractions).toBe(1); expect(accepts).toBe(1)
    await context.close()
  })
}
