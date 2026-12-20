/** Committing a step realization to an ATTACHED lab-local method (LPR-*).
 *
 * The deck's realization surface commits through
 * POST /protocols/:id/steps/:stepId/subgraph. When the record is a
 * `local-protocol`, the binding must NOT patch the frozen universal parent
 * (its pinned revision is exactly what the run's effective view reads) — it
 * forks the local method through the native stageLocalMethodIntent path, so:
 *
 *   - the universal PRT stays byte-identical,
 *   - the prior LPR version stays byte-identical,
 *   - the response names a NEW LPR version whose effective view carries the
 *     pinned subGraphRef on the bound step (the golden-lifecycle binding
 *     mechanism, now reachable from the realization surface).
 */
import Fastify from 'fastify';
import { afterEach, expect, it } from 'vitest';
import { recordHarness, create } from '../../contracts/recordHarness.js';
import { FormDraftService } from '../../drafts/FormDraftService.js';
import { contentHash, object, RecordRevisionService } from '../../revisions/RecordRevisionService.js';
import { readProtocolMethod } from '../../protocol/RunProtocolView.js';
import { registerProtocolStepsRoutes } from './protocol-steps.js';
import type { AppContext } from '../../server.js';

const actor = 'USR-CONTRACT';
const roots: Array<Awaited<ReturnType<typeof recordHarness>>> = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(h => h.close())); });
const tuple = (d: { draftId: string; revision: number; reviewHash: string }) => ({ draftId: d.draftId, revision: d.revision, reviewHash: d.reviewHash });

it('commits a realization to an attached local method as a reviewed fork, leaving the parent and prior version byte-identical', async () => {
    const h = await recordHarness(); roots.push(h);
    const ctx = h.ctx, native = new FormDraftService(ctx, actor), revisions = new RecordRevisionService(ctx.store);
    h.ctx.localIdentityService = { resolveRequestUser: async (request: { headers: Record<string, string> }) => ({ userId: request.headers['x-user-id'] ?? null, isSystem: false }) } as unknown as AppContext['localIdentityService'];

    const save = async (schema: string, payload: Record<string, unknown>) => { const r = await create(ctx, schema, payload); await ctx.authorizationService.ensureOwnerPolicy(r, actor); return r };
    const run = await save('run', { kind: 'run', recordId: 'RUN-LR-1', title: 'Local realization run', status: 'planned', createdBy: actor });
    await save('material', { kind: 'material', id: 'MAT-LR-1', name: 'CellROX Deep Red', domain: 'reagent' });

    // The universal procedure with one executable step.
    const prt = await save('protocol', {
        kind: 'protocol', recordId: 'PRT-LR-1', title: 'CellROX QR (global)', createdBy: actor,
        roles: { labwareRoles: [{ roleId: 'sample-plate', description: 'Assay plate' }], materialRoles: [{ roleId: 'cellrox', description: 'CellROX reagent' }] },
        steps: [{ stepId: 'step-1', ordinal: 1, kind: 'add_material', label: 'Add CellROX', description: 'Add the CellROX reagent to the plate.', intent: { semanticVerb: { canonical: 'add' }, materialNeeds: [{ need: 'cellrox' }] } }],
    });
    const prtRevision = await revisions.capture(prt, actor, 'derivation');

    // Localize once (no edits) so an LPR-* with an origin run + parent pin exists.
    const localized = await native.compile({ adapter: 'local-method', intent: { operation: 'save-local-method', runId: run.recordId, sourceId: prt.recordId, edits: [], review: { rationale: 'Lab-local copy for realization binding', substitutions: [] } } });
    expect(localized.canAccept, JSON.stringify(localized.diagnostics)).toBe(true);
    const localizedSaved = await native.accept(tuple(localized));
    const lprId = String(localizedSaved.localProtocolId);

    const prtHashBefore = contentHash((await ctx.store.get(prt.recordId))!.payload);
    const lprHashBefore = contentHash((await ctx.store.get(lprId))!.payload);

    // The realization surface commits to the ATTACHED LPR.
    const app = Fastify();
    registerProtocolStepsRoutes(app, ctx);
    await app.ready();
    const res = await app.inject({
        method: 'POST',
        url: `/protocols/${lprId}/steps/step-1/subgraph`,
        headers: { 'x-user-id': actor },
        payload: {
            events: [{ eventId: 'add-cellrox', event_type: 'add_material', details: { labwareId: 'plate-lr', wells: ['A1'], volume: { value: 5, unit: 'uL' }, material_ref: { kind: 'record', type: 'material', id: 'MAT-LR-1' } } }],
            labwares: [{ labwareId: 'plate-lr', labwareType: 'plate_96', name: 'plate-lr', addressing: { type: 'grid', rows: 8, columns: 12, rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], columnLabels: Array.from({ length: 12 }, (_, i) => String(i + 1)) }, geometry: { maxVolume_uL: 300, minVolume_uL: 10, wellShape: 'round' } }],
        },
    });
    expect(res.statusCode, res.payload).toBe(200);
    const body = res.json() as { realizationId: string; subGraphRef: { id: string; revisionRef?: { id: string } }; localProtocolId?: string; localProtocolRevisionRef?: { id: string } };
    expect(body.realizationId).toBeTruthy();
    expect(object(body.subGraphRef.revisionRef).id, 'the committed realization carries a pinned revision').toBeTruthy();
    expect(body.localProtocolId, 'the binding forks a NEW local-method version').toBeTruthy();
    expect(body.localProtocolId).not.toBe(lprId);
    expect(object(body.localProtocolRevisionRef).id).toBeTruthy();

    // The forked version's EFFECTIVE view carries the pinned binding…
    const bound = await readProtocolMethod(ctx, actor, body.localProtocolId!, { kind: 'record', type: 'record-revision', id: String(object(body.localProtocolRevisionRef).id) });
    const step = (object(bound.protocol.payload).steps as Array<Record<string, unknown>>).find(s => s.stepId === 'step-1')!;
    expect(object(step.subGraphRef)).toMatchObject({ kind: 'record', type: 'event-graph', id: body.realizationId });
    expect(object(object(step.subGraphRef).revisionRef).id).toBe(object(body.subGraphRef.revisionRef).id);

    // …while the universal parent and the prior LPR version stay byte-identical.
    expect(contentHash((await ctx.store.get(prt.recordId))!.payload), 'the global PRT is byte-identical').toBe(prtHashBefore);
    expect(contentHash((await ctx.store.get(lprId))!.payload), 'the prior LPR version is byte-identical').toBe(lprHashBefore);
    await app.close();
});