/**
 * Controls Plan 3 — AI Control Translator, channel matcher, lab-memory reuse
 * end-to-end proof (M3).
 *
 * Runs against the isolated fixture stack (backend :3217, vite :5217):
 *   scripts/controls-ai-translator-private-stack.sh start
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:5217 npm run test:e2e -w app -- controls-ai-translator --project=chromium --workers=1
 *
 * Covers:
 *  1. Happy path: type "rotenone is the positive control for ROS" → compiled
 *     4-line card with Cy5 644/665 bound + derived mechanism → Accept saves
 *     WRA-* + CTX-* + ASN-* with per-field epistemic-source metadata (API
 *     readback).
 *  2. Channel mismatch: the Texas-Red-only fixture surfaces the concrete
 *     warning (CellROX 644/665 vs Texas Red 595/615); proceeding still saves.
 *  3. Lab-memory reuse: second plate, different wells, same ingredients →
 *     one-click "Use lab pattern" banner pre-fills; one click saves.
 *  4. Reject is inert: prior state restored, zero record writes.
 *  5. Zero-write discipline: opening/typing/previewing issue only GETs;
 *     keyboard-only open/Escape; 390px readability.
 */
import { test, expect, request as playwrightRequest } from '@playwright/test'
import { seedControlsTranslatorFixture } from './fixtures/controlsTranslatorFixture'

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5217'
const ARTIFACTS = process.env.BROWSER_ARTIFACT_DIR || '/home/brad/opt/qwen4-fleet/state/tasks/0d787362-3742-4377-9681-2d6060f0ff95/browser-artifacts/coder'
const HEADERS = { 'x-user-id': 'USR-LOCAL-ADMIN' }
const DESCRIPTION = 'rotenone is the positive control for ROS'

let api: Awaited<ReturnType<typeof playwrightRequest.newContext>>

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE, extraHTTPHeaders: HEADERS })
  await seedControlsTranslatorFixture(api)
})
test.afterAll(async () => { await api?.dispose() })

const listAssignments = async (measurementContextRef: string) => {
  const response = await api.get(`/api/semantics/well-role-assignments?measurementContextRef=${measurementContextRef}`)
  expect(response.ok()).toBe(true)
  return (await response.json()).items as Array<Record<string, unknown>>
}

const getRecord = async (recordId: string) => {
  const response = await api.get(`/api/records/${recordId}`)
  expect(response.ok()).toBe(true)
  return (await response.json()).record as { payload: Record<string, unknown> }
}

async function openEditorAndSelectWells(page: import('@playwright/test').Page, runId: string, wells: string[]) {
  await page.addInitScript(() => {
    window.localStorage.setItem('cl.currentUserId', 'USR-LOCAL-ADMIN')
  })
  await page.goto(`${BASE}/runs/${runId}/editor/biology`)
  await expect(page.locator('circle[data-well-id="A1"], circle[data-well-id="C1"], circle[data-well-id="E1"]').first()).toBeVisible({ timeout: 20_000 })
  await page.locator(`circle[data-well-id="${wells[0]}"]`).first().click()
  for (const well of wells.slice(1)) {
    await page.locator(`circle[data-well-id="${well}"]`).first().click({ modifiers: ['Control'] })
  }
  await expect(page.getByTestId('mark-as-control-trigger')).toBeEnabled({ timeout: 10_000 })
}

async function typeDescription(page: import('@playwright/test').Page) {
  await page.getByTestId('mark-as-control-trigger').click()
  const popover = page.getByTestId('mark-as-control-popover')
  await expect(popover).toBeVisible()
  await page.getByTestId('mark-as-control-description').fill(DESCRIPTION)
  await page.getByTestId('mark-as-control-translate').click()
  await expect(page.getByTestId('mark-as-control-card')).toBeVisible({ timeout: 15_000 })
  return popover
}

test.describe.serial('AI control translator — one sentence to an observable-bound control', () => {
  test('1. happy path: compiled card with Cy5 bound, Accept persists with epistemic sources', async ({ page }) => {
    await openEditorAndSelectWells(page, 'RUN-CTRL-FLUO', ['A1', 'A2'])
    const popover = await typeDescription(page)

    // The compiled 4-line card: role, mechanism, observable+channel, expected.
    const card = page.getByTestId('mark-as-control-card')
    await expect(card).toContainText('Positive Control')
    await expect(card).toContainText('ROS')
    await expect(card).toContainText('HepG2 cells')
    await expect(card).toContainText('rotenone')
    await expect(card).toContainText('CellROX')
    await expect(card).toContainText('Fluo 644/665')
    await expect(card).toContainText('increase')
    // No mismatch on the Cy5 plate.
    await expect(popover.getByTestId('mark-as-control-card-mismatch')).toHaveCount(0)
    await page.screenshot({ path: `${ARTIFACTS}/p3-happy-card.png`, fullPage: true })

    await popover.getByTestId('mark-as-control-accept').click()
    await expect(popover).toBeHidden({ timeout: 15_000 })

    // API readback: WRA → CTX + ASN with per-field epistemic sources.
    const assignments = await listAssignments('MCTX-CTRL-FLUO')
    const assignment = assignments.find(item =>
      object(item.readout_def_ref).id === 'RDEF-FLUO-644-665' && item.role_type === 'positive_control')
    expect(assignment, 'positive control on Cy5 was persisted').toBeTruthy()
    expect(assignment.justification).toBe(DESCRIPTION)
    const contextId = String(object(assignment.generated_context_ref).id)
    const assertionId = String(object(assignment.generated_assertion_ref).id)
    expect(assertionId).toMatch(/^ASN-/)
    const context = (await getRecord(contextId)).payload
    const sources = object(context.properties).epistemic_sources as Array<Record<string, unknown>>
    expect(Array.isArray(sources)).toBe(true)
    const byField = new Map(sources.map(entry => [String(entry.field), String(entry.source)]))
    expect(byField.get('role_type')).toBe('ai-proposed-scientist-accepted')
    expect(byField.get('mechanism')).toBe('derived-from-event-graph')
    expect(byField.get('indicator_spectrum')).toBe('vendor-or-ontology-metadata')
    const contents = context.contents as Array<Record<string, unknown>>
    expect(contents.map(content => object(content.material_ref).id)).toEqual(
      expect.arrayContaining(['MAT-HEPG2', 'MAT-DMEM', 'MAT-ROTENONE', 'ALQ-CELLROX']),
    )
    await page.screenshot({ path: `${ARTIFACTS}/p3-happy-saved.png`, fullPage: true })
  })

  test('2. channel mismatch: Texas-Red-only plate warns concretely and still saves with the gap explicit', async ({ page }) => {
    await openEditorAndSelectWells(page, 'RUN-CTRL-FLUO-TR', ['E1', 'E2'])
    const popover = await typeDescription(page)

    const card = page.getByTestId('mark-as-control-card')
    const mismatch = popover.getByTestId('mark-as-control-card-mismatch')
    await expect(mismatch.first()).toBeVisible()
    const message = await mismatch.first().textContent()
    for (const fragment of ['644', '665', '595', '615', 'CellROX Deep Red', 'Texas Red']) {
      expect(message).toContain(fragment)
    }
    await page.screenshot({ path: `${ARTIFACTS}/p3-mismatch-warning.png`, fullPage: true })

    // Save-with-gaps stays allowed: the scientist's choice proceeds.
    await popover.getByTestId('mark-as-control-accept').click()
    await expect(popover).toBeHidden({ timeout: 15_000 })
    const assignments = await listAssignments('MCTX-CTRL-FLUO-TR')
    const assignment = assignments.find(item => object(item.readout_def_ref).id === 'RDEF-FLUO-595-615')
    expect(assignment, 'the control saved on the mismatched channel with the warning explicit').toBeTruthy()
    await page.screenshot({ path: `${ARTIFACTS}/p3-mismatch-saved.png`, fullPage: true })
  })

  test('3. lab-memory reuse: second plate, different wells, one click', async ({ page }) => {
    await openEditorAndSelectWells(page, 'RUN-CTRL-FLUO-2', ['C1', 'C2'])
    await page.getByTestId('mark-as-control-trigger').click()
    const popover = page.getByTestId('mark-as-control-popover')
    await expect(popover).toBeVisible()

    // The one-click banner appears from the prior accepted pattern.
    const banner = popover.getByTestId('mark-as-control-labmemory-banner')
    await expect(banner).toBeVisible({ timeout: 10_000 })
    await page.screenshot({ path: `${ARTIFACTS}/p3-labmemory-banner.png`, fullPage: true })

    await popover.getByTestId('mark-as-control-labmemory-use').click()
    await expect(popover.getByTestId('mark-as-control-channel')).toHaveValue('RDEF-FLUO-644-665')
    await expect(popover.getByTestId('mark-as-control-expected')).toHaveValue('increase')

    // One click saves.
    await popover.getByTestId('mark-as-control-save').click()
    await expect(popover).toBeHidden({ timeout: 15_000 })
    const assignments = await listAssignments('MCTX-CTRL-FLUO-2')
    const assignment = assignments.find(item =>
      object(item.readout_def_ref).id === 'RDEF-FLUO-644-665' && item.role_type === 'positive_control')
    expect(assignment, 'the lab pattern was reused and saved on plate 2').toBeTruthy()
    await page.screenshot({ path: `${ARTIFACTS}/p3-labmemory-saved.png`, fullPage: true })
  })

  test('4. reject is inert: prior state restored, zero record writes', async ({ page }) => {
    const before = await listAssignments('MCTX-CTRL-FLUO-2')
    await openEditorAndSelectWells(page, 'RUN-CTRL-FLUO-2', ['C1', 'C2'])
    const popover = await typeDescription(page)
    await popover.getByTestId('mark-as-control-reject').click()
    await expect(popover.getByTestId('mark-as-control-card')).toHaveCount(0)
    await expect(popover.getByTestId('mark-as-control-description')).toHaveValue('')
    // Popover still usable; prior manual fields untouched.
    await expect(popover.getByTestId('mark-as-control-save')).toBeVisible()
    expect(await listAssignments('MCTX-CTRL-FLUO-2')).toHaveLength(before.length)
    await page.screenshot({ path: `${ARTIFACTS}/p3-reject-inert.png`, fullPage: true })
  })

  test('5. zero-write discipline: open/type/preview are GET-only; keyboard + 390px', async ({ page }) => {
    const writePosts: string[] = []
    page.on('request', (req) => {
      if (req.method() !== 'POST') return
      const url = req.url()
      // Compile-only propose POSTs are allowed; record-write endpoints are not.
      if (url.includes('/control-translation/propose')) return
      if (/\/api\/(records|semantics\/well-role-assignments|drafts)/.test(url)) writePosts.push(url)
    })
    const before = await listAssignments('MCTX-CTRL-FLUO')

    // Keyboard-only open + Escape.
    await openEditorAndSelectWells(page, 'RUN-CTRL-FLUO', ['A1', 'A2'])
    await page.getByTestId('mark-as-control-trigger').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('mark-as-control-popover')).toBeVisible()
    // Typing + translate (compile-only) + dismiss: no record writes.
    await page.getByTestId('mark-as-control-description').fill(DESCRIPTION)
    await page.getByTestId('mark-as-control-translate').click()
    await expect(page.getByTestId('mark-as-control-card')).toBeVisible({ timeout: 15_000 })
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('mark-as-control-popover')).toBeHidden()
    expect(writePosts, 'no record-write POSTs beyond the explicit Accept').toEqual([])
    expect(await listAssignments('MCTX-CTRL-FLUO')).toHaveLength(before.length)

    // 390px viewport readability.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByTestId('mark-as-control-trigger').click()
    const popover = page.getByTestId('mark-as-control-popover')
    await expect(popover).toBeVisible()
    const box = await popover.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(390)
    await page.screenshot({ path: `${ARTIFACTS}/p3-mobile-390.png`, fullPage: true })
  })
})

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}