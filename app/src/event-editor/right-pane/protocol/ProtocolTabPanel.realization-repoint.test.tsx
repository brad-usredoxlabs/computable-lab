/**
 * ProtocolTabPanel realization-commit behavior (rule #5).
 *
 * The run's attached method is a lab-local protocol (LPR-*), whose effective
 * view is derived from the universal PRT revision frozen at localization — so
 * a realization committed to the universal PRT HEAD could never be seen by the
 * attached method. When a step realization commits, the panel must therefore:
 *   1. POST the realization to the ATTACHED LPR (never the universal parent),
 *   2. and re-point the run's `localProtocolRefs` at the forked, bound version
 *      the server returned (`localProtocolId` / `localProtocolRevisionRef`),
 * so the rail badges, library source and publication all resolve the bound
 * effective view.
 *
 * This test pins both halves of that contract at the component seam.
 */

import {afterEach,beforeAll,expect,it,vi} from 'vitest'
import {MemoryRouter} from 'react-router-dom'
import {cleanup,render,screen,waitFor} from '@testing-library/react'

// protocol:null so the tab renders its full inner surface (a selection with a
// revisionRef short-circuits to the shared nav view).
const selection=vi.hoisted(()=>({value:{stepsPending:false,setCurrentStepId:vi.fn(),setFocusedStep:vi.fn(),protocol:null} as any}))
vi.mock('../../protocol/ProtocolSelectionContext',()=>({useProtocolSelection:()=>selection.value}))
vi.mock('./ProtocolNavPanel',()=>({ProtocolNavPanel:()=>null}))
vi.mock('../../workspace/WorkspaceContext',()=>({useWorkspace:()=>({state:{runId:'RUN-ONE'}})}))
vi.mock('../../EventEditorContext',async(importOriginal)=>({
 ...await importOriginal<typeof import('../../EventEditorContext')>(),
 useOptionalEventEditor:()=>({state:{platforms:[],platformId:'p1',variantId:'v1',placements:[],focusPlacementId:null,runId:'RUN-ONE',labwares:{},events:[],vocabPackId:'pack',selection:null,eventGraphId:'EVG-1',preview:null},actions:{commitPreview:vi.fn(),clearPreview:vi.fn(),setPreview:vi.fn()}}),
}))

import {ProtocolTabPanel} from './ProtocolTabPanel'
import {apiClient} from '../../../shared/api/client'

// jsdom lacks scrollIntoView; the expanded investigation panel scrolls itself
// into view on mount.
beforeAll(()=>{ (Element.prototype as unknown as {scrollIntoView:unknown}).scrollIntoView=()=>{} })
afterEach(()=>{cleanup();vi.restoreAllMocks()})

it('commits a step realization to the ATTACHED local method and re-points the run at the forked bound version',async()=>{
 const patch=vi.spyOn(apiClient,'patchStepSubgraph').mockResolvedValue({subGraphRef:{type:'event-graph',id:'EVG-STEP-1'},realizationId:'EVG-STEP-1',localProtocolId:'LPR-NEW',localProtocolRevisionRef:{kind:'record',type:'record-revision',id:'REV-2'}} as any)
 const update=vi.spyOn(apiClient,'updateRecord').mockResolvedValue({} as any)
 vi.spyOn(apiClient,'getRecord').mockImplementation(async (id:string)=>{
   if(id==='RUN-ONE')return {recordId:id,schemaId:'test',payload:{kind:'run',title:'Run 1',localProtocolRefs:[{kind:'record',type:'local-protocol',id:'LPR-OLD'}]}} as any
   // The REAL attached-LPR shape from the live walkthrough: no plate-setting
   // rows (labwares/materials/equipment) — the attachment alone must make the
   // LPR the realization target.
   if(id==='LPR-OLD')return {recordId:id,schemaId:'test',payload:{kind:'local-protocol',title:'Localized CellROX method',inherits_from:{id:'PRT-UNIV'}}} as any
   return {recordId:id,schemaId:'test',payload:{kind:'protocol',recordId:id,title:'Universal',steps:[]}} as any
 })
 vi.spyOn(globalThis,'fetch').mockImplementation(async input=>String(input).endsWith('/steps')
   ?new Response(JSON.stringify({steps:[{stepId:'step-001',label:'Treat the cells',ordinal:1,kind:'add_material',description:'Apply the treatment.'}]}),{status:200})
   :new Response('{}',{status:404}))

 render(<MemoryRouter><ProtocolTabPanel runId="RUN-ONE" studyId="STU-ONE" /></MemoryRouter>)

 // The localized step renders as a chip; expanding it reveals the investigation panel.
 const chip=await screen.findByText('Treat the cells')
 chip.click()
 const handButton=await screen.findByTestId('step-investigate-edit-hand')
 handButton.click()
 const saveButton=await screen.findByTestId('step-investigate-manual-save')
 saveButton.click()

 // The realization is committed to the ATTACHED LPR — never the universal parent.
 await waitFor(()=>expect(patch).toHaveBeenCalledTimes(1))
 expect(patch.mock.calls[0][0]).toMatchObject({protocolId:'LPR-OLD',stepId:'step-001'})

 // The run's attachment re-points at the forked bound version, pinned to its revision.
 await waitFor(()=>expect(update).toHaveBeenCalled())
 const repointed=update.mock.calls.at(-1)![1] as {localProtocolRefs:Array<Record<string,unknown>>}
 expect(repointed.localProtocolRefs[0]).toMatchObject({kind:'record',type:'local-protocol',id:'LPR-NEW',revisionRef:{id:'REV-2'}})
})