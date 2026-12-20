import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, waitFor, cleanup } from '@testing-library/react'
import { useEffect } from 'react'
import { ProtocolSelectionProvider, useProtocolSelection, type ProtocolResources } from '../event-editor/protocol/ProtocolSelectionContext'
import { RunProtocolStepsLoader } from './RunProtocolStepsLoader'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const mocks = vi.hoisted(() => ({
  getRecord: vi.fn(),
  getRecordWithUI: vi.fn(),
  getRunProtocolView: vi.fn(),
}))

vi.mock('../shared/api/client', () => ({
  apiClient: { getRecord: mocks.getRecord, getRecordWithUI: mocks.getRecordWithUI, getRunProtocolView: mocks.getRunProtocolView },
}))

type StepSummary = { stepId: string; label: string; ordinal: number }
type BindingMap = Record<string, { instanceRef: { id: string; label?: string }; geometryRef?: { id: string; label?: string } }>

/** Read the current steps published to the shared context, via an effect. */
function StepsReader({ onSteps }: { onSteps: (steps: StepSummary[]) => void }) {
  const sel = useProtocolSelection()
  useEffect(() => {
    onSteps(sel?.steps ?? [])
  })
  return null
}

/** Read the current run-bound labware instance map, via an effect. */
function BindingsReader({ onBindings }: { onBindings: (b: BindingMap) => void }) {
  const sel = useProtocolSelection()
  useEffect(() => {
    onBindings(sel?.labwareBindings ?? {})
  })
  return null
}

/** Read the current declared-resource sections, via an effect. */
function ResourcesReader({ onResources }: { onResources: (r: ProtocolResources) => void }) {
  const sel = useProtocolSelection()
  useEffect(() => {
    onResources(sel?.resources ?? { labwares: [], equipment: [] })
  })
  return null
}

function seedRecord(id: string, payload: Record<string, unknown>): Record<string, unknown> {
  return { recordId: id, payload }
}

/** One GET /ui/record/:id response — the record plus the (unused here) spec/schema. */
function uiRecord(id: string, payload: Record<string, unknown>): Record<string, unknown> {
  return { record: seedRecord(id, payload), uiSpec: null, schema: null }
}

describe('RunProtocolStepsLoader', () => {
  it("recovers from a stale cross-run selection by showing the run's ACTUAL attachment instead of re-probing the stale id (F3/run-31 regression)", async () => {
    // The run is attached to LPR-run2 (pinned). The tab carries a stale
    // activeProtocolId from another run: the first probe 409s, and the loader
    // must resolve the run's real attachment and publish IT — never loop on
    // the stale id.
    mocks.getRecordWithUI
      .mockResolvedValueOnce(uiRecord('RUN-1', { localProtocolRefs: [{ kind: 'record', type: 'local-protocol', id: 'LPR-run2', revisionRef: { id: 'REV-run2' } }] }))
    mocks.getRunProtocolView
      .mockRejectedValueOnce(new Error('The selected protocol is not attached to this run'))
      .mockResolvedValueOnce({ protocolId: 'LPR-run2', protocol: seedRecord('PRT-universal', { title: 'Attached method', steps: [{ stepId: 's1', label: 'Real attached step', ordinal: 1 }] }), revisionRef: { id: 'REV-run2' }, readOnly: true, bindings: {} })
    let steps: StepSummary[] = []
    render(<ProtocolSelectionProvider><RunProtocolStepsLoader runId="RUN-1" activeProtocolId="LPR-stale-from-another-run" /><StepsReader onSteps={next => { steps = next }} /></ProtocolSelectionProvider>)
    await waitFor(() => expect(steps.map(step => step.stepId)).toEqual(['s1']))
    // Exactly one probe of the stale id, then the real attachment — no repeats.
    const staleProbes = mocks.getRunProtocolView.mock.calls.filter(call => call[1] === 'LPR-stale-from-another-run')
    expect(staleProbes).toHaveLength(1)
    expect(mocks.getRunProtocolView.mock.calls.some(call => call[1] === 'LPR-run2')).toBe(true)
  })
  it('publishes the verified pinned view without fetching newer head steps', async () => {
    mocks.getRecordWithUI.mockReset()
    mocks.getRunProtocolView.mockResolvedValue({ protocolId: 'PRT-pinned', protocol: seedRecord('PRT-pinned', { title: 'Saved procedure', steps: [{ stepId: 'saved', label: 'Saved step', ordinal: 1 }] }), revisionRef: { id: 'REV-pinned' }, readOnly: true, bindings: {} })
    let steps: StepSummary[] = []
    render(<ProtocolSelectionProvider><RunProtocolStepsLoader runId="RUN-1" activeProtocolId="PRT-pinned" /><StepsReader onSteps={next => { steps = next }} /></ProtocolSelectionProvider>)
    await waitFor(() => expect(steps.map(step => step.stepId)).toEqual(['saved']))
    expect(mocks.getRecordWithUI).not.toHaveBeenCalled()
    expect(mocks.getRunProtocolView).toHaveBeenCalledWith('RUN-1', 'PRT-pinned')
  })
  it('discards an old selected-protocol response after the selection changes', async () => {
    let finish!: (value: unknown) => void
    mocks.getRunProtocolView.mockImplementation(async (_run, id) => id === 'PRT-old' ? new Promise(resolve => { finish = resolve }) : { protocolId: id, protocol: seedRecord(id, { title: 'New selection', steps: [{ stepId: 'new', label: 'New selection', ordinal: 1 }] }), readOnly: false, bindings: {} })
    let steps: StepSummary[] = []
    const renderLoader = (id: string) => <ProtocolSelectionProvider><RunProtocolStepsLoader runId="RUN-1" activeProtocolId={id} /><StepsReader onSteps={next => { steps = next }} /></ProtocolSelectionProvider>
    const { rerender } = render(renderLoader('PRT-old'))
    await waitFor(() => expect(finish).toBeTruthy())
    rerender(renderLoader('PRT-new'))
    await waitFor(() => expect(steps[0]?.stepId).toBe('new'))
    finish({ protocolId: 'PRT-old', protocol: seedRecord('PRT-old', { steps: [{ stepId: 'old', label: 'Old', ordinal: 1 }] }), readOnly: false, bindings: {} })
    await waitFor(() => expect(steps[0]?.stepId).toBe('new'))
  })
  it('publishes the run protocol steps to the shared context (run → PLR → protocol)', async () => {
    // run -> plannedRunRef -> protocol
    mocks.getRecordWithUI
      .mockResolvedValueOnce(uiRecord('RUN-1', { plannedRunRef: { id: 'PLR-1' } }))
      .mockResolvedValueOnce(uiRecord('PLR-1', { protocolRef: { id: 'PRT-cellrox', kind: 'protocol' } }))
      .mockResolvedValueOnce(uiRecord('PRT-cellrox', stepsProtocolPayload))
    const origFetch = globalThis.fetch
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/protocols/PRT-cellrox/steps')) {
        return new Response(JSON.stringify({ steps: [
          { stepId: 's1', label: 'Grow cells', ordinal: 1 },
          { stepId: 's2', label: 'Add reagent', ordinal: 2 },
        ] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return origFetch(input)
    })

    let readSteps: Array<{ stepId: string; label: string; ordinal: number }> = []
    render(
      <ProtocolSelectionProvider>
        <RunProtocolStepsLoader runId="RUN-1" />
        <StepsReader onSteps={(s) => (readSteps = s)} />
      </ProtocolSelectionProvider>,
    )

    await waitFor(() => {
      expect(readSteps.map((s) => s.stepId)).toEqual(['s1', 's2'])
    })
    expect(readSteps[0]?.label).toBe('Grow cells')
    expect(readSteps[1]?.ordinal).toBe(2)
    fetchMock.mockRestore()
  })

  it('loads an unpinned local method through the authorized effective view', async () => {
    mocks.getRecordWithUI
      .mockResolvedValueOnce(uiRecord('RUN-1', { plannedRunRef: { id: 'PLR-1' } }))
      .mockResolvedValueOnce(uiRecord('PLR-1', { protocolRef: { id: 'LPR-9', kind: 'local-protocol' } }))
    mocks.getRunProtocolView.mockResolvedValueOnce({protocolId:'LPR-9',protocol:seedRecord('PRT-universal',{kind:'protocol',steps:[{stepId:'local-wash',label:'Reviewed local wash',ordinal:1}]}),readOnly:true,bindings:{}})
    const origFetch = globalThis.fetch
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/protocols/PRT-universal/steps')) {
        return new Response(JSON.stringify({ steps: [{ stepId: 's1', label: 'Universal step', ordinal: 1 }] }), { status: 200 })
      }
      return origFetch(input)
    })

    let readSteps: Array<{ stepId: string; label: string; ordinal: number }> = []
    render(
      <ProtocolSelectionProvider>
        <RunProtocolStepsLoader runId="RUN-1" />
        <StepsReader onSteps={(s) => (readSteps = s)} />
      </ProtocolSelectionProvider>,
    )

    await waitFor(() => {
      expect(readSteps[0]?.label).toBe('Reviewed local wash')
      expect(mocks.getRunProtocolView).toHaveBeenCalledWith('RUN-1','LPR-9')
    })
    fetchMock.mockRestore()
  })

  // ---- Run-bound labware instances (PROTO-AI-10) ----------------------------

  /** Steps payload both branches share — keeps the resource publish sane. */
  const stepsProtocolPayload = {
    kind: 'protocol',
    steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }],
    roles: {
      labwareRoles: [{ roleId: 'deep-well-block', description: 'deep-well block' }, { roleId: 'lysis-rack' }],
      instrumentRoles: [{ roleId: 'bead-beater' }],
    },
  }

  function mockStepsEndpoint(urlFragment: string) {
    const origFetch = globalThis.fetch
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes(urlFragment)) {
        return new Response(JSON.stringify({ steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }] }), { status: 200 })
      }
      return origFetch(input)
    })
  }

  it('publishes roleId → bound instance from the PLR bindings (geometryRef rides, unbound roles absent)', async () => {
    mocks.getRecordWithUI
      .mockResolvedValueOnce(uiRecord('RUN-1', { plannedRunRef: { id: 'PLR-1' } }))
      .mockResolvedValueOnce(uiRecord('PLR-1', {
        protocolRef: { id: 'PRT-zymo', kind: 'protocol' },
        bindings: {
          labware: [
            {
              roleId: 'deep-well-block',
              labwareInstanceRef: { kind: 'record', type: 'labware-instance', id: 'LABI-96A', label: 'Deep well plate A' },
              labwareGeometryRef: { kind: 'record', type: 'plate-geometry', id: 'GEO-96x2' },
            },
            // No labwareInstanceRef → binds nothing concrete → not published.
            { roleId: 'lysis-rack' },
          ],
        },
      }))
      .mockResolvedValueOnce(uiRecord('PRT-zymo', stepsProtocolPayload))
    const fetchMock = mockStepsEndpoint('/api/protocols/PRT-zymo/steps')

    let readBindings: BindingMap = { stale: 'sentinel' as unknown as BindingMap[string] }
    render(
      <ProtocolSelectionProvider>
        <RunProtocolStepsLoader runId="RUN-1" />
        <BindingsReader onBindings={(b) => (readBindings = b)} />
      </ProtocolSelectionProvider>,
    )

    await waitFor(() => {
      expect(readBindings['deep-well-block']).toEqual({
        instanceRef: { id: 'LABI-96A', label: 'Deep well plate A' },
        geometryRef: { id: 'GEO-96x2' },
      })
    })
    // Zero guessing: an unbound role publishes NOTHING, not a guess.
    expect(readBindings['lysis-rack']).toBeUndefined()
    expect(readBindings['bead-beater']).toBeUndefined()
    fetchMock.mockRestore()
  })

  it('publishes an empty map when the run binds nothing (PLR without bindings)', async () => {
    mocks.getRecordWithUI
      .mockResolvedValueOnce(uiRecord('RUN-1', { plannedRunRef: { id: 'PLR-1' } }))
      .mockResolvedValueOnce(uiRecord('PLR-1', { protocolRef: { id: 'PRT-zymo', kind: 'protocol' } }))
      .mockResolvedValueOnce(uiRecord('PRT-zymo', stepsProtocolPayload))
    const fetchMock = mockStepsEndpoint('/api/protocols/PRT-zymo/steps')

    let readBindings: BindingMap | null = null
    render(
      <ProtocolSelectionProvider>
        <RunProtocolStepsLoader runId="RUN-1" />
        <BindingsReader onBindings={(b) => (readBindings = b)} />
      </ProtocolSelectionProvider>,
    )

    // Wait for the steps too — the resource publish has landed by then.
    await waitFor(() => {
      expect(readBindings).toEqual({})
    })
    fetchMock.mockRestore()
  })

  it('keeps two roles bound to DIFFERENT instances of the same design distinguishable', async () => {
    mocks.getRecordWithUI
      .mockResolvedValueOnce(uiRecord('RUN-1', { plannedRunRef: { id: 'PLR-1' } }))
      .mockResolvedValueOnce(uiRecord('PLR-1', {
        protocolRef: { id: 'PRT-zymo', kind: 'protocol' },
        bindings: {
          labware: [
            { roleId: 'deep-well-block', labwareInstanceRef: { kind: 'record', type: 'labware-instance', id: 'LABI-96A', label: 'Deep well plate A' } },
            // Same design, different physical instance — must stay distinct.
            { roleId: 'elution-block', labwareInstanceRef: { kind: 'record', type: 'labware-instance', id: 'LABI-96B', label: 'Deep well plate B' } },
          ],
        },
      }))
      .mockResolvedValueOnce(uiRecord('PRT-zymo', stepsProtocolPayload))
    const fetchMock = mockStepsEndpoint('/api/protocols/PRT-zymo/steps')

    let readBindings: BindingMap = {}
    render(
      <ProtocolSelectionProvider>
        <RunProtocolStepsLoader runId="RUN-1" />
        <BindingsReader onBindings={(b) => (readBindings = b)} />
      </ProtocolSelectionProvider>,
    )

    await waitFor(() => {
      expect(readBindings['deep-well-block']?.instanceRef.id).toBe('LABI-96A')
      expect(readBindings['elution-block']?.instanceRef.id).toBe('LABI-96B')
    })
    expect(readBindings['deep-well-block']?.instanceRef.id)
      .not.toBe(readBindings['elution-block']?.instanceRef.id)
    fetchMock.mockRestore()
  })

  it('clears stale bindings when runId switches to a run whose PLR binds nothing', async () => {
    // Run A binds deep-well-block; Run B's PLR has no bindings at all.
    mocks.getRecordWithUI
      // RUN-A chain
      .mockResolvedValueOnce(uiRecord('RUN-A', { plannedRunRef: { id: 'PLR-A' } }))
      .mockResolvedValueOnce(uiRecord('PLR-A', {
        protocolRef: { id: 'PRT-zymo', kind: 'protocol' },
        bindings: { labware: [{ roleId: 'deep-well-block', labwareInstanceRef: { kind: 'record', type: 'labware-instance', id: 'LABI-96A' } }] },
      }))
      .mockResolvedValueOnce(uiRecord('PRT-zymo', stepsProtocolPayload))
      // RUN-B chain
      .mockResolvedValueOnce(uiRecord('RUN-B', { plannedRunRef: { id: 'PLR-B' } }))
      .mockResolvedValueOnce(uiRecord('PLR-B', { protocolRef: { id: 'PRT-zymo', kind: 'protocol' } }))
      .mockResolvedValueOnce(uiRecord('PRT-zymo', stepsProtocolPayload))
    const fetchMock = mockStepsEndpoint('/api/protocols/PRT-zymo/steps')

    let readBindings: BindingMap = {}
    const view = render(
      <ProtocolSelectionProvider>
        <RunProtocolStepsLoader runId="RUN-A" />
        <BindingsReader onBindings={(b) => (readBindings = b)} />
      </ProtocolSelectionProvider>,
    )

    await waitFor(() => {
      expect(readBindings['deep-well-block']?.instanceRef.id).toBe('LABI-96A')
    })

    view.rerender(
      <ProtocolSelectionProvider>
        <RunProtocolStepsLoader runId="RUN-B" />
        <BindingsReader onBindings={(b) => (readBindings = b)} />
      </ProtocolSelectionProvider>,
    )

    await waitFor(() => {
      expect(readBindings).toEqual({})
    })
    fetchMock.mockRestore()
  })

  // ---- Served box: tree-store reads via /ui/record + PLR localProtocolRef (D2) ----

  it('loads a served local-protocol reference through the shared effective view', async () => {
    // The REAL served PLR payload carries kind:'record' (envelope tag) and
    // type:'local-protocol' (discriminator). Testing kind === 'local-protocol'
    // would be false, so discrimination MUST use type or the localProtocolRef key.
    mocks.getRecord.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404 }))
    mocks.getRecordWithUI
      .mockResolvedValueOnce(uiRecord('RUN-1', { plannedRunRef: { id: 'PLR-1' } }))
      .mockResolvedValueOnce(uiRecord('PLR-1', {
        localProtocolRef: { id: 'LPR-9', kind: 'record', type: 'local-protocol' },
        bindings: {
          labware: [{ roleId: 'deep-well-block', labwareInstanceRef: { kind: 'record', type: 'labware-instance', id: 'LABI-96A' } }],
        },
      }))
    mocks.getRunProtocolView.mockResolvedValueOnce({protocolId:'LPR-9',protocol:seedRecord('PRT-universal',stepsProtocolPayload),readOnly:true,bindings:{labware:[{roleId:'deep-well-block',labwareInstanceRef:{kind:'record',type:'labware-instance',id:'LABI-96A'}}]}})
    const fetchMock = mockStepsEndpoint('/api/protocols/PRT-universal/steps')

    const fetchUrls: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      fetchUrls.push(String(input))
      if (String(input).includes('/api/protocols/PRT-universal/steps')) {
        return new Response(JSON.stringify({ steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }] }), { status: 200 })
      }
      return new Response('Not Found', { status: 404 })
    })

    let readSteps: StepSummary[] = []
    render(
      <ProtocolSelectionProvider>
        <RunProtocolStepsLoader runId="RUN-1" />
        <StepsReader onSteps={(s) => (readSteps = s)} />
      </ProtocolSelectionProvider>,
    )

    await waitFor(() => {
      expect(readSteps.map((s) => s.stepId)).toEqual(['s1'])
    })
    expect(readSteps[0]?.label).toBe('Lyse')
    expect(fetchUrls).not.toContain('/api/protocols/PRT-universal/steps')
    expect(mocks.getRunProtocolView).toHaveBeenCalledWith('RUN-1','LPR-9')
    expect(fetchUrls).not.toContain('/api/protocols/LPR-9/steps')
    expect(mocks.getRecordWithUI.mock.calls.map((c) => c[0])).toEqual(['RUN-1', 'PLR-1'])
    fetchMock.mockRestore()
  })

  it('keeps run bindings and resources while loading a legacy local reference through the shared view', async () => {
    // Served box (advc-c1 D2): the run envelope and its PLR are tree-store records —
    // /api/records/:id 404s for them, so the loader must read the /ui/record arm.
    mocks.getRecord.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404 }))
    mocks.getRecordWithUI
      .mockResolvedValueOnce(uiRecord('RUN-1', { plannedRunRef: { id: 'PLR-1' } }))
      // A specialized run's PLR names the LOCAL protocol only — no protocolRef/sourceRef,
      // and its ref carries no `kind` (the key itself says it is local).
      .mockResolvedValueOnce(uiRecord('PLR-1', {
        localProtocolRef: { id: 'LPR-9' },
        bindings: {
          labware: [{ roleId: 'deep-well-block', labwareInstanceRef: { kind: 'record', type: 'labware-instance', id: 'LABI-96A' } }],
        },
      }))
    mocks.getRunProtocolView.mockResolvedValueOnce({protocolId:'LPR-9',protocol:seedRecord('PRT-universal',stepsProtocolPayload),readOnly:true,bindings:{labware:[{roleId:'deep-well-block',labwareInstanceRef:{kind:'record',type:'labware-instance',id:'LABI-96A'}}]}})
    const fetchMock = mockStepsEndpoint('/api/protocols/PRT-universal/steps')

    let readSteps: StepSummary[] = []
    let readResources: ProtocolResources | null = null
    let readBindings: BindingMap = {}
    render(
      <ProtocolSelectionProvider>
        <RunProtocolStepsLoader runId="RUN-1" />
        <StepsReader onSteps={(s) => (readSteps = s)} />
        <ResourcesReader onResources={(r) => (readResources = r)} />
        <BindingsReader onBindings={(b) => (readBindings = b)} />
      </ProtocolSelectionProvider>,
    )

    await waitFor(() => {
      expect(readSteps.map((s) => s.stepId)).toEqual(['s1'])
    })
    expect(readSteps[0]?.label).toBe('Lyse')
    await waitFor(() => {
      expect(readResources?.labwares.map((r) => r.roleId)).toEqual(['deep-well-block', 'lysis-rack'])
    })
    const res: ProtocolResources = readResources ?? { labwares: [], equipment: [] }
    expect(res.equipment.map((r) => r.roleId)).toEqual(['bead-beater'])
    expect(readBindings['deep-well-block']?.instanceRef.id).toBe('LABI-96A')
    // Both tree-store arms went through /ui/record; /api/records was never trusted.
    expect(mocks.getRecordWithUI.mock.calls.map((c) => c[0])).toEqual(['RUN-1', 'PLR-1'])
    expect(mocks.getRecord).not.toHaveBeenCalled()
    fetchMock.mockRestore()
  })

  it('publishes the pending flag BEFORE its first await — and settles it when the steps land (D-1 ordering)', async () => {
    const settle: boolean[] = []
    let resolveRun: () => void = () => {}
    // Hang the run read until released, so the resolve window is observable.
    // The PLR names PRT-zymo so the steps call goes through the mock (never
    // the network): resolution settles exactly once, through the mocked arm.
    mocks.getRecordWithUI.mockImplementation(
      (id: string) => id === 'RUN-1'
        ? new Promise<void>((resolve) => { resolveRun = resolve }).then(() =>
            uiRecord('RUN-1', { plannedRunRef: { id: 'PLR-1' } }))
        : Promise.resolve(uiRecord('PLR-1', { protocolRef: { id: 'PRT-zymo', kind: 'protocol' } })),
    )
    const fetchMock = mockStepsEndpoint('/api/protocols/PRT-zymo/steps')

    function PendingReader() {
      const sel = useProtocolSelection()
      useEffect(() => {
        if (sel) settle.push(sel.stepsPending)
      })
      return null
    }

    render(
      <ProtocolSelectionProvider>
        <RunProtocolStepsLoader runId="RUN-1" />
        <PendingReader />
      </ProtocolSelectionProvider>,
    )

    // While resolveRunProtocol is still suspended (before its first await
    // returns), the flag has already been observed true, and nothing after
    // that first true is false — the rail reads "resolving" through the whole
    // window, then settles false when the steps land. (The first read can be
    // the initial false: it lands before the loader's effect publishes.)
    await waitFor(() => {
      expect(settle[settle.length - 1]).toBe(true)
    })
    expect(settle.slice(settle.indexOf(true)).every((p) => p === true)).toBe(true)

    resolveRun()
    await waitFor(() => {
      expect(settle[settle.length - 1]).toBe(false)
    })
    fetchMock.mockRestore()
  })
})
it('reads an appended run protocol without requiring a replacement planned-run graph',async()=>{
 mocks.getRecordWithUI.mockReset().mockResolvedValueOnce(uiRecord('RUN-1',{methodEventGraphId:'EVG-existing',localProtocolRefs:[{kind:'record',type:'protocol',id:'PRT-direct',label:'Cell preparation'}]}))
 const fetchMock=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({steps:[{stepId:'count-source',label:'Count source suspension',ordinal:1}]}),{status:200}))
 let readSteps:Array<{stepId:string;label:string;ordinal:number}>=[]
 render(<ProtocolSelectionProvider><RunProtocolStepsLoader runId="RUN-1" /><StepsReader onSteps={s=>{readSteps=s}} /></ProtocolSelectionProvider>)
 await waitFor(()=>expect(readSteps[0]?.stepId).toBe('count-source'))
 expect(fetchMock).toHaveBeenCalledWith('/api/protocols/PRT-direct/steps')
 expect(mocks.getRecordWithUI).not.toHaveBeenCalledWith('EVG-existing')
 fetchMock.mockRestore()
})
it('does not fetch a steps endpoint for a run with no resolved protocol attachment',async()=>{
 // A run whose protocol attachment did not resolve has no steps record: the
 // old code fell back to /protocols/<runId>/steps, which always answers
 // 400 NOT_A_PROTOCOL and logs a console resource error for a request that
 // can never succeed. The loader must simply not issue it.
 mocks.getRecordWithUI.mockReset().mockResolvedValue(uiRecord('RUN-1',{}))
 const fetchMock=vi.spyOn(globalThis,'fetch').mockImplementation(async()=>new Response('',{status:400}))
 render(<ProtocolSelectionProvider><RunProtocolStepsLoader runId="RUN-1" /><StepsReader onSteps={()=>{}} /></ProtocolSelectionProvider>)
 await waitFor(()=>expect(mocks.getRecordWithUI).toHaveBeenCalled())
 await new Promise(resolve=>setTimeout(resolve,20))
 expect(fetchMock.mock.calls.map(call=>String(call[0])).filter(url=>url.includes('/api/protocols/'))).toEqual([])
 fetchMock.mockRestore()
})
