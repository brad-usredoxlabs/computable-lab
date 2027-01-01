import { readFileSync } from 'node:fs';
import { parse, stringify } from 'yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordHarness, create, revision } from './recordHarness.js';
import { FormDraftService, type CompiledDraft } from '../drafts/FormDraftService.js';
import { CreationJourneyCheckpoint } from '../ai-threads/CreationJourneyCheckpoint.js';
import { PendingIntentStore } from '../ai-threads/PendingIntentStore.js';
import { deriveContextCacheKey } from '../ai/systemPrompt.js';
import { clearHeldShorthandIntent, holdShorthandIntent, peekHeldShorthandIntent, parseShorthandForChat, foldAnswersIntoShorthand, compileShorthandDeterministically, composeLabwareHintLookupWithDeck, shorthandResultFromCompile, factRequestId } from '../ai/shorthandChat.js';
import type { AgentResult, EditorContext, MaterialJourneyReturn, AgentClarificationAnswer } from '../ai/types.js';
import type { AppContext } from '../server.js';
import { object } from '../revisions/RecordRevisionService.js';
interface Fixture {
    id: string;
    kind: 'labware' | 'material' | 'preparation';
    composition?: Array<Record<string,unknown>>;
    returnProductId?: string;
    answerLabel?: string;
    records?: Array<{
        schema: string;
        payload: Record<string, unknown>;
    }>;
    intent?: Record<string, unknown>;
}
type ReturnBinding = MaterialJourneyReturn | NonNullable<EditorContext['journeyReturn']>;
const fixtures = (parse(readFileSync(new URL('../../../test-prompts/contracts/journey-cases.yaml', import.meta.url), 'utf8')) as {
    cases: Fixture[];
}).cases;
const actor = 'USR-CONTRACT', roots: Array<Awaited<ReturnType<typeof recordHarness>>> = [], keys: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); keys.splice(0).forEach(clearHeldShorthandIntent); await Promise.all(roots.splice(0).map(h => h.close())); });
async function setup(fixture: Fixture) {
    const h = await recordHarness();
    roots.push(h);
    const { ctx, root } = h;
    await create(ctx, 'protocol', { kind: 'protocol', recordId: 'PRT-CONTRACT', title: 'Contract preparation', parameters: [{ name: 'source_density', type: 'number', unit: 'cells/uL' }], steps: [{ stepId: 'count', label: 'Count cells', ordinal: 1, kind: 'other', intent: { semanticVerb: { canonical: 'count' } } }], createdBy: actor });
    await create(ctx, 'event-graph', { kind: 'event-graph', id: 'EVG-CONTRACT', name: 'Existing method', events: [{ eventId: 'prior', event_type: 'incubate', details: { labwareId: 'plate1', duration: 'PT2M', temperature: 28 } }], labwares: [] });
    await create(ctx, 'run', { kind: 'run', recordId: 'RUN-CONTRACT', title: 'Original run', status: 'planned', methodEventGraphId: 'EVG-CONTRACT', localProtocolRefs: [{ kind: 'record', type: 'protocol', id: 'PRT-CONTRACT' }], createdBy: actor });
    const context: EditorContext = { runId: 'RUN-CONTRACT', eventGraphId: 'EVG-CONTRACT', labwares: [{ labwareId: 'plate1', name: 'plate1', labwareType: 'plate_96' }], eventSummary: 'one earlier event', availableVerbs: [], vocabPackId: 'general', selectedWells: { labwareId: 'plate1', wells: ['A2', 'H5'] }, journeyThread: { endpoint: 'event-editor', threadId: 'thread-' + fixture.id, scope: 'RUN-CONTRACT', messageId: 'original-' + fixture.id, originRoute: '/runs/RUN-CONTRACT' } };
    const action: Record<string, unknown> = fixture.kind === 'labware' ? { action: 'create_container', labware: 'missing contract plate' } : { action: 'add_material', ...(fixture.composition?{composition:fixture.composition}:{material:'missing contract source'}), labware: 'plate1', targetWells: ['A2', 'H5'], ...(fixture.intent?.cellCulture ? { count: 12345 } : { volumeUl: 73 }) };
    const yaml = stringify({ intentId: 'original-' + fixture.id, actions: [action, { action: 'incubate', labware: 'plate1', duration: 'PT7M', temperatureC: 29, co2Percent: 4 }] });
    const doc = parseShorthandForChat(yaml), argument = fixture.kind === 'labware' ? 'labware' : fixture.composition?'composition':'material';
    const fact = { label: String(fixture.composition?.[0]?.material??action[argument]), reason: 'unknown-noun', actionLocation: { actionIndex: 0, action: fixture.kind === 'labware' ? 'create_container' as const : 'add_material' as const, argument } };
    const key = deriveContextCacheKey('run-workspace', context);
    keys.push(key);
    holdShorthandIntent(key, { yaml, doc, clarifications: [fact] });
    const prompt = `Original request for ${fixture.id}, followed by the unrelated incubation.`;
    const result: AgentResult = { success: true, events: [], notes: [], toolCalls: [], clarificationRequests: [{ id: factRequestId(fact), kind: fixture.kind === 'labware' ? 'labware' : 'material', prompt: 'Create source', origin: 'harness', menuProvider: fixture.kind === 'labware' ? '/l' : '/m', options: [], absence: { mention: fact.label, reason: 'Missing' } }] };
    await new CreationJourneyCheckpoint(root, ctx.store).capture(actor, prompt, 'run-workspace', context, result);
    const checkpoint = result.clarificationRequests![0]!.pendingCheckpoint!;
    expect(checkpoint).toBeDefined();
    const originalRun = (await ctx.store.get('RUN-CONTRACT'))!, originalGraph = (await ctx.store.get('EVG-CONTRACT'))!;
    let draft: CompiledDraft | undefined;
    async function makeCreatedRecords(interrupt = false) {
        if (!fixture.intent) {
            for (const record of fixture.records ?? [])
                await create(ctx, record.schema, record.payload);
            return;
        }
        const service = new FormDraftService(ctx, actor);
        draft = await service.compile({ adapter: 'formulation-preparation', intent: fixture.intent });
        expect(draft.canAccept, JSON.stringify(draft.diagnostics)).toBe(true);
        const accept = { draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash };
        for (const write of draft.writes)
            expect(await ctx.store.get(write.recordId)).toBeNull();
        if (interrupt) {
            const original = ctx.store.create.bind(ctx.store);
            let failed = false;
            const spy = vi.spyOn(ctx.store, 'create').mockImplementation(async (options) => { if (options.envelope.payload.kind === 'material-instance' && !failed) {
                failed = true;
                return { success: false, error: 'contract interrupted stock write' };
            } return original(options); });
            try {
                await expect(service.accept(accept)).rejects.toThrow('interrupted stock write');
            }
            finally {
                spy.mockRestore();
            }
            expect(await ctx.store.get(String(draft.result.instanceRecordId))).toBeNull();
        }
        const accepted = await Promise.all([new FormDraftService(ctx, actor).accept(accept), new FormDraftService(ctx, actor).accept(accept)]);
        expect(accepted[0]).toEqual(accepted[1]);
    }
    async function binding(): Promise<ReturnBinding> {
        if (fixture.kind === 'labware')
            return { checkpoint, definitionId: 'LW-CONTRACT', definitionRevision: await revision(ctx, 'LW-CONTRACT'), productId: 'VPR-CONTRACT', productRevision: await revision(ctx, 'VPR-CONTRACT') };
        if (draft) {
            const ids = draft.result;
            return { checkpoint, materialId: String(ids.materialId), materialRevision: await revision(ctx, String(ids.materialId)), preparation: { specId: String(ids.materialSpecId), specRevision: await revision(ctx, String(ids.materialSpecId)), recipeId: String(ids.recipeId), recipeRevision: await revision(ctx, String(ids.recipeId)), instanceId: String(ids.instanceRecordId), instanceRevision: await revision(ctx, String(ids.instanceRecordId)), derivationId: String(ids.derivationId), derivationRevision: await revision(ctx, String(ids.derivationId)) } };
        }
        return { checkpoint, materialId: 'MAT-CONTRACT', materialRevision: await revision(ctx, 'MAT-CONTRACT'), ...(fixture.returnProductId ? { productId: fixture.returnProductId, productRevision: await revision(ctx, fixture.returnProductId) } : {}) };
    }
    const returnedContext = (returned: ReturnBinding): EditorContext => ({ ...context, ...('definitionId' in returned ? { journeyReturn: returned } : { materialReturn: returned }) });
    return { ctx, root, key, context, doc, fact, prompt, checkpoint, originalRun, originalGraph, makeCreatedRecords, binding, returnedContext, get draft() { return draft; } };
}
async function compilePreview(ctx: AppContext, key: string, context: EditorContext, answers?: AgentClarificationAnswer[]): Promise<AgentResult> {
    const folded = foldAnswersIntoShorthand(peekHeldShorthandIntent(key)!, answers ?? []);
    expect(folded).not.toBeNull();
    const answeredSlots = [];
    for (const binding of folded!.bindings) {
        const id = binding.ref.replace(/^local:/, '');
        const record = (await ctx.store.get(id))!;
        answeredSlots.push({ label: binding.label, recordId: id, recordLabel: String(record.payload.name ?? record.payload.display_name), ...(record.payload.kind === 'material-instance' ? { formulationDeclared: true } : {}) });
    }
    const compiled = await compileShorthandDeterministically(folded!.doc, { store: ctx.store, answeredSlots, searchLabwareByHint: composeLabwareHintLookupWithDeck(context.labwares, undefined) });
    expect(compiled?.outcome, JSON.stringify(compiled)).toBe('complete');
    return shorthandResultFromCompile(compiled!, folded!.yaml, 'Contract preview', context.labwares);
}
describe.each(fixtures)('shared creation lifecycle / $id', fixture => {
    it('parks, creates, restarts and retries an identity-bound preview without writing the origin graph', async () => {
        const f = await setup(fixture);
        await f.makeCreatedRecords(fixture.kind === 'preparation');
        const binding = await f.binding();
        const id = 'definitionId' in binding ? binding.productId : binding.preparation?.instanceId ?? binding.productId ?? binding.materialId;
        const record = (await f.ctx.store.get(id))!;
        clearHeldShorthandIntent(f.key);
        const reopened = await recordHarness(f.root), service = new CreationJourneyCheckpoint(f.root, reopened.ctx.store), returned = f.returnedContext(binding);
        const restored = await service.restore(actor, f.prompt, 'run-workspace', { ...returned, selectedWells: { labwareId: 'plate1', wells: ['A1'] } });
        expect(restored.selectedWells).toEqual(f.context.selectedWells);
        expect(restored.runId).toBe(f.context.runId);
        expect(restored.eventGraphId).toBe(f.context.eventGraphId);
        expect(peekHeldShorthandIntent(f.key)!.doc.actions[1]).toEqual(f.doc.actions[1]);
        const answer = { requestId: factRequestId(f.fact), label: fixture.answerLabel??String(record.payload.name ?? record.payload.display_name), ref: { kind: 'record' as const, id, type: String(record.payload.kind) } };
        await expect(service.run(actor, f.prompt, 'run-workspace', returned, async () => { throw new Error('contract lost preview response'); }, [answer])).rejects.toThrow('lost preview response');
        const compile = vi.fn((context: EditorContext, answers?: AgentClarificationAnswer[]) => compilePreview(reopened.ctx, f.key, context, answers));
        const results = await Promise.all([service.run(actor, f.prompt, 'run-workspace', returned, compile, [answer]), service.run(actor, f.prompt, 'run-workspace', returned, compile, [answer])]);
        for (const result of results) {
            expect(result.success, JSON.stringify(result)).toBe(true);
            expect(result.events).toHaveLength(fixture.kind === 'labware' ? 2 : 3);
            expect(result.events).toEqual(expect.arrayContaining([expect.objectContaining({
                event_type: 'incubate',
                details: expect.objectContaining({labwareId: 'plate1', duration: 'PT7M', temperature: {value: 29, unit: 'C'}, co2Percent: 4}),
            })]));
            if (fixture.kind !== 'labware') {
                const additions = result.events.filter(event => event.event_type === 'add_material');
                expect(additions).toHaveLength(2);
                expect(additions.map(event => object(event.details).well)).toEqual(['A2', 'H5']);
                for (const event of additions) {
                    const d = object(event.details);
                    if(fixture.composition){
                      expect(d.composition_snapshot,JSON.stringify(d)).toBeDefined();
                      expect(object(object((d.composition_snapshot as unknown[])[0]).component_ref).id).toBe(fixture.returnProductId);
                      expect(object(object((d.composition_snapshot as unknown[])[1]).component_ref).id).toBe('MAT-CARRIER');
                    }
                    expect(object(d.volume).value).toBeCloseTo(fixture.id === 'cell-stock' ? 12345 / 437 : 73, 10);
                    if (fixture.id === 'cell-stock')
                        expect(d.count).toBe(12345);
                }
            }
        }
        const checkpoint = await new PendingIntentStore({ rootDir: f.root, userId: actor, endpoint: f.checkpoint.endpoint, threadId: f.checkpoint.threadId, scope: f.checkpoint.scope! }).load(f.checkpoint.checkpointId);
        expect(checkpoint?.status).toBe('resumed');
        expect(checkpoint?.context_deltas).toHaveLength(1);
        expect(await f.ctx.store.get('RUN-CONTRACT')).toEqual(f.originalRun);
        expect(await f.ctx.store.get('EVG-CONTRACT')).toEqual(f.originalGraph);
        if (f.draft)
            for (const write of f.draft.writes)
                expect((await f.ctx.store.list({})).filter(record => record.recordId === write.recordId)).toHaveLength(1);
    });
    it('rejects stale sources, changed origins, wrong actors, threads and instructions before compilation', async () => {
        const f = await setup(fixture);
        await f.makeCreatedRecords();
        const binding = await f.binding(), returned = f.returnedContext(binding), service = new CreationJourneyCheckpoint(f.root, f.ctx.store);
        const id = 'definitionId' in binding ? binding.productId : binding.preparation?.instanceId ?? binding.productId ?? binding.materialId;
        const record = (await f.ctx.store.get(id))!;
        const answers = [{ requestId: factRequestId(f.fact), label: String(record.payload.name ?? record.payload.display_name), ref: { kind: 'record' as const, id, type: String(record.payload.kind) } }];
        const compile = vi.fn(async () => ({ success: true, events: [], notes: [], toolCalls: [] } as AgentResult));
        await expect(service.run('USR-OTHER', f.prompt, 'run-workspace', returned, compile, answers)).rejects.toThrow();
        await expect(service.run(actor, 'different prompt', 'run-workspace', returned, compile, answers)).rejects.toThrow();
        await expect(service.run(actor, f.prompt, 'run-workspace', { ...returned, journeyThread: { ...f.context.journeyThread!, threadId: 'other' } }, compile, answers)).rejects.toThrow();
        const sources = ['RUN-CONTRACT', 'EVG-CONTRACT', ...('definitionId' in binding ? [binding.definitionId, binding.productId] : [binding.materialId, ...(binding.productId ? [binding.productId] : []), ...(binding.preparation ? [binding.preparation.specId, binding.preparation.recipeId, binding.preparation.instanceId, binding.preparation.derivationId] : [])])];
        for (const id of sources) {
            const original = (await f.ctx.store.get(id))!, payload = { ...original.payload };
            const field = 'display_name' in payload ? 'display_name' : 'title' in payload ? 'title' : 'name';
            payload[field] = String(payload[field] ?? '') + ' changed';
            const saved = await f.ctx.store.update({ envelope: { ...original, payload } });
            expect(saved.success, JSON.stringify(saved)).toBe(true);
            await expect(service.run(actor, f.prompt, 'run-workspace', returned, compile, answers)).rejects.toThrow();
            expect((await f.ctx.store.update({ envelope: original })).success).toBe(true);
        }
        expect(compile).not.toHaveBeenCalled();
        // Positive control: the same valid answer compiles once the exact saved
        // revisions are restored. The rejection checks cannot pass by always barring.
        await service.run(actor, f.prompt, 'run-workspace', returned, compile, answers);
        expect(compile).toHaveBeenCalledOnce();
    });
    it.each(['missing answer', 'wrong record', 'wrong record type', 'wrong request'] as const)('rejects %s before compilation', async (variant) => {
        const f = await setup(fixture);
        await f.makeCreatedRecords();
        const binding = await f.binding(), returned = f.returnedContext(binding);
        const id = 'definitionId' in binding ? binding.productId : binding.preparation?.instanceId ?? binding.productId ?? binding.materialId;
        const record = (await f.ctx.store.get(id))!;
        const answer = { requestId: factRequestId(f.fact), label: String(record.payload.name ?? record.payload.display_name), ref: { kind: 'record' as const, id, type: String(record.payload.kind) } };
        if (variant === 'wrong record')
            answer.ref.id = 'UNRELATED-RECORD';
        if (variant === 'wrong record type')
            answer.ref.type = 'protocol';
        if (variant === 'wrong request')
            answer.requestId = 'another-request';
        const compile = vi.fn(async () => ({ success: true, events: [], notes: [], toolCalls: [] } as AgentResult));
        await expect(new CreationJourneyCheckpoint(f.root, f.ctx.store).run(actor, f.prompt, 'run-workspace', returned, compile, variant === 'missing answer' ? [] : [answer])).rejects.toThrow('does not match the record accepted for this request');
        expect(compile).not.toHaveBeenCalled();
    });
});
describe.each(fixtures.filter(fixture => fixture.id !== 'material'))('shared return hierarchy / $id', fixture => {
    it('rejects mismatched links even when the return supplies fresh record revisions', async () => {
        const f = await setup(fixture);
        await f.makeCreatedRecords();
        const binding = await f.binding();
        const id = 'definitionId' in binding ? binding.productId : binding.preparation?.instanceId ?? binding.productId!;
        const record = (await f.ctx.store.get(id))!;
        const field = 'definitionId' in binding ? 'labware_definition_ref' : binding.preparation ? 'material_spec_ref' : 'material_ref';
        const payload = { ...record.payload, [field]: { ...object(record.payload[field]), id: 'UNRELATED-CONTRACT' } };
        const saved = await f.ctx.store.update({ envelope: { ...record, payload } });
        expect(saved.success, JSON.stringify(saved)).toBe(true);
        const returned = f.returnedContext(await f.binding());
        const compile = vi.fn(async () => ({ success: true, events: [], notes: [], toolCalls: [] } as AgentResult));
        const answers = [{ requestId: factRequestId(f.fact), label: String(record.payload.name ?? record.payload.display_name), ref: { kind: 'record' as const, id, type: String(record.payload.kind) } }];
        await expect(new CreationJourneyCheckpoint(f.root, f.ctx.store).run(actor, f.prompt, 'run-workspace', returned, compile, answers)).rejects.toThrow(/changed/);
        expect(compile).not.toHaveBeenCalled();
    });
});
