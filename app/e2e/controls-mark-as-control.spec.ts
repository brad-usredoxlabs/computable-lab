/**
 * Controls — "Mark as Control" end-to-end proof (M3).
 *
 * Runs against the isolated fixture stack (backend :3215, vite :5215):
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:5215 npm run test:e2e -w app -- controls-mark-as-control
 *
 * Covers:
 *  1. Fluorescence plate: select wells → Mark as Control → derived preview
 *     matches the seeded events → positive control on Channel 1 → persisted
 *     WRA/CTX readback carries the derived contents + exact readout_def_ref.
 *  2. Same wells, different role on a second channel → both assignments
 *     coexist after reload; per-channel role badges render.
 *  3. Keyboard-only open/close; cancel performs zero record writes;
 *     390px readability.
 *  4. Second plate (Abs 620): single channel auto-selects; enzyme context
 *     derives through the same interface.
 */
import { test, expect, request as playwrightRequest } from '@playwright/test'
import { seedControlsFixture } from './fixtures/controlsFixture'

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5215'
const ARTIFACTS = process.env.BROWSER_ARTIFACT_DIR || '/home/brad/opt/qwen4-fleet/state/tasks/556046fc-b526-408c-9e3c-0ac18aae375b/browser-artifacts/coder'
const HEADERS = { 'x-user-id': 'USR-LOCAL-ADMIN' }

let api: Awaited<ReturnType<typeof playwrightRequest.newContext>>

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE, extraHTTPHeaders: HEADERS })
  await seedControlsFixture(api)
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
  // Local-first identity: the editor's API reads resolve the seeded fixture
  // records only for an authenticated local user.
  await page.addInitScript(() => {
    window.localStorage.setItem('cl.currentUserId', 'USR-LOCAL-ADMIN')
  })
  await page.goto(`${BASE}/runs/${runId}/editor/biology`)
  await expect(page.locator('circle[data-well-id="A1"], circle[data-well-id="B1"]').first()).toBeVisible({ timeout: 20_000 })
  await page.locator(`circle[data-well-id="${wells[0]}"]`).first().click()
  for (const well of wells.slice(1)) {
    await page.locator(`circle[data-well-id="${well}"]`).first().click({ modifiers: ['Control'] })
  }
  await expect(page.getByTestId('mark-as-control-trigger')).toBeEnabled({ timeout: 10_000 })
}

test.describe('Mark as Control — channel-bound controls', () => {
  test('derives the seeded context and saves a positive control on Channel 1', async ({ page }) => {
    await openEditorAndSelectWells(page, 'RUN-CTRL-FLUO', ['A1', 'A2'])
    await page.getByTestId('mark-as-control-trigger').click()
    const popover = page.getByTestId('mark-as-control-popover')
    await expect(popover).toBeVisible()

    // Derived preview matches the seeded events — nothing invented.
    const preview = page.getByTestId('mark-as-control-preview')
    await expect(preview).toContainText('HepG2 cells', { timeout: 10_000 })
    await expect(preview).toContainText('rotenone')
    await expect(preview).toContainText('DMEM')
    await expect(preview).toContainText('CellROX')
    await expect(preview).toContainText('37 C')
    await page.screenshot({ path: `${ARTIFACTS}/m3-fluo-preview.png`, fullPage: true })

    // Two channels exist: choose Channel 1 explicitly (no auto-select).
    await popover.getByTestId('mark-as-control-channel').selectOption('RDEF-FLUO-644-665')
    // Blank Why/expected must not block saving.
    await popover.getByTestId('mark-as-control-save').click()
    await expect(popover).toBeHidden({ timeout: 15_000 })

    // Persisted readback: WRA → CTX carries derived contents + exact channel.
    const assignments = await listAssignments('MCTX-CTRL-FLUO')
    const assignment = assignments.find(item =>
      object(item.readout_def_ref).id === 'RDEF-FLUO-644-665' && item.role_type === 'positive_control')
    expect(assignment, 'positive control on Channel 1 was persisted').toBeTruthy()
    const contextId = String(object(assignment.generated_context_ref).id)
    const context = (await getRecord(contextId)).payload
    expect(object(context.event_graph_ref).id).toBe('EVG-CTRL-FLUO')
    const contents = context.contents as Array<Record<string, unknown>>
    expect(contents.map(content => object(content.material_ref).id)).toEqual(
      expect.arrayContaining(['MAT-HEPG2', 'MAT-DMEM', 'MAT-ROTENONE', 'ALQ-CELLROX']),
    )
    expect(contents.find(content => object(content.material_ref).id === 'ALQ-CELLROX')!.provenance_layer).toBe('aliquot')
    expect(object(context.properties).event_ids).toEqual(['E-FLUO-1', 'E-FLUO-2', 'E-FLUO-3', 'E-FLUO-4', 'E-FLUO-5'])
    // Blank expected response records an explicit unresolved gap, not silence.
    expect(context.missing).toContain('Expected response not recorded for this control.')
    await page.screenshot({ path: `${ARTIFACTS}/m3-fluo-saved.png`, fullPage: true })
  })

  test('keeps independent roles for the same wells across two channels', async ({ page }) => {
    await openEditorAndSelectWells(page, 'RUN-CTRL-FLUO', ['A1', 'A2'])
    await page.getByTestId('mark-as-control-trigger').click()
    const popover = page.getByTestId('mark-as-control-popover')
    await expect(popover).toBeVisible()
    await expect(page.getByTestId('mark-as-control-preview')).toContainText('HepG2 cells', { timeout: 10_000 })
    await popover.getByTestId('mark-as-control-channel').selectOption('RDEF-FLUO-350-461')
    await popover.getByTestId('mark-as-control-role').selectOption('negative_control')
    await popover.getByTestId('mark-as-control-save').click()
    await expect(popover).toBeHidden({ timeout: 15_000 })

    // Reload: both channel-bound assignments coexist.
    await page.reload()
    await openEditorAndSelectWells(page, 'RUN-CTRL-FLUO', ['A1', 'A2'])
    const assignments = await listAssignments('MCTX-CTRL-FLUO')
    const byChannel = new Map<string, string>()
    for (const item of assignments) byChannel.set(String(object(item.readout_def_ref).id), String(item.role_type))
    expect(byChannel.get('RDEF-FLUO-644-665')).toBe('positive_control')
    expect(byChannel.get('RDEF-FLUO-350-461')).toBe('negative_control')

    // Per-channel role badges render on the well (hover tooltip).
    await page.locator('circle[data-well-id="A1"]').first().hover()
    await expect(page.getByText('positive control @ Fluo 644/665')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText('negative control @ Fluo 350/461')).toBeVisible()
    await page.screenshot({ path: `${ARTIFACTS}/m3-fluo-two-channels.png`, fullPage: true })
  })

  test('cancel and keyboard flows perform zero record writes; 390px stays readable', async ({ page }) => {
    const before = await listAssignments('MCTX-CTRL-FLUO')
    await openEditorAndSelectWells(page, 'RUN-CTRL-FLUO', ['A1', 'A2'])

    // Keyboard-only open + Escape close.
    await page.getByTestId('mark-as-control-trigger').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('mark-as-control-popover')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('mark-as-control-popover')).toBeHidden()

    // Cancel/dismiss: zero writes.
    await page.getByTestId('mark-as-control-trigger').click()
    await expect(page.getByTestId('mark-as-control-popover')).toBeVisible()
    await page.getByTestId('mark-as-control-dismiss').click()
    await expect(page.getByTestId('mark-as-control-popover')).toBeHidden()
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
    await page.screenshot({ path: `${ARTIFACTS}/m3-mobile-390.png`, fullPage: true })
  })

  test('second plate (Abs 620): single channel auto-selects and the enzyme context derives', async ({ page }) => {
    await openEditorAndSelectWells(page, 'RUN-CTRL-ABS', ['B1'])
    await page.getByTestId('mark-as-control-trigger').click()
    const popover = page.getByTestId('mark-as-control-popover')
    await expect(popover).toBeVisible()
    // Single readout → channel auto-selected, no picker interaction needed.
    await expect(popover.getByTestId('mark-as-control-channel')).toHaveValue('RDEF-ABS-620', { timeout: 10_000 })
    await expect(page.getByTestId('mark-as-control-preview')).toContainText('Enzyme A', { timeout: 10_000 })
    await expect(page.getByTestId('mark-as-control-preview')).toContainText('chromogenic substrate')
    await expect(page.getByTestId('mark-as-control-preview')).toContainText('pH 7.4 buffer')
    await page.screenshot({ path: `${ARTIFACTS}/m3-abs-preview.png`, fullPage: true })
    await popover.getByTestId('mark-as-control-save').click()
    await expect(popover).toBeHidden({ timeout: 15_000 })
    const assignments = await listAssignments('MCTX-CTRL-ABS')
    const assignment = assignments.find(item => object(item.readout_def_ref).id === 'RDEF-ABS-620')
    expect(assignment, 'the Abs 620 designation was persisted').toBeTruthy()
    const context = (await getRecord(String(object(assignment!.generated_context_ref).id))).payload
    const contents = context.contents as Array<Record<string, unknown>>
    expect(contents.map(content => object(content.material_ref).id)).toEqual(
      expect.arrayContaining(['MAT-ENZYME-A', 'MAT-CHROMOGENIC-SUBSTRATE', 'MAT-BUFFER-PH74']),
    )
    await page.screenshot({ path: `${ARTIFACTS}/m3-abs-saved.png`, fullPage: true })
  })
})

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}