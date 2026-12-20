/**
 * Controls & QMS Plan 5 — deviations + auditor packet e2e proof.
 *
 * Runs against the isolated fixture stack (backend :3219, vite :5219):
 *   scripts/qms-deviations-private-stack.sh start
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:5219 npm run test:e2e -w app -- \
 *     qms-deviations-and-auditor-packet --project=chromium --workers=1
 *
 * Covers:
 *  1. A failed control (EVD-* assessment: refutes) opens a deviation draft
 *     review card: the compiled draftId, the ready badge, and an enabled
 *     Accept — the draft is evidence-pinned and gaps stay gaps.
 *  2. Reject is an explicit human action that writes NOTHING: no write
 *     requests captured, no new records (browser check #2 / plan M3.1).
 *  3. Accept is an explicit human action that writes the DEV-* through the
 *     ordinary governed path; the record is then readable via the record API.
 *  4. The auditor packet export is read-only and one-click: GET renders the
 *     run's complete evidence packet (YAML default, Markdown on toggle) —
 *     nothing is written by the export. The preview shows the control verdict,
 *     material chain, CAL pin, TRR/competency records, and the SIG with signer
 *     + timestamp + explicit meaning (browser check #3).
 *  5. Switching the fixture context to POL-SANDBOX (the admin-gated
 *     PATCH /api/settings/lab route with an explicit credential — the
 *     documented mechanism, not a session bypass) shows the gated state on
 *     the SAME failed control: no Accept/Reject, explicit gate reason
 *     (browser check #4). The bundle is restored afterwards.
 */
import { test, expect, request as playwrightRequest } from '@playwright/test'
import { seedQmsDeviationFixture } from './fixtures/qmsDeviationPacketFixture'

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5219'

let api: Awaited<ReturnType<typeof playwrightRequest.newContext>>
let sessionToken = ''

// Serial: the deviation-accept test writes a DEV-* and the read-only test
// counts records around an export — deterministic ordering keeps those
// assertions stable regardless of the config's fullyParallel setting.
test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  // The fixture logs in (the stack script provisions the credential at startup)
  // and seeds EVERYTHING with the session identity — establishing a credential
  // closes the x-user-id admin bootstrap window BY DESIGN, so no step may
  // depend on it. All spec requests after this use the same session token.
  const bareApi = await playwrightRequest.newContext({ baseURL: BASE })
  const seedResult = await seedQmsDeviationFixture(bareApi)
  await bareApi.dispose()
  sessionToken = seedResult.sessionToken
  api = await playwrightRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { 'x-cl-session': sessionToken } })
})

test.afterAll(async () => {
  await api?.dispose()
})

async function setIdentity(page: import('@playwright/test').Page) {
  // Local-first identity: the app forwards `cl.currentUserId` as x-user-id and
  // `cl.sessionToken` as x-cl-session (the strongest identity signal; the
  // bootstrap window is closed once the fixture credential exists).
  await page.addInitScript(([token]) => {
    localStorage.setItem('cl.currentUserId', 'USR-LOCAL-ADMIN')
    if (token) localStorage.setItem('cl.sessionToken', token)
  }, [sessionToken])
}

async function openFailedControl(page: import('@playwright/test').Page) {
  await setIdentity(page)
  await page.goto(`${BASE}/registry`)
  await page.waitForLoadState('networkidle')
  // The Knowledge tab hosts assertion / claim / evidence kinds.
  await page.locator('.registry-tab', { hasText: 'Knowledge' }).first().click()
  await page.waitForLoadState('networkidle')
  // Select the seeded failed-control evidence row.
  await page.locator('.registry-row', { hasText: 'EVD-QMS-DEV-FAIL' }).first().click()
  await page.waitForLoadState('networkidle')
}

test('a failed control opens an evidence-pinned deviation draft review card', async ({ page }) => {
  await openFailedControl(page)

  const panel = page.getByTestId('deviation-draft-panel')
  await expect(panel).toBeVisible({ timeout: 20000 })

  // The compiled draft stands on the failed control and is ready (its context
  // arm is pinned from the evidence's measurement_context source — no gap).
  await expect(page.getByTestId('deviation-draft-ready')).toContainText('ready')
  const draftId = (await page.getByTestId('deviation-draft-id').textContent())?.trim()
  expect(draftId).toBeTruthy()
  expect(draftId).toMatch(/^DEV-/)

  // Accept is offered (the draft is complete).
  await expect(page.getByTestId('deviation-accept')).toBeEnabled()
})

test('Reject writes nothing: no write requests captured, no new records', async ({ page }) => {
  // Deviation record count before the reject interaction.
  const before = await api.get('/api/records?kind=deviation&limit=1000')
  const beforeBody = (await before.json()) as { records?: unknown[]; total?: number }
  const beforeCount = beforeBody.total ?? beforeBody.records?.length ?? 0

  await openFailedControl(page)
  await expect(page.getByTestId('deviation-draft-panel')).toBeVisible({ timeout: 20000 })

  // Capture ONLY the reject-interaction window and classify every write:
  //  - the deviation component's possible write surfaces are the semantics
  //    draft endpoints and the records API — ZERO are allowed (reject has no
  //    endpoint by design);
  //  - known app-chrome persistence (workspace autosave, session) is unrelated
  //    to the reject flow and allow-listed; ANY other write fails the test, so
  //    an unknown write surface can never hide.
  const APP_CHROME_WRITES = [
    /\/api\/studies\/[^/]+\/workspace$/,
    /\/api\/session$/,
    /\/api\/agent\//,
  ]
  const allWrites: string[] = []
  const deviationWrites: string[] = []
  page.on('request', req => {
    const method = req.method().toUpperCase()
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return
    const url = req.url()
    if (!url.includes('/api/')) return
    allWrites.push(`${method} ${url}`)
    if (url.includes('/api/semantics/') || url.includes('/api/records')) {
      deviationWrites.push(`${method} ${url}`)
    }
  })

  // The explicit Reject control (plan M3.1: Accept / Edit / Reject).
  await expect(page.getByTestId('deviation-reject')).toBeVisible()
  await page.getByTestId('deviation-reject').click()

  // The decision is recorded locally: banner says nothing was written, and
  // Accept is removed so it cannot fire by accident.
  await expect(page.getByTestId('deviation-draft-rejected')).toBeVisible()
  await expect(page.getByTestId('deviation-draft-rejected')).toContainText('nothing was written')
  expect(await page.getByTestId('deviation-accept').count()).toBe(0)

  // Give any stray request a moment to surface, then assert:
  //  1. ZERO writes on the deviation surfaces (reject has no endpoint);
  //  2. every captured write is known app chrome — nothing else may appear.
  await page.waitForTimeout(2000)
  expect(deviationWrites, `reject issued deviation writes: ${deviationWrites.join(', ')}`).toEqual([])
  const unexpected = allWrites.filter(w => {
    const path = new URL(w.split(' ').pop() ?? '').pathname
    return !APP_CHROME_WRITES.some(re => re.test(path))
  })
  expect(unexpected, `unexpected write requests during reject: ${unexpected.join(', ')}`).toEqual([])

  // No new records: the deviation count is unchanged.
  const after = await api.get('/api/records?kind=deviation&limit=1000')
  const afterBody = (await after.json()) as { records?: unknown[]; total?: number }
  const afterCount = afterBody.total ?? afterBody.records?.length ?? 0
  expect(afterCount).toBe(beforeCount)
})

test('Accept writes the DEV-* deviation through the governed path', async ({ page }) => {
  await openFailedControl(page)

  const panel = page.getByTestId('deviation-draft-panel')
  await expect(panel).toBeVisible({ timeout: 20000 })
  const draftId = (await page.getByTestId('deviation-draft-id').textContent())?.trim() ?? ''
  expect(draftId).toMatch(/^DEV-/)

  // Explicit human accept.
  await page.getByTestId('deviation-accept').click()

  // The accepted banner names the deviation record (== the card's draftId).
  await expect(page.getByTestId('deviation-draft-accepted')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('deviation-draft-accepted')).toContainText(draftId)

  // The DEV-* is durable: readable through the ordinary record API.
  const response = await api.get(`/api/records/${draftId}`)
  expect(response.ok()).toBeTruthy()
  const record = (await response.json()) as { record?: { payload?: { kind?: string; disposition?: string; state?: string } } }
  expect(record.record?.payload?.kind).toBe('deviation')
  expect(record.record?.payload?.state).toBe('open')
})

test('the auditor packet export is read-only and one-click', async ({ page }) => {
  await setIdentity(page)
  await page.goto(`${BASE}/runs/RUN-QMS-DEV-1`)
  await page.waitForLoadState('networkidle')

  const exportCard = page.getByTestId('auditor-packet-export')
  await expect(exportCard).toBeVisible({ timeout: 20000 })

  // One-click YAML export (the default format).
  await page.getByTestId('auditor-packet-download').click()

  // The rendered packet appears — kind + the failed control it scopes.
  const preview = page.getByTestId('auditor-packet-preview')
  await expect(preview).toBeVisible({ timeout: 20000 })
  await expect(preview).toContainText('kind: auditor-packet')
  await expect(preview).toContainText('EVD-QMS-DEV-FAIL')
  // Material provenance layers are present, never collapsed.
  await expect(preview).toContainText('MAT-QMS-DEV-1')
  // CAL pin + training/competency records (browser check #3).
  await expect(preview).toContainText('CAL-QMS-DEV-1')
  await expect(preview).toContainText('AUTH-QMS-DEV-1')
  await expect(preview).toContainText('TRR-QMS-DEV-1')
  // SIG with signer + timestamp + explicit meaning (browser check #3). The
  // minted SIG id is random (signing service), so the assertions pin the
  // explicit meaning statement, the action, and the auth method.
  await expect(preview).toContainText('Reviewed the failed positive control')
  await expect(preview).toContainText('password_reauthentication')
  await expect(preview).toContainText('action: reviewed')

  // Format toggle → Markdown export (the H1 is title-case, unlike the YAML
  // `kind: auditor-packet`, so this discriminates the two renderings).
  await page.getByTestId('auditor-packet-format-markdown').click()
  await page.getByTestId('auditor-packet-download').click()
  await expect(preview).toContainText('Auditor Packet — RUN-QMS-DEV-1', { timeout: 20000 })
  // The Markdown renders the signature section with signer + explicit meaning.
  await expect(preview).toContainText('Signatures (signer + timestamp + explicit meaning)')
  await expect(preview).toContainText('signed by **USR-LOCAL-ADMIN**')
  await expect(preview).toContainText('Reviewed the failed positive control')
})

test('POL-SANDBOX shows no deviation draft on the same failed control', async ({ page }) => {
  // Switch the fixture context to POL-SANDBOX through the admin-gated settings
  // route with an explicit x-user-id credential — the documented mechanism
  // (plan's "switch fixture context to POL-SANDBOX"), not a session bypass.
  const patched = await api.patch('/api/settings/lab', { data: { policyBundleId: 'POL-SANDBOX' } })
  expect(patched.ok(), `bundle switch failed: ${patched.status()} ${await patched.text()}`).toBeTruthy()
  try {
    await openFailedControl(page)
    const panel = page.getByTestId('deviation-draft-panel')
    await expect(panel).toBeVisible({ timeout: 20000 })
    // The gated state: explicit reason from the bundle DATA, no draft actions.
    await expect(page.getByTestId('deviation-draft-gated')).toBeVisible()
    await expect(page.getByTestId('deviation-draft-gated')).toContainText('deviationDrafting: deny')
    expect(await page.getByTestId('deviation-accept').count()).toBe(0)
    expect(await page.getByTestId('deviation-reject').count()).toBe(0)
  } finally {
    // Restore the stack's declared posture for any subsequent review runs.
    const restored = await api.patch('/api/settings/lab', { data: { policyBundleId: 'POL-TRACKED' } })
    expect(restored.ok()).toBeTruthy()
  }
})

test('the auditor packet export writes nothing (read-only)', async ({ page }) => {
  await setIdentity(page)
  await page.goto(`${BASE}/runs/RUN-QMS-DEV-1`)
  await page.waitForLoadState('networkidle')

  const exportCard = page.getByTestId('auditor-packet-export')
  await expect(exportCard).toBeVisible({ timeout: 20000 })

  // Count deviation records before the export.
  const before = await api.get('/api/records?kind=deviation&limit=1000')
  const beforeBody = (await before.json()) as { records?: unknown[]; total?: number }
  const beforeCount = beforeBody.total ?? beforeBody.records?.length ?? 0

  await page.getByTestId('auditor-packet-download').click()
  await expect(page.getByTestId('auditor-packet-preview')).toBeVisible({ timeout: 20000 })

  // Count again — the export (a GET) must not have created anything.
  const after = await api.get('/api/records?kind=deviation&limit=1000')
  const afterBody = (await after.json()) as { records?: unknown[]; total?: number }
  const afterCount = afterBody.total ?? afterBody.records?.length ?? 0
  expect(afterCount).toBe(beforeCount)
})
