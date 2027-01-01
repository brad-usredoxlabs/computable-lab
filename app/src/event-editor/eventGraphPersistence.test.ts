import { describe, expect, it, vi } from 'vitest'
import type { Labware } from '../types/labware'
import type { PlateEvent } from '../types/events'
import type { EventEditorPlacement } from './types'
import {
  buildAcceptedEventGraphPayload,
  hydrateEventEditorGraph,
  assertSavedEventGraphValid,
  extractSavedEventGraphId,
  ensureRunDeckLock,
  persistAcceptedEventGraph,
  RunDeckLockConflictError,
  writeRunDeckMemory,
} from './eventGraphPersistence'
// vitest#5285: the global jest-dom/vitest extend (setup.ts) breaks rejects toThrow with a
// RegExp arg under the lockfile-pinned vitest 1.6.0 store ('errorLike is not a constructor').
// Rejection sites are awaited in try/catch and matched on the message instead.

const event: PlateEvent = {
  eventId: 'evt-1',
  event_type: 'add_material',
  details: { labwareId: 'plate-1', wells: ['A1'] },
}

const labware = {
  labwareId: 'plate-1',
  type: 'plate_96',
  name: 'Plate 1',
} as unknown as Labware

const placement: EventEditorPlacement = {
  placementId: 'pl-1',
  labwareId: 'plate-1',
  location: { kind: 'lawn', xMm: 12, yMm: 34 },
  orientation: 'landscape',
}

describe('event-editor accepted event graph persistence', () => {
  it('builds a filed event graph payload when a run is attached', () => {
    const payload = buildAcceptedEventGraphPayload({
      runId: 'RUN-001',
      events: [event],
      labwares: { 'plate-1': labware },
      placements: [placement],
    })

    expect(payload).toMatchObject({
      events: [event],
      labwares: [labware],
      runId: 'RUN-001',
      name: 'Event Graph for RUN-001',
      links: { runId: 'RUN-001' },
      status: 'filed',
      editorLayout: { surface: 'event-editor/v1', placements: [placement] },
    })
  })

  it('builds an inbox event graph payload without a run', () => {
    const payload = buildAcceptedEventGraphPayload({
      runId: null,
      events: [event],
      labwares: { 'plate-1': labware },
      placements: [placement],
    })

    expect(payload.runId).toBeUndefined()
    expect(payload.links).toBeUndefined()
    expect(payload.name).toBe('Event Editor Draft')
    expect(payload.status).toBe('inbox')
  })

  it('persists accepted graphs using the existing event graph id when present', async () => {
    const saveEventGraph = vi.fn().mockResolvedValue({
      record: { recordId: 'EVG-001' },
      commit: { sha: 'abc1234', message: 'Create EVG-001', timestamp: '2026-05-31T12:00:00Z' },
    })

    const saved = await persistAcceptedEventGraph({
      eventGraphId: 'EVG-001',
      runId: null,
      events: [event],
      labwares: { 'plate-1': labware },
      placements: [placement],
    }, saveEventGraph)

    expect(saved.eventGraphId).toBe('EVG-001')
    expect(saved.commit).toEqual({ sha: 'abc1234', message: 'Create EVG-001', timestamp: '2026-05-31T12:00:00Z' })
    expect(saveEventGraph).toHaveBeenCalledWith('EVG-001', expect.objectContaining({
      events: [event],
      labwares: [labware],
      status: 'inbox',
      editorLayout: { surface: 'event-editor/v1', placements: [placement] },
    }))
  })

  it('continues saving accepted graphs when first run deck lock persistence fails', async () => {
    const saveEventGraph = vi.fn().mockResolvedValue({ record: { recordId: 'EVG-001' } })
    const ensureDeckLock = vi.fn().mockRejectedValue(
      new Error('Validation failed: /methodDeckLock: must not have unevaluated properties'),
    )
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const saved = await persistAcceptedEventGraph({
      eventGraphId: 'EVG-001',
      runId: 'RUN-001',
      events: [event],
      labwares: { 'plate-1': labware },
      placements: [placement],
      platformId: 'manual',
      variantId: 'manual_single_plate',
    }, saveEventGraph, ensureDeckLock)

    expect(saved.eventGraphId).toBe('EVG-001')
    expect(saveEventGraph).toHaveBeenCalledWith('EVG-001', expect.objectContaining({
      runId: 'RUN-001',
      status: 'filed',
    }))
    expect(warn).toHaveBeenCalledWith(
      'Run deck lock could not be persisted; continuing with event graph save.',
      expect.any(Error),
    )
    warn.mockRestore()
  })

  it('does not save accepted graphs when an existing run deck lock conflicts', async () => {
    const saveEventGraph = vi.fn()
    const ensureDeckLock = vi.fn().mockRejectedValue(
      new RunDeckLockConflictError('Run RUN-001 is locked to manual/manual_single_plate'),
    )

    const persistP = persistAcceptedEventGraph({
      eventGraphId: 'EVG-001',
      runId: 'RUN-001',
      events: [event],
      labwares: { 'plate-1': labware },
      placements: [placement],
      platformId: 'manual',
      variantId: 'manual_freeform',
    }, saveEventGraph, ensureDeckLock)
    let e: unknown
    try { await persistP; e = new Error('DNAAFIX: expected rejection, promise resolved') } catch (err) { e = err }
    expect(e).toBeInstanceOf(Error)
    expect((e as Error).message).toMatch(/locked to/)

    expect(saveEventGraph).not.toHaveBeenCalled()
  })

  it('uses the fallback id for update responses that omit record ids', () => {
    expect(extractSavedEventGraphId({}, 'EVG-EXISTING')).toBe('EVG-EXISTING')
    expect(() => extractSavedEventGraphId({}, null)).toThrow(/no record ID/i)
  })

  it('rejects server-side validation failures before local commit', () => {
    expect(() => assertSavedEventGraphValid({
      validation: {
        valid: false,
        errors: [{ path: '/events/0/details', message: 'missing labwareId' }],
      },
    })).toThrow('Event graph validation failed: /events/0/details: missing labwareId')
  })


  it('hydrates editorLayout placements when loading an existing event graph', () => {
    const hydrated = hydrateEventEditorGraph({
      id: 'EVG-001',
      runId: 'RUN-001',
      events: [event],
      labwares: [labware],
      editorLayout: { surface: 'event-editor/v1', placements: [placement] },
    })

    expect(hydrated).toEqual({
      eventGraphId: 'EVG-001',
      runId: 'RUN-001',
      events: [event],
      labwares: { 'plate-1': labware },
      equipments: {},
      placements: [placement],
    })
  })

  it('locks an unlocked run on first accepted deck save', async () => {
    const getRecord = vi.fn().mockResolvedValue({
      recordId: 'RUN-001',
      payload: { kind: 'run', recordId: 'RUN-001', status: 'planned', experimentId: 'EXP-1' },
    })
    const updateRecord = vi.fn().mockResolvedValue({ success: true })

    const lock = await ensureRunDeckLock(
      { runId: 'RUN-001', platformId: 'manual', variantId: 'manual_single_plate' },
      getRecord,
      updateRecord,
      () => '2026-06-13T12:00:00.000Z',
    )

    expect(lock).toEqual({
      locked: true,
      platformId: 'manual',
      variantId: 'manual_single_plate',
      source: 'first-edit',
      lockedAt: '2026-06-13T12:00:00.000Z',
    })
    expect(updateRecord).toHaveBeenCalledWith('RUN-001', expect.objectContaining({
      methodPlatform: 'manual',
      methodDeckLock: lock,
    }))
  })

  it('rejects saves that drift from an existing run deck lock', async () => {
    const getRecord = vi.fn().mockResolvedValue({
      recordId: 'RUN-001',
      payload: {
        methodDeckLock: {
          locked: true,
          platformId: 'manual',
          variantId: 'manual_single_plate',
          source: 'first-edit',
          lockedAt: '2026-06-13T12:00:00.000Z',
        },
      },
    })
    const updateRecord = vi.fn()

    const lockP = ensureRunDeckLock(
      { runId: 'RUN-001', platformId: 'manual', variantId: 'manual_freeform' },
      getRecord,
      updateRecord,
    )
    let e: unknown
    try { await lockP; e = new Error('DNAAFIX: expected rejection, promise resolved') } catch (err) { e = err }
    expect(e).toBeInstanceOf(Error)
    expect((e as Error).message).toMatch(/explicit layout replacement/i)
    expect(updateRecord).not.toHaveBeenCalled()
  })
  it('hydrates older deckLayout slot placements when editorLayout is absent', () => {
    const hydrated = hydrateEventEditorGraph({
      id: 'EVG-OLD',
      events: [event],
      labwares: [labware],
      deckLayout: {
        placements: [{ slotId: 'PLATE', labwareId: 'plate-1' }],
        labwareOrientations: { 'plate-1': 'landscape' },
      },
    })

    expect(hydrated.placements).toEqual([{
      placementId: 'pl-plate-1',
      labwareId: 'plate-1',
      location: { kind: 'slot', slotId: 'PLATE' },
      orientation: 'landscape',
    }])
  })

  describe('corpus auto-capture seam', () => {
    it('posts exactly one committed-graph entry with source event-editor + accepted-EVG when a prompt is supplied', async () => {
      const saveEventGraph = vi.fn().mockResolvedValue({ record: { recordId: 'EVG-001' } })
      const corpusSave = vi.fn().mockResolvedValue({ ok: true, entryId: 'ENT-1', deduped: false })

      await persistAcceptedEventGraph({
        eventGraphId: 'EVG-001',
        runId: 'RUN-001',
        events: [event],
        labwares: { 'plate-1': labware },
        placements: [placement],
        corpusUserPrompt: 'build the ROS assay',
      }, saveEventGraph, vi.fn(), corpusSave)

      // Fire-and-forget → flush the microtask queue.
      await Promise.resolve()
      await Promise.resolve()

      expect(corpusSave).toHaveBeenCalledTimes(1)
      const entry = corpusSave.mock.calls[0]![0]
      expect(entry.source).toBe('event-editor')
      expect(entry.sourceType).toBe('app')
      expect(entry.confirmedBy).toBe('accepted-EVG')
      expect(entry.prompt.user).toBe('build the ROS assay')
      // committed graph (never a preview ghost)
      expect(entry.acceptedGraph.events).toEqual([event])
      expect(entry.acceptedGraph.labwares).toEqual([labware])
    })

    it('does not post when corpusUserPrompt is absent or empty', async () => {
      const saveEventGraph = vi.fn().mockResolvedValue({ record: { recordId: 'EVG-001' } })
      const corpusSave = vi.fn().mockResolvedValue({ ok: true })

      await persistAcceptedEventGraph({
        eventGraphId: 'EVG-001',
        runId: null,
        events: [event],
        labwares: { 'plate-1': labware },
        placements: [placement],
        corpusUserPrompt: '   ',
      }, saveEventGraph, vi.fn(), corpusSave)

      await Promise.resolve()
      expect(corpusSave).not.toHaveBeenCalled()
    })

    it('warns and continues when the corpus save fails (non-disabled) — never blocks the app save', async () => {
      const saveEventGraph = vi.fn().mockResolvedValue({ record: { recordId: 'EVG-001' } })
      const corpusSave = vi.fn().mockResolvedValue({ ok: false, error: 'http_503' })
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

      await persistAcceptedEventGraph({
        eventGraphId: 'EVG-001',
        runId: null,
        events: [event],
        labwares: { 'plate-1': labware },
        placements: [placement],
        corpusUserPrompt: 'build the assay',
      }, saveEventGraph, vi.fn(), corpusSave)

      await Promise.resolve()
      await Promise.resolve()
      expect(warn).toHaveBeenCalledWith('corpus:not-posted', 'http_503')
      // the app save itself succeeded
      expect(saveEventGraph).toHaveBeenCalledTimes(1)
    })

    it('silently skips the warning when the corpus is disabled', async () => {
      const saveEventGraph = vi.fn().mockResolvedValue({ record: { recordId: 'EVG-001' } })
      const corpusSave = vi.fn().mockResolvedValue({ ok: false, error: 'corpus.disabled' })
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

      await persistAcceptedEventGraph({
        eventGraphId: 'EVG-001',
        runId: null,
        events: [event],
        labwares: { 'plate-1': labware },
        placements: [placement],
        corpusUserPrompt: 'build the assay',
      }, saveEventGraph, vi.fn(), corpusSave)

      await Promise.resolve()
      await Promise.resolve()
      expect(warn).not.toHaveBeenCalled()
    })
  })
})

describe('writeRunDeckMemory', () => {
  it('writes the deck onto the run payload, preserving other fields', async () => {
    const getRecord = vi.fn().mockResolvedValue({
      payload: { kind: 'run', recordId: 'RUN-1', title: 'R', methodPlatform: 'manual' },
    })
    const updateRecord = vi.fn().mockResolvedValue({ ok: true })
    await writeRunDeckMemory(
      { runId: 'RUN-1', platformId: 'manual', variantId: 'manual_freeform' },
      getRecord,
      updateRecord,
    )
    expect(updateRecord).toHaveBeenCalledWith('RUN-1', expect.objectContaining({
      kind: 'run',
      title: 'R',
      methodPlatform: 'manual',
      methodVariantId: 'manual_freeform',
    }))
  })

  it('is a no-op when the record already remembers this deck', async () => {
    const getRecord = vi.fn().mockResolvedValue({
      payload: { kind: 'run', recordId: 'RUN-1', methodPlatform: 'manual', methodVariantId: 'manual_freeform' },
    })
    const updateRecord = vi.fn()
    await writeRunDeckMemory(
      { runId: 'RUN-1', platformId: 'manual', variantId: 'manual_freeform' },
      getRecord,
      updateRecord,
    )
    expect(updateRecord).not.toHaveBeenCalled()
  })

  it('is a no-op without a runId', async () => {
    const getRecord = vi.fn()
    const updateRecord = vi.fn()
    await writeRunDeckMemory(
      { runId: null, platformId: 'manual', variantId: 'manual_freeform' },
      getRecord,
      updateRecord,
    )
    expect(getRecord).not.toHaveBeenCalled()
    expect(updateRecord).not.toHaveBeenCalled()
  })
})

it('roundtrips native method correspondence through ordinary editor persistence',async()=>{
 const methodInstances=[{instanceId:'INS-one',method:{kind:'record' as const,type:'local-protocol' as const,id:'LPR-one',revisionRef:{kind:'record' as const,type:'record-revision',id:'REV-one'}},bindings:{labware:[]},parameters:{dose:25},steps:[{stepId:'step-1',eventIds:['PEV-one']}]}];
 const graph=hydrateEventEditorGraph({id:'EVG-method',events:[],labwares:[],methodInstances});
 const save=vi.fn(async(_id:string|null,_payload:unknown)=>({record:{id:'EVG-method'}}));
 await persistAcceptedEventGraph({...graph,eventGraphId:'EVG-method'},save,async()=>null);
 expect(save.mock.calls[0]![1]).toMatchObject({methodInstances});
})

it('recovers missing equipment from legacy runs but respects an intentional removal', async () => {
  const { apiClient } = await import('../shared/api/client')
  const { loadAcceptedEventGraph } = await import('./eventGraphPersistence')
  const run = vi.spyOn(apiClient, 'getRecord').mockResolvedValue({ payload: {
    methodDeckLock: { locked: true, platformId: 'manual', variantId: 'bench' },
  } } as never)
  const platforms = vi.spyOn(apiClient, 'getPlatforms').mockResolvedValue([
    {id:'manual', variants:[{id:'bench', slots:[], surface:{kind:'lawn',widthMm:340,heightMm:280}}]},
  ] as never)
  try {
    const graph = { id:'EVG-1', runId:'RUN-1', events:[{eventId:'one',event_type:'incubate',
      details:{instrument:'EQP-DEVICE',instrument_label:'Device'}}], labwares:[],
      editorLayout:{surface:'event-editor/v1',placements:[]} }
    const loaded = await loadAcceptedEventGraph(graph.id, async () => graph)
    expect(loaded.placements).toMatchObject([{entityKind:'equipment'}])
    expect(Object.values(loaded.equipments)).toMatchObject([{recordId:'EQP-DEVICE'}])
    const removed = await loadAcceptedEventGraph(graph.id, async () => ({
      ...graph, editorLayout:{...graph.editorLayout, equipments:[]},
    }))
    expect(removed.placements).toEqual([])
    expect(run).toHaveBeenCalledTimes(1)
  } finally {
    run.mockRestore()
    platforms.mockRestore()
  }
})
