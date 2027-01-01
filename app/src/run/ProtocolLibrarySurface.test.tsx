import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
const mocks=vi.hoisted(()=>({restore:vi.fn(async()=>{}),invalidate:vi.fn(),save:vi.fn(),get:vi.fn(),open:true,phase:'incomplete' as 'incomplete'|'applied',propose:vi.fn(async()=>{}),reject:vi.fn(),published:vi.fn(async()=>({protocol:{roles:{},parameters:[]}})),hasCard:true,working:{operation:'publish-method',runId:'RUN-one',sourceId:'LPR-source',title:'Reviewed recipe',rationale:'Reuse',roleAssignments:[]} as Record<string,unknown>}))
const publishWorking=()=>({operation:'publish-method',runId:'RUN-one',sourceId:'LPR-source',title:'Reviewed recipe',rationale:'Reuse',roleAssignments:[]})
vi.mock('../shared/surfaces/registry',()=>({useSurfaceRegistry:()=>[]}))
vi.mock('../event-editor/right-pane/ai/WorkstateProposalCard',()=>({WorkstateProposalCard:()=>null}))
vi.mock('../shared/api/client',()=>({apiClient:{getProtocolLibrary:mocks.get,getNativeDraft:vi.fn(async()=>({input:{intent:{runId:'RUN-one'}}})),getPublishedMethod:mocks.published}}))
vi.mock('../shared/shell/OpenTabsContext',()=>({useOptionalOpenTabs:()=>({state:{tabs:[{tab:{id:'run:RUN-one',kind:'run',runId:'RUN-one',protocolLibrary:{open:mocks.open,draftId:'DRAFT-one',dirty:false,working:mocks.working}}}]},setProtocolLibrary:mocks.save})}))
vi.mock('../shared/context/AiPanelContext',()=>({useOptionalAiPanel:()=>({proposalFlow:{card:mocks.hasCard?{adapter:'protocol-publication',phase:mocks.phase,draftId:'DRAFT-one',revision:1}:undefined,restoreNativeDraft:mocks.restore,invalidateWorkstate:mocks.invalidate,proposeWorkstate:mocks.propose,rejectWorkstate:mocks.reject}})}))
vi.mock('../event-editor/protocol/ProtocolSelectionContext',()=>({useProtocolSelection:()=>({protocol:{recordId:'LPR-source'}})}))
vi.mock('../event-editor/EventEditorContext',()=>({useEventEditor:()=>({state:{runId:'RUN-one',events:[]}})}))
import {ProtocolLibrarySurface} from './ProtocolLibrarySurface'
afterEach(()=>{cleanup();vi.clearAllMocks();mocks.open=true;mocks.phase='incomplete';mocks.hasCard=true;mocks.working=publishWorking()})
it('reconciles a cached incomplete card with its stored native receipt and invalidates edited publication fields',async()=>{
 mocks.get.mockResolvedValue({runId:'RUN-one',resources:[],methods:[],source:{sourceId:'LPR-source',title:'Source',roles:{},parameters:[],steps:[],inputs:[],parameterTargets:[],parameterBindings:[]}})
 render(<ProtocolLibrarySurface><div>Deck</div></ProtocolLibrarySurface>)
 await waitFor(()=>expect(mocks.restore).toHaveBeenCalledWith('DRAFT-one'))
 const title=await screen.findByLabelText('Library method name');fireEvent.change(title,{target:{value:'Revised title'}})
 expect(mocks.invalidate).toHaveBeenCalledOnce();expect(mocks.save).toHaveBeenCalledWith('run:RUN-one',expect.objectContaining({dirty:true,working:expect.objectContaining({title:'Revised title'})}))
})

it('keeps a completed review closed when restoring a run after Back to deck',async()=>{
 mocks.open=false;mocks.phase='applied';mocks.get.mockResolvedValue({resources:[],methods:[]});
 render(<ProtocolLibrarySurface><div>Deck</div></ProtocolLibrarySurface>);
 await waitFor(()=>expect(mocks.save).toHaveBeenCalledWith('run:RUN-one',expect.objectContaining({open:false,draftId:'DRAFT-one'})));
 expect(screen.getByText('Deck')).toBeVisible();expect(screen.queryByLabelText('Reusable methods')).toBeNull();
});

it('offers the reviewed documentation-only classification and passes it into the publication proposal',async()=>{
 mocks.hasCard=false
 mocks.working={...publishWorking(),defaultUnrealizedToDocumentationOnly:true}
 mocks.get.mockResolvedValue({runId:'RUN-one',resources:[],methods:[],source:{sourceId:'LPR-source',title:'Source',roles:{},parameters:[],steps:[],inputs:[],parameterTargets:[],parameterBindings:[]}})
 render(<ProtocolLibrarySurface><div>Deck</div></ProtocolLibrarySurface>)
 const box=await screen.findByLabelText('Treat unrealized steps as documentation-only')
 expect((box as HTMLInputElement).checked).toBe(true)
 // Un-checking is a reviewed choice too: it saves the toggle back into the workstate.
 fireEvent.click(box)
 expect(mocks.save).toHaveBeenCalledWith('run:RUN-one',expect.objectContaining({working:expect.objectContaining({defaultUnrealizedToDocumentationOnly:false})}))
 fireEvent.click(screen.getByRole('button',{name:'Review publication'}))
 expect(mocks.propose).toHaveBeenCalledWith('protocol-publication',expect.objectContaining({operation:'publish-method',runId:'RUN-one',defaultUnrealizedToDocumentationOnly:true}))
})

it('offers the one-gesture attach-and-initialize option and passes it into the instantiation proposal',async()=>{
 mocks.hasCard=false
 mocks.working={operation:'instantiate-method',runId:'RUN-one',methodId:'PMI-1',methodRevisionRef:{id:'REV-1'},bindings:{},parameters:{},autoAttachAndInitPlan:true}
 mocks.get.mockResolvedValue({runId:'RUN-one',resources:[],methods:[{methodId:'PMI-1',title:'Saved method',revisionRef:{id:'REV-1'}}]})
 render(<ProtocolLibrarySurface><div>Deck</div></ProtocolLibrarySurface>)
 const box=await screen.findByLabelText('Attach this revision and initialize a fresh run plan in one review')
 expect((box as HTMLInputElement).checked).toBe(true)
 fireEvent.click(box)
 expect(mocks.save).toHaveBeenCalledWith('run:RUN-one',expect.objectContaining({working:expect.objectContaining({autoAttachAndInitPlan:false})}))
 fireEvent.click(screen.getByRole('button',{name:'Review plan'}))
 expect(mocks.propose).toHaveBeenCalledWith('protocol-instantiation',expect.objectContaining({operation:'instantiate-method',runId:'RUN-one',methodId:'PMI-1',autoAttachAndInitPlan:true}))
})
it('labels each parameter mapping target distinctly when one step carries several events on the same path (run-16 regression)',async()=>{
 mocks.hasCard=false
 mocks.get.mockResolvedValue({runId:'RUN-one',resources:[],methods:[],source:{sourceId:'LPR-source',title:'Source',roles:{},parameters:[{name:'transfer_volume',unit:'uL'}],steps:[],inputs:[],parameterTargets:[
  {stepId:'step-02',eventId:'EVT-a',path:'/details/volume/value',value:100},
  {stepId:'step-02',eventId:'EVT-b',path:'/details/volume/value',value:50},
 ],parameterBindings:[]}})
 render(<ProtocolLibrarySurface><div>Deck</div></ProtocolLibrarySurface>)
 fireEvent.click(await screen.findByText('Parameter mappings'))
 const selects=await screen.findAllByLabelText(/Parameter for step-02 \/details\/volume\/value/)
 expect(selects).toHaveLength(2)
 const labels=selects.map(select=>select.getAttribute('aria-label'))
 expect(new Set(labels).size, 'every mapping target owns a distinguishable control').toBe(2)
})
