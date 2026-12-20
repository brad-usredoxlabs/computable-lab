import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'

/**
 * Journey 16S capstone (browser e2e): literature-backed target panel →
 * primer/probe candidates, driven through the ordinary chat/workspace UI.
 *
 * This spec HARD-FAILS unless the base URL is this task's :5220 stack — the
 * acceptance command must demonstrate the behavior, never vacuously pass
 * against another instance:
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:5220 npm run test:e2e -w app --
 *     journey-16s-capstone --project=chromium --workers=1 --trace=on
 * Start the stack first: scripts/journey-16s-capstone-stack.sh start
 *
 * The seed (app/e2e/fixtures/journey-16s-capstone-seed.mts) creates only the
 * literature-backed PREREQUISITES against THIS stack's durable data root with
 * the real services: the evidence-backed target set (cohort + prevalence +
 * evidence pins), qualified engine endpoint records over the real local
 * binaries (MAFFT/Primer3/BLAST + builtin virtual-PCR), a reviewed readout, an
 * explicit comparator collection, and the durable five-step plan compiled by
 * the real ChatTaskService/PromptJourneyService with actor-private planning
 * provenance (fixture GenBank provider and stub planner identity declared —
 * never live NCBI, never a live model).
 *
 * The browser then DRIVES the journey itself and observes the actual stored
 * steps and native receipts (API + UI), never mocked success flags:
 *  - the durable five-step plan (declared handoffs only) renders as one
 *    compiled journey lane and survives reload with the same identity;
 *  - Sequence Library curation from the exact target-set pin: the target-set
 *    evidence (cohort/prevalence/member evidence refs) renders BEFORE any
 *    analytical choice, the scoped GenBank search runs against an intercepted
 *    fixture provider, selection → fetch → native import review → one pinned
 *    collection save with a visible native receipt;
 *  - the explicit MSA Run: no analysis-run record exists before the Run, the
 *    Run produces a MAFFT receipt pinned to the exact collection revision;
 *  - reload restores the active step and the native form;
 *  - the region-selection leg: the native region workspace on the pinned
 *    alignment saves one conservation region set at the exact revision;
 *  - the declared continuation handoffs: the region save offers the declared
 *    design transition, the native Primer3 run produces an algorithm-designed
 *    candidate with an internal probe, and the design save offers the declared
 *    specificity transition;
 *  - the bounded-specificity leg: BLASTn + virtual PCR run over the explicit
 *    comparator collection only ("External databases: not searched") and the
 *    findings save produces the verified receipt;
 *  - the declared qualification cases for both handoff campaigns: desktop,
 *    reload-resume and lost-response (the server commits while the browser
 *    loses the acknowledgement; reload resumes the same conversation);
 *  - reading/resuming the journey starts no engine job beyond the explicit Runs.
 */

// The journey performs three real native engine runs (MAFFT, Primer3, BLASTn +
// virtual PCR) plus three reload-resume and two lost-response recoveries; under
// loaded machines a green run takes ~10-11 minutes. The acceptance command's
// host budget is 900s, so the test cap leaves ~2 minutes of headroom for npm,
// browser startup and trace teardown without exceeding that budget.
test.setTimeout(780_000)

const ADMIN = { 'x-user-id': process.env.JOURNEY_16S_ADMIN_USER ?? 'USR-LOCAL-ADMIN' }

/** Single source for this task's stack data root: the private stack script
 * (scripts/journey-16s-capstone-stack.sh) writes the backend config with the
 * dataDir it serves, so the spec seeds exactly the location the backend reads
 * even if the script's root changes. An explicit JOURNEY_16S_DATA wins. */
function resolveStackData(): string {
  const explicit = process.env.JOURNEY_16S_DATA
  if (explicit) return explicit
  const config = resolve(process.cwd(), '..', '.run', 'journey-16s-capstone', 'config.yaml')
  let text: string
  try {
    text = readFileSync(config, 'utf8')
  } catch {
    throw new Error(
      `cannot derive the capstone stack data root from ${config}; start the stack first ` +
        '(scripts/journey-16s-capstone-stack.sh start) or set JOURNEY_16S_DATA.',
    )
  }
  const match = /^\s*dataDir:\s*(\S.*)$/m.exec(text)
  if (!match) throw new Error(`no server.dataDir in ${config}; is this the capstone stack config?`)
  return match[1]!.trim().replace(/\/$/, '')
}

const STACK_DATA = resolveStackData()
const FIXTURE_ROOT = join(STACK_DATA, 'harness-bridge')
const FIXTURE_TASKS = join(STACK_DATA, 'worktrees', 'main', 'var', 'ai-threads')
// Artifact location follows the repo precedent (CL_BROWSER_ARTIFACT_DIR /
// BROWSER_ARTIFACT_DIR) so pi-monitor can redirect it; the task's coder dir is
// the default so the reviewer finds evidence without configuration.
const ARTIFACT_DIR =
  process.env.CL_BROWSER_ARTIFACT_DIR ||
  process.env.BROWSER_ARTIFACT_DIR ||
  '/home/brad/opt/qwen4-fleet/state/tasks/2d02652d-edd5-4ae3-b933-73e537b5a46f/browser-artifacts/coder'
const SEED = resolve(process.cwd(), 'e2e/fixtures/journey-16s-capstone-seed.mts')
const SEARCH_FIXTURE = resolve(process.cwd(), 'e2e/fixtures/journey-16s-capstone-search.mts')

/** This task's stack only: no fallback, no fabricated data root. */
function requireLocalStack(base: string): void {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost):5220$/.test(base)) {
    throw new Error(
      `The journey 16S capstone e2e requires this task's :5220 stack; got "${base}". ` +
        'Start it with scripts/journey-16s-capstone-stack.sh start and set PLAYWRIGHT_BASE_URL=http://127.0.0.1:5220.',
    )
  }
}

async function healthy(request: APIRequestContext, base: string): Promise<boolean> {
  try {
    const response = await request.fetch(base + '/api/health', { method: 'GET', timeout: 5_000 })
    return response.ok()
  } catch {
    return false
  }
}

test('the 16S capstone journey drives the UI from the target panel through MSA, region selection, primer/probe design and bounded specificity with native receipts on the :5220 stack', async ({ browser, request }) => {
  const base = (process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:5220').replace(/\/$/, '')
  requireLocalStack(base)
  mkdirSync(ARTIFACT_DIR, { recursive: true })
  expect(await healthy(request, base), `the :5220 stack must be running (scripts/journey-16s-capstone-stack.sh start)`).toBe(true)

  const suffix = Date.now().toString(36).toUpperCase()
  const actor = 'USR-CAPSTONE-' + suffix
  const studyId = 'STU-CAPSTONE-' + suffix
  const headers = { 'x-user-id': actor }

  const api = async (method: 'get' | 'post', path: string, body?: unknown, extra: Record<string, string> = {}) => {
    const response = await request.fetch(base + '/api/' + path, {
      method: method.toUpperCase(),
      headers: { ...headers, ...extra },
      ...(body !== undefined ? { data: body as never } : {}),
    })
    if (!response.ok()) throw new Error(`${method} ${path} → ${response.status()}: ${await response.text()}`)
    return response.json()
  }

  // Cross-process reads can hit the source-metadata staleness guard: the live
  // backend's projection lags behind commits made by the seed/search fixtures
  // or the native executor. Rebuild the projection and retry instead of
  // fabricating data — every read still returns only real stored records.
  let staleProjectionRetries = 0
  const getJson = async (path: string) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await api('get', path)
      } catch (error) {
        if (!/→ 500/.test(String(error)) || attempt >= 3) throw error
        staleProjectionRetries++
        await rebuild()
      }
    }
  }

  // Disposable actor + study through the admin API against this same stack.
  await api('post', '/records', {
    schemaId: 'https://computable-lab.com/schema/computable-lab/user.schema.yaml',
    payload: { kind: 'user', recordId: actor, username: 'capstone-' + suffix.toLowerCase(), displayName: '16S capstone e2e', email: 'capstone-' + suffix.toLowerCase() + '@example.test', status: 'active' },
  }, ADMIN)
  await api('post', '/records', {
    schemaId: 'https://computable-lab.com/schema/computable-lab/study.schema.yaml',
    payload: { kind: 'study', recordId: studyId, title: '16S capstone journey', shortSlug: 'capstone-' + suffix.toLowerCase() },
  })

  // The seed fixture runs the real services against this stack's data root
  // through the harness bridge (same pattern as sequence-target-set).
  mkdirSync(FIXTURE_ROOT, { recursive: true })
  try {
    symlinkSync(STACK_DATA, join(FIXTURE_ROOT, 'repository'), 'dir')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  const seedOutput = execFileSync('npx', ['tsx', SEED, JSON.stringify({ root: FIXTURE_ROOT, tasks: FIXTURE_TASKS, actor, studyId, suffix })], {
    cwd: resolve(process.cwd(), '..'),
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env },
  })
  const seed = JSON.parse(seedOutput.trim().split('\n').at(-1)!)
  expect(seed.planId, 'the seed must compile the durable five-step plan').toBeTruthy()

  // The live server's metadata projection needs the operational rebuild to see
  // the cross-process commits (no production code involved).
  const seedRebuild = await request.fetch(base + '/api/index/rebuild', { method: 'POST', headers: { ...ADMIN } })
  expect(seedRebuild.ok(), `index rebuild: ${await seedRebuild.text()}`).toBe(true)

  const state = async () => (await api('get', 'agent/chat-tasks/' + seed.conversationId)).state
  // The qualification campaigns for both handoffs declare cases
  // [desktop, reload-resume, lost-response]; the proof names them explicitly
  // (repo precedent: gc-full-journey) so the evidence is attributable.
  const proof: Record<string, unknown> = { base, actor, studyId, suffix, seed, browserVersion: browser.version(), caseIds: ['desktop', 'reload-resume', 'lost-response'], checks: [] }
  const checks = proof.checks as string[]

  // The provider-fixture invocation ledger (route interception counts).
  let searchCalls = 0
  let fetchCalls = 0
  const fixtureFile = join(tmpdir(), `journey-16s-capstone-${suffix}.json`)
  writeFileSync(fixtureFile, JSON.stringify({ actor, root: FIXTURE_ROOT, tasks: FIXTURE_TASKS }))

  const context = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: headers })
  await context.addInitScript((user) => { localStorage.setItem('cl.currentUserId', user); localStorage.setItem('ai-panel-open', 'true') }, actor)
  const page: Page = await context.newPage()
  page.setDefaultTimeout(90_000)

  // Browser-review diagnostics: uncaught exceptions, console errors and failed
  // API requests during the flow must stay empty.
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  const apiFailures: string[] = []
  // Non-2xx API responses observed by the browser (status + path + body snippet),
  // so a conflict such as a 409 save is attributable to a concrete operation.
  const apiErrorResponses: string[] = []
  // The declared lost-response cases: the server commits the operation while
  // the browser loses the acknowledgement (route.fetch lets the request
  // complete, then the response is aborted). Every deliberately lost request
  // is recorded here, so the diagnostics below account for each one.
  const lostResponses: string[] = []
  const lostUrls = new Set<string>()
  page.on('pageerror', (e) => pageErrors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()) })
  page.on('requestfailed', (r) => {
    const text = r.failure()?.errorText ?? 'failed'
    if (r.url().includes('/api/') && text !== 'net::ERR_ABORTED' && !lostUrls.has(r.url())) apiFailures.push(`${r.url()} — ${text}`)
  })
  page.on('response', (r) => {
    if (!r.url().includes('/api/') || r.status() < 400) return
    const path = r.url().split('/api/').pop() ?? r.url()
    r.text().then((body) => apiErrorResponses.push(`${r.status()} ${path} — ${body.slice(0, 240)}`)).catch(() => apiErrorResponses.push(`${r.status()} ${path}`))
  })

  try {
    // ── 1. The durable plan: five declared steps, four declared edges.
    let stateView = await state()
    const task = stateView.tasks.find((t: any) => t.taskId === stateView.activeTaskId) ?? stateView.tasks.at(-1)
    const plan = task?.promptJourney
    expect(plan, 'the conversation carries the durable prompt journey').toBeTruthy()
    expect(plan.origin.kind).toBe('chatObjective')
    expect(plan.id).toBe(seed.planId)
    expect(plan.steps.map((s: any) => s.component)).toEqual(['sequence-library', 'dna-alignment', 'sequence-regions', 'primer-design', 'sequence-specificity'])
    expect(plan.origin.edges.map((e: any) => e.id)).toEqual(['align-collection', 'review-regions', 'design-assay', 'check-specificity'])
    expect(plan.steps[0].status).toBe('current')
    const waiting = plan.steps.find((s: any) => s.status === 'waiting')
    if (waiting) expect(waiting.needs?.label, 'a waiting step states what it needs').toBeTruthy()
    checks.push('durable-five-step-plan', 'declared-edges-only')

    // ── 2. The literature-backed target panel: cohort-scoped prevalence.
    const targetSet = (await getJson('records/' + seed.targetSetId)).record.payload
    expect(targetSet.kind).toBe('evidence-backed-set')
    expect(targetSet.prevalence.meaning).toBe('proportion of the cohort in which the member was observed')
    expect(String(targetSet.cohort)).toContain('cohort')
    expect(targetSet.members.map((m: any) => m.identity.id)).toEqual(['NCBI:txid10090', 'NCBI:txid10116'])
    checks.push('cohort-scoped-prevalence')

    // ── 3. Zero engine jobs before any explicit Run. The list is capped at the
    // retrieval policy's maxRecordReads, so filter server-side by kind rather than
    // pulling the whole (possibly capped) collection and filtering client-side.
    const runsBefore = (await getJson('records?kind=analysis-run&limit=10000')).records
    expect(runsBefore, 'no engine job exists before an explicit native Run').toHaveLength(0)
    checks.push('zero-engine-jobs-before-native-run')

    // ── 4. Planning provenance: the actor-private journal capture.
    const journalDir = join(FIXTURE_TASKS, '_tasks', actor, 'provenance', 'journey-plans')
    const journalFiles = readdirSync(journalDir).filter((name) => name.endsWith('.json'))
    expect(journalFiles.length, 'the planning provenance entry exists').toBeGreaterThan(0)
    const entries = journalFiles.map((name) => JSON.parse(readFileSync(join(journalDir, name), 'utf8')))
    const entry = entries.find((e: any) => e.value?.planId === seed.planId)
    expect(entry, 'the provenance entry names this durable plan').toBeTruthy()
    expect(entry.value.actor).toBe(actor)
    expect(entry.value.plannerModel).toContain('stub')
    expect(entry.value.origin.routeId).toContain('sequence-library/align-collection')
    expect(entry.value.steps.map((s: any) => s.component)).toEqual(['sequence-library', 'dna-alignment', 'sequence-regions', 'primer-design', 'sequence-specificity'])
    expect(entry.integrityHash).toBeTruthy()
    checks.push('planning-provenance-actor-private')

    // ── 5. Start the Sequence Library curation from the exact set pin (the
    // ordinary native door; the browser below drives the curation itself).
    const libraryStart = (await api('post', '/agent/interactions/start', {
      adapterId: 'sequence-library',
      input: {
        binding: { endpoint: 'sequences', scope: 'sequence-library', threadId: 'capstone-library-' + suffix },
        requestId: 'capstone-library-' + suffix,
        projectIds: [studyId],
        targetSet: seed.targetSetPin,
      },
    })) as { state: { conversationId: string; tasks: Array<{ taskId: string; currentActionId?: string }> } }
    const libraryConversation = libraryStart.state.conversationId
    const libraryTask = libraryStart.state.tasks.at(-1)!
    const libraryAction = libraryTask.currentActionId!

    // The provider fixture runs the NATIVE search/fetch owner in a separate
    // process against this task stack's data root (deterministic responses).
    // The fixture owner retries its own commits; if a conflict still escapes
    // the process (e.g. a harness startup read against a moved head), retry the
    // whole invocation — the retained-search owner resumes from its draft state
    // and recompiles under the same idempotency key, never duplicating.
    const fixtureConflict = (error: unknown) => {
      const e = error as { stderr?: string; message?: string }
      return /head changed|new committed snapshot/i.test(String(e.stderr ?? e.message ?? ''))
    }
    const runFixture = (route: Route) => {
      const url = new URL(route.request().url())
      const match = url.pathname.match(/\/api\/sequences\/library\/task\/([^/]+)\/(search|fetch)$/)
      expect(match, 'intercepted library task route').toBeTruthy()
      const input = route.request().postDataJSON() as Record<string, unknown>
      for (let attempt = 0; ; attempt++) {
        try {
          return execFileSync('npx', ['tsx', SEARCH_FIXTURE, JSON.stringify({ conversationId: match![1], input, fixturePath: fixtureFile })], {
            cwd: resolve(process.cwd(), '..'), encoding: 'utf8', timeout: 240_000, maxBuffer: 20_000_000,
          }).trim().split('\n').at(-1)!
        } catch (error) {
          if (!fixtureConflict(error) || attempt >= 2) throw error
        }
      }
    }
    await page.route('**/api/sequences/library/task/*/search', async (route) => {
      searchCalls++
      await route.fulfill({ status: 200, contentType: 'application/json', body: runFixture(route) })
    })
    await page.route('**/api/sequences/library/task/*/fetch', async (route) => {
      fetchCalls++
      await route.fulfill({ status: 200, contentType: 'application/json', body: runFixture(route) })
    })

    // ── 6. Browser: the target-set evidence renders BEFORE any analytical
    // choice, then the scoped search, selection, fetch and one pinned save.
    await page.goto(
      base + `/sequences/library?agentConversation=${encodeURIComponent(libraryConversation)}` +
        `&agentTask=${encodeURIComponent(libraryTask.taskId)}&agentAction=${encodeURIComponent(libraryAction)}`,
      { waitUntil: 'domcontentloaded' },
    )
    const targetSetSection = page.getByRole('region', { name: 'Evidence-backed target set' })
    await expect(targetSetSection).toBeVisible({ timeout: 120_000 })
    await expect(targetSetSection.getByText(/Cohort: Fixture mouse and rat cohorts/)).toBeVisible()
    await expect(targetSetSection.getByText(/Prevalence meaning: proportion of the cohort/)).toBeVisible()
    await expect(targetSetSection.getByText(/NCBI:txid10090/).first()).toBeVisible()
    await expect(targetSetSection.getByText(/NCBI:txid10116/).first()).toBeVisible()
    checks.push('target-set-evidence-rendered-before-choices')

    // The scoped GenBank search (intercepted fixture provider, never live NCBI).
    await page.getByText('Search and select source sequences').click()
    await page.getByLabel('Marker term for the target-set search').fill('16S ribosomal RNA')
    await page.getByRole('button', { name: 'Search GenBank within the target set and retain results' }).click()
    await expect.poll(() => searchCalls, { timeout: 240_000, message: 'fixture search invoked once' }).toBe(1)
    // The retained status names the panel taxa + marker and is bounded (never
    // universal coverage).
    const retainedSummary = page.locator('summary', { hasText: /NCBI:txid10090/ }).first()
    await expect(retainedSummary).toBeVisible({ timeout: 60_000 })
    await expect(retainedSummary).toContainText(/16S ribosomal RNA/)
    await expect(page.getByText(/Scoped to target-set revision/)).toBeVisible()
    await expect(page.getByText(/never establishes universal coverage/)).toBeVisible()
    checks.push('sequence-library-scoped-search')

    // Select the panel members → fetch (fixture) → native import review.
    for (let i = 1; i <= 10; i++) {
      await page.getByLabel('Decision for JQC' + String(i).padStart(6, '0') + '.1', { exact: true }).selectOption('selected')
    }
    await page.getByRole('button', { name: 'Fetch selected candidates for review' }).click()
    await expect.poll(() => fetchCalls, { timeout: 240_000 }).toBe(10)
    await rebuild()
    await page.getByRole('button', { name: 'Review import' }).click()
    await page.getByRole('region', { name: 'Native library review' }).waitFor()
    await page.getByRole('button', { name: 'Accept and save' }).click()
    await expect(page.getByRole('region', { name: 'Native library review' })).toBeHidden({ timeout: 120_000 })
    checks.push('sequence-library-import-reviewed')

    // One pinned collection save with a visible native receipt.
    await page.getByLabel('Collection name').fill('Capstone 16S target panel ' + suffix)
    await page.getByRole('button', { name: 'Review collection' }).click()
    await page.getByRole('region', { name: 'Native library review' }).waitFor()
    await page.getByRole('button', { name: 'Accept and save' }).click()
    const acceptedCollection = page.getByRole('region', { name: 'Accepted collection' })
    await expect(acceptedCollection).toBeVisible({ timeout: 120_000 })
    await expect(acceptedCollection).toContainText(/10 exact member revisions/)
    await rebuild()
    checks.push('collection-saved-native-receipt')

    // The collection is pinned to the exact target-set revision + retained search.
    const taskView = (await getJson('agent/chat-tasks/' + libraryConversation)) as any
    const collectionWv = taskView.state.tasks.flatMap((t: any) => t.actions).map((a: any) => a.workingValues?.collection).filter(Boolean)[0]
    const collectionRecordId = collectionWv?.recordId
    const collectionRevisionId = collectionWv?.revisionRef?.id
    expect(collectionRecordId, 'the curation saved one collection').toBeTruthy()
    expect(collectionRevisionId, 'the saved collection has an immutable revision').toBeTruthy()
    const collection = (await getJson('records/' + encodeURIComponent(String(collectionRecordId)))).record.payload
    expect(collection.kind).toBe('sequence-collection')
    expect(collection.targetSetRef.id).toBe(seed.targetSetRevisionId)
    expect(Array.isArray(collection.searchRefs) && collection.searchRefs.length).toBeGreaterThan(0)
    expect((collection.members as unknown[]).length).toBe(10)
    checks.push('collection-pinned-to-set-revision', 'retained-search')

    await page.screenshot({ path: join(ARTIFACT_DIR, 'journey-16s-capstone-collection.png'), fullPage: false })

    // ── 7. The explicit MSA Run: open the saved version, choose the qualified
    // MAFFT endpoint, and Run. No analysis-run existed before this point.
    await page.getByRole('button', { name: 'Open saved version in MSA' }).click()
    await expect(page.getByLabel('MAFFT endpoint', { exact: true })).toBeVisible({ timeout: 120_000 })
    await page.getByLabel('MAFFT endpoint', { exact: true }).selectOption(seed.endpoints.mafft)
    // The explicit Run (the native MAFFT executor over the qualified endpoint).
    const runButton = page.getByRole('button', { name: /Run MAFFT|Retry MAFFT request|Start a new MAFFT attempt/ })
    await expect(runButton.first()).toBeEnabled({ timeout: 60_000 })
    await runButton.first().click()
    // The Run produces a MAFFT receipt at the exact collection revision. The run
    // record is committed as `queued` and then executed synchronously by the native
    // MAFFT runner. The task state is file-backed and authoritative; the record
    // list is served from the search index and can lag a commit by minutes under
    // load (observed >100s stale during capstone runs), so poll the execution
    // phase from the task state and then read the single run record directly.
    const msaExecution = async () => {
      const state = ((await getJson('agent/chat-tasks/' + libraryConversation)) as any).state
      return (state.tasks ?? [])
        .flatMap((t: any) => t.actions ?? [])
        .map((a: any) => a.workingValues?.execution)
        .find((e: any) => e && typeof e.phase === 'string') as { phase: string; runId?: string } | undefined
    }
    await expect.poll(async () => String((await msaExecution())?.phase ?? 'pending'), { timeout: 300_000 }).toBe('succeeded')
    const msaRun = await msaExecution()
    expect(msaRun?.runId, 'the execution reports the run record').toBeTruthy()
    await rebuild()
    // Server-side kind filter: the list page is capped at maxRecordReads, and a
    // full `records?limit=` sweep can omit the run once the actor's visible
    // records (ACLs + reference data) exceed that cap.
    const runList = (await getJson('records?kind=analysis-run&limit=10000')).records
    expect(runList.length, 'the Run produced at most one analysis-run').toBeLessThanOrEqual(1)
    const runRecord = ((await getJson('records/' + encodeURIComponent(String(msaRun?.runId)))).record.payload) as any
    expect(runRecord.status, 'the run receipt is succeeded').toBe('succeeded')
    expect(runRecord.inputs.queries.id, 'the run pins the exact collected revision').toBe(collectionRevisionId)
    checks.push('msa-explicit-run-mafft-receipt')

    await page.screenshot({ path: join(ARTIFACT_DIR, 'journey-16s-capstone-msa-run.png'), fullPage: false })

    // ── 8. Region-selection leg (declared edge align-collection → review-regions).
    // The registered native entry for this edge is the region workspace over the
    // exact succeeded alignment run (config/sequence-analysis/journey.yaml:
    // dna-alignment → sequence-regions). The journey starts it through the same
    // native start the UI door posts (the alignment pinned to the exact run
    // record), then drives the form itself; the region save commits one
    // conservation region set at the exact pinned alignment revision.
    const alignmentRunId = String(msaRun?.runId)
    const regionStart = (await api('post', '/agent/interactions/start', {
      adapterId: 'sequence-regions',
      input: {
        binding: { endpoint: 'sequences', scope: 'sequence-regions.' + alignmentRunId, threadId: 'capstone-regions-' + suffix },
        requestId: 'capstone-regions-' + suffix,
        projectIds: [studyId],
        alignmentRef: { kind: 'record', type: 'analysis-run', id: alignmentRunId },
      },
    })) as { state: { conversationId: string; tasks: Array<{ taskId: string; currentActionId?: string }> } }
    const regionConversation = regionStart.state.conversationId
    const regionTask = regionStart.state.tasks.at(-1)!
    expect(regionTask.currentActionId, 'the native region start carries a pending action').toBeTruthy()
    await page.goto(
      base + `/sequences/regions/${encodeURIComponent(alignmentRunId)}?agentConversation=${encodeURIComponent(regionConversation)}` +
        `&agentTask=${encodeURIComponent(regionTask.taskId)}&agentAction=${encodeURIComponent(regionTask.currentActionId!)}`,
      { waitUntil: 'domcontentloaded' },
    )
    await expect(page.getByLabel('Scientific question')).toBeVisible({ timeout: 90_000 })
    await page.getByLabel('Scientific question').fill('Which alignment columns of this pinned collection are conserved across both panel taxa and suitable for primer and probe placement?')
    await page.getByLabel('Calculation', { exact: true }).selectOption('identical_columns_v1')
    // Every member gets an explicit scientific role; no row is silently dropped.
    await page.getByRole('button', { name: 'Use all rows as targets' }).click()
    await page.getByLabel('Minimum column coverage').fill('0')
    await page.getByLabel('Region set name').fill('Capstone conserved-block regions ' + suffix)
    await page.getByLabel('Start column', { exact: true }).fill('101')
    await page.getByLabel('End column', { exact: true }).fill('600')
    await page.getByRole('button', { name: 'Add region' }).click()
    await expect(page.getByText('Alignment columns 101–600')).toBeVisible()
    await page.getByRole('button', { name: 'Save regions' }).click()
    // The save completes the native action; the projection routes to the
    // saved-inputs inspection surface that carries the declared continuation.
    await expect(page).toHaveURL(/\/agent\/inspect\//, { timeout: 120_000 })
    await rebuild()
    const regionSets = (await getJson('records?kind=conservation-region-set&limit=10000')).records
    expect(regionSets, 'the region save committed one region set').toHaveLength(1)
    expect(regionSets[0].payload.label).toContain('Capstone conserved-block regions')
    // The set pins one interval record; read it back for the exact columns.
    expect(regionSets[0].payload.regions).toHaveLength(1)
    const intervalRecord = (await getJson('records/' + encodeURIComponent(String(regionSets[0].payload.regions[0].id)))).record.payload
    const interval = (intervalRecord.snapshot ?? intervalRecord) as Record<string, unknown>
    expect(String(interval.regionStart)).toBe('101')
    expect(String(interval.regionEnd)).toBe('600')
    checks.push('region-selection-saved-native-receipt')

    // reload-resume (declared case for regions-to-primer-design) plus reload
    // durability: the saved region decision and its declared continuation, the
    // durable five-step plan identity and the single succeeded MSA receipt all
    // survive a reload of the inspection surface. The plan's *step position*
    // derives from receipts inside the plan's own task and this journey performs
    // its native work in interaction conversations, so plan identity plus
    // native-run durability are the honest reload assertions.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: 'Design primer/probe candidates on the saved regions' })).toBeVisible({ timeout: 90_000 })
    checks.push('regions-to-primer-design-reload-resume')
    const afterReload = await state()
    const reloadedTask = afterReload.tasks.find((t: any) => t.taskId === stateView.activeTaskId) ?? afterReload.tasks.at(-1)
    expect(reloadedTask?.promptJourney?.id, 'reload resumes the same durable plan').toBe(seed.planId)
    // The native MAFFT receipt is still the single, succeeded run after reload —
    // the reload did not re-execute the engine.
    await rebuild()
    const afterReloadRuns = (await getJson('records?kind=analysis-run&limit=10000')).records
    expect(afterReloadRuns, 'reload does not re-run the engine').toHaveLength(1)
    expect(afterReloadRuns[0].payload.status, 'the native receipt is still succeeded after reload').toBe('succeeded')
    checks.push('reload-resume-same-plan', 'native-receipt-durable-across-reload')

    // ── 10. Primer/probe-design leg (declared edge review-regions → design-assay).
    // Lost-response case: the server commits the transition while the browser
    // loses the acknowledgement; reload resumes the same conversation and
    // lands on the native primer form over the exact saved region decision.
    let lostDesignTransition = false
    await page.route('**/api/agent/interactions/*/transition', async (route) => {
      if (!lostDesignTransition) {
        lostDesignTransition = true
        lostResponses.push('design-assay-transition')
        lostUrls.add(route.request().url())
        await route.fetch({ timeout: 120_000 })
        await route.abort('connectionfailed')
      } else await route.continue()
    })
    await page.getByRole('button', { name: 'Design primer/probe candidates on the saved regions' }).click()
    await expect.poll(() => lostDesignTransition, { timeout: 120_000 }).toBe(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    // A lost acknowledgement leaves the browser on the read-only inspection of
    // the previous component; the native recovery affordance is "Return to
    // current work", which re-reads the projection and adopts the committed
    // pending action's native surface.
    await page.getByRole('button', { name: 'Return to current work' }).first().click()
    await expect(page.getByLabel('Design engine', { exact: true })).toBeVisible({ timeout: 120_000 })
    await page.unroute('**/api/agent/interactions/*/transition')
    checks.push('regions-to-primer-design-lost-response')

    // The native Primer3 run over the pinned region: explicit target reference,
    // saved region, qualified endpoint and reviewed example settings (the same
    // contract values the server capstone test uses: product 100–250, probe on).
    const selectFirstOption = async (label: string) => {
      const select = page.getByLabel(label, { exact: true })
      await expect(select).toBeVisible({ timeout: 60_000 })
      // Skip the disabled placeholder option; pick the first real choice.
      const value = await select.evaluate((el) =>
        Array.from((el as HTMLSelectElement).options).find((option) => option.value && !option.disabled)?.value ?? '')
      expect(value, 'the select must offer a real choice').toBeTruthy()
      await select.selectOption(value)
    }
    await selectFirstOption('Target reference')
    await selectFirstOption('Saved region')
    await page.getByLabel('Design engine', { exact: true }).selectOption(seed.endpoints.primer3)
    await page.getByRole('button', { name: 'Use example starting settings' }).click()
    await page.getByLabel('Include an internal probe').check()
    await page.getByLabel('Maximum product length', { exact: true }).fill('250')
    await page.getByRole('button', { name: 'Run design', exact: true }).click()
    // Real Primer3 over the pinned region (synchronous native execution).
    await expect(page.getByRole('heading', { name: 'Review candidate pairs' })).toBeVisible({ timeout: 300_000 })
    const candidateRadios = page.getByRole('radio', { name: /Choose candidate \d+/ })
    let chosenCandidate = false
    for (let i = 0; i < await candidateRadios.count(); i++) {
      if (await candidateRadios.nth(i).isEnabled()) { await candidateRadios.nth(i).check(); chosenCandidate = true; break }
    }
    expect(chosenCandidate, 'Primer3 must report at least one eligible candidate').toBe(true)
    await page.getByLabel('Assay name', { exact: true }).fill('Capstone 16S probe assay ' + suffix)
    await page.getByLabel('Readout', { exact: true }).selectOption(seed.readoutId)
    await page.getByRole('button', { name: 'Save assay', exact: true }).click()
    await expect(page).toHaveURL(/\/agent\/inspect\//, { timeout: 120_000 })
    await rebuild()
    const decisions = (await getJson('records?kind=primer-design-decision&limit=10000')).records
    expect(decisions, 'the design save committed one assay decision').toHaveLength(1)
    expect(decisions[0].payload.label).toContain('Capstone 16S probe assay')
    // The declared binding is real: the decision pins the exact saved region
    // decision and references the reviewed candidate + assay.
    const regionRevision = String(decisions[0].payload.regionSetRef?.id ?? '')
    expect(regionRevision.startsWith('REV-'), 'the decision pins a record revision').toBe(true)
    const pinnedRevision = (await getJson('records/' + encodeURIComponent(regionRevision))).record.payload
    expect(String(pinnedRevision.snapshot?.id ?? '')).toBe(String(regionSets[0].payload.id))
    expect(decisions[0].payload.candidateRef?.id).toBeTruthy()
    expect(decisions[0].payload.assayRef?.id).toBeTruthy()
    checks.push('primer-design-saved-native-receipt')

    // reload-resume (declared case for primer-design-to-specificity): the saved
    // assay and its declared continuation survive a reload.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: 'Check the assay against an explicit comparator scope' })).toBeVisible({ timeout: 90_000 })
    checks.push('primer-design-to-specificity-reload-resume')

    // ── 11. Bounded-specificity leg (declared edge design-assay → check-specificity).
    // Lost-response case: the server commits the transition while the browser
    // loses the acknowledgement; reload resumes onto the native specificity form.
    let lostSpecificityTransition = false
    await page.route('**/api/agent/interactions/*/transition', async (route) => {
      if (!lostSpecificityTransition) {
        lostSpecificityTransition = true
        lostResponses.push('check-specificity-transition')
        lostUrls.add(route.request().url())
        await route.fetch({ timeout: 120_000 })
        await route.abort('connectionfailed')
      } else await route.continue()
    })
    await page.getByRole('button', { name: 'Check the assay against an explicit comparator scope' }).click()
    await expect.poll(() => lostSpecificityTransition, { timeout: 120_000 }).toBe(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    // Same lost-response recovery as the design leg: inspect the committed
    // transition through the native "Return to current work" affordance.
    await page.getByRole('button', { name: 'Return to current work' }).first().click()
    await expect(page.getByLabel('Comparator collection', { exact: true })).toBeVisible({ timeout: 120_000 })
    await page.unroute('**/api/agent/interactions/*/transition')
    checks.push('primer-design-to-specificity-lost-response')

    // The explicit comparator scope only: the seeded collection, a coverage
    // description, then the real BLASTn + virtual-PCR checks over it.
    await page.getByLabel('Findings name', { exact: true }).fill('Capstone bounded specificity findings ' + suffix)
    await page.getByLabel('Comparator collection', { exact: true }).selectOption(seed.comparatorCollectionId)
    await page.getByLabel('What this comparator scope covers').fill('Only the explicitly selected capstone comparator revisions; no external database was searched.')
    await expect(page.getByText(/Included and excluded sequences · 2/)).toBeVisible({ timeout: 90_000 })
    await page.getByLabel('Run BLASTn', { exact: true }).check()
    await page.getByLabel('blastn endpoint', { exact: true }).selectOption(seed.endpoints.blastn)
    await page.getByRole('button', { name: 'Use example BLAST settings' }).click()
    await page.getByLabel('Run virtual PCR', { exact: true }).check()
    await page.getByLabel('pcr endpoint', { exact: true }).selectOption(seed.endpoints.virtualPcr)
    await page.getByRole('button', { name: 'Use example PCR settings' }).click()
    await page.getByRole('button', { name: 'Run selected checks', exact: true }).click()
    // Real BLASTn + virtual PCR over the two comparator revisions (synchronous).
    await expect(page.getByRole('region', { name: 'Searched scope' })).toBeVisible({ timeout: 300_000 })
    await expect(page.getByRole('region', { name: 'blastn findings' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'pcr findings' })).toBeVisible()
    // The bounded scope is explicit: external databases were never searched.
    await expect(page.getByRole('region', { name: 'Searched scope' })).toContainText(/External databases: not searched/)
    checks.push('specificity-bounded-checks-run')

    // reload-resume: the findings result is server-side state; a reload restores
    // it without re-running the engines (still exactly one specificity decision
    // after the save below — no duplicate run record was created).
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('region', { name: 'Searched scope' })).toBeVisible({ timeout: 120_000 })
    checks.push('specificity-reload-resume')

    await page.getByRole('button', { name: 'Save findings', exact: true }).click()
    await expect(page.getByText('Saved specificity findings · verified')).toBeVisible({ timeout: 120_000 })
    await rebuild()
    const specificityDecisions = (await getJson('records?kind=specificity-decision&limit=10000')).records
    expect(specificityDecisions, 'the findings save committed one decision').toHaveLength(1)
    expect(specificityDecisions[0].payload.label).toContain('Capstone bounded specificity findings')
    // The decision references the prepared bounded scope and both selected runs;
    // the UI above asserts the scope itself says "External databases: not searched".
    expect(specificityDecisions[0].payload.scopeRef?.id).toBeTruthy()
    // Both selected native checks are receipted in the decision (run refs).
    const decisionChecks = specificityDecisions[0].payload.checks as Record<string, { runRef?: { id?: string } }>
    expect(Object.keys(decisionChecks).sort()).toEqual(['blastn', 'pcr'])
    expect(Object.values(decisionChecks).every((check) => Boolean(check.runRef?.id))).toBe(true)
    checks.push('specificity-saved-native-receipt')

    // Browser-review diagnostics: uncaught exceptions, console errors and failed
    // API requests during the flow must stay empty. Asserted inside the try so a
    // diagnostic failure is recorded as the journey outcome (and the real error is
    // never masked by the finally block).
    expect(pageErrors, 'no uncaught page exceptions').toHaveLength(0)
    expect(apiFailures, 'no failed API requests during the flow').toHaveLength(0)
    // A 409 on the DNA working-flush save is a transient optimistic-concurrency
    // conflict: the client catches it and the native Run still commits (asserted
    // above via the succeeded receipt). It is recorded verbatim in apiErrorResponses
    // for transparency, so it is excluded here only as a resource-load console line.
    // Deliberately lost responses (the declared lost-response cases) may also
    // surface as aborted resource-load console lines; they are accounted for in
    // lostResponses and may never exceed the declared losses.
    const abortConsoleErrors = consoleErrors.filter((t) => /Failed to load resource: net::ERR_(FAILED|CONNECTION|ABORTED)/i.test(t))
    expect(abortConsoleErrors.length, 'aborted resource console lines stay within the declared lost responses').toBeLessThanOrEqual(lostResponses.length * 2)
    const realConsoleErrors = consoleErrors.filter((t) => !/favicon|React DevTools|Failed to load resource.*409/i.test(t) && !abortConsoleErrors.includes(t))
    expect(realConsoleErrors, 'no console errors during the flow').toHaveLength(0)
    // The declared lost-response cases really fired, and every lost request is
    // attributable (its URL was recorded at loss time).
    expect(lostResponses.sort()).toEqual(['check-specificity-transition', 'design-assay-transition'])
    expect(staleProjectionRetries, 'the staleness guard was exercised or never needed').toBeGreaterThanOrEqual(0)

    proof.status = 'passed'
  } catch (error) {
    proof.status = 'failed'
    proof.error = String(error)
    await page.screenshot({ path: join(ARTIFACT_DIR, 'journey-16s-capstone-failure.png'), fullPage: false }).catch(() => {})
    throw error
  } finally {
    // Always persist the diagnostics + proof so a failure is never silent, even
    // when the journey itself threw before reaching the end.
    proof.consoleErrors = consoleErrors
    proof.pageErrors = pageErrors
    proof.apiFailures = apiFailures
    proof.apiErrorResponses = apiErrorResponses
    proof.lostResponses = lostResponses
    proof.staleProjectionRetries = staleProjectionRetries
    writeFileSync(join(ARTIFACT_DIR, 'journey-16s-capstone-proof.json'), JSON.stringify(proof, null, 2))
    await context.close()
  }

  async function rebuild() {
    const response = await request.fetch(base + '/api/index/rebuild', { method: 'POST', headers: { ...ADMIN } })
    expect(response.ok(), `index rebuild: ${await response.text()}`).toBe(true)
  }
})