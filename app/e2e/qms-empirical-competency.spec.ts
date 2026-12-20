/**
 * Plan 4 (M2/M3) — evidence-backed TRR- competency e2e proof.
 *
 * Runs against the isolated fixture stack (backend :3218, vite :5218):
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:5218 npm run test:e2e -w app -- qms-empirical-competency --project=chromium --workers=1
 *
 * Covers:
 *  1. A seeded TRR- with qualificationBasis: method-validation renders its
 *     EmpiricalCompetency readout (basis + linked EVD-* with `supports`).
 *  2. The readout survives reload (durable record state, not client-only).
 */
import { test, expect, request as playwrightRequest } from '@playwright/test'
import { seedEmpiricalCompetencyFixture } from './fixtures/qmsEmpiricalCompetencyFixture'

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5218'
const HEADERS = { 'x-user-id': 'USR-LOCAL-ADMIN' }

let api: Awaited<ReturnType<typeof playwrightRequest.newContext>>

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE, extraHTTPHeaders: HEADERS })
  await seedEmpiricalCompetencyFixture(api)
})

test.afterAll(async () => {
  await api?.dispose()
})

async function openTrainingRecord(page: import('@playwright/test').Page) {
  // Local-first identity: the app forwards `cl.currentUserId` as x-user-id
  // (shared/api/base.ts). POL-SANDBOX default keeps this zero-friction.
  await page.addInitScript(() => {
    localStorage.setItem('cl.currentUserId', 'USR-LOCAL-ADMIN')
  })
  await page.goto(`${BASE}/registry`)
  await page.waitForLoadState('networkidle')
  // Training tab hosts training-material + training-record kinds.
  await page.locator('.registry-tab', { hasText: 'Training' }).first().click()
  await page.waitForLoadState('networkidle')
  // Select the seeded TRR row in the list.
  await page.locator('.registry-row', { hasText: 'TRR-EMPIRICAL-TEST' }).first().click()
  await page.waitForLoadState('networkidle')
}

test('TRR detail shows qualification basis and linked evidence provenance', async ({ page }) => {
  await openTrainingRecord(page)

  const competency = page.getByTestId('empirical-competency')
  await expect(competency).toBeVisible({ timeout: 15000 })

  // Qualification basis renders from the record payload.
  await expect(competency.getByText('method-validation')).toBeVisible()

  // Linked evidence provenance: the EVD ref and its supporting assessment.
  await expect(competency.getByText('EVD-EMPIRICAL-PASS')).toBeVisible()
  await expect(competency.getByText('supports')).toBeVisible()
})

test('evidence-backed competency survives reload', async ({ page }) => {
  await openTrainingRecord(page)
  await expect(page.getByTestId('empirical-competency')).toBeVisible({ timeout: 15000 })

  await page.reload()
  await page.waitForLoadState('networkidle')
  await openTrainingRecord(page)

  const competency = page.getByTestId('empirical-competency')
  await expect(competency).toBeVisible({ timeout: 15000 })
  await expect(competency.getByText('method-validation')).toBeVisible()
  await expect(competency.getByText('EVD-EMPIRICAL-PASS')).toBeVisible()
})