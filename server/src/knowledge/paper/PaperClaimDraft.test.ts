import { expect, it, vi } from 'vitest';
import { readFile, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { recordHarness } from '../../contracts/recordHarness.js';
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

const actor = 'USR-CONTRACT',
  original = 'clofibrate increases the proportion of fatty acids that are MUFA';
it('admits the private draft component and keeps chat, UI, source evidence and review on one version', async () => {
  const f = await recordHarness();
  try {
    const entry = (await discoverComponents(f.ctx, { componentId: 'paper-intake' })).components[0]!;
    expect(entry.availability.reasons).toEqual([]);
    const bytes = await readFile(
      process.env.WHEELOCK_PDF ?? new URL('../../../test/fixtures/paper/example.pdf', import.meta.url),
    );
    const actual = !!process.env.WHEELOCK_PDF,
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
    const start = (await controller.start({
      adapterId: 'paper-intake',
      input: { binding, requestId: 'begin' },
    })) as { state: AgentTaskState };
    const id = start.state.conversationId,
      task = start.state.tasks.at(-1)!,
      actionId = task.currentActionId!;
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
    await write({
      operation: 'edit-paper-claim',
      candidateId: c.id,
      bindingId: num.id,
      term: num.term,
      curie: 'CHEBI:25413',
      expectedVersion: 1,
    });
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
  } finally {
    await f.close();
  }
}, 120000);
