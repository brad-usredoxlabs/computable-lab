/** The golden continuous six-stage protocol lifecycle, un-mocked end to end.
 *
 *  1. Ingest   — a REAL fixture PDF through the REAL pdftotext seam
 *                (importProtocolPdf), promoted through the SAME CandidatePromoter
 *                the source workbench uses into an immutable PRT-* record.
 *  2. Localize — a lab-local LPR-* with a reviewed material substitution; the
 *                global PRT-* stays byte-identical and the LPR pins its revision.
 *  3. Bind     — reviewed pinned event-graph subGraphRefs on the two executable
 *                steps (via the native local-method edit op), inspected through
 *                readRunProtocolInspection with explicit negative cases.
 *  4. Publish  — the single-gesture protocol-publication review into ProtocolLibrary.
 *  5. Fresh run— Run 2 instantiates the published method with overridden parameter
 *                values and its own deck materials; Run 1/PRT/LPR/library unchanged.
 *  6. Execute  — run-execution actuals for every step plus one measured deviation;
 *                re-read restores exact actuals, operator, timestamps and evidence.
 *
 * Zero mocks: every handoff crosses the real store, validators, lint engine,
 * revision service and staging/review adapters. Read-only guarantees are proven
 * by whole-store content-hash comparison, never by spied behavior.
 */
import { readFileSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { BASE, recordHarness, create } from '../contracts/recordHarness.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import { contentHash, object, RecordRevisionService, revisionRef } from '../revisions/RecordRevisionService.js';
import { promoteCandidate } from '../extract/CandidatePromoter.js';
import { importProtocolPdf } from './ProtocolImportService.js';
import { readRunProtocolInspection } from './ProtocolInspection.js';
import { listPublishedMethods, readPublishedMethod } from './ProtocolLibrary.js';
import { readRunExecution } from '../execution/RunExecution.js';

const actor = 'USR-CONTRACT';
const RUN1 = 'RUN-LC-1', RUN2 = 'RUN-LC-2', RUN_NEG = 'RUN-LC-NEG';
const PRT_ID = 'PRT-GOLDEN-LIFECYCLE';
const roots: Array<Awaited<ReturnType<typeof recordHarness>>> = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(h => h.close())); });
const tuple = (d: { draftId: string; revision: number; reviewHash: string }) => ({ draftId: d.draftId, revision: d.revision, reviewHash: d.reviewHash });
const plate = (id: string) => ({ labwareId: id, labwareType: 'plate_96', name: id, addressing: { type: 'grid', rows: 8, columns: 12, rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], columnLabels: Array.from({ length: 12 }, (_, i) => String(i + 1)) }, geometry: { maxVolume_uL: 300, minVolume_uL: 10, wellShape: 'round' } });

/** Whole-store fingerprint: every record's id and content hash. Any unintended
 * write by a read-only stage shows up as a changed inventory. */
async function inventory(ctx: Awaited<ReturnType<typeof recordHarness>>['ctx']) {
    const rows = await ctx.store.list({ limit: 5000 });
    return Object.fromEntries(rows.map(r => [r.recordId, contentHash(r.payload)]));
}

it('runs one continuous un-mocked six-stage protocol lifecycle from PDF ingest to execution actuals', async () => {
    const h = await recordHarness(); roots.push(h);
    const ctx = h.ctx, native = new FormDraftService(ctx, actor), revisions = new RecordRevisionService(ctx.store);
    const save = async (schema: string, payload: Record<string, unknown>) => { const r = await create(ctx, schema, payload); await ctx.authorizationService.ensureOwnerPolicy(r, actor); return r };

    // ---------------------------------------------------------------- stage 1
    // Ingest the REAL fixture PDF through the REAL pdftotext extraction seam.
    const pdf = readFileSync(new URL('./fixtures/golden-lifecycle-protocol.pdf', import.meta.url));
    const imported = await importProtocolPdf({ fileName: 'golden-lifecycle-protocol.pdf', mediaType: 'application/pdf', sizeBytes: pdf.byteLength, contentBase64: pdf.toString('base64') });
    expect(imported.success).toBe(true);
    expect(imported.extraction.method).toBe('pdf_text');
    expect(imported.state).toBe('ready');
    expect(imported.document.title).toBe('Golden Lifecycle Protocol');
    expect(imported.document.steps).toHaveLength(4);
    expect(imported.document.steps.map(s => s.instruction)).toEqual([
        'Add 100 uL of test compound to wells A1 and A2.',
        'Incubate the plate for 10 minutes at 37 C.',
        'Record lot numbers and operator initials on the worksheet.',
        'File the completed worksheet in the study binder.',
    ]);
    expect(imported.document.materials).toContain('Vendor test compound');

    // Promote the imported document through the SAME promoter the workbench
    // save uses, then persist through the real store gates and capture the
    // immutable revision. The two executable steps stay unrealized until stage 3.
    const draft = {
        kind: 'protocol', recordId: PRT_ID, title: imported.document.title, createdBy: actor,
        description: imported.document.objective,
        roles: {
            labwareRoles: [{ roleId: 'sample-plate', description: 'Assay sample plate' }],
            materialRoles: [{ roleId: 'test-compound', description: 'Vendor test compound' }],
        },
        parameters: [
            { name: 'transfer_volume', type: 'number', default: 100, unit: 'uL', required: true, constraints: { minimum: 1, maximum: 500 } },
            { name: 'incubation_minutes', type: 'string', default: '10', unit: 'min', required: true },
        ],
        steps: imported.document.steps.map((step, index) => ({
            stepId: ['add-compound', 'incubate-plate', 'record-lot', 'file-worksheet'][index]!,
            ordinal: index + 1,
            kind: ['add_material', 'incubate', 'other', 'other'][index]!,
            label: step.title,
            description: step.instruction,
            realizationMode: index < 2 ? 'executable' : 'documentation-only',
            intent: { semanticVerb: { canonical: 'prepare' }, ...(index === 0 ? { materialNeeds: [{ need: 'test-compound' }] } : {}) },
        })),
    };
    const validator = { validate(d: unknown, schema: string) { const result = ctx.validator.validate(d, schema); return result.valid ? { ok: true as const } : { ok: false as const, errors: (result.errors ?? []).map(error => `${error.path}: ${error.message}`) }; } };
    const promoted = promoteCandidate({
        candidate: { target_kind: 'protocol', draft, confidence: 1, ambiguity_spans: [] },
        draftRecordId: 'XDR-GOLDEN-LIFECYCLE', candidatePath: 'candidates[0]',
        sourceArtifactRef: { kind: 'file', id: 'VDR-GOLDEN-LIFECYCLE' },
        targetRecordId: PRT_ID, promotionRecordId: 'XPR-GOLDEN-LIFECYCLE',
        targetSchemaIdByKind: new Map([['protocol', BASE + 'protocol.schema.yaml']]), validator,
        now: () => new Date('2026-11-20T00:00:00Z'),
    });
    expect(promoted.ok, JSON.stringify(promoted)).toBe(true);
    const savedPrt = await save('protocol', object(promoted.record));
    expect(savedPrt.recordId).toBe(PRT_ID);
    expect(object(savedPrt.payload).state).toBe('draft');
    const prtPin = revisionRef((await revisions.capture(savedPrt, actor, 'derivation')).recordId);
    const prtHash = contentHash(savedPrt.payload);
    // The imported procedure text survives into the immutable PRT steps.
    expect((object(savedPrt.payload).steps as Array<Record<string, unknown>>).map(s => s.description)).toEqual(imported.document.steps.map(s => s.instruction));

    // Run 1 deck: the physical labware the step graphs reference. The run
    // exists before localization because the local-method review pins its
    // origin run as provenance.
    await save('event-graph', { kind: 'event-graph', id: 'EVG-LC-DECK1', runId: RUN1, events: [], labwares: [plate('plate-1')] });
    await save('run', { kind: 'run', recordId: RUN1, title: 'Golden lifecycle Run 1', status: 'planned', createdBy: actor, methodEventGraphId: 'EVG-LC-DECK1' });
    const deck1Hash = contentHash((await ctx.store.get('EVG-LC-DECK1'))!.payload);

    // ---------------------------------------------------------------- stage 2
    // Localize for this lab: a reviewed material substitution produces an LPR-*
    // that pins the PRT revision while the global PRT stays byte-identical.
    await save('material', { kind: 'material', id: 'MAT-VENDOR-COMPOUND', name: 'Vendor test compound', domain: 'reagent' });
    await save('material', { kind: 'material', id: 'MAT-LAB-COMPOUND', name: 'In-house test compound', domain: 'reagent' });
    const substitution = { role: 'test-compound', material_ref: { kind: 'record', type: 'material', id: 'MAT-LAB-COMPOUND' }, rationale: 'This lab uses its in-house compound', compatibility: { status: 'scientist-reviewed', assumptions: ['Equivalent activity reviewed by the scientist'] } };
    const local = await native.compile({ adapter: 'local-method', intent: { operation: 'save-local-method', runId: RUN1, sourceId: PRT_ID, edits: [], review: { rationale: 'Localize the vendor recipe with the in-house compound', substitutions: [substitution] } } });
    expect(local.canAccept, JSON.stringify(local.diagnostics)).toBe(true);
    const localized = await native.accept(tuple(local));
    const lprId = String(localized.localProtocolId);
    expect(lprId.startsWith('LPR-')).toBe(true);
    const lpr = object((await ctx.store.get(lprId))!.payload);
    expect(object(lpr.inherits_from)).toEqual({ kind: 'record', type: 'protocol', id: PRT_ID, revisionRef: prtPin });
    expect((lpr.overrides as Record<string, unknown>).substitutions).toMatchObject([{ role: 'test-compound', material_ref: { id: 'MAT-LAB-COMPOUND' } }]);
    expect(contentHash((await ctx.store.get(PRT_ID))!.payload)).toBe(prtHash); // global source untouched

    // ---------------------------------------------------------------- stage 3
    // Bind reviewed, pinned event graphs to the two executable steps through the
    // native local-method edit op; documentation-only steps stay graph-free.
    const addGraph = await save('event-graph', { kind: 'event-graph', id: 'EVG-LC-ADD', events: [{ eventId: 'effect', event_type: 'add_material', details: { labwareId: 'plate-1', wells: ['A1', 'A2'], volume: { value: 100, unit: 'uL' }, material_ref: { kind: 'record', type: 'material', id: 'MAT-VENDOR-COMPOUND' } } }], labwares: [] });
    const incGraph = await save('event-graph', { kind: 'event-graph', id: 'EVG-LC-INC', events: [{ eventId: 'incubate-effect', event_type: 'incubate', details: { labwareId: 'plate-1', duration: '10' } }], labwares: [] });
    const addPin = revisionRef((await revisions.capture(addGraph, actor, 'derivation')).recordId);
    const incPin = revisionRef((await revisions.capture(incGraph, actor, 'derivation')).recordId);
    const bind = async (stepId: string, subGraphRef: Record<string, unknown>) => {
        const source = object((await ctx.store.get(PRT_ID))!.payload);
        const step = (source.steps as Array<Record<string, unknown>>).find(s => s.stepId === stepId)!;
        return { op: 'step_replace', stepId, replacement: { ...step, subGraphRef } };
    };
    const bound = await native.compile({ adapter: 'local-method', intent: { operation: 'save-local-method', runId: RUN1, sourceId: PRT_ID, edits: [await bind('add-compound', { kind: 'record', type: 'event-graph', id: addGraph.recordId, revisionRef: addPin }), await bind('incubate-plate', { kind: 'record', type: 'event-graph', id: incGraph.recordId, revisionRef: incPin })], review: { rationale: 'Bind the reviewed step realizations', substitutions: [substitution] } } });
    expect(bound.canAccept, JSON.stringify(bound.diagnostics)).toBe(true);
    const boundSaved = await native.accept(tuple(bound));
    const boundLprId = String(boundSaved.localProtocolId);
    expect(contentHash((await ctx.store.get(PRT_ID))!.payload)).toBe(prtHash); // binding never rewrites the source

    // Attach the bound local method to Run 1 through the real workstate handoff.
    const attach1 = await native.compile({ adapter: 'workstate', intent: { operation: 'compose-workstate', tabs: [{ surface: 'run-plan', target: { recordId: RUN1 }, protocol: { savedReviewId: bound.draftId, attach: true } }] } });
    expect(attach1.canAccept, JSON.stringify(attach1.diagnostics)).toBe(true);
    await native.accept(tuple(attach1));

    // Positive inspection: exact pins, compiled events, documentation-only steps.
    const inspection = await readRunProtocolInspection(ctx, actor, RUN1, boundLprId);
    expect(inspection.steps.map(s => s.status)).toEqual(['reviewed', 'reviewed', 'documentation-only', 'documentation-only']);
    expect(inspection.steps[0]!.graph!.revisionRef).toEqual(addPin);
    expect(inspection.steps[0]!.graph!.sourceEventIds).toEqual(['effect']);
    expect(inspection.steps[0]!.graph!.events[0]).toMatchObject({ event_type: 'add_material', details: { labwareId: 'plate-1', volume: { value: 100, unit: 'uL' } } });
    expect(inspection.steps[1]!.graph!.revisionRef).toEqual(incPin);
    expect(inspection.steps[2]!.graph).toBeUndefined();
    expect(inspection.steps[3]!.graph).toBeUndefined();
    // Inspection is strictly read-only: the whole store inventory is unchanged.
    const beforeInspectionWrites = await inventory(ctx);
    await readRunProtocolInspection(ctx, actor, RUN1, boundLprId);
    expect(await inventory(ctx)).toEqual(beforeInspectionWrites);

    // Negative inspection cases are explicit, never silent empties.
    const emptyGraph = await save('event-graph', { kind: 'event-graph', id: 'EVG-LC-EMPTY', events: [], labwares: [] });
    const emptyPin = revisionRef((await revisions.capture(emptyGraph, actor, 'derivation')).recordId);
    const negRef = async (id: string, step: Record<string, unknown>) => {
        const protocol = await save('protocol', { kind: 'protocol', recordId: id, title: id, createdBy: actor, steps: [{ stepId: 'step-1', ordinal: 1, kind: 'other', label: 'Negative case', description: 'Explicit negative inspection case', realizationMode: 'executable', intent: { semanticVerb: { canonical: 'prepare' } }, ...step }] });
        return { kind: 'record', type: 'protocol', id, revisionRef: revisionRef((await revisions.capture(protocol, actor, 'derivation')).recordId) };
    };
    const unpinnedRef = await negRef('PRT-LC-NEG-UNPINNED', { subGraphRef: { kind: 'record', type: 'event-graph', id: addGraph.recordId } });
    const emptyRef = await negRef('PRT-LC-NEG-EMPTY', { subGraphRef: { kind: 'record', type: 'event-graph', id: emptyGraph.recordId, revisionRef: emptyPin } });
    const missingRef = await negRef('PRT-LC-NEG-MISSING', {});
    await save('run', { kind: 'run', recordId: RUN_NEG, title: 'Golden lifecycle negative cases', status: 'planned', createdBy: actor, localProtocolRefs: [unpinnedRef, emptyRef, missingRef] });
    const negUnpinned = await readRunProtocolInspection(ctx, actor, RUN_NEG, 'PRT-LC-NEG-UNPINNED');
    expect(negUnpinned.steps[0]!.status).toBe('blocked');
    expect(negUnpinned.steps[0]!.diagnostics.join(' ')).toMatch(/pin/i);
    const negEmpty = await readRunProtocolInspection(ctx, actor, RUN_NEG, 'PRT-LC-NEG-EMPTY');
    expect(negEmpty.steps[0]!.status).toBe('blocked');
    expect(negEmpty.steps[0]!.diagnostics.join(' ')).toMatch(/empty/i);
    const negMissing = await readRunProtocolInspection(ctx, actor, RUN_NEG, 'PRT-LC-NEG-MISSING');
    expect(negMissing.steps[0]!.status).toBe('needs-realization');
    expect(negMissing.steps[0]!.graph).toBeUndefined();

    // ---------------------------------------------------------------- stage 4
    // Single-gesture publication of the bound local method + step graphs.
    expect(await listPublishedMethods(ctx, actor)).toEqual([]);
    const publish = await native.compile({ adapter: 'protocol-publication', intent: { operation: 'publish-method', runId: RUN1, sourceId: boundLprId, sourceRevisionRef: boundSaved.localProtocolRevisionRef, title: 'Golden lifecycle reusable method', rationale: 'Publish the reviewed localized method with its pinned step graphs', roleAssignments: [{ category: 'labware', sourceId: 'plate-1', roleId: 'sample-plate' }], parameterBindings: [{ stepId: 'add-compound', eventId: 'effect', path: '/details/volume/value', parameter: 'transfer_volume' }, { stepId: 'incubate-plate', eventId: 'incubate-effect', path: '/details/duration', parameter: 'incubation_minutes' }] } });
    expect(publish.canAccept, JSON.stringify(publish.diagnostics)).toBe(true);
    const published = await native.accept(tuple(publish));
    const methodId = String(published.localProtocolId);
    expect(methodId.startsWith('LPR-')).toBe(true);
    expect(methodId).not.toBe(boundLprId);
    const methods = await listPublishedMethods(ctx, actor);
    expect(methods).toHaveLength(1);
    expect(methods[0]!.methodId).toBe(methodId);
    const view = await readPublishedMethod(ctx, actor, methodId, published.localProtocolRevisionRef as any);
    expect(view.publication.dependencies.length).toBeGreaterThanOrEqual(6);
    expect(view.publication.steps.map(s => s.mode)).toEqual(['executable', 'executable', 'documentation-only', 'documentation-only']);
    // The reusable recipe carries role templates and pinned dependencies — no
    // physical run resources, run IDs or actual facts leak into it.
    const graphText = JSON.stringify(view.graphs);
    expect(graphText).toContain('{{labware.sample-plate}}');
    expect(graphText).not.toContain('plate-1');
    expect(graphText).not.toContain(RUN1);
    expect(graphText).not.toContain('EVG-LC-DECK1');
    expect(JSON.stringify(view.protocol)).not.toContain('"executedEventGraphId"');
    // Localizing and publishing never rewrote the global source or Run 1's plan.
    expect(contentHash((await ctx.store.get(PRT_ID))!.payload)).toBe(prtHash);
    expect(deck1Hash).toBe(contentHash((await ctx.store.get('EVG-LC-DECK1'))!.payload));

    // ---------------------------------------------------------------- stage 5
    // A brand-new Run 2 instantiates the published method with OVERRIDDEN
    // parameter values and its own deck resources and materials.
    await save('event-graph', { kind: 'event-graph', id: 'EVG-LC-DECK2', runId: RUN2, events: [], labwares: [plate('run2-plate')] });
    await save('run', { kind: 'run', recordId: RUN2, title: 'Golden lifecycle Run 2', status: 'planned', createdBy: actor, methodEventGraphId: 'EVG-LC-DECK2' });
    const attach2 = await native.compile({ adapter: 'workstate', intent: { operation: 'compose-workstate', tabs: [{ surface: 'run-plan', target: { recordId: RUN2 }, protocol: { recordId: methodId, attach: true } }] } });
    expect(attach2.canAccept, JSON.stringify(attach2.diagnostics)).toBe(true);
    await native.accept(tuple(attach2));
    const attachedRun2 = object((await ctx.store.get(RUN2))!.payload);
    const immutableBefore = { prt: prtHash, lpr: contentHash((await ctx.store.get(boundLprId))!.payload), deck1: contentHash((await ctx.store.get('EVG-LC-DECK1'))!.payload), run1: contentHash((await ctx.store.get(RUN1))!.payload), published: contentHash((await ctx.store.get(methodId))!.payload) };
    const instantiate = await native.compile({ adapter: 'protocol-instantiation', intent: { operation: 'instantiate-method', runId: RUN2, methodId, methodRevisionRef: published.localProtocolRevisionRef, bindings: { labware: [{ roleId: 'sample-plate', labwareId: 'run2-plate' }], materials: [{ roleId: 'test-compound', materialRef: { kind: 'record', type: 'material', id: 'MAT-LAB-COMPOUND' } }] }, parameters: { transfer_volume: 150, incubation_minutes: '15' } } });
    expect(instantiate.canAccept, JSON.stringify(instantiate.diagnostics)).toBe(true);
    const instantiated = await native.accept(tuple(instantiate));
    expect(instantiated).toMatchObject({ protocolMethodSaved: true, runId: RUN2 });
    const deck2 = object((await ctx.store.get('EVG-LC-DECK2'))!.payload);
    expect(deck2.events).toHaveLength(2);
    expect(deck2.events[0]).toMatchObject({ event_type: 'add_material', details: { labwareId: 'run2-plate', volume: { value: 150, unit: 'uL' } } });
    expect(deck2.events[1]).toMatchObject({ event_type: 'incubate', details: { labwareId: 'run2-plate', duration: '15' } });
    expect(deck2.methodInstances).toHaveLength(1);
    expect(object(deck2.methodInstances![0]).method).toMatchObject({ id: methodId });
    // The defaults were NOT used: Run 2 carries the overridden values.
    const run2Inspection = await readRunProtocolInspection(ctx, actor, RUN2, methodId);
    expect(run2Inspection.attributedPlanEventIds).toEqual(deck2.events.map(e => e.eventId));
    expect(run2Inspection.steps[0]!.graph!.events[0]).toMatchObject({ details: { volume: { value: 150 } } });
    // Run 1, the PRT, the localized LPR, the published method and Run 1's deck
    // are all byte-identical after instantiating Run 2.
    expect(prtHash).toBe(contentHash((await ctx.store.get(PRT_ID))!.payload));
    expect(immutableBefore.lpr).toBe(contentHash((await ctx.store.get(boundLprId))!.payload));
    expect(immutableBefore.deck1).toBe(contentHash((await ctx.store.get('EVG-LC-DECK1'))!.payload));
    expect(immutableBefore.run1).toBe(contentHash((await ctx.store.get(RUN1))!.payload));
    expect(immutableBefore.published).toBe(contentHash((await ctx.store.get(methodId))!.payload));
    expect(object((await ctx.store.get(RUN1))!.payload).methodEventGraphId).toBe('EVG-LC-DECK1');

    // ---------------------------------------------------------------- stage 6
    // Execute Run 2: actual outcomes for every step plus one measured deviation.
    const command = (operation: string, fields: Record<string, unknown> = {}) => native.compile({ adapter: 'run-execution', intent: { operation, runId: RUN2, commandId: crypto.randomUUID(), observedAt: '2026-11-20T13:00:00Z', ...fields } });
    expect((await readRunExecution(ctx, actor, RUN2)).milestones.executed.verified).toBe(false);
    const start = await command('start-execution');
    expect(start.canAccept, JSON.stringify(start.diagnostics)).toBe(true);
    const begun = await native.accept(tuple(start));
    const attemptId = String(begun.attemptId);
    // Measured deviation: the bench delivered 132 uL instead of the planned 150.
    const deviation = await command('record-outcome', { attemptId, eventId: deck2.events[0]!.eventId, state: 'completed', actualDetails: { ...(deck2.events[0] as any).details, volume: { value: 132, unit: 'uL' } }, severity: 'significant', reason: 'Pipette delivered 132 uL instead of the planned 150 uL' });
    expect(deviation.canAccept, JSON.stringify(deviation.diagnostics)).toBe(true);
    await native.accept(tuple(deviation));
    const incubation = await command('record-outcome', { attemptId, eventId: deck2.events[1]!.eventId, state: 'completed' });
    expect(incubation.canAccept, JSON.stringify(incubation.diagnostics)).toBe(true);
    await native.accept(tuple(incubation));
    const finish = await command('complete-execution', { attemptId, observedAt: '2026-11-20T13:30:00Z' });
    expect(finish.canAccept, JSON.stringify(finish.diagnostics)).toBe(true);
    await native.accept(tuple(finish));

    // Re-read restores exact actuals, operator, timestamps and deviation evidence.
    const executed = await readRunExecution(ctx, actor, RUN2);
    expect(executed.milestones.executed.verified).toBe(true);
    expect(executed.milestones.analyzed.verified).toBe(false);
    expect(executed.attempts).toHaveLength(1);
    const attempt = executed.attempts[0]!;
    expect(attempt.operator).toBe(actor);
    expect(attempt.state).toBe('completed');
    expect(attempt.outcomes).toHaveLength(2);
    expect(attempt.actual.events).toHaveLength(2);
    expect(attempt.actual.events.map(e => e.plannedEventId)).toEqual([deck2.events[0]!.eventId, deck2.events[1]!.eventId]);
    expect((attempt.actual.events[0] as any).details.volume.value).toBe(132);
    expect((attempt.actual.events[0] as any).at).toBe('2026-11-20T13:00:00Z');
    const deviations = (await ctx.store.list({ kind: 'execution-deviation', limit: 100 })).filter(r => object(r.payload).executionRunRef && object(object(r.payload).executionRunRef).id === attemptId);
    expect(deviations).toHaveLength(1);
    expect(object(deviations[0]!.payload).severity).toBe('significant');
    expect(object(deviations[0]!.payload).rationale).toMatch(/132 uL/);
    // A second read is byte-identical: durable evidence, not transient state.
    expect(await readRunExecution(ctx, actor, RUN2)).toEqual(executed);
    // Execution touched only Run 2's own records: library, PRT, LPRs and Run 1
    // are untouched.
    expect(prtHash).toBe(contentHash((await ctx.store.get(PRT_ID))!.payload));
    expect(immutableBefore.lpr).toBe(contentHash((await ctx.store.get(boundLprId))!.payload));
    expect(immutableBefore.published).toBe(contentHash((await ctx.store.get(methodId))!.payload));
    expect(immutableBefore.run1).toBe(contentHash((await ctx.store.get(RUN1))!.payload));
    expect(await listPublishedMethods(ctx, actor)).toHaveLength(1);
}, 120000);