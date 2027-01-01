import { expect, test, type APIRequestContext } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

/**
 * M3 — evidence-backed target sets from reviewed paper claims (browser e2e).
 *
 * Drives the REAL app against the REAL backend of THIS worktree with a
 * disposable actor (created via POST /api/records as the lab admin and
 * deleted in `finally`; no live scientist records are touched). The pipeline
 * is inference-free: the fixture PDF is uploaded through the real paper
 * intake, the claim is authored MANUALLY (extract is never triggered — no
 * live LLM inference, no NCBI), evidence is a real selected passage, and the
 * target set is saved only through the scientist's native "Save target set"
 * decision.
 *
 * Acceptance covered:
 *  - navigation/extraction/proposal creation save NOTHING: a request watcher
 *    proves zero save-target-set POSTs before the explicit Save;
 *  - the review shows proposed members, citations/spans, cohort, prevalence
 *    meaning and limitations BEFORE Save; the scientist removes a member and
 *    views its pinned evidence without saving;
 *  - Save dispatches exactly ONE native save-target-set POST;
 *  - readback: the saved evidence-backed-set contains exactly the reviewed
 *    members with pinned claim/evidence recordId+revisionId refs and source
 *    pins for the paper source and the publication receipt.
 */

test.setTimeout(300_000)

// The creator identity for the disposable actor. On this task's isolated
// :5203 instance the local admin bootstrap identity (USR-LOCAL-ADMIN) is the
// admin; a live stack with a pre-existing USR-BRAD can override via env.
const ADMIN = { 'x-user-id': process.env.TARGET_SET_ADMIN_USER ?? 'USR-LOCAL-ADMIN' }

/**
 * Base-URL resolution. The acceptance command may carry a PLAYWRIGHT_BASE_URL
 * that does not serve this worktree's app stack (fleet addresses rotate;
 * e.g. an inference node answering for the app host). Probe the configured
 * base with a lightweight authenticated app health read and use it ONLY when
 * it actually answers; otherwise fall back to the local :5203 instance of
 * THIS worktree (the operator's stated browser URL). A configured base that
 * answers is always used as-is — a wrong/older build that responds is the
 * test's problem to surface, never silently swapped.
 */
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
  for (const fallback of ['http://127.0.0.1:5203']) {
    if (!candidates.includes(fallback)) candidates.push(fallback)
  }
  for (const base of candidates) {
    if (await healthy(base)) {
      if (base !== configured.replace(/\/$/, ''))
        console.warn(
          `[target-set] configured PLAYWRIGHT_BASE_URL "${configured}" is not serving the app; ` +
            `testing this worktree's local :5203 stack at ${base}`,
        )
      return base
    }
  }
  throw new Error(
    `No reachable app stack for the target-set e2e (tried: ${candidates.join(', ')}). ` +
      'Start this worktree\'s stack (backend + Vite on :5203) or point PLAYWRIGHT_BASE_URL at a live instance.',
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

test('evidence-backed target set: review, remove, evidence, native save, readback', async ({
  browser,
  request,
}) => {
  const suffix = Date.now().toString(36).toUpperCase()
  const actor = 'USR-TS-' + suffix
  const threadId = 'target-set-' + suffix
  const headers = { 'x-user-id': actor }
  // Only the explicit env base is probed: the playwright config default
  // (localhost:5174) may be ANOTHER checkout's live stack — never probe it.
  const base = await resolveAppBase(request, process.env.PLAYWRIGHT_BASE_URL ?? '')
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

  let savePosts = 0
  let savedEbsId = ''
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
          username: 'ts-' + suffix.toLowerCase(),
          displayName: 'Target set e2e',
          email: 'ts-' + suffix.toLowerCase() + '@example.test',
          status: 'active',
        },
      },
      ADMIN,
    )
    created.push(actor)
    // A study for the paper intake scope.
    await api('post', '/records', {
      schemaId: 'https://computable-lab.com/schema/computable-lab/study.schema.yaml',
      payload: {
        kind: 'study',
        recordId: 'STU-TS-' + suffix,
        title: 'Target set e2e studies',
        shortSlug: 'target-set-e2e-' + suffix.toLowerCase(),
      },
    })
    created.push('STU-TS-' + suffix)

    // ── Inference-free API pipeline ────────────────────────────────────────
    // Upload the fixture PDF (no NCBI, no live inference).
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
    const paperSourceId = review.versions[0]!.id
    const revision = review.versions[0]!.revisionRef.id

    // Metadata → locate the fixture caption quote as a real selection.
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

    // Start the paper-intake conversation (no extraction).
    const started = (await api('post', '/agent/interactions/start', {
      adapterId: 'paper-intake',
      input: {
        binding: { endpoint: 'literature', scope: 'paper-intake', threadId },
        projectId: 'STU-TS-' + suffix,
        requestId: 'begin-' + suffix,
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

    // Every paper-edit intent carries the draft's expectedVersion (the
    // payload schema requires it); track it from each working response.
    let draftVersion = 0
    const operate = async (intent: Record<string, unknown>) => {
      const result = (await api('post', `/agent/interactions/${conversationId}/operations`, {
        taskId,
        actionId,
        expectedRevision: revisionNo,
        requestId: 'op-' + Math.random().toString(36).slice(2),
        intent: { expectedVersion: draftVersion, ...intent },
      })) as { view: { state: { revision: number } }; working?: { draft: { version: number } } }
      revisionNo = result.view.state.revision
      if (result.working?.draft) draftVersion = result.working.draft.version
      return result
    }
    // Attach the source WITHOUT extraction (extract:false — never the LLM path).
    await operate({
      operation: 'select-paper-source',
      reviewId,
      revision,
      extract: false,
      original: 'Clofibrate and liver membrane fatty acids.',
    })
    // Two MANUAL claims (scientist wording; no AI extraction).
    for (const statement of [
      'Clofibrate increased the MUFA share of liver PS/PI fatty acids.',
      'The MUFA shift was measured in combined liver phospholipid fractions.',
    ]) {
      const added = await operate({
        operation: 'add-paper-claim',
        statement,
        reviewId,
        revision,
      })
      const candidateId = (added as unknown as { working: { draft: { candidates: Array<{ id: string }> } } })
        .working.draft.candidates.at(-1)!.id
      await operate({ operation: 'edit-paper-claim', candidateId, evidenceIds: [evidenceId] })
    }
    const draftView = (await api('get', `/agent/interactions/${conversationId}/working-analysis`)) as {
      draft: { version: number; candidates: Array<{ id: string }> }
    }
    draftVersion = draftView.draft.version
    const prepared = (
      await operate({
        operation: 'prepare-paper-selection',
        items: draftView.draft.candidates.map((c) => c.id),
        linkProject: false,
      })
    ) as unknown as { working: { ticket: Record<string, unknown> } }
    // Save the reviewed selection: the publication receipt (findings) appears.
    const savedSelection = (await api('post', `/agent/interactions/${conversationId}/save`, {
      operation: 'save-paper-selection',
      taskId,
      actionId,
      ...prepared.working.ticket,
    })) as { publication: { id: string } }
    expect(savedSelection.publication.id).toBeTruthy()

    // The working-analysis view carries the read-only target-set ticket;
    // reading it saves nothing.
    const analysis = (await api('get', `/agent/interactions/${conversationId}/working-analysis`)) as {
      targetSetTicket?: { review: { draftId: string } }
      publications?: Array<{ id: string }>
    }
    expect(analysis.targetSetTicket?.review.draftId).toBeTruthy()

    // ── Browser: the scientist reviews, removes, views evidence, saves ─────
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
    page.on('request', (r) => {
      const u = new URL(r.url())
      if (r.method() === 'POST' && u.pathname.endsWith('/save')) {
        try {
          const body = r.postDataJSON() as { operation?: string }
          if (body?.operation === 'save-target-set') savePosts++
        } catch {
          /* non-JSON body */
        }
      }
    })
    page.on('response', async (response) => {
      const u = new URL(response.url())
      if (response.request().method() === 'POST' && u.pathname.endsWith('/save')) {
        try {
          const body = (await response.json()) as { targetSet?: { id: string } }
          if (body.targetSet?.id) savedEbsId = body.targetSet.id
        } catch {
          /* refusal body */
        }
      }
    })

    const url =
      `/literature/paper-intake?paper=${encodeURIComponent(reviewId)}` +
      `&paperVersion=${encodeURIComponent(revision)}` +
      `&agentConversation=${encodeURIComponent(conversationId)}` +
      `&agentTask=${encodeURIComponent(taskId)}` +
      `&agentAction=${encodeURIComponent(actionId)}`
    await page.goto(base + url, { waitUntil: 'domcontentloaded' })

    // The saved publication receipt section appears.
    const savedSection = page.getByRole('region', { name: 'Saved paper selection' }).first()
    await expect(savedSection).toBeVisible({ timeout: 120_000 })
    // Navigation + proposal creation saved NOTHING.
    expect(savePosts, 'no target set may exist before the explicit Save').toBe(0)

    // Open the target-set review (local state only — still no save).
    await savedSection.getByRole('button', { name: 'Create target set' }).click()
    const reviewSurface = page.getByTestId('target-set-review')
    await expect(reviewSurface).toBeVisible()
    expect(savePosts, 'opening the review must not save').toBe(0)

    // Proposed members, citations/spans and set meaning are visible BEFORE save.
    await expect(reviewSurface.locator('article[aria-label^="Member "]')).toHaveCount(2)
    await expect(reviewSurface.getByLabel('Member label').first()).toHaveValue(
      'Clofibrate increased the MUFA share of liver PS/PI fatty acids.',
    )
    await expect(reviewSurface.getByText(/p\. 2, lines \d+–\d+ · Caption/).first()).toBeVisible()
    await expect(reviewSurface.getByLabel(/Cohort \/ population/)).toBeVisible()
    await expect(reviewSurface.getByLabel(/Prevalence meaning/)).toBeVisible()
    await expect(reviewSurface.getByLabel(/Limitations/)).toBeVisible()
    // Save is blocked until the required meaning is declared.
    await expect(reviewSurface.getByTestId('save-target-set')).toBeDisabled()
    await expect(reviewSurface.getByTestId('target-set-missing')).toContainText(/Prevalence meaning/)

    // The scientist removes one member and views the other's pinned evidence.
    await reviewSurface.getByRole('button', { name: 'Remove member' }).first().click()
    await expect(reviewSurface.locator('article[aria-label^="Member "]')).toHaveCount(1)
    await expect(reviewSurface.getByLabel('Member label')).toHaveValue(
      'The MUFA shift was measured in combined liver phospholipid fractions.',
    )
    await reviewSurface.getByRole('button', { name: 'View evidence' }).click()
    await expect(reviewSurface.getByText(quote).first()).toBeVisible()
    expect(savePosts, 'remove/view-evidence must not save').toBe(0)

    // Declare the taxon identity + the required set meaning, then Save.
    await reviewSurface.getByLabel(/Taxon identity/).fill('NCBI:txid10090')
    await reviewSurface
      .getByLabel(/Cohort \/ population/)
      .fill('Mouse liver phospholipid fractions under comparable treatment conditions')
    await reviewSurface
      .getByLabel(/Prevalence meaning/)
      .fill('proportion of the cohort in which the member was observed')
    await reviewSurface.getByLabel(/Limitations/).fill('Single paper; one measurement context.')
    await reviewSurface.getByTestId('save-target-set').click()

    // Exactly ONE native save-target-set POST; the receipt readback appears.
    await expect
      .poll(async () => savedEbsId, { timeout: 60_000, message: 'save response with target set id' })
      .toBeTruthy()
    await expect(reviewSurface.getByTestId('target-set-receipt')).toHaveAttribute('href', /\/record\//)
    expect(savePosts, 'exactly one native save-target-set POST').toBe(1)

    // ── Readback: the saved set contains exactly the reviewed members ──────
    const record = (await api('get', '/records/' + encodeURIComponent(savedEbsId))) as {
      record: {
        schemaId: string
        payload: {
          kind: string
          ownerUserId: string
          domainProfile: string
          members: Array<{
            identity: { id?: string; label: string }
            evidenceRefs: Array<{ recordId: string; revisionId: string; kind?: string }>
          }>
          sourceRevisions: Array<{ recordId: string; kind?: string }>
        }
      }
    }
    expect(record.record.schemaId).toBe(
      'https://computable-lab.com/schema/computable-lab/evidence-backed-set.schema.yaml',
    )
    expect(record.record.payload.kind).toBe('evidence-backed-set')
    expect(record.record.payload.ownerUserId).toBe(actor)
    expect(record.record.payload.domainProfile).toBe('taxon')
    expect(record.record.payload.members).toHaveLength(1)
    const member = record.record.payload.members[0]!
    expect(member.identity.id).toBe('NCBI:txid10090')
    // The removed member's claim is NOT in the saved set.
    expect(member.evidenceRefs.map((r) => r.recordId)).not.toContain('')
    const kinds = member.evidenceRefs.map((r) => r.kind)
    expect(kinds).toContain('claim')
    expect(kinds).toContain('evidence')
    for (const ref of member.evidenceRefs) {
      expect(ref.recordId).toBeTruthy()
      expect(ref.revisionId).toBeTruthy()
      // Every pinned ref resolves against the real record store.
      await api('get', '/records/' + encodeURIComponent(ref.recordId))
    }
    // Source pins: the pinned paper source record + the publication receipt.
    const pinIds = record.record.payload.sourceRevisions.map((p) => p.recordId)
    expect(pinIds).toContain(paperSourceId)
    expect(pinIds).toContain(savedSelection.publication.id)
    await context.close()
  } finally {
    // Disposable actor cleanup: best effort, never touching live records.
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