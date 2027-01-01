import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withReadActor} from '../security/SourceReadService.js';
/**
 * GraphQueryService tests — verifies the service builds the graph index from
 * real record payloads (regression: event-graph `labwares` must be passed into
 * the projector so projected nodes carry labwareType).
 */
import { describe, it, expect,afterEach } from 'vitest';
import { createGraphQueryService, type GraphQueryContext } from './service.js';

async function makeCtx(records: Array<{ recordId: string; payload: Record<string, unknown>; kind?: string }>):Promise<GraphQueryContext> {
  const store = {
    list: async () => [],
    unusedFixtureList:async()=>records.map((r) => ({
        recordId: r.recordId,
        schemaId: 'https://computable-lab.com/schema/computable-lab/event-graph.schema.yaml',
        payload: r.payload,
        meta: { kind: r.kind ?? (r.payload.kind as string) },
      })),
    get: async (id: string) => records.find((r) => r.recordId === id) ?? null,
    exists: async (id: string) => records.some((r) => r.recordId === id),
  };
  const jsonLdIndex = {
    getRefs: (_ids: string[]) => new Map<string, Array<{ recordId: string; kind?: string }>>(),
  };
  const dir=await mkdtemp(join(tmpdir(),'graph-service-'));dirs.push(dir);
  return { store:store as never, jsonLdIndex,graphIndexPath:join(dir,'graph.sqlite'),indexManager:{query:async()=>records.map(r=>({recordId:r.recordId,schemaId:'x',kind:r.kind??String(r.payload.kind),status:'filed' as const,path:r.recordId,hash:JSON.stringify(r.payload)}))} };
}

const dirs:string[]=[];const services:Awaited<ReturnType<typeof createGraphQueryService>>[]=[];
afterEach(async()=>{for(const svc of services.splice(0))await svc.close();for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true});});
describe('createGraphQueryService', () => {
  it('carries event-graph labwares into projected nodes (regression)', async () => {
    const ctx = await makeCtx([
      {
        recordId: 'EVG-ros',
        kind: 'event-graph',
        payload: {
          kind: 'event-graph',
          id: 'EVG-ros',
          labwares: [{ labwareId: 'p1', labwareType: 'plate_96', name: 'Plate' }],
          events: [
            { eventId: 'e1', event_type: 'add_material', details: { labwareId: 'p1', wells: ['A1'], material_ref: 'MAT-x' } },
          ],
        },
      },
    ]);
    const svc = await createGraphQueryService(ctx);
    services.push(svc);await svc.rebuild();
    const res = await withReadActor({userId:'USR-TEST'},()=>svc.engine.execute({ op: 'find', type: 'well' }));
    expect(res.summary.count).toBe(1);
    const well = res.objects[0]!;
    expect(well.properties?.labwareType).toBe('plate_96');
    expect(well.properties?.labwareId).toBe('p1');
  });

  it('omits labwareType when the event-graph has no labwares (no throw)', async () => {
    const ctx = await makeCtx([
      {
        recordId: 'EVG-old',
        kind: 'event-graph',
        payload: {
          kind: 'event-graph',
          id: 'EVG-old',
          events: [
            { eventId: 'e1', event_type: 'add_material', details: { labwareId: 'p1', wells: ['A1'], material_ref: 'MAT-x' } },
          ],
        },
      },
    ]);
    const svc = await createGraphQueryService(ctx);
    services.push(svc);await svc.rebuild();
    const res = await withReadActor({userId:'USR-TEST'},()=>svc.engine.execute({ op: 'find', type: 'well' }));
    expect(res.summary.count).toBe(1);
    expect(res.objects[0]?.properties?.labwareType).toBeUndefined();
  });
});