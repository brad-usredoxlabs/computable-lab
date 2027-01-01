import {afterEach,expect,it,vi} from 'vitest'
import {MemoryRouter} from 'react-router-dom'
import {cleanup,render,screen,waitFor} from '@testing-library/react'
const selection=vi.hoisted(()=>({value:{stepsPending:false,protocol:{recordId:'LPR-PINNED',title:'Saved local method',revisionRef:{id:'REV-LOCAL'}}} as any}))
vi.mock('../../protocol/ProtocolSelectionContext',()=>({useProtocolSelection:()=>selection.value}))
vi.mock('./ProtocolNavPanel',()=>({ProtocolNavPanel:({title}:any)=><p>Shared method view: {title}</p>}))
import {ProtocolTabPanel} from './ProtocolTabPanel'
import {apiClient} from '../../../shared/api/client'
afterEach(()=>{cleanup();vi.restoreAllMocks()})
it('uses the shared method view without mounting legacy source, specialization or execution effects',()=>{
 const actions=[vi.spyOn(apiClient,'getRecord'),vi.spyOn(apiClient,'createRecord'),vi.spyOn(apiClient,'updateRecord'),vi.spyOn(globalThis,'fetch')]
 const panel=render(<ProtocolTabPanel runId="RUN-ONE" studyId="STU-ONE" />)
 expect(screen.getByText('Shared method view: Saved local method')).toBeTruthy()
 selection.value={stepsPending:true,protocol:null};panel.rerender(<ProtocolTabPanel runId="RUN-ONE" studyId="STU-ONE" />)
 expect(screen.getByRole('status').textContent).toBe('Resolving the selected method…')
 actions.forEach(action=>expect(action).not.toHaveBeenCalled())
})

it('does not create or attach a local method when an unpinned source is merely opened',async()=>{
 selection.value={stepsPending:false,protocol:null};
 const create=vi.spyOn(apiClient,'createRecord'),update=vi.spyOn(apiClient,'updateRecord');
 vi.spyOn(apiClient,'getRecord').mockImplementation(async id=>({recordId:id,schemaId:'test',payload:id==='RUN-ONE'?{plannedRunRef:{id:'PLR-ONE'}}:id==='PLR-ONE'?{protocolRef:{id:'PRT-SOURCE'}}:{kind:'protocol',recordId:id,title:'Source assay',steps:[],roles:{labwareRoles:[{roleId:'plate'}]}}}));
 vi.spyOn(globalThis,'fetch').mockImplementation(async input=>String(input).endsWith('/PRT-SOURCE/steps')?new Response(JSON.stringify({steps:[{stepId:'source-step',label:'Read-only source step',ordinal:1,kind:'other'}]}),{status:200}):new Response('{}',{status:404}));
 render(<MemoryRouter><ProtocolTabPanel runId="RUN-ONE" studyId="STU-ONE" /></MemoryRouter>);
 await waitFor(()=>expect(screen.getAllByText('Read-only source step').length).toBeGreaterThan(0));expect(create).not.toHaveBeenCalled();expect(update).not.toHaveBeenCalled();
});
