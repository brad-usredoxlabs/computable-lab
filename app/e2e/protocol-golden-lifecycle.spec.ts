import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { chmodSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const HERE = dirname(fileURLToPath(import.meta.url))
/** The golden continuous six-stage protocol lifecycle in the browser.
 *
 * Stages 1-3 (PDF ingest → localize → step-graph bind) are scaffolded by the
 * native seed through the REAL services (real pdftotext, real promotion, real
 * local-method review/accept, real workstate attach) and verified here through
 * the real API surfaces. Stages 4-6 (publish → fresh-run instantiation with
 * overridden parameters → execution actuals with one measured deviation) are
 * driven entirely through the actual UI native reviews on the private :5222
 * stack. Zero mocks; zero console errors; per-stage screenshots; read-only
 * inspection proven by record-hash equality.
 */
const ROOT = resolve(HERE, '../..')
const STACK = resolve(ROOT, 'scripts/golden-lifecycle-private-stack.sh')
const DATA_DIR_ROOT = '/home/brad/.local/state/computable-lab-golden-lifecycle/data'
const DATA_ROOT = DATA_DIR_ROOT + '/worktrees/golden-lifecycle'
const LAUNCHER = resolve(ROOT, '.run/golden-lifecycle/launch-review-stack.sh')
const tsx = () => {
    for (const candidate of [process.env.GOLDEN_TSX, '/home/brad/.local/state/computable-5174/tools/node_modules/tsx/dist/cli.mjs', join(process.cwd(), 'node_modules/tsx/dist/cli.mjs')])
        if (candidate && existsSync(candidate)) return candidate
    throw new Error('tsx runtime not found for the golden lifecycle seed')
}
const run = (script: string, ...args: string[]) => {
    // stdio:'ignore' so detached grandchildren can never hold the test's pipes.
    try { execFileSync('bash', [script, ...args], { stdio: 'ignore', timeout: 300000 }) } catch (error) {
        if (args[0] === 'stop') return // best effort; ports are killed explicitly anyway
        throw error
    }
}

test('runs the golden six-stage protocol lifecycle continuously through the real UI', async ({ browser, request, baseURL }) => {
    test.setTimeout(600000)
    const suffix = Date.now().toString(36).toUpperCase()
    // Stop any previous instance FIRST, then start from a clean, task-scoped
    // data slate: repeated runs otherwise accumulate records until the startup
    // index rebuild outlives the stack script's readiness wait.
    run(STACK, 'stop')
    rmSync(DATA_DIR_ROOT, { recursive: true, force: true })
    // Seed stages 1-3 through the real native services into this stack's repo,
    // then restart ONLY this task's backend so its index includes the seed.
    const seed = JSON.parse(execFileSync(process.execPath, [tsx(), join(HERE, 'fixtures/seed-golden-lifecycle.mts'), JSON.stringify({ root: DATA_ROOT, suffix })], { encoding: 'utf8', timeout: 180000, cwd: ROOT }).trim().split('\n').at(-1)!)
    const { actor, run1, run2, prtId, lprLocalized, lprBound, materialLab } = seed
    const threadId = 'golden-' + suffix.toLowerCase()
    const headers = { 'x-user-id': actor }
    const get = async (path: string) => { const r = await request.get('/api/' + path, { headers }); expect(r.ok(), await r.text()).toBe(true); return r.json() }
    const hash = async (id: string) => (await get('records/' + id)).record.payload
    run(STACK, 'start')
    await expect.poll(async () => { try { return (await request.get(baseURL! + '/')).status() } catch { return 0 } }, { timeout: 120000 }).toBe(200)
    // Independent review availability: the check run itself must leave NO owned
    // detached descendants (the workflow runner treats still-active ones as a
    // process-tree cleanup failure), so the stack is stopped at the end of the
    // run and reviewers bring it back with this one-command launcher.
    writeFileSync(LAUNCHER, '#!/usr/bin/env bash\n# Bring the golden-lifecycle private review stack up (backend :3222, frontend :5222).\n# Stop it again with: scripts/golden-lifecycle-private-stack.sh stop\nset -uo pipefail\ncd "$(dirname "$0")/../.." && exec bash scripts/golden-lifecycle-private-stack.sh start\n', { mode: 0o700 })
    chmodSync(LAUNCHER, 0o700)
    console.log('review stack launcher: ' + LAUNCHER + ' — the stack is stopped after this run; run the launcher (or scripts/golden-lifecycle-private-stack.sh start) to review at http://127.0.0.1:5222')

    const consoleErrors: string[] = []
    const device = async () => {
        const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: headers })
        await context.addInitScript(actor => { localStorage.setItem('cl.currentUserId', actor); localStorage.setItem('ai-panel-open', 'true') }, actor)
        const page = await context.newPage()
        page.setDefaultTimeout(60000)
        page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
        page.on('pageerror', error => consoleErrors.push(String(error)))
        return { context, page }
    }
    const session = async (runId: string) => {
        const r = await request.put('/api/session', { headers, data: { tabs: [{ kind: 'run', runId, title: 'Golden', conversation: { endpoint: 'event-editor', scope: runId, threadId } }], activeTabId: 'run:' + runId, route: '/runs/' + runId } })
        expect(r.ok(), await r.text()).toBe(true)
    }
    const { context, page } = await device()
    try {
        // ---- stages 1-3 verified through the real API surfaces.
        const prt = await hash(prtId)
        expect(prt.title).toBe('Golden Lifecycle Protocol')
        expect((prt.steps as unknown[])).toHaveLength(4)
        expect((prt.steps as Array<Record<string, unknown>>).map(s => s.description)).toEqual([
            'Add 100 uL of test compound to wells A1 and A2.',
            'Incubate the plate for 10 minutes at 37 C.',
            'Record lot numbers and operator initials on the worksheet.',
            'File the completed worksheet in the study binder.',
        ])
        const lpr = await hash(lprBound)
        expect(object(lpr.inherits_from)).toMatchObject({ id: prtId })
        expect(object(object(lpr.inherits_from).revisionRef).id).toBeTruthy()
        const substitutions = (lpr.overrides as Record<string, unknown>).substitutions as Array<Record<string, unknown>>
        expect(substitutions[0]).toMatchObject({ role: 'test-compound', material_ref: { id: materialLab } })
        expect(object(object(substitutions[0].material_ref).revisionRef).id).toBeTruthy()
        const inspection = await get(`runs/${run1}/protocol-view?protocolId=${lprBound}`)
        expect(inspection.inspection.steps.map((s: { status: string }) => s.status)).toEqual(['reviewed', 'reviewed', 'documentation-only', 'documentation-only'])
        expect(inspection.inspection.steps[0].graph.revisionRef.id).toBeTruthy()
        const immutable = { prt: prt, lpr: lpr, localized: await hash(lprLocalized), run1: await hash(run1), deck1: await hash(seed.deck1) }
        await session(run1)
        await page.goto('/runs/' + run1)
        await expect(page.getByRole('button', { name: 'Reusable methods', exact: true })).toBeVisible({ timeout: 90000 })
        await page.screenshot({ path: test.info().outputPath('stage-1-2-3-ingest-localize-bind.png') })

        // ---- stage 4: single-gesture publication through the actual UI.
        const library = page.getByTestId('protocol-library-surface')
        await page.getByRole('button', { name: 'Reusable methods', exact: true }).click()
        await expect(library).toBeVisible()
        await expect(library.getByLabel('Library method name')).toHaveValue(String(object(prt).title) + ' (local method)', { timeout: 60000 })
        await library.getByLabel('Library method name').fill('Golden lifecycle reusable method')
        await library.getByLabel('Publication rationale').fill('Publish the reviewed localized method with its pinned step graphs')
        await library.getByLabel(/Role for plate-g1/).fill('sample-plate')
        await library.getByText('Parameter mappings').click()
        await library.getByLabel('Parameter for add-compound /details/volume/value').selectOption('transfer_volume')
        await library.getByLabel('Parameter for incubate-plate /details/duration').selectOption('incubation_minutes')
        await library.getByRole('button', { name: 'Review publication', exact: true }).click()
        await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 90000 })
        await page.getByTestId('workstate-card-accept').first().click()
        await expect(page.getByTestId('workstate-card-applied').first()).toBeVisible({ timeout: 90000 })
        const methods = await get('protocol-library')
        expect(methods.methods).toHaveLength(1)
        const methodId = methods.methods[0].methodId
        const version = await get(`protocol-library/${methodId}?revisionId=${methods.methods[0].revisionRef.id}`)
        const graphText = JSON.stringify(version.graphs)
        expect(graphText).toContain('{{labware.sample-plate}}')
        expect(graphText).not.toContain('plate-g1')
        expect(version.publication.dependencies.length).toBeGreaterThanOrEqual(6)
        // The global source and Run 1 are untouched by publication.
        expect(await hash(prtId)).toEqual(prt)
        const publishedHash = await hash(methodId)
        await page.reload({ waitUntil: 'domcontentloaded' })
        // The accepted publication survives a reload: the surface reopens and
        // the launch button reappears once it is closed again.
        await expect(library).toBeVisible({ timeout: 90000 })
        await library.getByRole('button', { name: 'Back to deck' }).click()
        await page.getByRole('button', { name: 'Reusable methods', exact: true }).click()
        await expect(library).toBeVisible()
        await page.screenshot({ path: test.info().outputPath('stage-4-publish.png') })

        // ---- stage 5: Run 2 instantiates the published method with OVERRIDDEN
        // parameter values (150 uL / 15 min) and its own deck resources.
        await session(run2)
        await page.goto('/runs/' + run2)
        await page.getByRole('button', { name: 'Reusable methods', exact: true }).click()
        await expect(library).toBeVisible()
        await library.getByLabel('Method action').selectOption('instantiate-method')
        await library.getByLabel('Published method').selectOption(methodId)
        await library.getByRole('button', { name: 'Review attachment', exact: true }).click()
        await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 90000 })
        await page.getByTestId('workstate-card-accept').first().click()
        await expect(page.getByTestId('workstate-card-applied').first()).toBeVisible({ timeout: 90000 })
        await library.getByLabel('Bind sample-plate').selectOption('plate-g2')
        const material = library.locator('fieldset').filter({ hasText: /Vendor test compound|test-compound/ })
        await material.getByLabel('Find actual material').fill('In-house test compound ' + suffix)
        await material.getByRole('button', { name: 'Search saved materials' }).click()
        await material.getByRole('button', { name: 'Use In-house test compound ' + suffix }).click()
        await library.getByLabel('Value for transfer_volume').fill('150')
        await library.getByLabel('Value for incubation_minutes').fill('15')
        await library.getByRole('button', { name: 'Review plan', exact: true }).click()
        await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 90000 })
        await page.getByTestId('workstate-card-accept').first().click()
        await expect(page.getByTestId('workstate-card-applied').first()).toBeVisible({ timeout: 90000 })
        const deck2 = await hash(seed.deck2)
        expect(deck2.events).toHaveLength(2)
        expect(object((deck2.events as Array<Record<string, unknown>>)[0]).details).toMatchObject({ labwareId: 'plate-g2', volume: { value: 150, unit: 'uL' } })
        expect(object((deck2.events as Array<Record<string, unknown>>)[1]).details).toMatchObject({ labwareId: 'plate-g2', duration: '15' })
        expect(deck2.methodInstances).toHaveLength(1)
        // Run 1, the PRT, the localized LPR, the published method and Run 1's
        // deck are all byte-identical after instantiating Run 2.
        expect(await hash(prtId)).toEqual(immutable.prt)
        expect(await hash(lprLocalized)).toEqual(immutable.localized)
        expect(await hash(lprBound)).toEqual(immutable.lpr)
        expect(await hash(methodId)).toEqual(publishedHash)
        expect(await hash(seed.deck1)).toEqual(immutable.deck1)
        expect((await hash(run1)).methodEventGraphId).toBe(seed.deck1)
        await page.screenshot({ path: test.info().outputPath('stage-5-instantiate.png') })

        // ---- stage 6: execution actuals with one measured deviation.
        await page.goto('/runs/' + run2 + '?mode=execute')
        const surface = page.getByTestId('run-execution-surface')
        await expect(surface).toBeVisible({ timeout: 90000 })
        // The start-execution intent requires a non-empty reason (schema minLength 1).
        await surface.getByLabel('Execution reason').fill('Starting the golden lifecycle execution on the instantiated plan')
        await surface.getByRole('button', { name: 'Review execution start', exact: true }).click()
        await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 90000 })
        await page.getByTestId('workstate-card-accept').first().click()
        await expect.poll(async () => (await get(`runs/${run2}/execution-view`)).attempts.length, { timeout: 90000 }).toBe(1)
        // Measured deviation: the bench delivered 132 uL instead of 150 uL.
        await surface.getByLabel('Actual volume').fill('132')
        await surface.getByLabel('Deviation relevance').selectOption('significant')
        await surface.getByLabel('Execution reason').fill('Pipette delivered 132 uL instead of the planned 150 uL')
        await surface.getByRole('button', { name: 'Review completed outcome', exact: true }).click()
        await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 90000 })
        await page.getByTestId('workstate-card-accept').first().click()
        await expect(surface.getByTestId('execution-outcome')).toContainText('completed', { timeout: 90000 })
        // The incubation step completes as planned.
        await surface.getByLabel('Execution operation').selectOption(object((deck2.events as Array<Record<string, unknown>>)[1]).eventId as string)
        await surface.getByLabel('Execution reason').fill('Incubated as planned for 15 minutes')
        await surface.getByRole('button', { name: 'Review completed outcome', exact: true }).click()
        await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 90000 })
        await page.getByTestId('workstate-card-accept').first().click()
        await expect(surface.getByTestId('execution-outcome')).toContainText('completed', { timeout: 90000 })
        await surface.getByRole('button', { name: 'Review execution completion', exact: true }).click()
        await expect(page.getByTestId('workstate-card').first()).toBeVisible({ timeout: 90000 })
        await page.getByTestId('workstate-card-accept').first().click()
        await expect(surface.getByTestId('milestone-executed')).toHaveAttribute('data-verified', 'true', { timeout: 90000 })
        await expect(surface.getByTestId('milestone-analyzed')).toHaveAttribute('data-verified', 'false')
        const executed = await get(`runs/${run2}/execution-view`)
        expect(executed.attempts[0].operator).toBe(actor)
        expect(executed.attempts[0].actual.events[0].details.volume.value).toBe(132)
        const deviations = (await get('records?kind=execution-deviation&limit=100')).records.filter((r: { payload: Record<string, unknown> }) => object(object(r.payload).executionRunRef).id === executed.attempts[0].attemptId)
        expect(deviations).toHaveLength(1)
        expect(object(deviations[0].payload).severity).toBe('significant')
        // Reload restores the durable execution state completely.
        await page.reload({ waitUntil: 'domcontentloaded' })
        await expect(surface.getByTestId('milestone-executed')).toHaveAttribute('data-verified', 'true', { timeout: 90000 })
        await expect(surface.getByTestId('execution-outcome')).toContainText('completed', { timeout: 90000 })
        expect(await get(`runs/${run2}/execution-view`)).toEqual(executed)
        expect(await hash(prtId)).toEqual(immutable.prt)
        expect(await hash(methodId)).toEqual(publishedHash)
        expect(await hash(lprBound)).toEqual(immutable.lpr)
        await page.screenshot({ path: test.info().outputPath('stage-6-execute.png') })

        // ---- read-only inspection performs no writes (record-hash equality).
        const inventory = async () => {
            const rows = await get('records?limit=5000')
            return Object.fromEntries(rows.records.map((r: { recordId: string; payload: unknown }) => [r.recordId, JSON.stringify(r.payload)]))
        }
        const before = await inventory()
        await get(`runs/${run2}/protocol-view?protocolId=${methodId}`)
        await get(`runs/${run2}/execution-view`)
        expect(await inventory()).toEqual(before)
        expect(consoleErrors, 'zero console errors across the whole lifecycle').toEqual([])
    } finally {
        await page.screenshot({ path: test.info().outputPath('last-state.png') }).catch(() => {})
        await context.close()
        // Stop the private stack so the check command leaves no owned detached
        // descendants for the workflow runner's process-tree cleanup. Reviewers
        // restart it with the launcher written above.
        run(STACK, 'stop')
    }
})
function object(value: unknown): Record<string, any> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {} }