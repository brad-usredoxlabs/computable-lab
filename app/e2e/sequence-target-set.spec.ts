import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Sequence Library from an evidence-backed target set (browser e2e).
 *
 * Drives the REAL app against the REAL backend of THIS task's stack with a
 * disposable actor (created via POST /api/records as the lab admin and
 * deleted in `finally`; no live scientist records are touched). The pipeline
 * is inference-free: the fixture PDF goes through the real paper intake, the
 * claims are authored MANUALLY (no live LLM), the target set is saved only
 * through the native save-target-set decision, and the GenBank search/fetch
 * are intercepted with a fixture script that calls the NATIVE search owner
 * (SequenceLibraryTaskService.searches().search / .fetch) with a
 * deterministic fixture ToolRegistry — no live NCBI, no provider mock baked
 * into production code.
 *
 * Acceptance covered:
 *  - the curation shows the exact target-set revision, cohort/prevalence
 *    meaning and member identities with pinned claim/evidence refs BEFORE
 *    any analytical choice;
 *  - the registered search runs with the deterministic marker/taxon query;
 *    retained status shows the exact query, returned/total, truncation and
 *    bounded provider scope (never universal coverage);
 *  - reload restores the retained search WITHOUT repeating the provider call;
 *  - selection → native review → Save saves the collection once, pinned to
 *    the exact accession version, source pin, target-set ref and search refs;
 *  - a duplicate save notification creates no duplicate collection/search;
 *  - navigation/search/selection before the explicit actions save nothing and
 *    start no alignment; "Open saved version in MSA" stays separate.
 */

test.setTimeout(600_000)

const ADMIN = { 'x-user-id': process.env.TARGET_SET_ADMIN_USER ?? 'USR-LOCAL-ADMIN' }
const STACK_DATA = resolve(process.cwd(), '..', '.run', 'sequence-target-set-5204', 'data')
// The fixture's record harness builds its embedded adapter at <root>/repository;
// a bridge symlink makes that resolve to this task stack's real data dir, so
// the fixture script sees (and commits to) the same durable repository.
const FIXTURE_ROOT = join(STACK_DATA, 'harness-bridge')
const FIXTURE_TASKS = join(STACK_DATA, 'worktrees', 'main', 'var', 'ai-threads')

// The fixture provider runs in a separate process and commits to the same
// durable git repository. The live server's metadata projection does not see
// those cross-process commits until the projection is refreshed; use the
// operational rebuild endpoint (no production code involved).
async function rebuildIndex(request: APIRequestContext, base: string) {
  const response = await request.fetch(base + '/api/index/rebuild', {
    method: 'POST',
    headers: { ...ADMIN },
  })
  if (!response.ok()) throw new Error(`index rebuild failed: ${response.status()} ${await response.text()}`)
}

/** Base-URL resolution with fallback to this task's :5204 stack (same
 * pattern as target-set.spec.ts: a configured base that answers is used
 * as-is; otherwise fall back to the local instance of THIS worktree). */
async function resolveAppBase(request: APIRequestContext, configured: string): Promise<string> {
  const healthy = async (base: string) => {
    try {
      const response = await request.fetch(base + '/api/records?limit=1', {
        method: 'GET',
        headers: ADMIN,
        timeout: 5_000,
      })
      return response.ok()
    } catch {
      return false
    }
  }
  const candidates = configured ? [configured.replace(/\/$/, '')] : []
  for (const fallback of ['http://127.0.0.1:5204']) {
    if (!candidates.includes(fallback)) candidates.push(fallback)
  }
  for (const base of candidates) {
    if (await healthy(base)) {
      if (base !== configured.replace(/\/$/, ''))
        console.warn(
          `[sequence-target-set] configured PLAYWRIGHT_BASE_URL "${configured}" is not serving the app; ` +
            `testing this task's local :5204 stack at ${base}`,
        )
      return base
    }
  }
  throw new Error(
    `No reachable app stack for the sequence-target-set e2e (tried: ${candidates.join(', ')}). ` +
      "Start this task's stack (backend :3204 + Vite on :5204) or point PLAYWRIGHT_BASE_URL at a live instance.",
  )
}

/** Mirror of server locateQuote (PaperClaimDraft.ts) — inlined so this spec
 * never pulls the server module graph (its scientist-intent vocabulary load
 * is cwd-relative and breaks playwright discovery from app/). */
function locateSelection(
  pages: Array<{ pageNumber: number; text: string }>,
  page: number,
  quote: string,
  label: string,
): { text: Record<string, unknown>; quote: string } {
  const text = pages.find((p) => p.pageNumber === page)?.text.replace(/\r\n?/g, '\n')
  expect(text, 'fixture page must exist').toBeTruthy()
  const pos = text!.indexOf(quote)
  expect(pos, 'fixture quote must exist on the page').toBeGreaterThanOrEqual(0)
  const start = text!.slice(0, pos).split('\n'),
    end = text!.slice(0, pos + quote.length).split('\n')
  return {
    text: {
      label,
      page,
      firstLine: start.length,
      startColumn: start.at(-1)!.length,
      lastLine: end.length,
      endColumn: end.at(-1)!.length,
    },
    quote,
  }
}

test('sequence library from a target set: retained search, versioned collection save, no alignment', async ({
  browser,
  request,
}) => {
  const suffix = Date.now().toString(36).toUpperCase()
  const actor = 'USR-SEQTS-' + suffix
  const headers = { 'x-user-id': actor }
  const base = await resolveAppBase(request, process.env.PLAYWRIGHT_BASE_URL ?? '')
  // The provider fixture script runs the native owner against THIS task
  // stack's data root. A base that is not this task's local stack cannot
  // derive its data root self-contained — report, do not fabricate.
  const localBase = /^https?:\/\/(127\.0\.0\.1|localhost):5204$/.test(base)
  if (!localBase) {
    console.warn(
      `[sequence-target-set] configured base "${base}" is not this task's local :5204 stack; ` +
        `its data root cannot be derived self-contained. Limitation reported per envelope.`,
    )
  }
  test.skip(!localBase, 'the search fixture requires this task\u2019s local :5204 stack data root')

  const created: string[] = []
  const pdfBytes = await readFile(
    resolve(process.cwd(), '../server/test/fixtures/paper/example.pdf'),
  )
  const api = async (
    method: 'get' | 'post' | 'delete',
    path: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ) => {
    const response = await request.fetch(base + '/api' + path, {
      method: method.toUpperCase(),
      headers: { ...headers, ...extraHeaders },
      ...(body !== undefined ? { data: body as never } : {}),
    })
    if (!response.ok())
      throw new Error(`${method} ${path} → ${response.status()}: ${await response.text()}`)
    return response.json()
  }

  // Provider-fixture invocation ledger (route interception counts).
  let searchCalls = 0
  let fetchCalls = 0
  const fixtureFile = join(tmpdir(), `sequence-target-set-${suffix}.json`)
  writeFileSync(fixtureFile, JSON.stringify({ actor, root: FIXTURE_ROOT, tasks: FIXTURE_TASKS }))
  mkdirSync(FIXTURE_ROOT, { recursive: true })
  try {
    symlinkSync(STACK_DATA, join(FIXTURE_ROOT, 'repository'), 'dir')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }

  // A duplicate save notification replays the captured native save request.
  let duplicateSave: { url: string; body: Record<string, unknown> } | undefined

  try {
    // Disposable actor (lab-admin created), deleted in finally.
    await api(
      'post',
      '/records',
      {
        schemaId: 'https://computable-lab.com/schema/computable-lab/user.schema.yaml',
        payload: {
          kind: 'user',
          recordId: actor,
          username: 'seqts-' + suffix.toLowerCase(),
          displayName: 'Sequence target set e2e',
          email: 'seqts-' + suffix.toLowerCase() + '@example.test',
          status: 'active',
        },
      },
      ADMIN,
    )
    created.push(actor)
    const studyId = 'STU-SEQTS-' + suffix
    await api('post', '/records', {
      schemaId: 'https://computable-lab.com/schema/computable-lab/study.schema.yaml',
      payload: {
        kind: 'study',
        recordId: studyId,
        title: 'Sequence target set e2e',
        shortSlug: 'sequence-target-set-' + suffix.toLowerCase(),
      },
    })
    created.push(studyId)

    // ── Inference-free Paper Intake pipeline (real records, real save) ─────
    const upload = await request.fetch(base + '/api/paper-intake/reviews/upload?fileName=intake.pdf', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/pdf' },
      data: pdfBytes,
    })
    if (!upload.ok()) throw new Error(`upload → ${upload.status()}: ${await upload.text()}`)
    const review = (await upload.json()) as {
      id: string
      versions: Array<{ revisionRef: { id: string } }>
    }
    const reviewId = review.id
    const revision = review.versions[0]!.revisionRef.id
    const paper = (await api('get', `/paper-intake/reviews/${reviewId}/versions/${revision}`)) as {
      extractedText: Array<{ pageNumber: number; text: string }>
    }
    const quote = 'The example bars show MUFA abundance.'
    const selectionInput = locateSelection(paper.extractedText, 2, quote, 'Caption')
    const selectionReview = (await api(
      'post',
      `/paper-intake/reviews/${reviewId}/versions/${revision}/selections`,
      selectionInput,
    )) as { selections: Array<{ id: string }> }
    const evidenceId = selectionReview.selections[0]!.id

    const started = (await api('post', '/agent/interactions/start', {
      adapterId: 'paper-intake',
      input: {
        binding: { endpoint: 'literature', scope: 'paper-intake', threadId: 'seqts-' + suffix },
        projectId: studyId,
        requestId: 'seqts-begin-' + suffix,
      },
    })) as {
      state: {
        conversationId: string
        revision: number
        activeTaskId: string
        tasks: Array<{ taskId: string; currentActionId?: string }>
      }
    }
    const conversationId = started.state.conversationId
    const task = started.state.tasks.at(-1)!
    const taskId = task.taskId
    let actionId = task.currentActionId!
    let revisionNo = started.state.revision
    let draftVersion = 0
    const operate = async (intent: Record<string, unknown>) => {
      const result = (await api('post', `/agent/interactions/${conversationId}/operations`, {
        taskId,
        actionId,
        expectedRevision: revisionNo,
        requestId: 'seqts-op-' + Math.random().toString(36).slice(2),
        intent: { expectedVersion: draftVersion, ...intent },
      })) as { view: { state: { revision: number } }; working?: { draft: { version: number } } }
      revisionNo = result.view.state.revision
      if (result.working?.draft) draftVersion = result.working.draft.version
      return result
    }
    await operate({
      operation: 'select-paper-source',
      reviewId,
      revision,
      extract: false,
      original: 'Clofibrate and liver membrane fatty acids.',
    })
    const candidateIds: string[] = []
    for (const statement of [
      'Clofibrate increased the MUFA share of liver PS/PI fatty acids.',
      'The MUFA shift was measured in combined liver phospholipid fractions.',
    ]) {
      const added = await operate({ operation: 'add-paper-claim', statement, reviewId, revision })
      candidateIds.push(
        (added as unknown as { working: { draft: { candidates: Array<{ id: string }> } } })
          .working.draft.candidates.at(-1)!.id,
      )
      await operate({
        operation: 'edit-paper-claim',
        candidateId: candidateIds.at(-1)!,
        evidenceIds: [evidenceId],
      })
    }
    const draftView = (await api('get', `/agent/interactions/${conversationId}/working-analysis`)) as {
      draft: { version: number }
    }
    draftVersion = draftView.draft.version
    const prepared = (
      await operate({
        operation: 'prepare-paper-selection',
        items: candidateIds,
        linkProject: false,
      })
    ) as unknown as { working: { ticket: Record<string, unknown> } }
    const savedSelection = (await api('post', `/agent/interactions/${conversationId}/save`, {
      operation: 'save-paper-selection',
      taskId,
      actionId,
      ...prepared.working.ticket,
    })) as { publication: { id: string } }
    expect(savedSelection.publication.id).toBeTruthy()

    const analysis = (await api('get', `/agent/interactions/${conversationId}/working-analysis`)) as {
      targetSetTicket?: { review: { draftId: string; revision: number; reviewHash: string } }
      publications?: Array<{ id: string }>
    }
    expect(analysis.targetSetTicket?.review.draftId).toBeTruthy()

    // The native target-set Save: two CURIE-identified taxon members.
    const targetSetResponse = (await api('post', `/agent/interactions/${conversationId}/save`, {
      operation: 'save-target-set',
      taskId,
      actionId,
      review: analysis.targetSetTicket!.review,
      publicationId: savedSelection.publication.id,
      members: candidateIds.map((candidateId, index) => ({
        candidateId,
        identity: {
          id: index === 0 ? 'NCBI:txid10090' : 'NCBI:txid10116',
          label: index === 0 ? 'Mouse' : 'Rat',
        },
      })),
      cohort: 'Mouse and rat liver phospholipid fractions under comparable treatment conditions',
      prevalence: { meaning: 'proportion of the cohort in which the member was observed' },
      title: 'Sequence target set e2e fixture',
      domainProfile: 'taxon',
    })) as { targetSet: { id: string; receipt: Record<string, unknown> } }
    expect(targetSetResponse.targetSet.id).toBeTruthy()
    const targetSetPin = targetSetResponse.targetSet.receipt

    // ── Start the Sequence Library curation from the exact set revision ────
    const libraryStart = (await api('post', '/agent/interactions/start', {
      adapterId: 'sequence-library',
      input: {
        binding: { endpoint: 'sequences', scope: 'sequence-library', threadId: 'seqts-library-' + suffix },
        requestId: 'seqts-library-' + suffix,
        projectIds: [studyId],
        targetSet: targetSetPin,
      },
    })) as {
      state: {
        conversationId: string
        revision: number
        activeTaskId: string
        tasks: Array<{ taskId: string; currentActionId?: string }>
      }
    }
    const libraryConversation = libraryStart.state.conversationId
    const libraryTask = libraryStart.state.tasks.at(-1)!
    const libraryAction = libraryTask.currentActionId!

    // ── Browser: evidence before analytical choices, retained search, save ─
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    await context.addInitScript(
      (id: string) => {
        try {
          localStorage.setItem('cl.currentUserId', id)
        } catch {
          /* storage unavailable */
        }
      },
      actor,
    )
    const page = await context.newPage()
    page.setDefaultTimeout(120_000)
    // Write watcher: navigation/inspection must save nothing and align nothing.
    const writes: string[] = []
    page.on('request', (r) => {
      const u = new URL(r.url())
      if (r.method() !== 'POST') return
      if (/\/api\/agent\/interactions\/[^/]+\/(save|compile|update|transition|resume)$/.test(u.pathname))
        writes.push(u.pathname)
    })
    // Browser-review diagnostics: uncaught exceptions, console errors and
    // failed API requests during the flow must stay empty.
    const pageErrors: string[] = []
    const consoleErrors: string[] = []
    const apiFailures: string[] = []
    page.on('pageerror', (e) => pageErrors.push(String(e)))
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text())
    })
    page.on('requestfailed', (r) => {
      // net::ERR_ABORTED is a client-side cancellation (AbortController
      // cleanup in hooks such as useJourneyView, reload/unmount), not a
      // server or network failure; the refetched request succeeds.
      const text = r.failure()?.errorText ?? 'failed'
      if (r.url().includes('/api/') && text !== 'net::ERR_ABORTED')
        apiFailures.push(`${r.url()} — ${text}`)
    })
    // The provider fixture runs the NATIVE search/fetch owner in a separate
    // process against this task stack's data root (deterministic responses).
    const runFixture = (route: import('@playwright/test').Route) => {
      const url = new URL(route.request().url())
      const match = url.pathname.match(/\/api\/sequences\/library\/task\/([^/]+)\/(search|fetch)$/)
      expect(match, 'intercepted library task route').toBeTruthy()
      const input = route.request().postDataJSON() as Record<string, unknown>
      const tsx = process.env.SEQTS_TSX ?? 'npx'
      const out = execFileSync(
        tsx,
        tsx === 'npx'
          ? ['tsx', 'app/e2e/fixtures/sequence-target-set-search.mts', JSON.stringify({ conversationId: match![1], input, fixturePath: fixtureFile })]
          : ['app/e2e/fixtures/sequence-target-set-search.mts', JSON.stringify({ conversationId: match![1], input, fixturePath: fixtureFile })],
        { cwd: resolve(process.cwd(), '..'), encoding: 'utf8', timeout: 240_000, maxBuffer: 20_000_000 },
      )
      return out.trim().split('\n').at(-1)!
    }
    await page.route('**/api/sequences/library/task/*/search', async (route) => {
      searchCalls++
      await route.fulfill({ status: 200, contentType: 'application/json', body: runFixture(route) })
    })
    await page.route('**/api/sequences/library/task/*/fetch', async (route) => {
      fetchCalls++
      await route.fulfill({ status: 200, contentType: 'application/json', body: runFixture(route) })
    })
    // Capture the collection save request for the duplicate-notification replay.
    page.on('response', async (response) => {
      const u = new URL(response.url())
      if (u.pathname.startsWith('/api/') && response.status() >= 400)
        apiFailures.push(`${u.pathname} → ${response.status()}`)
      if (response.request().method() === 'POST' && /\/api\/agent\/interactions\/[^/]+\/save$/.test(u.pathname)) {
        try {
          const body = (await response.json()) as {
            state?: { tasks?: Array<{ actions?: Array<{ workingValues?: { collection?: { recordId?: string } } }> }> }
          }
          const recordId =
            body.state?.tasks?.flatMap((t) => t.actions ?? [])
              .map((a) => a.workingValues?.collection?.recordId)
              .filter(Boolean)[0]
          if (recordId && !duplicateSave)
            duplicateSave = { url: base + u.pathname, body: response.request().postDataJSON() as Record<string, unknown> }
        } catch {
          /* non-JSON body */
        }
      }
    })

    await page.goto(
      base +
        `/sequences/library?agentConversation=${encodeURIComponent(libraryConversation)}` +
        `&agentTask=${encodeURIComponent(libraryTask.taskId)}` +
        `&agentAction=${encodeURIComponent(libraryAction)}`,
      { waitUntil: 'domcontentloaded' },
    )

    // 1. The surface shows the set, its cohort/prevalence meaning and member
    //    identities with pinned evidence refs — evidence before choices.
    const targetSetSection = page.getByRole('region', { name: 'Evidence-backed target set' })
    await expect(targetSetSection).toBeVisible({ timeout: 120_000 })
    await expect(targetSetSection.getByRole('heading', { name: /Target set/ })).toBeVisible()
    await expect(targetSetSection.getByText(/Cohort: Mouse and rat liver/)).toBeVisible()
    await expect(targetSetSection.getByText(/Prevalence meaning: proportion of the cohort/)).toBeVisible()
    await expect(targetSetSection.getByText(/NCBI:txid10090/)).toBeVisible()
    await expect(targetSetSection.getByText(/NCBI:txid10116/)).toBeVisible()
    await expect(targetSetSection.getByText(/claim [A-Za-z0-9-]+@[A-Za-z0-9-]+/).first()).toBeVisible()
    // Navigation + evidence inspection saved nothing and aligned nothing.
    expect(writes, 'no saves/compiles/alignments before the explicit actions').toHaveLength(0)
    expect(searchCalls).toBe(0)

    // 2. Run the registered GenBank search with a declared marker.
    await page.getByText('Search and select source sequences').click()
    await page.getByLabel('Marker term for the target-set search').fill('16S ribosomal RNA')
    await page.getByRole('button', { name: 'Search GenBank within the target set and retain results' }).click()
    // The retained status shows the exact deterministic query, counts,
    // truncation and bounded provider scope (never universal coverage).
    await expect
      .poll(() => searchCalls, { timeout: 240_000, message: 'fixture search invoked once' })
      .toBe(1)
    const retained = page.getByText(
      '(NCBI:txid10090 OR NCBI:txid10116) AND (16S ribosomal RNA[Title/Abstract]) · 2 returned of 20',
    )
    await expect(retained).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText(/Results are truncated; this is a bounded source selection\./)).toBeVisible()
    await expect(page.getByText(/Scoped to target-set revision/)).toBeVisible()
    await expect(page.getByText(/never establishes universal coverage/)).toBeVisible()
    await expect(page.getByText('AB123456.2 · Fixture mouse reference')).toBeVisible()

    // 3. Reload: the retained search restores WITHOUT repeating the provider.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText('Search and select source sequences').click()
    await expect(retained).toBeVisible({ timeout: 120_000 })
    await expect(page.getByText(/AB987654.1 · Fixture rat reference/)).toBeVisible()
    expect(searchCalls, 'reload must not repeat the provider call').toBe(1)
    await rebuildIndex(request, base)

    // 4. Select a candidate → fetch (fixture) → native import review → save.
    // (The search details were reopened by the reload check above.)
    await page.getByLabel('Decision for AB123456.2', { exact: true }).selectOption('selected')
    await page.getByRole('button', { name: 'Fetch selected candidates for review' }).click()
    await expect.poll(() => fetchCalls, { timeout: 240_000 }).toBe(1)
    await expect(page.getByText(/10 bases/)).toBeVisible({ timeout: 60_000 })
    await rebuildIndex(request, base)
    await page.getByRole('button', { name: 'Review import' }).click()
    await page.getByRole('region', { name: 'Native library review' }).waitFor()
    await page.getByRole('button', { name: 'Accept and save' }).click()
    await expect(page.getByRole('region', { name: 'Native library review' })).toBeHidden({ timeout: 120_000 })

    // 5. Save the collection through the existing native review.
    await page.getByLabel('Collection name').fill('Target set collection ' + suffix)
    await page.getByRole('button', { name: 'Review collection' }).click()
    await page.getByRole('region', { name: 'Native library review' }).waitFor()
    await page.getByRole('button', { name: 'Accept and save' }).click()
    await expect(page.getByRole('region', { name: 'Accepted collection' })).toBeVisible({ timeout: 120_000 })

    // 6. Duplicate save notification: replay the captured save request.
    await rebuildIndex(request, base)
    const collectionsBefore = (
      await api('get', '/records?kind=sequence-collection&limit=100')
    ) as { records?: Array<unknown>; items?: Array<unknown> }
    const collectionCountBefore = (collectionsBefore.records ?? collectionsBefore.items ?? []).length
    expect(duplicateSave, 'the collection save request was captured').toBeTruthy()
    const duplicate = await request.fetch(duplicateSave!.url, {
      method: 'POST',
      headers,
      data: duplicateSave!.body as never,
    })
    expect(duplicate.ok()).toBe(true)
    const collectionsAfter = (
      await api('get', '/records?kind=sequence-collection&limit=100')
    ) as { records?: Array<unknown>; items?: Array<unknown> }
    expect((collectionsAfter.records ?? collectionsAfter.items ?? []).length).toBe(collectionCountBefore)
    expect(searchCalls, 'duplicate save does not re-search').toBe(1)

    // 7. The collection carries the target-set ref and the search refs; the
    //    member is pinned to the exact accession version; zero analysis runs.
    const taskView = (await api('get', '/agent/chat-tasks/' + libraryConversation)) as {
      state: {
        tasks: Array<{
          actions: Array<{ workingValues?: { collection?: { recordId?: string } } }>
        }>
      }
    }
    const collectionRecordId = taskView.state.tasks
      .flatMap((t) => t.actions)
      .map((a) => a.workingValues?.collection?.recordId)
      .filter(Boolean)[0]
    expect(collectionRecordId).toBeTruthy()
    const collectionRecord = (await api('get', '/records/' + encodeURIComponent(String(collectionRecordId)))) as {
      record: { payload: Record<string, unknown> }
    }
    expect(object(collectionRecord.record.payload).targetSetRef).toEqual(object(targetSetPin).revisionRef)
    const searchRefs = collectionRecord.record.payload.searchRefs as Array<{ id: string }>
    expect(Array.isArray(searchRefs) && searchRefs.length).toBe(1)
    const memberRef = (collectionRecord.record.payload.members as Array<{ id: string }>)[0]!
    const memberRecord = (await api('get', '/records/' + encodeURIComponent(memberRef.id))) as {
      record: { payload: { snapshot?: Record<string, unknown> } }
    }
    const memberPayload = (memberRecord.record.payload.snapshot ??
      memberRecord.record.payload) as Record<string, unknown>
    expect(object(object(memberPayload).source).accession).toBe('AB123456.2')
    const analysisRuns = (await api('get', '/records?kind=analysis-run&limit=100')) as {
      records?: Array<unknown>; items?: Array<unknown>
    }
    expect((analysisRuns.records ?? analysisRuns.items ?? []).length).toBe(0)

    // Browser-review assertions: the flow must be clean.
    expect(pageErrors, 'no uncaught page exceptions').toHaveLength(0)
    expect(apiFailures, 'no failed API requests during the flow').toHaveLength(0)
    const realConsoleErrors = consoleErrors.filter(
      (t) => !/favicon|React DevTools/i.test(t),
    )
    expect(realConsoleErrors, 'no console errors during the flow').toHaveLength(0)

    await page.screenshot({
      path: test.info().outputPath('sequence-target-set-final.png'),
      fullPage: true,
    })
    await context.close()
  } finally {
    try {
      const { unlinkSync } = await import('node:fs')
      unlinkSync(fixtureFile)
    } catch {
      /* best effort */
    }
    for (const id of [...created].reverse()) {
      try {
        await request.fetch(base + '/api/records/' + encodeURIComponent(id), {
          method: 'DELETE',
          headers,
        })
      } catch {
        /* best effort */
      }
    }
  }
})

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}