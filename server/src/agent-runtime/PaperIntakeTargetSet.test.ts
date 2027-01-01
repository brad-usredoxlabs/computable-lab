/**
 * M2: native target-set Save over the REAL Paper Intake pipeline.
 *
 * Exercises the full vertical slice: reviewed paper source → draft →
 * publication receipt (save-paper-selection) → NATIVE target-set Save
 * (save-target-set) producing exactly one evidence-backed-set record with
 * pinned claim/evidence evidenceRefs, cohort, prevalence meaning and source
 * revision pins. Every acceptance recheck is covered:
 *
 *  - no set record exists before the deliberate native Save;
 *  - member that is not a saved finding of the bound publication → 422;
 *  - publication not belonging to the reviewed draft → refused;
 *  - taxon domain profile (DATA) enforced: member without a CURIE identity
 *    → 422; unknown profile identity → 422;
 *  - prevalence meaning required by the save request schema → 400;
 *  - happy path: record saved, readback exact, ownership creator-private,
 *    every pinned ref resolves, idempotent replay returns the same receipt;
 *  - stale review pin (draft edited after the ticket) → 409;
 *  - ACTOR ISOLATION: a second actor cannot save onto the first actor's
 *    draft (foreign decision refused, foreign conversation not found),
 *    cannot read the creator-private saved set, and a member pin whose
 *    claim is unavailable to the actor is refused (409) — exercising
 *    resolvePin's availability/authorization branch.
 *
 * Harness mirrors PaperClaimDraft.test.ts (real store, real schema/lint/UI
 * registries, real git repo adapter).
 */

import { afterAll, expect, it, vi } from 'vitest';
import { readFile, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { create, recordHarness } from '../contracts/recordHarness.js';
import { discoverComponents } from './ComponentCatalogue.js';
import { InteractionController } from './InteractionController.js';
import { AgentTaskRuntime } from './AgentTaskRuntime.js';
import { StorageService } from '../storage/StorageService.js';
import { ArtifactBlobStore, createArtifactBlobStoreRecorder } from '../ingestion/ArtifactBlobStore.js';
import { PaperSourceWorkbench } from '../knowledge/paper/PaperSourceWorkbench.js';
import { PaperClaimDrafts, locateQuote, type PaperEdit } from '../knowledge/paper/PaperClaimDraft.js';
import { proposalSchema } from '../knowledge/paper/PaperClaimExtraction.js';
import { withUserDecision } from '../provenance/ActionContext.js';
import { object } from '../revisions/RecordRevisionService.js';
import type { AgentTaskState } from './types.js';
import type { PublicationReceipt } from '../knowledge/paper/PaperPublication.js';
import type { PublishedFinding } from '../knowledge/paper/claimTypes.js';
import {
  resolvePin,
  saveTargetSet,
  type TargetSetReceipt,
  type TargetSetTicket,
} from '../knowledge/paper/TargetSet.js';
import type { AppContext } from '../server.js';

const actor = 'USR-CONTRACT',
  other = 'USR-OTHER',
  original = 'clofibrate increases the proportion of fatty acids that are MUFA';
const EBS_SCHEMA = 'https://computable-lab.com/schema/computable-lab/evidence-backed-set.schema.yaml';

// Shared pipeline state: the first test builds the real pipeline once; the
// actor-isolation test runs AFTER it and consumes the committed state.
let f: Awaited<ReturnType<typeof recordHarness>>;
let controller: InteractionController;
let conversationId = '',
  taskId = '',
  actionId = '';
let publication: PublicationReceipt;
let finding: PublishedFinding;
let targetTicket: TargetSetTicket;
let savedMembers: Array<{ candidateId: string; identity: { id?: string; label: string }; sourceSpans: Array<{ page: number; firstLine: number; startColumn: number; label: string }> }>;
let savedReceiptId = '';

afterAll(async () => {
  await f?.close();
});

it('saves a versioned taxon target set from reviewed paper claims, and only through native review', async () => {
  f = await recordHarness();
  const ownership = { owner: 'creator', filedTo: 'none', editRoles: ['owner'], shareTargets: ['user'] };
  await create(f.ctx, 'ownership-policy', {
    kind: 'ownership-policy',
    recordId: 'OWN-LAB-DEFAULT',
    title: 'Shared lab defaults',
    scope: { type: 'lab', id: 'lab' },
    labOwnerUserId: actor,
    fallback: { ...ownership, visibility: 'private' },
    kindRules: [
      'claim',
      'evidence',
      'paper-publication',
      'paper-claim-draft',
      'paper-source',
      'record-revision',
    ].map((kind) => ({ ...ownership, kind, visibility: 'public' })),
  });
  const entry = (await discoverComponents(f.ctx, { componentId: 'paper-intake' })).components[0]!;
  expect(entry.availability.reasons).toEqual([]);
  const bytes = await readFile(
    process.env.WHEELOCK_PDF ?? new URL('../../test/fixtures/paper/example.pdf', import.meta.url),
  );
  const actual = !!process.env.WHEELOCK_PDF,
    figPage = actual ? 3 : 2;
  const storage = new StorageService([
    { id: 'paper', label: 'Private', kind: 'local-mount', mountPath: await mkdtemp(join(f.root, 'pdf-')) },
  ]);
  const papers = new PaperSourceWorkbench(
    f.ctx,
    new ArtifactBlobStore(storage, 'ingestion-artifacts', createArtifactBlobStoreRecorder(f.ctx.store)),
    async (url) => ({ url, bytes, contentType: 'application/pdf' }),
  );
  const selected = await papers.select(actor, {
    method: 'upload',
    value: createHash('sha256').update(bytes).digest('hex'),
  });
  const reviewed = await papers.acquire(actor, selected.id, bytes, 'intake.pdf'),
    revision = reviewed.versions[0]!.revisionRef.id;
  const { extractedText } = await papers.metadata(actor, selected.id, revision);
  const caption = actual
    ? 'The MUFA concentrations were substantially increased in all liver\nphospholipid classes, including cardiolipin (CL).'
    : 'The example bars show MUFA abundance.';
  const figure = await papers.saveSelection(actor, selected.id, revision, {
    ...locateQuote(extractedText, { page: figPage, quote: caption, label: 'Caption' })!,
    figure: { label: 'Figure 2 Liver MUFA', page: figPage, x: 0.256, y: 0.692, width: 0.261, height: 0.069 },
  });
  const extraction = vi.fn(async () => ({
    gaps: [],
    claims: [
      proposalSchema.parse({
        statement: 'Clofibrate increased MUFA share in liver PS/PI.',
        phrase: 'MUFA share of fatty acids in liver PS/PI',
        objectType: 'defined_quantity',
        qualifiers: ['combined PS/PI'],
        bindings: [
          { role: 'numerator', term: 'monounsaturated fatty acid', surface: 'MUFA' },
          { role: 'denominator', term: 'fatty acids', surface: 'fatty acids' },
        ],
        comparison: 'Treated versus control, within the same combined liver PS/PI row.',
        evidence: [{ selectionId: figure.selections[0]!.id }],
      }),
    ],
  }));
  f.ctx.paperClaimDrafts = new PaperClaimDrafts(f.ctx, papers, async () => [], extraction);
  const root = join(f.root, 'threads');
  controller = new InteractionController(f.ctx, root, actor);
  const runtime = new AgentTaskRuntime(f.ctx, root, actor);
  const project = await create(f.ctx, 'study', {
    kind: 'study',
    recordId: 'STU-PAPER',
    title: 'Lipid studies',
    shortSlug: 'lipid-studies',
  });
  await f.ctx.authorizationService.ensureOwnerPolicy(project, actor);
  const binding = { endpoint: 'literature' as const, scope: 'paper-intake', threadId: 'thread-target-set' };
  const start = (await controller.start({
    adapterId: 'paper-intake',
    input: { binding, projectId: project.recordId, requestId: 'begin' },
  })) as { state: AgentTaskState };
  conversationId = start.state.conversationId;
  const task = start.state.tasks.at(-1)!;
  taskId = task.taskId;
  actionId = task.currentActionId!;
  let i = 0;
  const edit = async (intent: PaperEdit) =>
    (controller.dispatch(conversationId, 'performOperation', {
      taskId: task.taskId,
      actionId,
      expectedRevision: (await runtime.get(conversationId)).revision,
      requestId: 'edit-' + ++i,
      intent,
    }) as Promise<{ working: Awaited<ReturnType<PaperClaimDrafts['view']>> }>);

  let s = (
    await edit({
      operation: 'select-paper-source',
      expectedVersion: 0,
      reviewId: selected.id,
      revision,
      extract: true,
      original,
    })
  ).working;
  const c = s.draft.candidates[0]!;
  const comparisonReview = {
    experimentalUnit: 'Mouse',
    intervention: 'Clofibrate',
    comparator: 'Vehicle',
    coverage: 'All measured fatty acids',
    pool: 'Liver PS/PI',
    basis: 'molar-group-mean-abundance',
  } as const;
  s = (
    await edit({
      operation: 'edit-paper-claim',
      candidateId: c.id,
      expectedVersion: s.draft.version,
      comparisonReview,
    })
  ).working;
  const prepared = (
    await edit({
      operation: 'prepare-paper-selection',
      expectedVersion: s.draft.version,
      items: [c.id],
      linkProject: true,
    })
  ).working.ticket!;
  // Publish the reviewed selection first: the target set may only cite
  // SAVED findings of a publication receipt bound to this draft.
  publication = (
    await withUserDecision(actor, prepared.review, () =>
      controller.dispatch(conversationId, 'save', {
        taskId: task.taskId,
        actionId,
        operation: 'save-paper-selection',
        ...prepared,
      }),
    )
  ).publication as PublicationReceipt;
  finding = publication.findings[0]!;
  expect(finding.candidateId).toBe(c.id);

  // NO evidence-backed-set record exists before the deliberate native Save.
  expect(await f.ctx.store.list({ kind: 'evidence-backed-set' })).toHaveLength(0);

  // The target-set review pin is a SEPARATE server-computed pin carried on
  // the working-analysis view (reads never save).
  const view = (await controller.dispatch(conversationId, 'workingAnalysis')) as Awaited<
    ReturnType<PaperClaimDrafts['view']>
  >;
  targetTicket = view.targetSetTicket!;
  expect(targetTicket.review.draftId).toBe(view.draft.id);
  expect(targetTicket.review.revision).toBe(view.draft.version);

  const saveTarget = (members: unknown[], extra: Record<string, unknown> = {}) =>
    withUserDecision(actor, targetTicket.review, () =>
      controller.dispatch(conversationId, 'save', {
        taskId: task.taskId,
        actionId,
        operation: 'save-target-set',
        review: targetTicket.review,
        publicationId: (extra.publicationId as string | undefined) ?? publication.id,
        members,
        cohort: 'Mouse liver phospholipid fractions under comparable treatment conditions',
        prevalence: extra.prevalence ?? {
          meaning: 'proportion of the cohort in which the member was observed',
        },
        domainProfile: extra.domainProfile ?? 'taxon',
        title: 'Taxon target set from reviewed paper claims',
      }),
    ) as Promise<{ targetSet: TargetSetReceipt }>;
  const taxonMember = (identity: { id?: string; label: string }) => ({
    candidateId: c.id,
    identity,
    sourceSpans: [{ page: figPage, firstLine: 1, startColumn: 0, label: 'Caption' }],
  });

  // 1. Member that is not a saved finding of the bound publication → 422.
  await expect(
    saveTarget([{ ...taxonMember({ id: 'NCBI:txid10090', label: 'Mouse' }), candidateId: 'CAND-NOPE' }]),
  ).rejects.toThrow(/saved finding/i);

  // 2. Publication not belonging to the reviewed draft → refused.
  await expect(
    saveTarget([taxonMember({ id: 'NCBI:txid10090', label: 'Mouse' })], { publicationId: 'PPR-UNKNOWN' }),
  ).rejects.toThrow();

  // 3. Taxon domain profile (DATA): member identity that is not CURIE-shaped → 422.
  await expect(saveTarget([taxonMember({ id: 'not a curie', label: 'Mouse' })])).rejects.toThrow(
    /domain profile/i,
  );

  // 4. Unknown profile identity → 422.
  await expect(
    saveTarget([taxonMember({ id: 'NCBI:txid10090', label: 'Mouse' })], { domainProfile: 'does-not-exist' }),
  ).rejects.toThrow(/domain profile/i);

  // 5. Prevalence meaning required by the save request schema → 400.
  await expect(
    saveTarget([taxonMember({ id: 'NCBI:txid10090', label: 'Mouse' })], { prevalence: { value: 0.5 } }),
  ).rejects.toThrow(/Invalid target set save request/i);

  // 6. Happy path: the deliberate native Save writes exactly one set.
  savedMembers = [
    taxonMember({ id: 'NCBI:txid10090', label: 'Mouse (Mus musculus)' }),
    { ...taxonMember({ id: 'cf:homo-sapiens-target', label: 'Human target (lab-punned term)' }) },
  ];
  const saved = await saveTarget(savedMembers);
  const receipt = saved.targetSet;
  savedReceiptId = receipt.id;
  expect(receipt.members).toHaveLength(2);
  expect(await f.ctx.store.list({ kind: 'evidence-backed-set' })).toHaveLength(1);
  const record = await f.ctx.store.get(receipt.id);
  expect(record?.schemaId).toBe(EBS_SCHEMA);
  const payload = object(record!.payload);
  expect(payload).toMatchObject({
    kind: 'evidence-backed-set',
    id: receipt.id,
    ownerUserId: actor,
    domainProfile: 'taxon',
    cohort: expect.any(String),
    prevalence: { meaning: expect.any(String) },
  });
  expect(payload.members).toHaveLength(2);
  for (const member of payload.members as Array<Record<string, unknown>>) {
    const refs = member.evidenceRefs as Array<Record<string, string>>;
    expect(refs.length).toBeGreaterThanOrEqual(2);
    const kinds = refs.map((r) => r.kind);
    expect(kinds).toContain('claim');
    expect(kinds).toContain('evidence');
    for (const ref of refs) {
      expect(ref.recordId).toBeTruthy();
      expect(ref.revisionId).toBeTruthy();
      // Every pinned ref must still resolve against the record store.
      expect(await f.ctx.store.get(ref.recordId)).toBeTruthy();
    }
  }
  // The first member cites the exact saved claim/evidence pins of the finding.
  const firstRefs = (payload.members as Array<Record<string, unknown>>)[0]!.evidenceRefs as Array<
    Record<string, string>
  >;
  expect(firstRefs).toContainEqual(
    expect.objectContaining({ recordId: finding.claim.id, revisionId: finding.claim.revisionRef.id }),
  );
  expect(firstRefs).toContainEqual(
    expect.objectContaining({ recordId: finding.evidence.id, revisionId: finding.evidence.revisionRef.id }),
  );
  // Source pins: paper source + publication receipt.
  const pins = payload.sourceRevisions as Array<Record<string, string>>;
  expect(pins).toContainEqual(
    expect.objectContaining({ recordId: publication.source.id, revisionId: publication.source.revisionRef.id }),
  );
  expect(pins.some((p) => p.recordId === publication.id)).toBe(true);
  // Ownership: creator-private (the fallback declares it; no kind rule exists).
  expect((await f.ctx.authorizationService.findPolicyForRecord(receipt.id))?.payload).toMatchObject({
    ownerUserId: actor,
    visibility: 'private',
    grants: [],
  });
  // Idempotent replay: the same decision returns the same receipt, no second record.
  const replay = await saveTarget(savedMembers);
  expect(replay.targetSet.id).toBe(receipt.id);
  expect(await f.ctx.store.list({ kind: 'evidence-backed-set' })).toHaveLength(1);

  // 7. Stale review pin: a FRESH target-set ticket that is then invalidated
  // by a further draft edit must be refused with 409 (its operationId
  // differs from the committed save above, so this is not a replay).
  await edit({
    operation: 'edit-paper-claim',
    candidateId: c.id,
    expectedVersion: (await controller.dispatch(conversationId, 'workingAnalysis')).draft.version,
    statement: 'Clofibrate increased MUFA share in liver PS/PI (reviewed again).',
  });
  const staleTicket = (
    await controller.dispatch(conversationId, 'workingAnalysis')
  ).targetSetTicket!;
  expect(staleTicket.review.reviewHash).not.toBe(targetTicket.review.reviewHash);
  await edit({
    operation: 'edit-paper-claim',
    candidateId: c.id,
    expectedVersion: (await controller.dispatch(conversationId, 'workingAnalysis')).draft.version,
    statement: 'Clofibrate increased MUFA share in liver PS/PI (reviewed a third time).',
  });
  await expect(
    withUserDecision(actor, staleTicket.review, () =>
      controller.dispatch(conversationId, 'save', {
        taskId: task.taskId,
        actionId,
        operation: 'save-target-set',
        review: staleTicket.review,
        publicationId: publication.id,
        members: savedMembers,
        cohort: 'Mouse liver phospholipid fractions under comparable treatment conditions',
        prevalence: { meaning: 'proportion of the cohort in which the member was observed' },
        domainProfile: 'taxon',
        title: 'Stale target set',
      }),
    ),
  ).rejects.toThrow(/changed/);
  // The stale save wrote nothing.
  expect(await f.ctx.store.list({ kind: 'evidence-backed-set' })).toHaveLength(1);
}, 240000);

// ─────────────────────────────────────────────────────────────────────────────
// M2 actor isolation. Runs AFTER the happy-path test above and consumes its
// committed state: the saved creator-private set, the bound publication and
// the reviewed draft.
// ─────────────────────────────────────────────────────────────────────────────

it('actor isolation: a second actor cannot save onto, read, or borrow another actor’s reviewed pins', async () => {
  await create(f.ctx, 'user', {
    kind: 'user',
    recordId: other,
    username: 'other-contract',
    displayName: 'Other contract test',
    email: 'other@example.test',
    status: 'active',
  });
  const root = join(f.root, 'threads');
  const foreignController = new InteractionController(f.ctx, root, other);
  const saveBody = {
    taskId,
    actionId,
    operation: 'save-target-set',
    review: targetTicket.review,
    publicationId: publication.id,
    members: savedMembers,
    cohort: 'Intruder cohort',
    prevalence: { meaning: 'proportion of the cohort in which the member was observed' },
    domainProfile: 'taxon',
    title: 'Intruder target set',
  };

  // 1. A foreign user decision on the first actor’s draft is refused: the
  // native save binds the decision actor, and the decision does not match.
  await expect(
    withUserDecision(other, targetTicket.review, () =>
      controller.dispatch(conversationId, 'save', saveBody),
    ),
  ).rejects.toThrow(/Use Save target set/i);

  // 2. A second actor’s own conversation runtime cannot even reach the first
  // actor’s task state (per-actor task root): refused, nothing written.
  await expect(
    withUserDecision(other, targetTicket.review, () =>
      foreignController.dispatch(conversationId, 'save', saveBody),
    ),
  ).rejects.toThrow(/not found|unavailable/i);
  expect(await f.ctx.store.list({ kind: 'evidence-backed-set' })).toHaveLength(1);

  // 3. The saved set is creator-private: the second actor cannot read it
  // (the same authorizationService.canAccess the native save owner enforces
  // on every member pin), while the creator still can.
  const savedRecord = await f.ctx.store.get(savedReceiptId);
  expect(savedRecord).toBeTruthy();
  expect(await f.ctx.authorizationService.canAccess(actor, 'read', savedRecord!)).toBe(true);
  expect(await f.ctx.authorizationService.canAccess(other, 'read', savedRecord!)).toBe(false);

  // 4. A member pin whose claim is unavailable to the actor is refused. The
  // claim record exists (it is a dependent of the publication and the store
  // refuses to delete it), so the unavailability is simulated through the
  // SAME authorization authority the native save owner consults: for this
  // one record id every actor is denied read.
  const restrictedAuthorization = new Proxy(f.ctx.authorizationService, {
    get(target, prop, receiver) {
      if (prop === 'canAccess')
        return async (userId: unknown, action: unknown, record: { recordId: string }) =>
          record.recordId === finding.claim.id
            ? false
            : target.canAccess(userId as never, action as never, record as never);
      return Reflect.get(target, prop, receiver);
    },
  });
  // 4a. End-to-end: the native save refuses while a member's claim is
  // unavailable to the actor — the publication's authorization gate (the
  // recheck resolvePin guards) throws before anything is written. The
  // attempt is a FRESH decision (new ticket + new cohort ⇒ a new
  // operationId, not the idempotent replay).
  const freshView = (await controller.dispatch(conversationId, 'workingAnalysis')) as Awaited<
    ReturnType<PaperClaimDrafts['view']>
  >;
  const freshTicket = freshView.targetSetTicket!;
  await expect(
    withUserDecision(actor, freshTicket.review, () =>
      saveTargetSet(
        { ...(f.ctx as AppContext), authorizationService: restrictedAuthorization as never },
        actor,
        {
          ...saveBody,
          review: freshTicket.review,
          cohort: 'Cohort whose claim pin is unavailable to this actor',
          title: 'Target set with an unavailable pin',
        },
      ),
    ),
  ).rejects.toThrow(/unavailable/i);
  // The refused save wrote nothing.
  expect(await f.ctx.store.list({ kind: 'evidence-backed-set' })).toHaveLength(1);

  // 4b. resolvePin's OWN authorization branch: for a foreign actor denied
  // the claim's record, resolving the member's claim pin is refused with
  // 409 — the pin never resolves for an actor who cannot read the record.
  const denied = await resolvePin(
    { store: f.ctx.store, authorizationService: restrictedAuthorization as never },
    other,
    finding.claim,
    'claim',
  ).catch((e: Error & { status?: number }) => e);
  expect(denied).toBeInstanceOf(Error);
  expect((denied as Error & { status?: number }).status).toBe(409);
  expect((denied as Error).message).toMatch(/claim is unavailable/i);
}, 120000);