import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react'
const api = vi.hoisted(() => ({ getProtocolAuthoring: vi.fn(), updateProtocolAuthoring: vi.fn(), getEditorDraftProjection: vi.fn() }))
const controller=vi.hoisted(()=>({value:null as any}))
vi.mock('../agent/AgentTaskProvider',()=>({useAgentTask:()=>controller.value}))
vi.mock('../shared/api/client', () => ({ apiClient: api }))
vi.mock('./ProtocolAcceptancePanel', () => ({ ProtocolAcceptancePanel: () => <section>Save review</section> }))
// The mock mirrors the REAL native editor's behavior: it owns an internal
// step list captured at mount (useRef) and emits THAT list on edit — a later
// structural omission must not be resurrected by an editor save (run-12
// regression: the omitted step rode back into the saved local method).
vi.mock('../editor/taptab/TapTabEditor', async () => {
  const { useRef } = await import('react')
  return {
    ProjectionTapTabEditor: ({ data, onUpdate }: { data: { title: string; steps: Array<{ stepId: string }> }; onUpdate: (value: unknown) => void }) => {
      const captured = useRef(data)
      return <><input aria-label="Protocol title" value={data.title} onChange={event => onUpdate({ ...captured.current, title: event.target.value })} /><p>Editable steps: {captured.current.steps.length}</p></>
    },
  }
})
vi.mock('./LocalMethodFields',()=>({LocalMethodFields:({value,onChange}:any)=><><input aria-label="Local rationale" value={value.rationale} onChange={e=>onChange({...value,rationale:e.target.value})}/><input aria-label="Local origin" value={value.originId??''} onChange={e=>onChange({...value,originId:e.target.value})}/></>}))
import { ProtocolDraftingPanel } from './ProtocolDraftingPanel'
const base = { token: 'checkpoint-1', sourceToken: 'source-1', source: { id: 'VPDF-ONE', title: 'Manual' }, authoring: { phase: 'choosing' }, candidate: { steps: [{}, {}, {}] }, family: null, questions: [{ axisId: 'cells', question: 'Which cells?', evidence: [{ quote: 'Adherent or suspension cells', page: 2 }], conditions: [{ id: 'adherent', label: 'Adherent' }, { id: 'suspension', label: 'Suspension' }] }], choices: {}, complete: false, stale: false, preview: null }
beforeEach(() => { controller.value=null;vi.resetAllMocks(); api.getProtocolAuthoring.mockResolvedValue(base); api.getEditorDraftProjection.mockResolvedValue({ blocks: [], slots: [] }); api.updateProtocolAuthoring.mockImplementation(async (_id, input) => ({ ...base, token: 'checkpoint-2', choices: input.choices ?? {}, complete: !!input.choices?.cells })) })
afterEach(cleanup)
it('shows source-backed choices without starting inference on mount or reload', async () => {
  const first = render(<ProtocolDraftingPanel runId="RUN-ONE" onGotoPage={vi.fn()} />)
  await screen.findByText('Which cells?'); expect(api.updateProtocolAuthoring).not.toHaveBeenCalled()
  expect(screen.getByText('Adherent or suspension cells')).toBeTruthy()
  expect((screen.getByRole('button', { name: 'Draft protocol' }) as HTMLButtonElement).disabled).toBe(true)
  first.unmount(); render(<ProtocolDraftingPanel runId="RUN-ONE" onGotoPage={vi.fn()} />)
  await screen.findByText('Which cells?'); expect(api.updateProtocolAuthoring).not.toHaveBeenCalled()
})
it('saves a selected source option and keeps page evidence navigable', async () => {
  const jump = vi.fn(); render(<ProtocolDraftingPanel runId="RUN-ONE" onGotoPage={jump} />)
  fireEvent.click(await screen.findByLabelText('Adherent'))
  await waitFor(() => expect(api.updateProtocolAuthoring).toHaveBeenCalledWith('RUN-ONE', expect.objectContaining({ operation: 'choose', sourceId: 'VPDF-ONE', sourceToken: 'source-1', expectedToken: 'checkpoint-1', choices: { cells: 'adherent' } })))
  fireEvent.click(screen.getByRole('button', { name: 'Source page 2' })); expect(jump).toHaveBeenCalledWith(2)
})
it('projects the selected draft into the native editor and recompiles edits without inference', async () => {
  const ready = { ...base, complete: true, choices: { cells: 'adherent' }, family: { title: 'Whole family', steps: [{}, {}, {}] }, preview: { draft: { kind: 'protocol', recordId: 'PRT-preview', title: 'Selected draft', steps: [{ stepId: 'stain', label: 'Stain cells' }] }, materials: [{ id: 'dye', label: 'Dye', sourceText: 'Dye', provenance: { pageStart: 2 } }], equipment: [], labware: [], sourceSteps: [] } }
  api.getProtocolAuthoring.mockResolvedValue(ready)
  api.updateProtocolAuthoring.mockImplementation(async (_id, input) => ({ ...ready, token: 'checkpoint-3', preview: { ...ready.preview, draft: input.draft } }))
  render(<ProtocolDraftingPanel runId="RUN-ONE" onGotoPage={vi.fn()} />)
  await screen.findByText('Editable steps: 1')
  expect(screen.getByText('Dye')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Protocol title'), { target: { value: 'Edited draft' } })
  await waitFor(() => expect(api.updateProtocolAuthoring).toHaveBeenCalledWith('RUN-ONE', expect.objectContaining({ operation: 'edit', draft: expect.objectContaining({ title: 'Edited draft' }) })))
  expect(screen.queryByRole('button', { name: 'Accept protocol' })).toBeNull()
})
it('blocks drafting stale source state and offers explicit reload', async () => {
  api.getProtocolAuthoring.mockResolvedValue({ ...base, stale: true })
  render(<ProtocolDraftingPanel runId="RUN-ONE" onGotoPage={vi.fn()} />)
  await screen.findByText(/changed.*reload/i)
  expect(screen.queryByRole('button', { name: 'Draft protocol' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Reload extraction' })).toBeTruthy()
  expect(api.updateProtocolAuthoring).not.toHaveBeenCalled()
})
it('keeps unmapped source conditions reviewable with their page anchors', async () => {
  const text = 'If an alternate detector is used, transfer samples first.'
  const jump = vi.fn()
  api.getProtocolAuthoring.mockResolvedValue({ ...base, sourceContext: [{ page: 3, text }] })
  render(<ProtocolDraftingPanel runId="RUN-ONE" onGotoPage={jump} />)
  await screen.findByText(text)
  fireEvent.click(screen.getByRole('button', { name: 'Source page 3' }))
  expect(jump).toHaveBeenCalledWith(3)
  expect(api.updateProtocolAuthoring).not.toHaveBeenCalled()
})
it('preserves a later native edit when an earlier save response arrives', async () => {
  const ready = { ...base, complete: true, choices: { cells: 'adherent' }, family: { steps: [{}, {}, {}] }, preview: { draft: { kind: 'protocol', recordId: 'PRT-preview', title: 'Original', steps: [{ stepId: 'stain', label: 'Stain' }] }, materials: [], equipment: [], labware: [], sourceSteps: [] } }
  let release!: () => void
  const firstSave = new Promise<void>(resolve => { release = resolve })
  api.getProtocolAuthoring.mockResolvedValue(ready)
  api.updateProtocolAuthoring.mockImplementation(async (_id, input) => {
    if (input.draft.title === 'First edit') await firstSave
    return { ...ready, token: 'saved-first', preview: { ...ready.preview, draft: input.draft } }
  })
  render(<ProtocolDraftingPanel runId="RUN-ONE" onGotoPage={vi.fn()} />)
  fireEvent.change(await screen.findByLabelText('Protocol title'), { target: { value: 'First edit' } })
  await waitFor(() => expect(api.updateProtocolAuthoring).toHaveBeenCalledTimes(1))
  fireEvent.change(screen.getByLabelText('Protocol title'), { target: { value: 'Later edit' } })
  release()
  await waitFor(() => expect(api.updateProtocolAuthoring).toHaveBeenLastCalledWith('RUN-ONE', expect.objectContaining({ expectedToken: 'saved-first', draft: expect.objectContaining({ title: 'Later edit' }) })))
  expect((screen.getByLabelText('Protocol title') as HTMLInputElement).value).toBe('Later edit')
})
it('keeps canonical save and attachment outside a controller-owned source review',async()=>{
 const ready={...base,complete:true,family:{steps:[{}]},preview:{draft:{kind:'protocol',recordId:'PRT-preview',title:'Draft',steps:[{stepId:'stain',label:'Stain'}]},materials:[],equipment:[],labware:[],sourceSteps:[]}};
 api.getProtocolAuthoring.mockResolvedValue(ready);render(<ProtocolDraftingPanel runId="RUN-ONE" owned onGotoPage={vi.fn()} />);
 await screen.findByText('Editable steps: 1');expect(screen.queryByText('Save review')).toBeNull();expect(screen.getByText('Working draft retained in this conversation.')).toBeTruthy();expect(api.updateProtocolAuthoring).not.toHaveBeenCalled();
});

it('restores pending unvalidated edits without automatically writing the native draft on hydration',async()=>{
 const draft={kind:'protocol',recordId:'PRT-preview',title:'Unsaved user input',steps:[{stepId:'stain',label:'Stain'}]},native=vi.fn(async()=>{});
 controller.value={interaction:{workingValues:{pendingDraft:{draft,token:'checkpoint-1'}}},native,update:vi.fn(),beginEdit:vi.fn()};
 api.getProtocolAuthoring.mockResolvedValue({...base,complete:true,family:{steps:[{}]},preview:{draft:{...draft,title:'Last validated draft'},materials:[],equipment:[],labware:[],sourceSteps:[]}});
 render(<ProtocolDraftingPanel runId="RUN-ONE" owned onGotoPage={vi.fn()} />);await screen.findByText('Editable steps: 1');expect((screen.getByLabelText('Protocol title') as HTMLInputElement).value).toBe('Unsaved user input');
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,700))});expect(native).not.toHaveBeenCalled();expect(api.updateProtocolAuthoring).not.toHaveBeenCalled();
});

it('keeps a structural omission after a later native-editor edit saves (run-12 regression)', async () => {
  const ready = { ...base, complete: true, choices: { cells: 'adherent' }, family: { title: 'Whole family', steps: [{}, {}] }, preview: { draft: { kind: 'protocol', recordId: 'PRT-preview', title: 'Selected draft', steps: [{ stepId: 'step-001', label: 'Treat cells' }, { stepId: 'step-005', label: 'Optional: fix cells' }] }, materials: [], equipment: [], labware: [], sourceSteps: [] } }
  api.getProtocolAuthoring.mockResolvedValue(ready)
  api.updateProtocolAuthoring.mockImplementation(async (_id, input) => ({ ...ready, token: 'checkpoint-3', preview: { ...ready.preview, draft: input.draft } }))
  render(<ProtocolDraftingPanel runId="RUN-ONE" onGotoPage={vi.fn()} />)
  await screen.findByText('Editable steps: 2')
  fireEvent.click(screen.getByRole('button', { name: 'Omit Optional: fix cells' }))
  // The structural list re-syncs the working draft from the server…
  await waitFor(() => expect(api.updateProtocolAuthoring).toHaveBeenCalledWith('RUN-ONE', expect.objectContaining({ operation: 'edit', draft: expect.objectContaining({ steps: [expect.objectContaining({ stepId: 'step-001' })] }) })))
  // …but the native editor's INTERNAL list is stale until it remounts; a save
  // triggered from it must not resurrect the omitted step.
  fireEvent.change(screen.getByLabelText('Protocol title'), { target: { value: 'Edited draft' } })
  await waitFor(() => expect(api.updateProtocolAuthoring).toHaveBeenCalledWith('RUN-ONE', expect.objectContaining({ operation: 'edit', draft: expect.objectContaining({ title: 'Edited draft' }) })))
  const last = api.updateProtocolAuthoring.mock.calls.at(-1)![1] as { draft: { steps: Array<{ stepId: string }> } }
  expect(last.draft.steps.map(step => step.stepId)).not.toContain('step-005')
})
it('retains later local review fields while earlier controller saves are delayed',async()=>{
 const ready={...base,complete:true,family:{steps:[{}]},authoring:{phase:'review',edited:true},preview:{draft:{kind:'protocol',recordId:'PRT-preview',title:'Draft',steps:[{stepId:'stain',label:'Stain'}]},materials:[],equipment:[],labware:[],sourceSteps:[]}};
 api.getProtocolAuthoring.mockResolvedValue(ready);
 let release!:()=>void;const pending=new Promise<void>(resolve=>{release=resolve});
 const update=vi.fn((_patch:unknown)=>pending);controller.value={interaction:{status:'pending',workingValues:{localMethodReview:{rationale:'',substitutions:[]}}},beginEdit:vi.fn(),update,draftTransport:{restore:vi.fn(async()=>null)}};
 const panel=render(<ProtocolDraftingPanel runId="RUN-ONE" owned onGotoPage={vi.fn()} />);
 fireEvent.change(await screen.findByLabelText('Local rationale'),{target:{value:'Use our reviewed formulation'}});
 fireEvent.change(screen.getByLabelText('Local origin'),{target:{value:'RUN-ORIGIN'}});
 expect(update.mock.calls[1]?.[0]).toMatchObject({localMethodReview:{rationale:'Use our reviewed formulation',originId:'RUN-ORIGIN'}});
 controller.value.interaction.workingValues.localMethodReview={rationale:'Use our reviewed formulation',substitutions:[]};
 panel.rerender(<ProtocolDraftingPanel runId="RUN-ONE" owned onGotoPage={vi.fn()} />);
 expect(screen.getByLabelText('Local origin')).toHaveProperty('value','RUN-ORIGIN');
 await act(async()=>{release();await pending});
});

it('shows referenced procedures and saved formulations separately from the editable procedure',async()=>{
  api.getProtocolAuthoring.mockResolvedValue({...base,complete:true,preview:{
    draft:{title:'Main', steps:[{stepId:'step',label:'Inspect'}]},
    calls:[{stepId:'step',sectionId:'sub'}],
    related:[{sectionId:'sub',draft:{title:'Inspection',steps:[{stepId:'detail',label:'Check label'}]}}],
    formulations:[{tableId:'recipe',name:'Buffer',page:1,sourceText:'Original recipe',saved:{recordId:'MSP-B',recipeId:'RCP-B'}}],
    materials:[],equipment:[],labware:[],sourceSteps:[]
  }})
  render(<ProtocolDraftingPanel runId="RUN-ONE" onGotoPage={vi.fn()}/>)
  await screen.findByText('Editable steps: 1')
  expect(screen.getByText('Referenced by Main · Inspect')).toBeTruthy()
  expect(screen.getByText('Check label')).toBeTruthy()
  expect(screen.getByText('Buffer · Saved formulation and recipe')).toBeTruthy()
})
