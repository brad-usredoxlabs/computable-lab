import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { BASE, create, recordHarness } from '../contracts/recordHarness.js';
import { object, token } from '../revisions/RecordRevisionService.js';
import { createRecordHandlers } from './handlers/RecordHandlers.js';

it('saves one canonical placement after its own deck lock and still rejects other origins', async () => {
  const h = await recordHarness();
  const app = Fastify();
  const handlers = createRecordHandlers(h.ctx.store);
  app.post('/api/records', handlers.createRecord);
  app.put('/api/records/:id', handlers.updateRecord);
  try {
    const run = await create(h.ctx, 'run', {
      kind: 'run', recordId: 'RUN-plate-alias', title: 'Plate alias regression', status: 'planned',
    });
    const definition = await create(h.ctx, 'labware-definition', {
      kind: 'labware-definition', id: 'LW-plate-alias', display_name: 'Generic 96-Well Plate',
      topology: { addressing: 'grid', rows: 8, columns: 12 },
      unanchored_reason: 'Definition used by this isolated regression fixture.',
    });
    const placements = [];
    for (const index of [0, 1]) {
      const requestId = `alias-attempt-${index}`;
      const instance = await create(h.ctx, 'labware-instance', {
        kind: 'labware-instance', recordId: `LAB-INST-ALIAS-${index}`, labwareId: definition.recordId,
      });
      placements.push({
        labwareId: `lbw-placed-${requestId}`, labwareType: 'plate_96',
        sourceRecordId: definition.recordId, instanceRecordId: instance.recordId,
        placementRequestId: requestId,
        placementOriginRevisions: [{
          record_id: run.recordId, revision: token(run), placementSnapshot: run.payload,
        }],
        definitionBinding: { definitionId: definition.recordId, definitionRevision: token(definition) },
      });
    }

    // Apply writes the run's deck lock before the graph. The second alias used
    // to get a different request id, making this same Apply appear stale.
    const lockedRun = {
      ...object(run.payload), methodPlatform: 'manual',
      methodDeckLock: {
        locked: true, platformId: 'manual', variantId: 'manual_single_plate', source: 'first-edit',
        placementRequestId: 'alias-attempt-0', lockedAt: '2026-11-21T21:20:42.008Z',
      },
    };
    const lock = await app.inject({ method: 'PUT', url: `/api/records/${run.recordId}`, payload: {
      expectedSha: token(run), payload: lockedRun,
    } });
    expect(lock.statusCode, lock.body).toBe(200);
    const save = (id: string, labwares = placements) => app.inject({
      method: 'POST', url: '/api/records',
      payload: { schemaId: `${BASE}event-graph.schema.yaml`, payload: {
        kind: 'event-graph', id, events: [], labwares, runId: run.recordId,
      } },
    });

    const duplicate = await save('EVG-duplicate-aliases');
    expect(duplicate.statusCode, duplicate.body).toBe(409);
    expect(duplicate.json().error).toBe('STALE_PLACEMENT_ORIGIN');
    expect(await h.ctx.store.get('EVG-duplicate-aliases')).toBeNull();

    const canonical = [placements[0]!];
    const saved = await save('EVG-canonical-placement', canonical);
    expect(saved.statusCode, saved.body).toBe(201);
    const graph = await h.ctx.store.get('EVG-canonical-placement');
    expect(object(graph?.payload).labwares).toMatchObject(canonical);

    const current = (await h.ctx.store.get(run.recordId))!;
    const edit = await app.inject({ method: 'PUT', url: `/api/records/${run.recordId}`, payload: {
      expectedSha: token(current), payload: { ...object(current.payload), title: 'Concurrent user edit' },
    } });
    expect(edit.statusCode, edit.body).toBe(200);
    const stale = await save('EVG-actually-stale', canonical);
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().error).toBe('STALE_PLACEMENT_ORIGIN');
    expect(await h.ctx.store.get('EVG-actually-stale')).toBeNull();
  } finally {
    await app.close();
    await h.close();
  }
}, 30_000);
