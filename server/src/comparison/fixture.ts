import { RecordRevisionService } from '../revisions/RecordRevisionService.js'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { create, recordHarness } from '../contracts/recordHarness.js'
import { token, object } from '../revisions/RecordRevisionService.js'
import { SourceReadService } from '../security/SourceReadService.js'
import { knowledgeDependencyIds } from '../security/knowledgeDependencies.js'
import type { IndexEntry } from '../index/types.js'
const f = parse(readFileSync(new URL('../../test/fixtures/comparison/example.yaml', import.meta.url), 'utf8'))
export const ref = (type: string, id: string) => ({ kind: 'record', type, id })
export async function fixture() {
  const h = await recordHarness()
  const { ctx } = h
  const conditions = { ...f.conditions, definition: ref('measurement-definition', f.definition) }
  try {
    const pool = await create(ctx, 'semantic-object', {
      kind: 'semantic-object',
      id: 'OBJ-STD',
      title: 'Calibration standard',
      objectType: 'described_concept',
      bindings: {},
    })
    const rev = await new RecordRevisionService(ctx.store).capture(pool, 'USR-CONTRACT', 'research-use')
    await create(ctx, 'measurement-definition', {
      kind: 'measurement-definition',
      id: f.definition,
      title: 'Standard concentration',
      target: { kind: 'ontology', namespace: 'TEST', id: 'TEST:1', label: 'Standard' },
      pool: {
        ...ref('semantic-object', 'OBJ-STD'),
        revisionRef: ref('record-revision', rev.recordId),
        contentHash: rev.payload.contentHash,
      },
      basis: 'mass per volume',
      coverage: 'standard',
      aggregationLevel: 'individual',
      aggregation: 'individual reading',
    })
    for (const id of ['OBJ-STD', f.definition])
      await ctx.authorizationService.ensureOwnerPolicy((await ctx.store.get(id))!, 'USR-CONTRACT')
    await create(ctx, 'measurement', {
      kind: 'measurement',
      recordId: 'MSR-TEST',
      title: 'Test reading',
      assayType: 'plate_reader',
      data: [{ ...f.reading, comparisonContext: conditions }],
    })
    const context = await ctx.store.create({
      envelope: {
        recordId: 'CTX-STD',
        schemaId: 'computable-lab/context',
        payload: { kind: 'context', id: 'CTX-STD', subject_ref: ref('measurement', 'MSR-TEST') },
      },
    })
    if (!context.success) throw Error(JSON.stringify(context))
    for (const interval of f.intervals) {
      const { id, lower, upper, instrument } = interval
      const evidence = ref('evidence', 'EVD-' + id)
      await create(ctx, 'measurement', {
        kind: 'measurement',
        recordId: 'MSR-' + id,
        title: 'Historical series ' + instrument,
        assayType: 'plate_reader',
        data: [lower, upper].map((value, i) => ({
          ...f.reading,
          well: 'A' + (i + 1),
          value,
          comparisonContext: { ...conditions, instrument },
        })),
      })
      await create(ctx, 'evidence', {
        kind: 'evidence',
        id: evidence.id,
        assessment: 'supports',
        supports: [ref('assertion', id)],
        sources: [
          { type: 'result', ref: ref('measurement', 'MSR-' + id) },
          { type: 'context', ref: ref('context', 'CTX-STD') },
        ],
      })
      await create(ctx, 'assertion', {
        kind: 'assertion',
        id,
        createdBy: f.actors.author,
        scope: 'single_context',
        context_refs: [ref('context', 'CTX-STD')],
        evidence_refs: [evidence],
        outcome: {
          referenceInterval: {
            conditions: { ...conditions, instrument },
            lower,
            upper,
            unit: 'mg/L',
            includeLower: true,
            includeUpper: true,
            origin: 'historical',
            locator: 'Synthetic calibration series ' + instrument,
          },
        },
      })
    }
    return h
  } catch (e) {
    await h.close()
    throw e
  }
}
export async function snapshot(h: Awaited<ReturnType<typeof fixture>>) {
  const rows = await h.ctx.store.list({})
  const map = new Map(rows.map((r) => [r.recordId, r]))
  const entries = rows.map((r) => ({
    recordId: r.recordId,
    schemaId: r.schemaId,
    status: 'filed',
    kind: object(r.payload).kind,
    title: object(r.payload).title,
    sourceRecordId: object(r.payload).sourceRecordId,
    createdBy: r.meta?.createdBy,
    knowledgeSources: knowledgeDependencyIds(r.payload),
  })) as IndexEntry[]
  const reads = new SourceReadService(h.ctx.store, { query: async () => entries })
  const view = await reads.view({ userId: f.actors.author })
  const ids = view.ids
  const get = async (id: string) => {
    const r = map.get(id)
    return r && ids.has(id) ? { recordId: id, payload: r.payload, revision: token(r)! } : undefined
  }
  return { map, view, get, reads }
}
