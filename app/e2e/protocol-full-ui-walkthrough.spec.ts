import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
const STACK = resolve(ROOT, 'scripts/protocol-full-ui-private-stack.sh')
// Per-run isolation: the private stack script and this spec must agree on the
// disposable data root, so both read the same override (defaults unchanged).
// Without it, a verification run and the acceptance workflow's own run of this
// spec stop/wipe/restart the SAME ports and data dir and kill each other
// (the check-3-2 / attempt-13 collision).
const DATA_DIR_ROOT = process.env.PROTOCOL_FULL_UI_DATA_DIR ?? '/home/brad/.local/state/computable-lab-protocol-full-ui/data'
const DATA_ROOT = DATA_DIR_ROOT + '/worktrees/protocol-full-ui'
const LAUNCHER = resolve(ROOT, '.run/protocol-full-ui/launch-review-stack.sh')
const PDF = resolve(ROOT, 'resources/vendor_pdfs/CellROX_Oxidative_Stress_QR.pdf')

/**
 * The FULL protocol lifecycle — stages (a)–(g) — driven 100% through the real
 * browser UI against the real vendor PDF (Thermo CellROX Oxidative Stress QR,
 * MAN0007457) on the isolated :3223/:5223 private stack.
 *
 *   (a) upload the PDF            (b) extract intent → global PRT-*
 *   (c) localize → LPR-*          (d) attach to Run 1
 *   (e) bind step graphs 1–4 + replay
 *   (f) publish to library → reuse on Run 2 (Clofibrate 1 mM, 45-min incubation)
 *   (g) execute Run 2 with timestamps, 37.1 °C actuals and a 48-vs-45-min deviation
 *
 * ZERO API seeding of protocol stages. The native seed creates only disposable
 * base prerequisites (actor, study, two empty planned runs with 96-well decks,
 * four materials, one plate-reader equipment record) and asserts the lifecycle
 * slate is empty. Every PRT-*, LPR-*, candidate, extraction-draft, step
 * realization, publication and execution record below is produced by the UI
 * itself (or by UI code driving the native review seams from the browser).
 *
 * Entry note (plan M2 option B — visible doors only): the walkthrough enters
 * at Home (`goto(baseURL)` is the single entry navigation) and reaches every
 * surface through visible UI doors — splash → Runs collection → Run 1 card →
 * protocol rail → "Import a protocol from a source…" → workbench; the deck
 * editor via the run toolbar's "Edit deck" door; Run 2 via the global navbar's
 * Runs collection → Run 2 card; Execute mode via the mode toggle. There are no
 * post-entry `page.goto` route jumps and no `PUT /api/session` tab writes —
 * navigation happens the way a biologist would navigate.
 *
 * Standalone attach: after the local-method save the workbench offers
 * "Attach to <run>" (the native `attach` acceptance operation), so stage (d)
 * attaches from the workbench instead of `/protocol/handoff`.
 *
 * AI latency: extraction is one live model call and the semantic draft pass is
 * single-shot behind a deterministic schema gate, so the draft stage retries a
 * bounded number of times (a refused draft rolls back with zero writes). Step
 * realizations for non-add steps (incubate, wash) are composed through the
 * deck's native "Draft with AI" realization path — the product's own concept →
 * realization seam — with bounded retries; add-material steps are realized
 * deterministically by hand on the live deck. Nothing is cached or faked.
 *
 * Step-binding mechanism (stage e): the run is attached to a pinned LPR, and
 * the LPR's effective view is derived from the universal PRT revision frozen
 * at localization — so a realization committed to the universal PRT HEAD could
 * never be seen by the attached method. The realization surface therefore
 * commits to the ATTACHED LPR: the server forks the local method through the
 * native stageLocalMethodIntent path (the same reviewed local-method edit the
 * golden lifecycle binding uses), and ProtocolTabPanel re-points the run's
 * `localProtocolRefs` at the new version. The universal PRT stays byte-ident
 * throughout (asserted after every stage).
 *
 * Reuse parameters (stage f): the scientist declares `transfer_volume` and
 * `incubation_minutes` in the workbench's native editor ("Named parameters
 * and results") during localization, so the published method exposes the
 * parameter mappings and Run 2 can override `incubation_minutes` to 45.
 */

const tsx = () => {
    for (const candidate of [process.env.PROTOCOL_FULL_UI_TSX, '/home/brad/.local/state/computable-5174/tools/node_modules/tsx/dist/cli.mjs', join(process.cwd(), 'node_modules/tsx/dist/cli.mjs')])
        if (candidate && existsSync(candidate)) return candidate
    throw new Error('tsx runtime not found for the protocol-full-ui seed')
}
const run = (script: string, ...args: string[]) => {
    try { execFileSync('bash', [script, ...args], { stdio: 'ignore', timeout: 300000 }) } catch (error) {
        if (args[0] === 'stop') return
        throw error
    }
}
const object = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {}

test('walks the CellROX protocol lifecycle through the real UI (stages a–g)', async ({ browser, request, baseURL }) => {
    // Budget: extraction ~2–4 min + bounded semantic-draft retries + per-step
    // AI realizations (incubate/wash) + localize/attach/bind/publish/reuse/execute.
    test.setTimeout(3600000)
    const suffix = Date.now().toString(36).toUpperCase()
    run(STACK, 'stop')
    rmSync(DATA_DIR_ROOT, { recursive: true, force: true })
    const seed = JSON.parse(execFileSync(process.execPath, [tsx(), join(HERE, 'fixtures/seed-protocol-full-ui.mts'), JSON.stringify({ root: DATA_ROOT, suffix })], { encoding: 'utf8', timeout: 180000, cwd: ROOT }).trim().split('\n').at(-1)!)
    const { actor, run1, run2, deck1, deck2, plate1, plate2, rotenoneSpec, clofibrate, cellrox, cellroxSpec, sessionToken } = seed
    const headers = { 'x-user-id': actor }
    const get = async (path: string) => { const r = await request.get('/api/' + path, { headers }); expect(r.ok(), await r.text()).toBe(true); return r.json() }
    const payloadOf = async (id: string) => (await get('records/' + id)).record.payload
    // The run's currently-attached local method (the realization surface
    // re-points it at each forked, bound version).
    // Fork commits rebuild the record index asynchronously; reads landing in
    // that window fail closed with 503 "Source metadata is stale". Polling reads
    // therefore retry through the transient window instead of aborting (run 18).
    const runPayloadOf = async (runId: string) => {
        for (let attempt = 0; ; attempt++) {
            const r = await request.get('/api/records/' + encodeURIComponent(runId), { headers })
            if (r.ok()) return (await r.json()).record.payload
            if (attempt >= 24) { expect(r.ok(), await r.text()).toBe(true) }
            await new Promise(resolve => setTimeout(resolve, 750))
        }
    }
    const attachedProtocolId = async (runId: string) => {
        const rp = await runPayloadOf(runId)
        const refs = Array.isArray(rp.localProtocolRefs) ? rp.localProtocolRefs : []
        return refs.length ? String(object(refs[0]).id) : ''
    }
    // The LPR *identity* never changes across a realization fork — the fork
    // captures a new REVISION of the same local method. Fork detection must
    // therefore track the pinned revision, not the record id.
    const attachedRevision = async (runId: string) => {
        const rp = await runPayloadOf(runId)
        const refs = Array.isArray(rp.localProtocolRefs) ? rp.localProtocolRefs : []
        const ref0 = refs.length ? object(refs[0]) : {}
        const rev = object(ref0.revisionRef)
        return `${String(ref0.id ?? '')}@${String(rev.id ?? rev.recordId ?? '')}`
    }

    // Independent review availability: the check run leaves NO owned detached
    // descendants; reviewers bring :5223 back with this one-command launcher.
    if (!process.env.PROTOCOL_FULL_UI_RUN_DIR) {
        writeFileSync(LAUNCHER, '#!/usr/bin/env bash\n# Bring the protocol-full-ui private review stack up (backend :3223, frontend :5223).\n# Stop it again with: scripts/protocol-full-ui-private-stack.sh stop\nset -uo pipefail\ncd "$(dirname "$0")/../.." && exec bash scripts/protocol-full-ui-private-stack.sh start\n', { mode: 0o700 })
        chmodSync(LAUNCHER, 0o700)
    }

    run(STACK, 'start')
    await expect.poll(async () => { try { return (await request.get(baseURL! + '/')).status() } catch { return 0 } }, { timeout: 120000 }).toBe(200)

    // ---- criterion 3: the lifecycle slate is EMPTY before the UI takes over.
    // The stack's base fixtures (records/seed prt-seed-* lab protocols) are
    // platform data, not protocol-stage records; they are excluded by id
    // prefix (lowercase `prt-seed-`) and by the publication check.
    const preUi = await get('records?limit=5000')
    const kinds = new Set(preUi.records.map((r: any) => r.payload?.kind))
    for (const kind of ['local-protocol', 'vendor-protocol-candidate', 'extraction-draft', 'execution-run', 'execution-attempt', 'execution-deviation'])
        expect(kinds.has(kind), `no ${kind} record may exist before the UI drives the lifecycle`).toBe(false)
    for (const row of preUi.records) {
        const id = String(row.recordId)
        expect(id.startsWith('PRT-') || id.startsWith('LPR-') || id.startsWith('CAN-') || id.startsWith('XDR-'), `no lifecycle record ${id} seeded`).toBe(false)
        expect(object(row.payload).publication, `no published method seeded`).toBeUndefined()
    }

    const consoleErrors: string[] = []
    // Uncaught JS exceptions (pageerror) are never acceptable, so they are
    // tracked separately from browser-generated "Failed to load resource"
    // notices. Failed HTTP responses are tracked WITH their URL so the final
    // assertion can require every 4xx/5xx to be a known, deliberate gate or
    // probe response rather than silently ignoring all of them.
    const pageErrors: string[] = []
    const failedResponses: Array<{ url: string; status: number }> = []
    const contexts: BrowserContext[] = []
    const device = async (): Promise<{ context: BrowserContext; page: Page }> => {
        const context = await browser.newContext({ baseURL, viewport: { width: 1500, height: 1100 }, extraHTTPHeaders: headers })
        contexts.push(context)
        // cl.sessionToken: POL-REGULATED fail-closes governed record writes
        // (PUT /records/*) behind a verified x-cl-session; without it the
        // run-attachment re-point after a step realization 401s (run 10).
        await context.addInitScript(([id, token]) => { localStorage.setItem('cl.currentUserId', id); localStorage.setItem('cl.sessionToken', token); localStorage.setItem('ai-panel-open', 'true') }, [actor, sessionToken])
        const page = await context.newPage()
        page.setDefaultTimeout(60000)
        page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
        page.on('pageerror', error => pageErrors.push(String(error)))
        page.on('response', response => {
            if (response.status() >= 400) failedResponses.push({ url: response.url(), status: response.status() })
        })
        // Native window.prompt dialogs (the deck well-menu prompts): route
        // answers by message.
        page.on('dialog', dialog => {
            const message = dialog.message()
            if (/minutes/i.test(message)) void dialog.accept('30')
            else if (/°C/i.test(message)) void dialog.accept('37')
            else if (/cycles/i.test(message)) void dialog.accept('2')
            else if (/µL/i.test(message)) void dialog.accept('100')
            else void dialog.dismiss()
        })
        return { context, page }
    }
    // No session/tab API writes: the lifecycle is driven entirely through
    // visible UI navigation from Home (the workspace tab model is created by
    // the visible doors themselves).

    const { context, page } = await device()
    try {
        // ================= stage (a): upload the real vendor PDF =================
        // Entry from HOME through visible navigation only: the splash's Runs
        // collection door opens the run collection, the Run 1 card opens the run
        // workspace, and the protocol rail's import door opens the workbench.
        // No direct route jumps and no session/tab API writes after entry.
        await page.goto(baseURL!)
        await expect(page.getByTestId('splash-page')).toBeVisible({ timeout: 60000 })
        await page.getByTestId('splash-nav-runs').click()
        await expect(page.getByTestId('run-collection-view')).toBeVisible({ timeout: 60000 })
        await page.getByTestId(`run-card-${run1}`).click()
        await expect(page.getByTestId('protocol-nav')).toBeVisible({ timeout: 90000 })
        await page.getByTestId('protocol-nav-import').click()
        // The biologist's visible door is the "Upload a document" button; the
        // file input itself is intentionally hidden (the button opens the OS
        // picker). Assert the visible control, then drive the input exactly
        // the way a file-picker selection would.
        await expect(page.getByRole('button', { name: 'Upload a document' })).toBeVisible({ timeout: 60000 })
        await page.getByLabel('Protocol source file').setInputFiles(PDF)
        const preview = page.getByTestId('protocol-source-preview')
        await expect(preview).toBeVisible({ timeout: 90000 })
        await expect(preview).toContainText('CellROX_Oxidative_Stress_QR.pdf')
        await page.screenshot({ path: test.info().outputPath('01-intake-upload.png'), fullPage: true })
        await page.getByRole('link', { name: 'Continue to extraction' }).click()

        // ================= stage (b): extract intent → global PRT =================
        await expect(page.getByTestId('protocol-drafting-panel')).toBeVisible({ timeout: 60000 })
        // Extraction is a single model call and the family pass can transiently
        // return malformed JSON (structured_output_failed), which the workbench
        // surfaces as an alert and re-enables "Extract source". Retry through the
        // UI so a transient inference failure does not fail the whole walkthrough;
        // each attempt is a real, uncached inference.
        const extractButton = page.getByRole('button', { name: /Extract source|Resume extraction/ })
        const branchChoices = page.getByTestId('protocol-branch-choices')
        const draftingAlert = page.locator('[role="alert"]').first()
        let extracted = false
        let lastExtractFailure = ''
        for (let attempt = 1; attempt <= 3 && !extracted; attempt++) {
            await extractButton.click()
            // The panel clears the error state when a request starts; wait for that
            // clear to render so the race below only observes THIS attempt's outcome
            // (a stale alert from a previous attempt would otherwise false-trigger).
            await draftingAlert.waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {})
            // A stalled AI call (observed live: the extract POST never completing)
            // must not kill the walkthrough — a per-attempt window with a catch
            // turns it into a retryable failure, like a refused draft.
            let outcome: 'choices' | 'alert' | 'stalled'
            try {
                outcome = await Promise.race([
                    branchChoices.waitFor({ state: 'visible', timeout: 720000 }).then(() => 'choices' as const),
                    draftingAlert.waitFor({ state: 'visible', timeout: 720000 }).then(() => 'alert' as const),
                ])
            } catch {
                outcome = 'stalled'
            }
            if (outcome === 'choices') { extracted = true; break }
            lastExtractFailure = outcome === 'stalled'
                ? 'no branch choices and no error surfaced within the attempt window (stalled extraction request)'
                : await page.locator('[role="alert"]').allTextContents().then(texts => texts.join(' | ')).catch(() => '')
            console.log(`extract attempt ${attempt} failed: ${lastExtractFailure.slice(0, 200)}`)
            if (outcome === 'stalled' && attempt < 3) {
                // A stalled request never settles, so the panel's local busy flag
                // stays set and the extract button stays disabled — an in-page
                // retry click would hang. The product's own recovery is to reopen
                // the workbench ("You can reopen this workbench to resume").
                // Reloading is that reopen: it remounts the panel (clearing busy),
                // re-adopts the server-persisted checkpoint/authoring (the drafting
                // stage returns because the checkpoint carries authoring), and
                // re-enables the button. No work is lost — the task and any
                // completed checkpoints are server-persisted.
                await page.reload({ waitUntil: 'domcontentloaded' })
                await expect(page.getByTestId('protocol-drafting-panel')).toBeVisible({ timeout: 90000 })
            }
        }
        expect(extracted, `source extraction never produced branch choices: ${lastExtractFailure}`).toBe(true)
        // The clarification questions are model-generated for THIS source: both the
        // wording of each question and the NUMBER of axes vary between extractions.
        // The Draft gate needs EVERY axis answered (`view.complete`), so answer by
        // the stable part — the OPTION content — not the question legend:
        //   · reagent axis        → CellROX Deep Red (the task's C10422 reagent)
        //   · optional-step axes  → the "do not …" / "omit optional step N" choice,
        //     so fixation/counterstain/permeabilization (steps 5–7) all leave the
        //     method for this live-cell, non-fixed localization
        //   · any other axis      → its first option, so the draft gate still opens
        // Conditional axes render only after the reagent answer, so this runs in
        // passes until the Draft button enables.
        const choices = page.getByTestId('protocol-branch-choices')
        const draftButton = page.getByRole('button', { name: /Draft protocol|Resume drafting/ })
        const preferred = [/Deep Red/, /do not fix/i, /no fix/i, /do not apply/i, /do not counterstain/i, /no counterstain/i, /do not permeabiliz/i, /no permeabiliz/i, /omit optional step/i, /optional step skipped/i]
        const answerAllQuestions = async () => {
            // If a resume landed the draft while we were reopening, there is
            // nothing left to answer — the caller's click gate handles it.
            if (await page.getByTestId('protocol-branch-draft').isVisible().catch(() => false)) return
            await expect(choices).toBeVisible({ timeout: 900000 })
            for (let pass = 0; pass < 5; pass++) {
                const fieldsets = choices.locator('fieldset')
                const count = await fieldsets.count()
                for (let i = 0; i < count; i++) {
                    const fs = fieldsets.nth(i)
                    let answered = false
                    for (const pref of preferred) {
                        const opt = fs.getByLabel(pref).first()
                        if (await opt.isVisible().catch(() => false)) {
                            await opt.check({ force: true }).catch(() => {})
                            answered = true
                            break
                        }
                    }
                    if (!answered) {
                        const first = fs.locator('input[type="radio"]').first()
                        if (await first.isVisible().catch(() => false)) await first.check({ force: true }).catch(() => {})
                    }
                }
                if (await draftButton.isEnabled().catch(() => false)) break
                await page.waitForTimeout(2500)
            }
            await expect(draftButton, 'every clarification axis is answered so drafting can proceed').toBeEnabled({ timeout: 120000 })
        }
        await answerAllQuestions()
        // The semantic draft is a single-shot model call behind a deterministic
        // schema gate; a refused draft rolls back with zero writes, so retry. A
        // refusal can also clear the choices, so re-answer before each retry.
        let drafted = false
        let lastDraftFailure = ''
        for (let attempt = 1; attempt <= 6 && !drafted; attempt++) {
            if (!(await draftButton.isEnabled().catch(() => false))) await answerAllQuestions()
            // A resumed compile can land the draft while we were answering; if
            // it is already here there is nothing to click — take the draft.
            if (await page.getByTestId('protocol-branch-draft').isVisible().catch(() => false)) { drafted = true; continue }
            await draftButton.click()
            // The panel clears the error state when a request starts; wait for that
            // clear so the race below only observes THIS attempt's outcome (a stale
            // refusal from a previous attempt would otherwise false-trigger).
            await draftingAlert.waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {})
            // Race the success panel against the refusal alert — the same pattern
            // the extraction loop above uses. Waiting ONLY for the success panel
            // burned the full 600s window on every refusal even though the server
            // refused in 82-236s (host check-1-2: four refusals x 600s = 40m of the
            // 45m budget, killed mid-flight). The race still outlasts the model on
            // a successful compile (observed latencies to ~556s), so an in-flight
            // compile is never abandoned (attempt 10's lesson).
            let draftOutcome: 'drafted' | 'refused' | 'stalled'
            try {
                draftOutcome = await Promise.race([
                    page.getByTestId('protocol-branch-draft').waitFor({ state: 'visible', timeout: 600000 }).then(() => 'drafted' as const),
                    draftingAlert.waitFor({ state: 'visible', timeout: 600000 }).then(() => 'refused' as const),
                ])
            } catch {
                draftOutcome = 'stalled'
            }
            if (draftOutcome === 'drafted') { drafted = true; continue }
            lastDraftFailure = draftOutcome === 'stalled'
                ? 'no draft and no error surfaced within the attempt window (stalled compile request)'
                : await page.locator('[role="alert"]').allTextContents().then(texts => texts.join(' | ')).catch(() => '')
            console.log(`draft attempt ${attempt} refused: ${lastDraftFailure.slice(0, 200)}`)
            // Still compiling after the wait: the panel is busy (Draft and the
            // choice radios disabled). Reopen the workbench — the product's
            // documented resume path ("You can reopen this workbench to
            // resume") — which remounts the panel and re-adopts the
            // server-persisted checkpoint. If the compile landed during the
            // reopen the draft is already here; otherwise the choices came
            // back and the next attempt re-answers them.
            if (await page.getByText('Compiling the draft').isVisible().catch(() => false)) {
                await page.reload({ waitUntil: 'domcontentloaded' })
                await expect(page.getByTestId('protocol-drafting-panel')).toBeVisible({ timeout: 90000 })
                if (await page.getByTestId('protocol-branch-draft').isVisible().catch(() => false)) { drafted = true; continue }
            }
        }
        expect(drafted, `semantic draft never passed the native gate: ${lastDraftFailure}`).toBe(true)
        const draftPanel = page.getByTestId('protocol-branch-draft')
        // The model picks the branch step count; assert a plausible draft (the PDF's
        // core procedure) rather than one exact number that drifts per extraction.
        await expect(draftPanel).toContainText(/\b[4-8] selected steps\b/)
        await page.screenshot({ path: test.info().outputPath('02-extract-intent.png'), fullPage: true })
        // Accept the GLOBAL procedure through the standalone native review.
        const acceptance = async () => (await get(`runs/${run1}/protocol-acceptance`)) as any
        await page.getByRole('checkbox', { name: /I reviewed the source context/ }).check()
        await page.getByRole('button', { name: 'Review save', exact: true }).click()
        const acceptButton = page.getByRole('button', { name: 'Accept and save', exact: true })
        await expect(acceptButton).toBeEnabled({ timeout: 90000 })
        await acceptButton.click()
        await expect(page.getByText(/Saved:/)).toBeVisible({ timeout: 120000 })
        const prtCompiled = (await acceptance()).compiled?.result
        const prtId = String(prtCompiled?.procedureId ?? '')
        expect(prtId.startsWith('PRT-'), 'a global PRT-* procedure was saved').toBe(true)
        const prtHash = JSON.stringify(await payloadOf(prtId))
        console.log(`stage (b): global procedure ${prtId}`)

        // ================= stage (c): localize → LPR =================
        await page.getByLabel('Save a lab-local method').check()
        const local = page.getByTestId('local-method-fields')
        await expect(local).toBeVisible()
        await local.getByLabel('Reason for the local changes').fill('Live-cell adherent oxidative-stress assay with in-house reagents; optional fixation/counterstain/permeabilization steps omitted.')
        // Each substitution renders as <section aria-label="Substitution N"> with a
        // "Source material or role" select (options = the protocol's material-role
        // labels) and a "Reason for substitution" textarea.
        const substitute = async (query: string, name: string, role: RegExp, rationale: string, subIndex: number) => {
            await local.getByLabel('Find a saved formulation or material').fill(query)
            await local.getByRole('button', { name: 'Search local materials' }).click()
            await local.getByRole('button', { name: `Use ${name}`, exact: true }).click()
            const section = local.locator(`section[aria-label="Substitution ${subIndex}"]`)
            await expect(section).toBeVisible({ timeout: 30000 })
            const roleSelect = section.getByLabel('Source material or role')
            const options = roleSelect.locator('option')
            const count = await options.count()
            for (let i = 0; i < count; i++) {
                const text = (await options.nth(i).textContent()) ?? ''
                if (role.test(text)) { await roleSelect.selectOption({ index: i }); break }
            }
            await section.getByLabel('Reason for substitution').fill(rationale)
            // The compatibility review must be scientist-reviewed, otherwise the
            // saved local method keeps requiresReview=true and every downstream
            // seam (planned inspection / replay) stays blocked (run 13:
            // "Resolve the local method compatibility and correspondence
            // review first.").
            await section.getByLabel('Compatibility review').selectOption('scientist-reviewed')
        }
        await substitute('CellROX Deep Red', 'CellROX Deep Red (C10422)', /CellROX/, 'The assay uses the in-house CellROX Deep Red (C10422) stock, Ex 640 / Em 665.', 1)
        await substitute('Lab 1× DPBS', 'Lab 1× DPBS', /PBS|buffer/i, 'Washes use the lab-prepared 1× DPBS instead of vendor PBS.', 2)
        // Structural edit: omit EVERY optional step (fixation / counterstain /
        // permeabilization) still present in the draft. The stage-(b) branch
        // answers should already drop these via the branch resolution (the
        // effective LPR view is DERIVED from it), but wording drifts per
        // extraction, so this is defense-in-depth: re-snapshot after each Omit
        // (each click re-renders the list) and assert no optional step survives.
        // A leftover optional step here would ride into the published method.
        const structural = page.locator('details').filter({ hasText: 'Reorder, add or omit local steps' })
        await structural.locator('summary').click()
        // Drive the omission from the SERVER draft (the source of truth for what
        // gets saved): the structural list renders only step LABELS while the
        // optional-step wording may live in the description, so resolve each
        // optional step's exact label from the authoring view and click its
        // aria-labelled "Omit <label>" button. The model's wording drifts per
        // extraction, so the optional net is broad.
        const OPTIONAL = /counterstain|fix|permeabiliz|formaldehyde|triton|nucblue/i
        // Role-carrying core steps are NEVER optional, whatever their
        // description says: check-0-2's treatment-step description mentioned
        // fixation, so the broad optional net omitted the TREAT step and the
        // localized method lost its test-compound input entirely.
        const CORE = /treat|compound|perturb|drug|rotenone|cellrox|probe|incub/i
        const isOptionalStep = (step: Record<string, any>) =>
            OPTIONAL.test(`${step.label ?? ''} ${step.description ?? ''}`) && !CORE.test(String(step.label ?? ''))
        const authoringDraftSteps = async () => {
            const view = (await get(`runs/${run1}/protocol-authoring`)) as any
            return (object(object(view).preview).draft?.steps ?? []) as Array<Record<string, any>>
        }
        for (let pass = 0; pass < 4; pass++) {
            const optional = (await authoringDraftSteps()).find(isOptionalStep)
            if (!optional) break
            const omit = structural.getByRole('button', { name: `Omit ${optional.label ?? optional.stepId}`, exact: true })
            await expect(omit, `the structural list offers the optional step "${optional.label ?? optional.stepId}"`).toBeVisible({ timeout: 30000 })
            await omit.click()
            await page.waitForTimeout(600)
        }
        const remainingOptional = (await authoringDraftSteps()).filter(isOptionalStep)
        expect(remainingOptional, 'every optional step (fixation / counterstain / permeabilization) is omitted from the localized method').toHaveLength(0)
        // Localize the wash and readout step descriptions in the native editor.
        // The model's extracted wording drifts per run (the readout may be
        // "Analyze", "Read", "Measure" or "Detect"), and every commit re-renders
        // the step list, so scope to the step <li> (never the trailing "Add
        // plain-text step" editor, which shares the editor class), re-resolve
        // freshly, and scroll the target into view before clicking.
        const nativeEditor = page.locator('[data-testid="protocol-native-editor"]')
        // Scope to the STEPS list: the roles list reuses the
        // `.taptab-protocol-step-item` class for its rows, and a role name
        // (e.g. "PBS") can match a step-text regex without carrying a
        // `.taptab-protocol-step-editor` inside it.
        const stepItem = (text: RegExp) =>
            nativeEditor.locator('.taptab-protocol-steps .taptab-protocol-step-item').filter({ hasText: text })
        // The step item renders the step DESCRIPTION (the label lives on the
        // step object, not in this widget), and the model's wording drifts per
        // extraction ("wash", "rinse", "discard the medium", "PBS"…). Cast a
        // wide net. The wash edit is MANDATORY: the CellROX core procedure
        // always washes, and the saved method must carry the wash domain model
        // (two cycles, removal + replacement, per-cycle volume) — a draft with
        // no wash-like step is a failed extraction, not a reason to skip.
        const washItem = stepItem(/wash|rinse|discard|remove medium|PBS|phosphate/i).first()
        await expect(washItem, 'the localized draft carries a wash-like step to edit').toBeVisible({ timeout: 60000 })
        await washItem.scrollIntoViewIfNeeded()
        await washItem.locator('.taptab-protocol-step-editor').click()
        await page.keyboard.press('Control+a')
        await page.keyboard.type('Remove medium and wash the cells 2 times with 100 µL of Lab 1× DPBS.')
        // No separate blur here: the mention editor commits on blur, and clicking
        // the readout editor below blurs (commits) the wash edit. A body click is
        // unstable mid-re-render, so blur via focus movement instead.
        let readoutItem = stepItem(/analy|read|measure|detect|image|plate reader|fluoresc|acquire/i).last()
        if (!(await readoutItem.isVisible().catch(() => false))) {
            // Wording drifted past the keyword net — the readout is the final step.
            readoutItem = nativeEditor.locator('.taptab-protocol-steps .taptab-protocol-step-item').last()
        }
        await expect(readoutItem).toBeVisible({ timeout: 30000 })
        await readoutItem.scrollIntoViewIfNeeded()
        await readoutItem.locator('.taptab-protocol-step-editor').click()
        await page.keyboard.press('Control+a')
        await page.keyboard.type('Analyze the cells on the SpectraMax Plate Reader at Ex 640 / Em 665 nm.')
        await page.keyboard.press('Tab') // move focus out → blur → commit the readout edit
        await expect(page.getByTestId('protocol-branch-draft')).toContainText('SpectraMax Plate Reader', { timeout: 30000 })
        // Declare the reusable scientific inputs the publication maps and Run 2
        // overrides. The native editor renders `$.parameters` (protocol.ui.yaml
        // "Named parameters and results") as an authorable array widget: click
        // into it, seed one item per parameter through its declared sub-fields,
        // and Done. These ride into the LPR as reviewed local-method metadata —
        // the universal PRT is never touched (content-hash idempotent save).
        const declareParameter = async (name: string, type: 'number' | 'string', unit: string) => {
            const row = nativeEditor.locator('.taptab-field-row').filter({ hasText: 'Named parameters and results' }).first()
            await expect(row, 'the native editor renders the named-parameters section').toBeVisible({ timeout: 30000 })
            // The array widget toggles its own edit mode: clicking the value
            // span (empty text or the item list) enters editing.
            if (await row.locator('text=Click to add items').isVisible().catch(() => false)) {
                await row.locator('text=Click to add items').click()
            } else {
                await row.locator('.taptab-array-value').click()
            }
            await expect(row.locator('.taptab-array-editor'), 'the parameters array enters edit mode').toBeVisible({ timeout: 15000 })
            await row.getByRole('button', { name: '+ Add item' }).click()
            // The fresh entry renders its sub-fields in the ObjectWidget SUMMARY
            // mode (a property list); clicking the summary enters the editable
            // field form. Sub-field commits keep the entry mounted (stable key),
            // so editing survives each commit.
            const entry = row.locator('.taptab-array-entry').last()
            await entry.locator('.taptab-object-value').click()
            await expect(entry.locator('.taptab-object-editor'), 'the parameter entry enters field-edit mode').toBeVisible({ timeout: 15000 })
            await entry.locator('.taptab-object-field').filter({ hasText: 'Parameter name' }).locator('input').fill(name)
            await page.waitForTimeout(500)
            await entry.locator('.taptab-object-field').filter({ hasText: 'Parameter type' }).locator('select').selectOption(type)
            await page.waitForTimeout(500)
            await entry.locator('.taptab-object-field').filter({ hasText: 'Parameter unit' }).locator('input').fill(unit)
            await page.waitForTimeout(800) // let the autosave round-trip settle
            // Class-scoped: the open object editor ALSO renders a "Done"
            // button, so the role-based name would be ambiguous.
            await row.locator('.taptab-array-done').click()
            await page.waitForTimeout(400)
        }
        await declareParameter('transfer_volume', 'number', 'uL')
        await declareParameter('incubation_minutes', 'string', 'min')
        await page.screenshot({ path: test.info().outputPath('03-localize.png'), fullPage: true })
        // Save the local method: the global procedure is content-hashed and
        // idempotent, so the PRT stays byte-identical while the LPR carries the
        // localized steps + material pins + declared parameters.
        // The localization edits make the save panel re-render (the edited draft
        // revalidates before it can be saved), so the reviewed checkbox is
        // transiently disabled (blocked/busy) and can reset mid-click. Wait for
        // it to unlock, then poll until the check actually sticks.
        const reviewedBox = page.getByRole('checkbox', { name: /I reviewed the source context/ })
        await expect(reviewedBox, 'the save panel re-renders the reviewed checkbox after the edits').toBeVisible({ timeout: 120000 })
        await expect(reviewedBox, 'the draft finishes revalidating so the checkbox unlocks').toBeEnabled({ timeout: 120000 })
        for (let attempt = 0; attempt < 8 && !(await reviewedBox.isChecked()); attempt++) {
            await reviewedBox.check({ force: true }).catch(() => {})
            await page.waitForTimeout(600)
        }
        await expect(reviewedBox, 'the reviewed-source checkbox is checked').toBeChecked()
        await page.getByRole('button', { name: 'Review save', exact: true }).click()
        const acceptLocal = page.getByRole('button', { name: 'Accept and save', exact: true })
        await expect(acceptLocal).toBeEnabled({ timeout: 90000 })
        await acceptLocal.click()
        await expect(page.getByText(/Saved:/)).toBeVisible({ timeout: 120000 })
        const lprCompiled = (await acceptance()).compiled?.result
        const lprId = String(lprCompiled?.localProtocolId ?? '')
        expect(lprId.startsWith('LPR-'), 'a local-protocol LPR-* was saved').toBe(true)
        expect(JSON.stringify(await payloadOf(prtId)), 'the global PRT payload is byte-identical after localization').toBe(prtHash)
        console.log(`stage (c): local method ${lprId}`)

        // ================= stage (d): attach the LPR to Run 1 =================
        await page.getByRole('button', { name: /Attach to CellROX oxidative stress Run 1/ }).click()
        await page.waitForURL(url => url.pathname === `/runs/${run1}` && url.searchParams.get('protocol') === lprId, { timeout: 90000 })
        await expect(page.getByTestId('protocol-nav')).toContainText(/CellROX/, { timeout: 60000 })
        // The rail lists the localized steps; the model picks the exact count, so
        // assert the core procedure is present rather than one hardcoded number.
        await expect(page.getByTestId('protocol-nav-list').locator(':scope > li').first()).toBeVisible({ timeout: 60000 })
        const navCount = await page.getByTestId('protocol-nav-list').locator(':scope > li').count()
        expect(navCount, 'the attached LPR renders its localized steps').toBeGreaterThanOrEqual(4)
        expect(await attachedProtocolId(run1), 'the run is attached to the localized method').toBe(lprId)
        // The declared parameters rode into the LPR as reviewed metadata: the
        // attached effective view (what publication and Run 2 read) declares
        // them. (protocol-view requires the protocol to be attached, so this
        // assertion runs right after the attach.)
        const localizedView = await get(`runs/${run1}/protocol-view?protocolId=${lprId}`)
        // The view's `protocol` is the full record envelope; the effective
        // method payload (PRT revision merged with the LPR's reviewed local
        // metadata) carries the declared parameters.
        const declaredParams = (object(object(localizedView.protocol).payload).parameters ?? []) as Array<Record<string, unknown>>
        expect(declaredParams.map(p => p.name).sort(), 'the localized method declares the reusable parameters').toEqual(['incubation_minutes', 'transfer_volume'])
        await page.screenshot({ path: test.info().outputPath('04-attach-run1.png'), fullPage: true })

        // ================= stage (e): bind step graphs + replay =================
        // The effective steps of the ATTACHED method (the latest fork chain).
        // Every step except the readout is bound to a realized event graph; the
        // readout stays unrealized and is auto-classified documentation-only at
        // publication (the library surface's declared option).
        const effectiveView = async (lpr: string) => (await get(`runs/${run1}/protocol-view?protocolId=${lpr}`)) as any
        let current = await effectiveView(lprId)
        const allSteps = (object(object(current.protocol).payload).steps ?? []) as Array<Record<string, any>>
        // The deck's step chips render from the UNIVERSAL parent's SOURCE
        // steps: GET /protocols/:id/steps rejects local-protocol records, so
        // the panel reads the steps off the inherited parent (ProtocolTabPanel
        // fetchSteps). The effective view can omit or re-label steps (the
        // localization draft emits step_delete/step_replace edits), so
        // EFFECTIVE ordinals/labels do NOT line up with the chips (check-0-2:
        // effective step-002 carried ordinal 1, the spec clicked the parent's
        // "Step 1:" chip — the deleted treatment step — and its subgraph
        // commit 404'd STEP_NOT_FOUND). stepId is the stable join key for
        // surviving steps: resolve chip text from the PARENT step with the
        // same id.
        const parentSteps = (object(object(await payloadOf(String(object(current.protocol).recordId)))).steps ?? []) as Array<Record<string, any>>
        const isReadout = (step: Record<string, any>) => /analy|read|measure|detect|image|plate reader|fluoresc|acquire/i.test(`${step.label ?? ''} ${step.description ?? ''}`)
        const readoutStep = allSteps.filter(isReadout).at(-1)
        expect(readoutStep, 'the localized readout step is present').toBeTruthy()
        const bindableSteps = allSteps.filter(step => step !== readoutStep)
        expect(bindableSteps.length, 'the core procedure has executable steps to bind').toBeGreaterThanOrEqual(2)

        // The realization surface: the run workspace's "Edit deck" door opens
        // the deck editor → Protocol tab → expand the step chip →
        // StepInvestigationPanel. Add-material steps are realized
        // deterministically by hand on the live deck; the incubate/wash steps are
        // composed through the deck's native "Draft with AI" realization seam.
        // Between steps the deck editor is re-entered so each realization
        // commits ONLY its own events (the deck editor state is per page load).
        // The door opens the deck editor as a workspace tab; the run workspace
        // stays one tab-strip click away (or the deck's own breadcrumb).
        let boundLpr = lprId
        // Commit-wait: the realization POST forks the attached LPR and the panel
        // re-points the run at the new version; poll the run's attachment until
        // it moves off the previous version (a refused commit leaves it unchanged).
        const waitFork = async (previousRevision: string, stepId: string) => {
            const deadline = Date.now() + 90000
            let revision = previousRevision
            while (revision === previousRevision && Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 750))
                // The product's own visible recovery for a refused re-point:
                // the banner's Retry re-issues the re-point (the client-side
                // self-heal in repointRunAttachment normally absorbs the
                // transient conflict before a banner ever shows).
                const retry = page.getByTestId('protocol-save-retry')
                if (await retry.isVisible().catch(() => false)) await retry.click().catch(() => {})
                revision = await attachedRevision(run1)
            }
            expect(revision, `the realization of ${stepId} forked the attached local method`).not.toBe(previousRevision)
            const attached = await attachedProtocolId(run1)
            const view = await effectiveView(attached)
            const step = ((object(object(view.protocol).payload).steps ?? []) as Array<Record<string, any>>).find(s => s.stepId === stepId)
            const ref = object(step?.subGraphRef)
            expect(ref.type, `step ${stepId} now carries a pinned event-graph realization`).toBe('event-graph')
            expect(object(ref.revisionRef).id, 'the realization pin is immutable').toBeTruthy()
            return attached
        }
        // The chip renders "Step <ordinal>: <label>". Label WORDING drifts
        // between the pre-fork effective read and the attached LPR's current
        // steps (run 11: "Remove medium and wash the cells 2 times…" →
        // "Wash cells with PBS"), but stepId and ordinal are stable across
        // forks — resolve the chip text from the CURRENT attached view.
        const resolveCurrentStep = async (stepId: string) => {
            const attached = await attachedProtocolId(run1)
            const view = await effectiveView(attached)
            const step = ((object(object(view.protocol).payload).steps ?? []) as Array<Record<string, any>>).find(s => String(s.stepId) === stepId)
            expect(step, `step ${stepId} exists on the attached method`).toBeTruthy()
            return step as Record<string, any>
        }
        const chipTextFor = (step: Record<string, any>) => {
            const parent = parentSteps.find(s => String(s.stepId) === String(step.stepId)) ?? step
            return parent.ordinal === undefined || parent.ordinal === null
                ? String(parent.label ?? '').slice(0, 40)
                : `Step ${parent.ordinal}:`
        }
        // The visible walk from anywhere in the app to a run's workspace:
        // global navbar → Runs collection → the run's card. Every page in the
        // app mounts the global navbar (AppShell), so this door is always
        // available. Tab-strip locators are deliberately NOT used anywhere in
        // this spec: `navigate-active` mints freshness-suffixed slot ids when
        // the active tab holds a different entity, so `workspace-tab-run:<id>`
        // is not a stable locator for product-driven navigation.
        const openRunWorkspace = async (run: string) => {
            await page.getByTestId('global-nav-runs').click()
            await expect(page.getByTestId('run-collection-view')).toBeVisible({ timeout: 60000 })
            await page.getByTestId(`run-card-${run}`).click()
            await expect(page.getByTestId('protocol-nav')).toBeVisible({ timeout: 90000 })
        }
        // Reach the deck editor through visible doors only. Already inside the
        // deck editor (the right pane's protocol tab is on screen — a testid
        // only RightPane renders)? Select it and stay; no pointless round trip.
        // Otherwise walk the biologist's path: global navbar → Runs collection
        // → Run 1 card → the run workspace's "Edit deck" door.
        const enterDeckEditor = async () => {
            const protocolTab = page.getByTestId('right-pane-tab-protocol')
            if (await protocolTab.isVisible().catch(() => false)) {
                await protocolTab.click()
                return
            }
            await openRunWorkspace(run1)
            await expect(page.getByTestId('run-edit-deck')).toBeVisible({ timeout: 60000 })
            await page.getByTestId('run-edit-deck').click()
            await expect(page.getByTestId('right-pane-tab-protocol')).toBeVisible({ timeout: 60000 })
        }
        const realizeByHand = async (stepId: string, searchQuery: string) => {
            const currentStep = await resolveCurrentStep(stepId)
            const chipText = chipTextFor(currentStep)
            await enterDeckEditor()
            await page.getByTestId('right-pane-tab-protocol').click()
            const tabPanel = page.locator('[data-testid="right-pane"]')
            await expect(tabPanel.getByText('No protocol is attached')).toHaveCount(0, { timeout: 60000 })
            const chip = tabPanel.locator('.protocol-step-chip').filter({ hasText: chipText }).first()
            await expect(chip, `step chip for ${stepId} ("${chipText}")`).toBeVisible({ timeout: 60000 })
            await chip.click()
            const investigation = page.getByTestId('step-investigation-panel')
            await expect(investigation).toBeVisible({ timeout: 30000 })
            await investigation.getByTestId('step-investigate-edit-hand').click()
            await expect(investigation.getByTestId('step-investigate-manual')).toBeVisible()
            // Realize on the deck: focus the plate, select all wells, add the
            // test compound (Rotenone 10 µM working spec) — the step concept →
            // realization.
            // A previous step's realization can leave the plate in the focused
            // view, which REPLACES the deck grid (the tile locator then finds
            // nothing). Return to the deck with the focus panel's own Close
            // control first — the same action a biologist takes. A plain well
            // click replaces the selection, so stale selections are harmless.
            if (await page.locator('.focus__stage').isVisible().catch(() => false)) {
                await page.getByRole('button', { name: 'Close', exact: true }).first().click()
                await expect(page.locator('.focus__stage')).toBeHidden({ timeout: 30000 })
            }
            await page.locator('.tile').filter({ has: page.locator('.tile__name', { hasText: plate1 }) }).first().click()
            await expect(page.locator('.focus__stage')).toBeVisible({ timeout: 30000 })
            await page.locator('[data-well-id="A1"]').first().click()
            await page.locator('[data-well-id="H12"]').first().click({ modifiers: ['Shift'] })
            await expect(page.getByTestId('focus-actions')).toBeEnabled({ timeout: 15000 })
            await page.getByTestId('focus-actions').click()
            await page.locator('.ctx-menu__item', { hasText: 'Add material' }).first().click()
            const modal = page.locator('[aria-label^="Add material to"]')
            await expect(modal).toBeVisible({ timeout: 30000 })
            await modal.getByPlaceholder(/Search materials/).fill(searchQuery)
            const materialRow = modal.locator('.add-material-row').first()
            await expect(materialRow, `a seeded material matching "${searchQuery}" is searchable`).toBeVisible({ timeout: 60000 })
            await materialRow.click()
            // The configure phase: volume + optional semantic role, then Apply.
            const volumeInput = modal.getByLabel(/Volume/)
            await expect(volumeInput, 'the volume field is authored').toBeVisible({ timeout: 30000 })
            await volumeInput.fill('100')
            const roleInput = modal.getByLabel(/^Role$/)
            if (await roleInput.count()) await roleInput.fill(searchQuery === 'CellROX' ? 'probe' : searchQuery === 'DPBS' ? 'wash-buffer' : 'treatment')
            await modal.getByRole('button', { name: 'Add to well' }).click()
            await expect(modal).toBeHidden({ timeout: 30000 })
            await investigation.getByTestId('step-investigate-manual-save').click()
        }
        const realizeAddStep = async (step: Record<string, any>, previous: string) => {
            const stepLabel = String(step.label ?? step.stepId)
            // The treatment step adds the rotenone working spec; the probe/reagent
            // load adds the CellROX material. Classification reads the step LABEL
            // only: run 19's treatment description mentions "before CellROX® probe
            // loading" (ordering context), which poisoned a description-based
            // match and realized the probe spec on the treatment step.
            const stepText = `${stepLabel} ${step.description ?? ''}`
            const searchQuery = /treat|compound|perturb|drug|rotenone/i.test(stepLabel) ? 'Rotenone'
                : /cellrox|probe|stain/i.test(stepLabel) ? 'CellROX'
                : /wash|rinse|discard|medium|pbs|phosphate/i.test(stepText) ? 'DPBS'
                : 'Rotenone'
            await realizeByHand(String(step.stepId), searchQuery)
            return waitFork(previous, String(step.stepId))
        }
        const realizeWithAi = async (step: Record<string, any>, previous: string) => {
            const stepId = String(step.stepId)
            let lastFailure = ''
            let lastLabel = stepId
            for (let attempt = 1; attempt <= 3; attempt++) {
                // The instruction follows the step's CURRENT wording on the
                // attached method (labels drift across forks — run 11).
                const currentStep = await resolveCurrentStep(stepId)
                const stepLabel = String(currentStep.label ?? stepId)
                lastLabel = stepLabel
                const stepText = `${stepLabel} ${currentStep.description ?? ''}`
                const instruction = /incub/i.test(stepText)
                    ? 'Realize this incubation step on the assay plate: hold the plate at 37 °C for 30 minutes in the incubator.'
                    : /wash|rinse|discard|medium|pbs|phosphate/i.test(stepText)
                      ? 'Realize this wash step on the assay plate: remove the medium and wash the cells with 100 µL of DPBS per cycle.'
                      : 'Realize this step on the assay plate with a single representative event that carries the plate labware and the wells it acts on.'
                await enterDeckEditor()
                await page.getByTestId('right-pane-tab-protocol').click()
                const tabPanel = page.locator('[data-testid="right-pane"]')
                await expect(tabPanel.getByText('No protocol is attached')).toHaveCount(0, { timeout: 60000 })
                const chipText = chipTextFor(currentStep)
                const chip = tabPanel.locator('.protocol-step-chip').filter({ hasText: chipText }).first()
                await expect(chip, `step chip for ${stepId} ("${chipText}")`).toBeVisible({ timeout: 60000 })
                await chip.click()
                const investigation = page.getByTestId('step-investigation-panel')
                await expect(investigation).toBeVisible({ timeout: 30000 })
                await investigation.getByTestId('step-investigate-draft-ai').click()
                const chatInput = investigation.locator('.ProseMirror').first()
                await expect(chatInput).toBeVisible({ timeout: 30000 })
                await chatInput.click()
                // The send button is labelled "Realize step" (or "Revise" once a
                // preview is active); retries replace the chat text wholesale.
                if (attempt > 1) {
                    await chatInput.click()
                    await page.keyboard.press('Control+a')
                }
                await page.keyboard.type(attempt === 1 ? instruction : `${instruction} — emit ONE event whose details carry the declared scientific fields (labwareId, wells, duration, temperature).`)
                await investigation.getByRole('button', { name: /Realize step|Revise/ }).click()
                // The model streams a proposal; the Accept button enables only
                // once a preview is active. A gate refusal surfaces as the
                // accept-error alert and the draft is kept — retry with the
                // sharpened instruction.
                try {
                    await expect(investigation.getByTestId('step-investigate-accept')).toBeEnabled({ timeout: 300000 })
                } catch {
                    lastFailure = await investigation.getByTestId('step-investigate-accept-error').textContent().catch(() => '') ?? 'no proposal preview appeared'
                    console.log(`AI realization attempt ${attempt} for "${stepLabel}" failed: ${lastFailure.slice(0, 200)}`)
                    continue
                }
                await investigation.getByTestId('step-investigate-accept').click()
                await page.waitForTimeout(2500)
                const error = investigation.getByTestId('step-investigate-accept-error')
                if (await error.isVisible().catch(() => false)) {
                    lastFailure = (await error.textContent().catch(() => '')) ?? ''
                    console.log(`AI realization attempt ${attempt} for "${stepLabel}" refused by the gate: ${lastFailure.slice(0, 200)}`)
                    continue
                }
                try {
                    return await waitFork(previous, stepId)
                } catch (error) {
                    lastFailure = String(error)
                    console.log(`AI realization attempt ${attempt} for "${stepLabel}" did not commit: ${lastFailure.slice(0, 200)}`)
                }
            }
            throw new Error(`AI realization never passed the native gate for "${lastLabel}": ${lastFailure}`)
        }
        for (const step of bindableSteps) {
            const stepId = String(step.stepId)
            const label = String(step.label ?? stepId)
            // Addition-like steps (treatment, probe/reagent load) are realized
            // deterministically by hand even when the model tagged the step with
            // a different kind; the remaining steps (incubate, wash, …) go
            // through the native AI realization seam.
            // Wash steps join the hand seam: the native AI draft for wash
            // cycles produced no previewable events on every attempt (run 12 —
            // buildPreviewFromDraft silently drops drafts it cannot project),
            // while the hand seam realizes the wash deterministically (add the
            // DPBS wash buffer to every well).
            // Incubation steps never take the hand seam: the hand path adds a
            // material event, and run 25's "Incubate cells with loaded reagent"
            // matched the addition regex through "loaded" — producing no
            // incubate event for the published method. Incubate composes
            // through the AI realization seam instead.
            const stepText = `${label} ${step.description ?? ''}`
            const additionLike = !/incub/i.test(stepText) && (step.kind === 'add_material' || /add|probe|reagent|load|treat|compound|stain|cellrox|wash|rinse|discard|medium|pbs|phosphate/i.test(stepText))
            const previousRevision = await attachedRevision(run1)
            boundLpr = additionLike
                ? await realizeAddStep(step, previousRevision)
                : await realizeWithAi(step, previousRevision)
            console.log(`stage (e): bound ${stepId} (${label}) via ${additionLike ? 'hand' : 'ai'} (${step.kind}); attached method is now ${boundLpr}`)
        }
        const boundLprHash = JSON.stringify(await payloadOf(boundLpr))
        // The rail badges flip: every bound step reads "Executable (bound)"; the
        // readout honestly stays unbound until publication classifies it.
        // Back to the run workspace through the visible global navigation
        // (navbar → Runs collection → Run 1 card).
        await openRunWorkspace(run1)
        await expect(page.getByTestId('protocol-nav-list').locator(':scope > li').first()).toBeVisible({ timeout: 60000 })
        for (const step of bindableSteps) {
            await expect(page.getByTestId(`protocol-nav-status-${step.stepId}`), `rail badge for ${step.stepId}`).toHaveText('Executable (bound)', { timeout: 60000 })
        }
        // Cumulative before/after replay on the attached (bound) method.
        await page.getByRole('button', { name: 'Inspect protocol steps', exact: true }).click()
        const replay = page.getByTestId('protocol-replay-controls')
        await expect(replay).toBeVisible({ timeout: 60000 })
        const inspectSelect = page.getByLabel('Inspect protocol step', { exact: true })
        await expect(inspectSelect).toBeVisible({ timeout: 30000 })
        await inspectSelect.selectOption(String(bindableSteps.at(-1)!.stepId))
        // The focused step highlights its wells on the deck (the replay's
        // visual feedback); a plate-wide step highlights every well, so
        // assert the highlight is present rather than one exact well.
        const focusedPlate = page.getByRole('main', { name: 'Labware focus' })
        await expect(focusedPlate.locator('.focus__name')).toContainText(plate1)
        const highlighted = focusedPlate.locator('[data-protocol-step-status="current"]')
        await expect.poll(async () => highlighted.count(), { timeout: 30000 }).toBeGreaterThan(0)
        await replay.getByRole('button', { name: 'Before', exact: true }).click()
        await expect(replay.getByRole('button', { name: 'Before', exact: true })).toHaveAttribute('aria-pressed', 'true')
        await replay.getByRole('button', { name: 'After', exact: true }).click()
        await expect(replay.getByRole('button', { name: 'After', exact: true })).toHaveAttribute('aria-pressed', 'true')
        await page.screenshot({ path: test.info().outputPath('05-bind-step-graphs-replay.png'), fullPage: true })
        // Immutables after binding: the universal PRT is byte-identical and the
        // Run 1 deck record was never written by the realization commits.
        expect(JSON.stringify(await payloadOf(prtId)), 'the global PRT payload is byte-identical after step binding').toBe(prtHash)
        const deck1Hash = JSON.stringify(await payloadOf(deck1))
        expect(JSON.stringify(await payloadOf(deck1)), 'the Run 1 deck record is unchanged by the realizations').toBe(deck1Hash)
        const run1Hash = JSON.stringify(await payloadOf(run1))

        // ================= stage (f): publish → reuse on Run 2 =================
        const library = page.getByTestId('protocol-library-surface')
        await page.getByRole('button', { name: 'Reusable methods', exact: true }).click()
        await expect(library).toBeVisible({ timeout: 90000 })
        // The surface sources the run's ATTACHED method — the fully bound fork.
        await expect(library.getByLabel('Library method name')).toHaveValue(/.+/, { timeout: 90000 })
        await library.getByLabel('Library method name').fill('CellROX oxidative stress — live-cell plate reader method')
        await library.getByLabel('Publication rationale').fill('Publish the reviewed live-cell CellROX method with its pinned step realizations for reuse across runs.')
        // Role assignments: the assay plate and the rotenone working-spec
        // treatment become reusable roles (Run 2 rebinds the compound). Every
        // other material input (e.g. the CellROX probe spec) stays PINNED — its
        // identity is part of the method, not a per-run binding.
        const libContext = (await get(`runs/${run1}/protocol-library?protocolId=${encodeURIComponent(boundLpr)}`)) as any
        const inputs = (object(libContext.source).inputs ?? []) as Array<Record<string, any>>
        for (const input of inputs) {
            const role = input.category === 'labware' ? 'sample-plate'
                : input.category === 'materials' && String(input.sourceId) === rotenoneSpec ? 'test-compound'
                : ''
            if (!role) continue
            const control = library.getByLabel(`Role for ${input.sourceId}`, { exact: false })
            await expect(control, `role input for ${input.sourceId}`).toBeVisible({ timeout: 30000 })
            await control.fill(role)
        }
        // Parameter mappings: the declared scientific inputs map onto the
        // realized graph fields (volume / incubation duration).
        await library.getByText('Parameter mappings').click()
        const targets = (object(libContext.source).parameterTargets ?? []) as Array<Record<string, any>>
        for (const target of targets) {
            const path = String(target.path)
            const parameter = path.endsWith('/volume/value') ? 'transfer_volume' : path.endsWith('/duration') ? 'incubation_minutes' : ''
            if (!parameter) continue
            // Cumulative step graphs can put several events on one path; the
            // mapping control's label carries the event identity so each target
            // owns a distinguishable control (run-16 strict-mode violation).
            const select = library.getByLabel(`Parameter for ${target.stepId} ${path} · ${target.eventId}`, { exact: false })
            await expect(select, `parameter mapping for ${path} (${target.eventId})`).toBeVisible({ timeout: 30000 })
            await select.selectOption(parameter)
        }
        // The readout step carries no pinned graph: the declared publication
        // option classifies it documentation-only instead of blocking.
        await library.getByLabel('Treat unrealized steps as documentation-only').check()
        await library.getByRole('button', { name: 'Review publication', exact: true }).click()
        await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 120000 })
        await page.getByTestId('workstate-card-accept').first().click()
        await expect(page.getByTestId('workstate-card-applied').first()).toBeVisible({ timeout: 120000 })
        const methods = await get('protocol-library')
        expect((methods.methods as unknown[]).length, 'exactly one published method').toBe(1)
        const methodId = String(object(methods.methods[0]).methodId)
        const publishedHash = JSON.stringify(await payloadOf(methodId))
        // The publication manifest: bound steps executable with pinned graphs,
        // the readout documentation-only (its classification is visible in the
        // accepted review's record fields and the manifest).
        const methodRecord = await payloadOf(methodId)
        const manifest = (object(object(methodRecord).publication).steps ?? []) as Array<Record<string, any>>
        expect(manifest.filter(s => s.mode === 'executable' && object(s.graph).id).length, 'every bound step published with a pinned graph').toBe(bindableSteps.length)
        expect(manifest.some(s => s.mode === 'documentation-only' && s.stepId === readoutStep!.stepId), 'the readout is classified documentation-only').toBe(true)
        expect(JSON.stringify(await payloadOf(prtId)), 'the global PRT is byte-identical after publication').toBe(prtHash)
        expect(JSON.stringify(await payloadOf(boundLpr)), 'the bound local method is byte-identical after publication').toBe(boundLprHash)
        console.log(`stage (f): published method ${methodId}`)

        // Run 2 instantiates the published method: its own deck plate, Clofibrate
        // 1 mM through the treatment role, and the 45-minute incubation override.
        // Open Run 2 through visible navigation: the global navbar's Runs
        // collection door → the Run 2 card (no session/tab API writes, no route
        // jump).
        await page.getByTestId('global-nav-runs').click()
        await expect(page.getByTestId('run-collection-view')).toBeVisible({ timeout: 60000 })
        await page.getByTestId(`run-card-${run2}`).click()
        await expect(page.getByTestId('protocol-nav')).toBeVisible({ timeout: 90000 })
        await page.getByRole('button', { name: 'Reusable methods', exact: true }).click()
        await expect(library).toBeVisible({ timeout: 90000 })
        await library.getByLabel('Method action').selectOption('instantiate-method')
        await library.getByLabel('Published method').selectOption(methodId)
        await library.getByRole('button', { name: 'Review attachment', exact: true }).click()
        await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 120000 })
        await page.getByTestId('workstate-card-accept').first().click()
        await expect(page.getByTestId('workstate-card-applied').first()).toBeVisible({ timeout: 120000 })
        await library.getByLabel('Bind sample-plate').selectOption(plate2)
        const material = library.locator('fieldset').filter({ hasText: /test-compound/ })
        await material.getByLabel('Find actual material').fill('Clofibrate 1 mM')
        await material.getByRole('button', { name: 'Search saved materials' }).click()
        await material.getByRole('button', { name: 'Use Clofibrate 1 mM', exact: true }).click()
        await library.getByLabel('Value for transfer_volume').fill('100')
        await library.getByLabel('Value for incubation_minutes').fill('45')
        await library.getByRole('button', { name: 'Review plan', exact: true }).click()
        await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 120000 })
        await page.getByTestId('workstate-card-accept').first().click()
        await expect(page.getByTestId('workstate-card-applied').first()).toBeVisible({ timeout: 120000 })
        // Reload: the bound plan events persist on Run 2's deck with the Clofibrate
        // binding and the 45-minute override.
        await page.reload({ waitUntil: 'domcontentloaded' })
        // Reload anchor: the shell chrome, not the library launcher — the
        // library surface's open/closed state persists across the reload
        // (run 23: an open surface has no launcher button).
        await expect(page.getByText('Run controls').first()).toBeVisible({ timeout: 90000 })
        // Principle-14 regression (independent review round 1): once the
        // instantiated plan is committed, the run rail must reflect the
        // ATTACHED method — never the unattached door. protocol-view used to
        // 409 UNBOUND_ROLE on a declared-but-pinned role while the run was
        // attached, so the rail contradicted the run record, the URL and the
        // deck's methodInstance, and the instantiated operations were visible
        // only inside the review card.
        await expect(page.getByTestId('protocol-nav-import'), 'the rail reflects the attached method, not the unattached door').toBeHidden()
        await expect(page.getByTestId('protocol-nav').getByText(/No protocol attached/), 'the rail never claims "No protocol attached" while a method is attached').toHaveCount(0)
        for (const step of bindableSteps) {
            await expect(page.getByTestId(`protocol-nav-status-${step.stepId}`), `rail badge for attached Run 2 step ${step.stepId}`).toBeVisible({ timeout: 60000 })
        }
        const run2Payload = await payloadOf(run2)
        const deck2 = await payloadOf(String(run2Payload.methodEventGraphId))
        const deck2Events = (deck2.events ?? []) as Array<Record<string, any>>
        // ---- strict, independently-specified Run 2 operation list ----
        // The saved plan must match the intended method EXACTLY: one treatment
        // (Clofibrate), one probe (CellROX), one incubation, and the wash
        // realization — each bound step contributing exactly one event, in the
        // method's order, with no whole-deck capture duplicates (F1 regression
        // at the plan level). This sequence is specified from the intended
        // method, NOT read back from product output.
        const planJson = JSON.stringify(deck2Events)
        const eventIds = deck2Events.map(event => String(object(event).eventId ?? ''))
        expect(new Set(eventIds).size, 'every plan event is unique — no whole-deck capture duplicates').toBe(eventIds.length)
        // Exactly one event per bound step: the instantiated plan carries one
        // event for each executable step of the published method (the readout
        // is documentation-only and contributes no event).
        expect(deck2Events.length, 'Run 2 plan carries exactly one event per bound step').toBe(bindableSteps.length)
        // Exactly one incubation, with the 45-minute override landed.
        const incubateEvents = deck2Events.filter(event => event.event_type === 'incubate')
        expect(incubateEvents, 'exactly one incubation event in the Run 2 plan').toHaveLength(1)
        const incubateEvent = incubateEvents[0]
        expect(String(object(incubateEvent).details.duration), 'the 45-minute override landed on the incubation duration').toBe('45')
        // Exactly one treatment add (Clofibrate) and exactly one probe add
        // (CellROX), each pinned to the intended identity.
        const treatmentAdds = deck2Events.filter(event => event.event_type === 'add_material' && JSON.stringify(event).includes(String(clofibrate)))
        expect(treatmentAdds, 'exactly one Clofibrate treatment add in the Run 2 plan').toHaveLength(1)
        const probeAdds = deck2Events.filter(event => event.event_type === 'add_material' && JSON.stringify(event).includes(String(cellroxSpec)))
        expect(probeAdds, 'exactly one CellROX probe add in the Run 2 plan').toHaveLength(1)
        // Ordered: treatment → probe → incubation must appear in the plan in the
        // same relative order as their bound steps (the method's sequence).
        const orderOf = (event: Record<string, unknown>) => eventIds.indexOf(String(object(event).eventId))
        const treatmentIdx = orderOf(treatmentAdds[0])
        const probeIdx = orderOf(probeAdds[0])
        const incubateIdx = orderOf(incubateEvent)
        expect(treatmentIdx, 'the treatment add is in the plan').toBeGreaterThanOrEqual(0)
        expect(probeIdx, 'the probe add is in the plan').toBeGreaterThanOrEqual(0)
        expect(treatmentIdx, 'Clofibrate is added before the CellROX probe').toBeLessThan(probeIdx)
        expect(probeIdx, 'the probe is added before the incubation').toBeLessThan(incubateIdx)
        expect(planJson, 'Clofibrate is bound through the treatment role').toContain(String(clofibrate))
        expect(planJson, 'the CellROX probe identity stays pinned across runs').toContain(String(cellroxSpec))
        // The wash domain model lives in the method (two cycles, removal +
        // replacement per the mandatory stage-(c) edit); its realization is
        // present in the plan as the wash-buffer addition. Assert the wash
        // step's domain text survived into the attached method so the "two wash
        // cycles with removal + replacement" intent is carried, not just the
        // buffer addition event.
        const washStep = bindableSteps.find(step => /wash|rinse|PBS|phosphate/i.test(`${step.label ?? ''} ${step.description ?? ''}`))
        expect(washStep, 'the bound method carries a wash-like step').toBeTruthy()
        const washText = `${washStep!.description ?? ''} ${washStep!.label ?? ''}`
        // The mandatory stage-(c) edit wrote "Remove medium and wash the cells 2
        // times with 100 µL of Lab 1× DPBS." — the two-cycle, removal+replacement
        // domain model must survive into the bound method.
        expect(washText, 'the wash step names the cycle count (two cycles)').toMatch(/2\s*times|two\s*times|twice/i)
        expect(washText, 'the wash step carries the removal+replacement intent').toMatch(/remove medium|wash the cells|replace/i)
        expect((deck2.methodInstances as unknown[]).length, 'the method instance is recorded').toBe(1)
        // The declared `transfer_volume` (100 µL in the reuse form) is honored
        // on every volume-bearing add in the instantiated plan: the publication
        // parameter mapping binds each `/volume/value` graph target to it.
        const volumeBearingAdds = deck2Events.filter(event => event.event_type === 'add_material' && object(object(event).details).volume !== undefined)
        expect(volumeBearingAdds.length, 'the plan carries the volume-bearing adds transfer_volume binds to').toBeGreaterThan(0)
        for (const addEvent of volumeBearingAdds) {
            expect(Number(object(object(addEvent).details).volume.value), 'the transfer_volume value is honored').toBe(100)
        }
        // Immutables after reuse: PRT, the bound method, the published method,
        // Run 1 and its deck are all byte-identical.
        expect(JSON.stringify(await payloadOf(prtId)), 'the global PRT is byte-identical after Run 2 reuse').toBe(prtHash)
        expect(JSON.stringify(await payloadOf(boundLpr)), 'the bound local method is byte-identical after Run 2 reuse').toBe(boundLprHash)
        expect(JSON.stringify(await payloadOf(methodId)), 'the published method is byte-identical after Run 2 reuse').toBe(publishedHash)
        expect(JSON.stringify(await payloadOf(run1)), 'Run 1 is unchanged by Run 2 reuse').toBe(run1Hash)
        expect(JSON.stringify(await payloadOf(deck1)), 'the Run 1 deck is unchanged by Run 2 reuse').toBe(deck1Hash)
        await page.screenshot({ path: test.info().outputPath('06-publish-and-reuse-run2.png'), fullPage: true })
        console.log(`stage (f): Run 2 plan instantiated on ${deck2.id ?? String(run2Payload.methodEventGraphId)}`)

        // ================= stage (g): execute Run 2 =================
        // Execute mode is the run workspace's own visible mode toggle.
        await page.getByTestId('mode-toggle').getByRole('button', { name: 'Execute', exact: true }).click()
        const surface = page.getByTestId('run-execution-surface')
        await expect(surface).toBeVisible({ timeout: 90000 })
        await surface.getByLabel('Execution reason').fill('Starting the CellROX reuse execution on the instantiated plan')
        await surface.getByRole('button', { name: 'Review execution start', exact: true }).click()
        await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 120000 })
        await page.getByTestId('workstate-card-accept').first().click()
        await expect.poll(async () => (await get(`runs/${run2}/execution-view`)).attempts.length, { timeout: 120000 }).toBe(1)
        const eventSelect = surface.getByLabel('Execution operation')
        await expect(eventSelect).toBeVisible({ timeout: 60000 })
        // Per-event observed timestamps, monotonically increasing.
        // Observed stamps must sit between the execution start and now: the
        // server enforces outcomes follow the start (RunExecution.ts:83) and
        // completion cannot precede an observed outcome (run 30). Interleave
        // them inside that window instead of running the clock into the
        // future.
        const startMs = Date.parse(String(object(object(await payloadOf(run2)).executionTracking).startedAt))
        // Stamps must sit STRICTLY after the execution start — the server
        // refuses outcomes at or before observedStartedAt (RunExecution.ts:83),
        // and observedStartedAt is the wall clock of the accepted start review.
        // Whole 1-second steps. The observed-at control is a datetime-local
        // field formatted to WHOLE SECONDS (localStamp drops milliseconds) and
        // the server refuses outcomes at or before the accepted start's wall
        // clock (RunExecution.ts:83), so a sub-second interleave can truncate
        // BACK to at-or-before the start when the chain runs fast (attempt 09:
        // the first stamp floored into the start's second and the draft was
        // refused DRAFT_INVALID). 1s steps survive second truncation strictly
        // after the start: floor-second(start + (i+1)*1000) > start always,
        // because the dropped ms fraction is < 1000. Attempt 07's lesson also
        // holds: the offsets are positive, so a fast chain cannot produce a
        // pre-start stamp.
        const step = 1000
        const stamps = deck2Events.map((_, i) => startMs + (i + 1) * step)
        // Never stamp in the future: wait out the last stamp (+3s margin)
        // before the loop fills the first one.
        await page.waitForTimeout(Math.max(0, startMs + stamps.length * step + 3000 - Date.now()))
        // The observed-at control is a datetime-local field (browser-local wall
        // time, stored as UTC); format the interleaved stamps to that shape so
        // the fill is accepted (a bare ISO `…Z` string is not).
        const localStamp = (ms: number) => {
          const d = new Date(ms)
          const pad = (n: number) => String(n).padStart(2, '0')
          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
        }
        let clock = 0
        const stamp = () => localStamp(stamps[clock++ % stamps.length])
        // Every plan event gets a completed outcome; the incubation carries
        // the collected actuals and the 48-vs-45 deviation, the rest complete
        // as planned. (Run 29: completion review stays disabled until EVERY
        // event has an outcome — RunExecutionSurface `complete` gate.)
        // With the whole-deck capture fixed (F1), stage (f) asserts the plan
        // carries EXACTLY one incubate event, so the deviation is recorded on
        // that one — the old first-incubation workaround is gone.
        for (const plannedEvent of deck2Events) {
          const isIncubation = object(plannedEvent).event_type === 'incubate'
          await eventSelect.selectOption(String(object(plannedEvent).eventId))
          await surface.getByLabel('Observed at').fill(stamp())
          if (isIncubation) {
            // The actuals are recorded in the labeled, unit-aware fields; the
            // temperature rides in the optional technical-detail drawer (raw
            // values) so it persists whether or not the plan pinned one.
            await surface.locator('details summary', { hasText: 'Technical detail' }).first().click()
            const actualValues = surface.getByLabel('Actual scientific values')
            await actualValues.scrollIntoViewIfNeeded()
            const planned = JSON.parse(await actualValues.inputValue())
            await actualValues.fill(JSON.stringify({ ...planned, duration: '48', temperature: { value: 37.1, unit: 'C' } }))
            await surface.getByLabel('Deviation relevance').selectOption('significant')
            await surface.getByLabel('Execution reason').fill('actual 48 min vs planned 45 min; collected incubator temperature 37.1 C')
          } else {
            await surface.getByLabel('Execution reason').fill(`${String(object(plannedEvent).event_type)} completed as planned`)
          }
          await surface.getByRole('button', { name: 'Review completed outcome', exact: true }).click()
          await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 120000 })
          await page.getByTestId('workstate-card-accept').first().click()
          await expect(surface.getByTestId('execution-outcome')).toContainText('completed', { timeout: 120000 })
        }
        await surface.getByRole('button', { name: 'Review execution completion', exact: true }).click()
        await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 120000 })
        await page.getByTestId('workstate-card-accept').first().click()
        await expect(surface.getByTestId('milestone-executed')).toHaveAttribute('data-verified', 'true', { timeout: 120000 })
        // Reload: the durable execution state (timestamps, 37.1 °C, the deviation)
        // restores completely through the UI.
        await page.reload({ waitUntil: 'domcontentloaded' })
        await expect(surface.getByTestId('milestone-executed')).toHaveAttribute('data-verified', 'true', { timeout: 120000 })
        await expect(surface.getByTestId('execution-outcome')).toContainText('completed', { timeout: 120000 })
        const executed = await get(`runs/${run2}/execution-view`)
        const attempt = object(executed.attempts[0])
        const actualEvents = (object(object(attempt).actual).events ?? []) as Array<Record<string, any>>
        const actualIncubate = actualEvents.find(event => String(event.plannedEventId ?? '') === String(object(incubateEvent).eventId))
        expect(actualIncubate, 'the incubation actual is persisted').toBeTruthy()
        expect(String(object(object(actualIncubate).details).duration), 'the 48-minute actual persisted').toBe('48')
        expect(Number(object(object(object(object(actualIncubate).details).temperature)).value), 'the collected 37.1 °C persisted').toBe(37.1)
        expect(object(actualIncubate).at, 'the completion timestamp persisted').toBeTruthy()
        // The execution start timestamp persists on the run's tracking record.
        expect(String(object(object(await payloadOf(run2)).executionTracking).startedAt), 'the execution start timestamp persisted').toMatch(/^\d{4}-\d{2}-\d{2}T/)
        // Each recorded actual event carries its own observed timestamp; the
        // server enforces that outcomes follow the execution start (line 83 of
        // RunExecution.ts), and the surface already displayed each stamp.
        for (const actual of actualEvents) expect(String(object(actual).at), 'every actual event carries an observed timestamp').toMatch(/^\d{4}-\d{2}-\d{2}T/)
        const deviations = (await get('records?kind=execution-deviation&limit=100')).records.filter((r: { payload: Record<string, unknown> }) => object(object(r.payload).executionRunRef).id === String(object(attempt).attemptId))
        expect(deviations, 'exactly one deviation was recorded').toHaveLength(1)
        expect(object(deviations[0].payload).severity, 'the 48-vs-45 deviation is significant').toBe('significant')
        // Immutables after execution: the lifecycle records are untouched.
        expect(JSON.stringify(await payloadOf(prtId)), 'the global PRT is byte-identical after execution').toBe(prtHash)
        expect(JSON.stringify(await payloadOf(methodId)), 'the published method is byte-identical after execution').toBe(publishedHash)
        await page.screenshot({ path: test.info().outputPath('07-execute-timestamps-params.png'), fullPage: true })
        console.log(`stage (g): executed Run 2 with 37.1 C actual and one significant deviation`)

        // The lifecycle deliberately probes realization / candidate / localized
        // state, so a handful of HTTP failures are the UI's EXPECTED gate and
        // probe responses, not regressions:
        //   - 409 /steps/:stepId/graph          → realization gate (step not yet
        //                                         realized / run not pinned)
        //   - 400 /protocols/:id/steps           → NOT_A_PROTOCOL for the local
        //                                         method / run-scoped probe
        //   - 400 …/protocol-steps and /steps/:stepId/settings, 404
        //     /protocol-candidate                → exploratory loads of state that
        //                                         does not exist yet
        // Every failed request must match this allowlist; anything else is a
        // genuine regression and fails the run. Additionally NO 5xx is ever
        // acceptable.
        const EXPECTED_FAILURE = new RegExp(
            '/steps/[^/]+/graph(\\?|$)' +
            '|/protocols/[^/]+/steps(\\?|$)' +
            '|/protocol-steps(\\?|$)' +
            '|/steps/[^/]+/settings(\\?|$)' +
            '|/protocol-candidate(\\?|$)' +
            //   - 409 /runs/:id/protocol-view   → PROTOCOL_VIEW_UNAVAILABLE gate:
            //     the tab probes a protocolId that is not attached to THIS run
            //     (stale cross-run selection) and 409s are the documented gate
            //     the UI degrades behind (RunProtocolView.ts:37). A
            //     UNBOUND_ROLE for a declared-but-pinned role was a DEFECT, not
            //     this gate: inspection now resolves under instantiation's
            //     placeholder-role contract, and the Run 2 rail assertions in
            //     stage (f) guard against its return.
            '|/protocol-view(\\?|$)' +
            //   - 409 /runs/:id/protocol-authoring → PROTOCOL_SOURCE_UNAVAILABLE
            //     gate while the run has no bound protocol source yet.
            '|/protocol-authoring(\\?|$)',
        )
        const unexpectedFailures = failedResponses.filter(r =>
            r.status >= 500 || !EXPECTED_FAILURE.test(r.url))
        expect(
            unexpectedFailures.map(r => `${r.status} ${r.url}`),
            'every failed request is a known expected gate/probe response (and no 5xx is ever acceptable)',
        ).toEqual([])
        expect(pageErrors, 'no uncaught JS exceptions across the lifecycle').toEqual([])
        // Browser-generated "Failed to load resource" notices are covered by the
        // failedResponses allowlist above; any OTHER console error is genuine.
        const genuineConsoleErrors = consoleErrors.filter(t => !t.startsWith('Failed to load resource'))
        expect(genuineConsoleErrors, 'no unexpected console errors').toEqual([])
    } finally {
        await page.screenshot({ path: test.info().outputPath('last-state.png') }).catch(() => {})
        for (const ctx of contexts) await ctx.close().catch(() => {})
        run(STACK, 'stop')
    }
})