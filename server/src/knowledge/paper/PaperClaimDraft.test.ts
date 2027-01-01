import { paperKnowledgeAcceptance } from '../../../test/fixtures/paper/verifySavedKnowledge.js';
import { expect, it, vi } from 'vitest';
import { readFile, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { create, recordHarness } from '../../contracts/recordHarness.js';
import { discoverComponents } from '../../agent-runtime/ComponentCatalogue.js';
import { InteractionController } from '../../agent-runtime/InteractionController.js';
import { AgentTaskRuntime } from '../../agent-runtime/AgentTaskRuntime.js';
import { ChatTaskService } from '../../agent-runtime/ChatTaskService.js';
import type { AgentResult, EditorContext } from '../../ai/types.js';
import { StorageService } from '../../storage/StorageService.js';
import { ArtifactBlobStore, createArtifactBlobStoreRecorder } from '../../ingestion/ArtifactBlobStore.js';
import { PaperSourceWorkbench } from './PaperSourceWorkbench.js';
import { PaperClaimDrafts, locateQuote, type PaperEdit } from './PaperClaimDraft.js';
import { proposalSchema } from './PaperClaimExtraction.js';
import type { RankedCandidate } from '../../resolve/types.js';
import type { AgentTaskState } from '../../agent-runtime/types.js';

import { IndexManager } from '../../index/IndexManager.js';
import { SourceVersions } from '../../retrieval/SourceVersions.js';
import { loadPassagePolicy } from '../../retrieval/policy.js';
import { SourceReadService, withReadActor } from '../../security/SourceReadService.js';
import { PaperEvidenceReader } from './PaperEvidence.js';
import { ActionProvenanceService } from '../../provenance/ActionProvenanceService.js';
import { withUserDecision } from '../../provenance/ActionContext.js';
import type { PublicationTicket } from './claimTypes.js';
import type { PublicationReceipt } from './PaperPublication.js';
import { object, RecordRevisionService } from '../../revisions/RecordRevisionService.js';
const actor = 'USR-CONTRACT',
  original = 'clofibrate increases the proportion of fatty acids that are MUFA';
it('admits the private draft component and keeps chat, UI, source evidence and review on one version', () => exerciseDraft(false),240000);
it.runIf(process.env.PI_LIVE_DRAFT==='1')('lets live Qwen edit a synthetic unpublished finding with a test confirmation',()=>exerciseDraft(true),310000);

async function exerciseDraft(liveModel:boolean) {
  const f = await recordHarness();
  try {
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
      (liveModel?undefined:process.env.WHEELOCK_PDF) ?? new URL('../../../test/fixtures/paper/example.pdf', import.meta.url),
    );
    const actual = !liveModel && !!process.env.WHEELOCK_PDF,
      tablePage = actual ? 5 : 1,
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
      figure: {
        label: 'Figure 2 Liver MUFA',
        page: figPage,
        x: 0.256,
        y: 0.692,
        width: 0.261,
        height: 0.069,
      },
    });
    const table = extractedText.find((p) => p.pageNumber === tablePage)!.text.split('\n');
    const row = table.findIndex((line) => line.includes('PS/PI') && line.includes('+3.1'));
    expect(row).toBeGreaterThanOrEqual(0);
    const numeric = (quote: string, purpose: string) => ({
      label: purpose,
      page: tablePage,
      quote,
      purpose,
      firstLine: row + 1,
      startColumn: table[row]!.indexOf(quote),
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
            {
              role: 'lipid_fraction',
              term: 'combined fraction',
              surface: 'PS/PI',
              members: [
                { surface: 'PS', term: 'phosphatidylserine' },
                { surface: 'PI', term: 'phosphatidylinositol' },
              ],
            },
          ],
          comparison: 'Treated versus control, within the same combined liver PS/PI row.',
          evidence: [
            numeric('+3.1', 'component-fold'),
            numeric('+1.3', 'total-fold'),
            { selectionId: figure.selections[0]!.id },
            { page: 1, quote: 'absent from these pages', label: 'Unverified' },
          ],
        }),
      ],
    }));
    f.ctx.paperClaimDrafts = new PaperClaimDrafts(
      f.ctx,
      papers,
      () => ({
        resolve: async () => [
          {
            curie: 'CHEBI:25413',
            namespace: 'CHEBI',
            label: 'monounsaturated fatty acid',
            tier: 3,
          } as RankedCandidate,
        ],
      }),
      extraction,
    );
    const root = join(f.root, 'threads'),
      controller = new InteractionController(f.ctx, root, actor),
      runtime = new AgentTaskRuntime(f.ctx, root, actor);
    const binding = { endpoint: 'literature' as const, scope: 'paper-intake', threadId: 'thread-paper' };
    const project = await create(f.ctx, 'study', {
      kind: 'study',
      recordId: 'STU-PAPER',
      title: 'Lipid studies',
      shortSlug: 'lipid-studies',
    });
    await f.ctx.authorizationService.ensureOwnerPolicy(project, actor);
    const start = (await controller.start({
      adapterId: 'paper-intake',
      input: { binding, projectId: project.recordId, requestId: 'begin' },
    })) as { state: AgentTaskState };
    const id = start.state.conversationId,
      task = start.state.tasks.at(-1)!,
      actionId = task.currentActionId!;
    const owner = { conversationId: id, taskId: task.taskId, actionId };
    const description = await controller.piDraft({ ...owner, mode: 'describe', operation: 'edit-paper-claim' });
    expect(description).toMatchObject({
      component: 'paper-intake',
      schema: expect.any(Object),
      operations: expect.arrayContaining([
        expect.objectContaining({ operation: 'edit-paper-claim', available: true }),
      ]),
    });
    await expect(
      new InteractionController(f.ctx, root, 'USR-OTHER').piDraft({ ...owner, mode: 'describe' }),
    ).rejects.toThrow();
    await expect(
      controller.piDraft({ ...owner, mode: 'apply', basis: description.basis, operation: 'save' }),
    ).rejects.toThrow(/outside draft/);
    let i = 0;
    const write = async (intent: PaperEdit, requestId = 'edit-' + ++i) =>
      controller.dispatch(id, 'performOperation', {
        taskId: task.taskId,
        actionId,
        expectedRevision: (await runtime.get(id)).revision,
        requestId,
        intent,
      }) as Promise<{ working: Awaited<ReturnType<PaperClaimDrafts['view']>> }>;
    const load = async () =>
      controller.dispatch(id, 'workingAnalysis') as Promise<Awaited<ReturnType<PaperClaimDrafts['view']>>>;
    const select: PaperEdit = {
      operation: 'select-paper-source',
      expectedVersion: 0,
      reviewId: selected.id,
      revision,
      extract: true,
      original,
    };
    let { working: s } = await write(select, 'select');
    await expect(controller.piDraft({...owner,mode:'apply',basis:description.basis,operation:'edit-paper-claim'})).rejects.toThrow(/changed/);
    expect((await write(select, 'select')).working.draft.version).toBe(1);
    expect(extraction).toHaveBeenCalledTimes(1);
    const c = s.draft.candidates[0]!,
      num = c.bindings[0]!,
      den = c.bindings[1]!;
    expect(c.derivation?.value).toBeCloseTo(3.1 / 1.3);
    expect(c.evidenceIds).toHaveLength(3);
    expect(c.gaps).toEqual(['Review missing or ambiguous evidence: Unverified']);
    await expect(
      write({
        operation: 'edit-paper-claim',
        candidateId: c.id,
        bindingId: num.id,
        term: num.term,
        curie: 'CHEBI:fake',
        expectedVersion: 1,
      }),
    ).rejects.toThrow('resolver');
    const pinned = {
      recordId: selected.id,
      version: s.draft.source!.pin!.revisionRef.id,
      evidence: c.evidenceIds[0]!,
    };
    await expect(
      controller.piDraft({ ...owner, mode: 'describe', document: { ...pinned, version: 'different' } }),
    ).rejects.toThrow(/edition/);
    if (liveModel) {
      // The worker only sees a synthetic fixture on loopback. No real session or lab writes.
      const calls: string[] = [],
        failures: string[] = [];
      const api = (await import('fastify')).default();
      const key = crypto.randomUUID();
      f.ctx.localIdentityService = {
        resolveRequestUser: async (req: any) => ({ userId: req.headers['x-cl-session'] === key ? actor : null }),
      } as any;
      const { registerMaterialTaskRoutes } = await import('../../api/routes/material-tasks.js');
      await api.register(async (sub) => registerMaterialTaskRoutes(sub, f.ctx, root, () => undefined), {
        prefix: '/api',
      });
      api.get('/api/surfaces', async () => ({ surfaces: [] }));
      const url = await api.listen({ host: '127.0.0.1', port: 0 });
      vi.stubEnv('PORT', new URL(url).port);
      const { launch } = await import(new URL('../../../../pi-lab/web/routes.mjs', import.meta.url).href);
      const worker = launch(key);
      let confirmed = false;
      try {
        await new Promise<void>((resolve, reject) => {
          worker.on('message', (e: any) => {
            if (e.type === 'tool') calls.push(e.name);
            if (e.type === 'result' && e.error) failures.push(e.output?.slice(0, 200));

            if (e.type === 'dialog') {
              confirmed =
                e.dialog.title === 'Edit unpublished draft?' &&
                e.dialog.body.includes('edit-paper-claim') &&
                !confirmed;
              worker.send({ type: 'decide', id: e.dialog.id, index: confirmed ? 1 : 0 });
            }
            if (e.type === 'done') resolve();
          });
          worker.on('exit', () => reject(Error('worker exited')));
          worker.send({
            type: 'ask',
            draft: { ...owner, document: pinned },
            text: 'Read the evidence attached to my selected finding. Revise the wording in my open draft to “The authors reported an increase in MUFA share in liver PS/PI with clofibrate.” Keep the citations. Explain what remains uncertain. Leave it unpublished.',
          });
        });
        expect(confirmed, JSON.stringify({ calls, failures })).toBe(true);
        const updated = await load();
        expect(updated.draft.version).toBe(2);
        expect(updated.draft.candidates[0]?.statement).toContain('authors reported');
        expect(updated.draft.candidates[0]?.evidenceIds).toEqual(c.evidenceIds);
        expect(updated.publications).toHaveLength(0);
      } finally {
        worker.kill();
        await api.close();
        vi.unstubAllEnvs();
      }
      return;
    }
    const current = await controller.piDraft({ ...owner, mode: 'describe', document: pinned });
    expect(
      await controller.piDraft({
        ...owner,
        mode: 'inspect',
        document: pinned,
        basis: current.basis,
        operation: 'inspect_paper_claim',
        input: { evidenceId: pinned.evidence },
      }),
    ).toMatchObject({ data: { selectedPassage: { id: pinned.evidence } } });
    const { basis } = await controller.piDraft({ ...owner, mode: 'describe' });
    expect(
      await controller.piDraft({
        ...owner,
        mode: 'inspect',
        basis,
        operation: 'inspect_paper_claim',
        input: { candidateId: c.id },
      }),
    ).toMatchObject({ data: { draftVersion: 1 } });
    await expect(
      controller.piDraft({
        ...owner,
        mode: 'validate',
        basis,
        operation: 'edit-paper-claim',
        input: { statement: 'incomplete' },
      }),
    ).rejects.toThrow(/candidateId/);
    expect(
      await controller.piDraft({
        ...owner,
        mode: 'validate',
        basis,
        operation: 'edit-paper-claim',
        input: { candidateId: c.id, statement: 'new wording' },
      }),
    ).toMatchObject({ requiresConfirmation: true, intent: { expectedVersion: 1 } });
    expect(
      await controller.piDraft({
        ...owner,
        mode: 'apply',
        basis,
        operation: 'edit-paper-claim',
        input: { candidateId: c.id, bindingId: num.id, term: num.term, curie: 'CHEBI:25413', expectedVersion: 1 },
      }),
    ).toMatchObject({ published: false });
    const chat = new ChatTaskService(f.ctx, root);
    const context: EditorContext = {
      labwares: [],
      availableVerbs: [],
      eventSummary: 'Paper',
      journeyThread: { ...binding, messageId: 'denominator-edit', originRoute: '/literature/paper-intake' },
      agentTaskTurn: {
        conversationId: id,
        taskId: task.taskId,
        actionId,
        expectedRevision: (await runtime.get(id)).revision,
        purpose: 'continue',
      },
    };
    const result = await chat.run(
      actor,
      'Change the denominator to all measured fatty acids.',
      'literature',
      context,
      async (_forward, instruction, ctx, read) => {
        expect(instruction).toContain('binding');
        expect(ctx?.agentDiscussionTool?.intent).toBe('native_proposal');
        const inspected = (await read!('inspect_paper_claim', { candidateId: c.id })) as {
          evidence: unknown[];
        };
        expect(inspected.evidence).toHaveLength(3);
        return {
          success: true,
          notes: [],
          nativeProposal: {
            operation: 'edit-paper-claim',
            candidateId: c.id,
            bindingId: den.id,
            term: 'all measured fatty acids',
            expectedVersion: 2,
          },
        } as AgentResult;
      },
      () => {},
    );
    expect(result.success, JSON.stringify(result)).toBe(true);
    s = await load();
    expect(s.draft.candidates[0]!.bindings[1]?.term).toBe('all measured fatty acids');
    await expect(
      write({ operation: 'edit-paper-claim', candidateId: c.id, statement: 'stale', expectedVersion: 1 }),
    ).rejects.toThrow('changed');
    await write({
      operation: 'edit-paper-claim',
      candidateId: c.id,
      statement: 'MUFA share in liver PS/PI increased with clofibrate.',
      expectedVersion: 3,
    });
    s = (
      await write({
        operation: 'draft-paper-generalization',
        candidateId: c.id,
        statement: 'Clofibrate can increase MUFA share.',
        range: 'Liver phospholipid fractions under comparable treatment conditions',
        expectedVersion: 4,
      })
    ).working;
    const broad = s.draft.candidates[0]!.broader!;
    s = (await write({ operation: 'prepare-paper-selection', expectedVersion: 5, items: [c.id, broad.id] }))
      .working;
    expect(s.draft).toMatchObject({
      original,
      prepared: { version: 6, items: [c.id, broad.id] },
      source: { pin: { revisionRef: { id: revision } } },
    });
    expect(s.draft.candidates[0]).toMatchObject({
      id: c.id,
      sourceStatement: c.sourceStatement,
      bindings: [
        { id: num.id, reference: { id: 'CHEBI:25413' } },
        { id: den.id, term: 'all measured fatty acids' },
        { id: c.bindings[2]!.id, members: c.bindings[2]!.members },
      ],
      evidenceIds: c.evidenceIds,
    });
    const restored = new InteractionController(f.ctx, root, actor);
    expect(await restored.dispatch(id, 'workingAnalysis')).toEqual(s);
    await expect(
      new InteractionController(f.ctx, root, 'USR-OTHER').dispatch(id, 'workingAnalysis'),
    ).rejects.toThrow();
    const save = (t: PublicationTicket, conv = id, taskOwner = task.taskId, actionOwner = actionId) =>
      withUserDecision(actor, t.review, () =>
        controller.dispatch(conv, 'save', {
          taskId: taskOwner,
          actionId: actionOwner,
          operation: 'save-paper-selection',
          ...t,
        }),
      ) as Promise<{ publication: PublicationReceipt; working: typeof s }>;
    const provenance = new ActionProvenanceService(f.ctx, root);
    f.ctx.actionProvenance = provenance;
    async function publicationEvents() {
      const ids = await provenance.journal.pending(actor, 100);
      const events = [];
      for (const id of ids) {
        const state = await provenance.journal.read<{ events: Array<{ action: string }> }>(
          actor,
          'actions',
          id,
          'action',
        );
        events.push(
          ...(state?.events ?? [])
            .map((e) => e.action)
            .filter((phase) => ['provenance_scientific_saved', 'provenance_user_confirmed'].includes(phase)),
        );
      }
      return events.sort();
    }
    const stale = s.ticket!;
    await expect(save(stale)).rejects.toThrow(/comparison groups/);
    await write({
      operation: 'add-paper-claim',
      expectedVersion: 6,
      statement: 'Leave this finding private in draft.',
    });
    const comparisonReview = {
      experimentalUnit: 'Mouse',
      intervention: 'Clofibrate',
      comparator: 'Vehicle',
      coverage: 'All measured fatty acids',
      pool: 'Liver PS/PI',
      basis: 'molar-group-mean-abundance',
    } as const;
    await write({
      operation: 'edit-paper-claim',
      candidateId: c.id,
      expectedVersion: 7,
      comparisonReview,
      proposition: { subject: 'clofibrate', predicate: 'CL:increases_relative_to_comparator' },
    });
    await expect(save(stale)).rejects.toThrow(/changed/);
    const prepared = (
      await write({
        operation: 'prepare-paper-selection',
        expectedVersion: 8,
        items: [c.id, broad.id],
        linkProject: true,
      })
    ).working.ticket!;
    const authorize = f.ctx.authorizationService.canAccess.bind(f.ctx.authorizationService);
    const revokedProject = vi
      .spyOn(f.ctx.authorizationService, 'canAccess')
      .mockImplementation((user, mode, record, acl) =>
        record.recordId === project.recordId && mode === 'write'
          ? Promise.resolve(false)
          : authorize(user, mode, record, acl),
      );
    try {
      await expect(save(prepared)).rejects.toThrow();
    } finally {
      revokedProject.mockRestore();
    }
    await expect(
      controller.dispatch(id, 'save', {
        taskId: task.taskId,
        actionId,
        operation: 'save-paper-selection',
        ...prepared,
      }),
    ).rejects.toThrow(/Use Save selected claims/);
    const originalGet = papers.get.bind(papers);
    const changedQuote = vi.spyOn(papers, 'get').mockImplementation(async (...args) => {
      const review = await originalGet(...args);
      return {
        ...review,
        selections: review.selections.map((selection) =>
          selection.id === c.evidenceIds[0] ? { ...selection, quote: 'Changed since review' } : selection,
        ),
      };
    });
    try {
      await expect(save(prepared)).rejects.toThrow('Source unavailable');
    } finally {
      changedQuote.mockRestore();
    }
    const before = await f.ctx.repoAdapter.captureSnapshot!(),
      originalCreate = f.ctx.store.create.bind(f.ctx.store);
    const injection = vi
      .spyOn(f.ctx.store, 'create')
      .mockImplementation((request) =>
        object(request.envelope.payload).kind === 'relationship'
          ? Promise.reject(new Error('injected relationship failure'))
          : originalCreate(request),
      );
    try {
      await expect(save(prepared)).rejects.toThrow(/injected relationship failure/);
    } finally {
      injection.mockRestore();
    }
    expect(await f.ctx.repoAdapter.captureSnapshot!()).toEqual(before);
    expect(await f.ctx.store.list({ kind: 'paper-publication' })).toHaveLength(0);
    expect(await publicationEvents()).toEqual([]);
    const { publication, working } = await save(prepared),
      finding = publication.findings[0]!;
    const committed = await f.ctx.repoAdapter.captureSnapshot!();
    expect((await save(prepared)).publication).toEqual(publication);
    expect(await f.ctx.repoAdapter.captureSnapshot!()).toEqual(committed);
    expect(await publicationEvents()).toEqual(['provenance_scientific_saved', 'provenance_user_confirmed']);
    expect(publication.projectId).toBe(project.recordId);
    expect(
      (await f.ctx.store.list({ kind: 'relationship' })).filter(
        (r) => object(r.payload).sourceId === project.recordId,
      ),
    ).toHaveLength(2);
    for (const id of [
      publication.id,
      finding.claim.id,
      finding.evidence.id,
      finding.claim.revisionRef.id,
      publication.source.id,
      working.draft.id,
    ]) {
      expect((await f.ctx.authorizationService.findPolicyForRecord(id))?.payload).toMatchObject({
        ownerUserId: actor,
        visibility: 'private',
        grants: [],
      });
    }
    const revokeEvidence = vi
      .spyOn(f.ctx.authorizationService, 'canAccess')
      .mockImplementation((user, mode, record, acl) =>
        record.recordId === finding.evidence.id ? Promise.resolve(false) : authorize(user, mode, record, acl),
      );
    try {
      await expect(save(prepared)).rejects.toThrow();
      expect((await load()).publications).toEqual([]);
    } finally {
      revokeEvidence.mockRestore();
    }
    expect(publication.items).toEqual([c.id, broad.id]);
    expect(working.draft.candidates).toHaveLength(2);
    const revisions = new RecordRevisionService(f.ctx.store);
    for (const pin of [...publication.records, publication.receipt])
      expect((await revisions.read(pin.revisionRef, pin.id)).payload.contentHash).toBe(pin.contentHash);
    const savedClaim = object((await f.ctx.store.get(finding.claim.id))?.payload),
      quantity = object((await f.ctx.store.get(object(savedClaim.object).id))?.payload);
    expect(object(quantity.bindings)[num.id]).toMatchObject({
      role: 'numerator',
      value: { id: 'CHEBI:25413' },
    });
    expect(object(quantity.bindings)[den.id]).toMatchObject({
      value: { unresolvedLabel: 'all measured fatty acids' },
    });
    expect(object(quantity.annotations).bindings).toMatchObject([
      { id: num.id },
      { id: den.id },
      { id: c.bindings[2]!.id, members: c.bindings[2]!.members },
    ]);
    expect((await f.ctx.store.get(finding.broaderRelation!.id))?.payload).toMatchObject({
      sourceId: finding.assertion.id,
      targetId: finding.broaderClaim!.id,
      verb: 'supports_generalization',
    });
    expect((await f.ctx.store.get(finding.observation!.id))?.payload).toMatchObject({
      origin: 'derived',
      value: 3.1 / 1.3,
      uncertainty: 'unknown',
      significance: 'unknown',
    });
    expect((await f.ctx.store.get(finding.evidence.id))?.payload).toMatchObject({
      sources: expect.arrayContaining([
        expect.objectContaining({
          paperAnchors: expect.arrayContaining([
            expect.objectContaining({
              figure: {
                label: 'Figure 2 Liver MUFA',
                page: figPage,
                x: 0.256,
                y: 0.692,
                width: 0.261,
                height: 0.069,
              },
            }),
          ]),
        }),
      ]),
    });
    const metadata = new IndexManager(f.ctx.repoAdapter, { cachePath: join(f.root, 'replay.sqlite') });
    try {
      await metadata.rebuild(await mkdtemp(join(f.root, 'empty-')));
      const reader = new PaperEvidenceReader(
        new SourceReadService(f.ctx.store, metadata),
        new SourceVersions(f.ctx.repoAdapter, loadPassagePolicy(f.ctx.validator), f.ctx.validator),
      );
      expect(
        await withReadActor({ userId: actor }, () => reader.replayShareFold(finding.observation!)),
      ).toBeCloseTo(2.38461538, 7);
      await expect(
        withReadActor({ userId: 'USR-OTHER' }, () => reader.replayShareFold(finding.observation!)),
      ).rejects.toThrow('Source unavailable');
    } finally {
      metadata.close();
    }
    const splashThread = { endpoint: 'event-editor' as const, threadId: 'paper-ingestion-from-splash', scope: 'RUN-prior-tab' };
    const splash = await chat.run(actor, 'Take me to paper ingestion!\n', 'analysis', {
      labwares: [], availableVerbs: [], eventSummary: '',
      journeyThread: { ...splashThread, messageId: 'navigate-only', originRoute: '/splash' },
    }, async emit => {
      emit?.({type: 'agent_action', action: {action: 'open-surface', surface: 'paper-intake'}});
      return {success: true, notes: []} as AgentResult;
    }, () => {});
    expect(splash.success, JSON.stringify(splash)).toBe(true);
    const openedFromSplash = await chat.attach(actor, splashThread);
    expect(openedFromSplash?.projection.route.split('?')[0]).toBe('/literature/paper-intake');
    expect(splash.notes?.join(' ')).toContain('Enter a DOI or upload the PDF');

    const coldBinding = { ...binding, threadId: 'paper-from-new-chat' };
    const prompt =
      'Download the PDF at https://example.org/paper.pdf and summarize its claims. My claim is "' +
      original +
      '"';
    const cold = await chat.run(
      actor,
      prompt,
      'literature',
      {
        labwares: [],
        availableVerbs: [],
        eventSummary: 'Literature',
        journeyThread: { ...coldBinding, messageId: 'paper-first-turn', originRoute: '/literature' },
      },
      async (emit) => {
        emit?.({ type: 'agent_action', action: { action: 'open-surface', surface: 'paper-intake' } });
        return { success: true, events: [], notes: [] } as AgentResult;
      },
      () => {},
    );
    expect(cold.success, JSON.stringify(cold)).toBe(true);
    expect(cold.notes).toContain(c.sourceStatement);
    const opened = await runtime.attach({ binding: coldBinding });
    const coldDraft = (await controller.dispatch(opened.conversationId, 'workingAnalysis')) as typeof s;
    expect(coldDraft.draft).toMatchObject({
      original,
      source: { pin: { revisionRef: { id: expect.any(String) } } },
    });
    expect(coldDraft.draft.id).not.toBe(s.draft.id);
    const otherTask = opened.tasks.find((t) => t.taskId === opened.activeTaskId)!,
      candidate = coldDraft.draft.candidates[0]!;
    const secondEdit = async (intent: PaperEdit) =>
      controller.dispatch(opened.conversationId, 'performOperation', {
        taskId: otherTask.taskId,
        actionId: otherTask.currentActionId,
        expectedRevision: (await runtime.get(opened.conversationId)).revision,
        requestId: 'second-' + ++i,
        intent,
      }) as Promise<{ working: typeof s }>;
    const secondBroad = (
      await secondEdit({
        operation: 'draft-paper-generalization',
        candidateId: candidate.id,
        expectedVersion: 1,
        statement: broad.statement,
        range: broad.range,
      })
    ).working.draft.candidates[0]!.broader!;
    await secondEdit({
      operation: 'edit-paper-claim',
      candidateId: candidate.id,
      expectedVersion: 2,
      comparisonReview,
    });
    const second = (
      await secondEdit({
        operation: 'prepare-paper-selection',
        expectedVersion: 3,
        items: [candidate.id, secondBroad.id],
      })
    ).working;
    const secondReceipt = (
      await save(second.ticket!, opened.conversationId, otherTask.taskId, otherTask.currentActionId!)
    ).publication;
    expect(secondReceipt.findings[0]!.broaderClaim).toEqual(finding.broaderClaim);
    expect(secondReceipt.findings[0]!.assertion.id).not.toBe(finding.assertion.id);
    expect(secondReceipt.findings[0]!.evidence.id).not.toBe(finding.evidence.id);
    const remaining = working.draft.candidates.find(
      (candidate) => !publication.items.includes(candidate.id),
    )!;
    await write({
      operation: 'edit-paper-claim',
      expectedVersion: working.draft.version,
      candidateId: remaining.id,
      statement: 'The figure reports the composition of the measured lipid pool.',
      evidenceIds: [c.evidenceIds[0]!],
    });
    const qualitative = (
      await write({
        operation: 'prepare-paper-selection',
        expectedVersion: working.draft.version + 1,
        items: [remaining.id],
      })
    ).working;
    // Exercise the canonical audit path under the same isolated qualification policy as the GC native Save.
    const policy = structuredClone(provenance.policy);
    const qualified = {
      ...policy,
      admission: {
        ...policy.admission,
        mode: 'qualified',
        captureEnabled: true,
        gates: Object.fromEntries(
          Object.keys(object(policy.admission).gates as object).map((key) => [key, 'verified']),
        ),
        evidenceRefs: [
          {
            kind: 'record',
            type: 'qualification',
            id: 'QUAL-PAPER',
            revisionRef: { kind: 'record', type: 'record-revision', id: 'REV-PAPER-TEST' },
            contentHash: 'a'.repeat(64),
          },
        ],
      },
    };
    f.ctx.actionProvenance = new ActionProvenanceService(f.ctx, root, qualified);
    const textPublication = (await save(qualitative.ticket!)).publication;
    expect((await f.ctx.store.list({ kind: 'audit-event' })).map((r) => object(r.payload).action)).toContain(
      'provenance_user_confirmed',
    );
    const observation = textPublication.records.find((pin) => pin.type === 'paper-observation')!;
    expect((await f.ctx.store.get(observation.id))?.payload).toMatchObject({
      origin: 'reported',
      qualitative: { statement: qualitative.draft.candidates.at(-1)!.statement },
    });
    expect((await save(prepared)).publication).toEqual(publication);
    await paperKnowledgeAcceptance(f.ctx,f.root,new ArtifactBlobStore(storage,'ingestion-artifacts',createArtifactBlobStoreRecorder(f.ctx.store)),publication,bytes,secondReceipt);
  } finally {
    await f.close();
  }
}
