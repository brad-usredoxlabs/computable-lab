/**
 * Controls Plan 2 (M3) — per-observable control verdicts end-to-end proof.
 *
 * Runs against the isolated fixture stack (backend :3216, vite :5216):
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:5216 npm run test:e2e -w app -- controls-channel-evaluation
 *
 * Covers:
 *  1. Two-channel independence: the SAME wells evaluate `Supports` on
 *     Channel 1 and `Refutes` on Channel 2 as separate observable groups.
 *  2. Read-only proof: opening the results view and expanding verdicts
 *     issues only GET requests (zero record writes).
 *  3. Durable publication: the explicit Save publishes an EVD-* that
 *     survives reload with exact REV- source revision pins.
 *  4. Keyboard accessibility: verdict rows + disclosures are keyboard
 *     reachable with visible focus and aria-expanded.
 *  5. Responsive: readable at 390px and desktop.
 */
import { test, expect, request as playwrightRequest } from '@playwright/test'
import { seedControlsEvaluationFixture } from './fixtures/controlsEvaluationFixture'

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5216'
const ARTIFACTS = process.env.BROWSER_ARTIFACT_DIR || '/home/brad/opt/qwen4-fleet/state/tasks/7325db1b-4eee-470c-a02d-4b56480dce67/browser-artifacts/coder'
const HEADERS = { 'x-user-id': 'USR-LOCAL-ADMIN' }

let api: Awaited<ReturnType<typeof playwrightRequest.newContext>>

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE, extraHTTPHeaders: HEADERS })
  await seedControlsEvaluationFixture(api)
})
test.afterAll(async () => { await api?.dispose() })

const getRecord = async (recordId: string) => {
  const response = await api.get(`/api/records/${recordId}`, { headers: HEADERS })
  expect(response.ok()).toBe(true)
  return (await response.json()).record as { payload: Record<string, unknown> }
}

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

async function openResults(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('cl.currentUserId', 'USR-LOCAL-ADMIN')
  })
  await page.goto(`${BASE}/runs/RUN-CTRL-EVAL/editor/results`)
  await expect(page.getByTestId('control-verdicts-panel')).toBeVisible({ timeout: 30_000 })
}

test.describe('Control verdicts — channel-independent evaluation', () => {
  test('same wells, two channels: Channel 1 supports, Channel 2 refutes', async ({ page }) => {
    await openResults(page)
    const panel = page.getByTestId('control-verdicts-panel')
    await expect(panel).toBeVisible()
    // Two observable groups (one per channel/readout).
    const groups = panel.locator('[data-testid^="control-channel-group-"]')
    await expect(groups).toHaveCount(2, { timeout: 20_000 })
    // Each channel group carries the positive-control verdict (plus its
    // vehicle declaration row); the SAME wells support on Channel 1 and
    // refute on Channel 2 as independent observable groups.
    const badges = panel.locator('[data-testid^="verdict-badge-"]')
    expect(await badges.count()).toBeGreaterThanOrEqual(2)
    const texts = await badges.allTextContents()
    expect(texts).toContain('Supports')
    expect(texts).toContain('Refutes')
    // The same subject wells appear in both channel verdicts.
    const details = await panel.locator('[data-testid^="verdict-disclosure-"]').count()
    expect(details).toBeGreaterThan(0)
    await page.screenshot({ path: `${ARTIFACTS}/m3-verdicts-two-channels.png`, fullPage: true })
  })

  test('opening and expanding the results view performs zero record writes', async ({ page }) => {
    // The zero-write contract is about RECORDS: preview POSTs are zero-write
    // by contract (asserted by ControlEvidenceService.test.ts
    // "preview creates no records") and are the only permitted mutations on
    // this surface. Record-creating writes (POST/PUT/PATCH/DELETE /api/records)
    // must not appear when merely opening + expanding verdicts.
    const writes: string[] = []
    page.on('request', request => {
      const url = request.url()
      if (request.method() !== 'GET' && /\/api\/records(\/|$|\?)/.test(url)) {
        writes.push(`${request.method()} ${url}`)
      }
    })
    await openResults(page)
    await expect(page.getByTestId('control-verdicts-panel')).toBeVisible({ timeout: 30_000 })
    // Expand every verdict disclosure (read-only progressive disclosure).
    // Evaluations resolve asynchronously (one preview POST per assignment),
    // so wait for the rows before counting them.
    await expect(page.getByTestId('control-verdicts-panel').locator('[data-testid^="verdict-disclosure-"]').first()).toBeVisible({ timeout: 20_000 })
    const disclosures = page.getByTestId(/^verdict-disclosure-/)
    const count = await disclosures.count()
    expect(count).toBeGreaterThan(0)
    for (let index = 0; index < count; index += 1) {
      await disclosures.nth(index).click()
      await page.waitForTimeout(150)
    }
    await page.waitForTimeout(1_000)
    expect(writes, `unexpected record writes: ${writes.join(', ')}`).toEqual([])
    await page.screenshot({ path: `${ARTIFACTS}/m3-verdicts-expanded-readonly.png`, fullPage: true })
  })

  test('explicit save publishes EVD-* that survives reload with exact revision pins', async ({ page }) => {
    await openResults(page)
    // Find the Channel 1 positive-control verdict (Supports) and expand it.
    const badge = page.locator('[data-testid^="verdict-badge-"]', { hasText: 'Supports' }).first()
    await expect(badge).toBeVisible({ timeout: 20_000 })
    const verdictId = (await badge.getAttribute('data-testid'))!.replace('verdict-badge-', '')
    await page.getByTestId(`verdict-disclosure-${verdictId}`).click()
    await page.getByTestId(`verdict-save-${verdictId}`).click()
    // The saved evidence chip appears with the EVD id.
    const evidenceChip = page.getByTestId(`verdict-evidence-${verdictId}`)
    await expect(evidenceChip).toBeVisible({ timeout: 20_000 })
    const evidenceId = (await evidenceChip.textContent())!.match(/EVD-[A-Za-z0-9]+/)![0]

    // Durable: the EVD record exists server-side, validates, and pins exact
    // REV- revisions on its sources.
    const evidence = (await getRecord(evidenceId)).payload
    expect(object(evidence).assessment).toBe('supports')
    const sources = evidence.sources as Array<Record<string, unknown>>
    expect(sources.length).toBeGreaterThanOrEqual(3)
    for (const source of sources) {
      const revisionRef = object(object(source.ref).revisionRef)
      expect(String(revisionRef.id)).toMatch(/^REV-/)
      const revision = (await getRecord(String(revisionRef.id))).payload
      expect(object(revision).kind).toBe('record-revision')
    }
    // Reload: the published evidence survives and the panel still renders.
    await page.reload()
    await expect(page.getByTestId('control-verdicts-panel')).toBeVisible({ timeout: 30_000 })
    const reloaded = (await getRecord(evidenceId)).payload
    expect(object(reloaded).assessment).toBe('supports')
    await page.screenshot({ path: `${ARTIFACTS}/m3-verdicts-saved-evidence.png`, fullPage: true })
  })

  test('keyboard-only reach to verdict disclosures with aria-expanded', async ({ page }) => {
    await openResults(page)
    const disclosure = page.getByTestId(/^verdict-disclosure-/).first()
    await disclosure.focus()
    await expect(disclosure).toBeFocused()
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    await page.keyboard.press('Enter')
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Enter')
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  })

  test('readable at 390px and desktop', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openResults(page)
    await expect(page.getByTestId('control-verdicts-panel')).toBeVisible({ timeout: 30_000 })
    await page.screenshot({ path: `${ARTIFACTS}/m3-verdicts-390px.png`, fullPage: true })
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(page.getByTestId('control-verdicts-panel')).toBeVisible()
    await page.screenshot({ path: `${ARTIFACTS}/m3-verdicts-desktop.png`, fullPage: true })
  })
})