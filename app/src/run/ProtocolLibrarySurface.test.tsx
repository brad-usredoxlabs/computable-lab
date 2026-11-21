import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
const mocks=vi.hoisted(()=>({restore:vi.fn(async()=>{}),invalidate:vi.fn(),save:vi.fn(),get:vi.fn(),open:true,phase:'incomplete' as 'incomplete'|'applied'}))
vi.mock('../shared/surfaces/registry',()=>({useSurfaceRegistry:()=>[]}))
vi.mock('../event-editor/right-pane/ai/WorkstateProposalCard',()=>({WorkstateProposalCard:()=>null}))
vi.mock('../shared/api/client',()=>({apiClient:{getProtocolLibrary:mocks.get,getNativeDraft:vi.fn(async()=>({input:{intent:{runId:'RUN-one'}}}))}}))
vi.mock('../shared/shell/OpenTabsContext',()=>({useOptionalOpenTabs:()=>({state:{tabs:[{tab:{id:'run:RUN-one',kind:'run',runId:'RUN-one',protocolLibrary:{open:mocks.open,draftId:'DRAFT-one',dirty:false,working:{operation:'publish-method',runId:'RUN-one',sourceId:'LPR-source',title:'Reviewed recipe',rationale:'Reuse',roleAssignments:[]}}}}]},setProtocolLibrary:mocks.save})}))
vi.mock('../shared/context/AiPanelContext',()=>({useOptionalAiPanel:()=>({proposalFlow:{card:{adapter:'protocol-publication',phase:mocks.phase,draftId:'DRAFT-one',revision:1},restoreNativeDraft:mocks.restore,invalidateWorkstate:mocks.invalidate}})}))
vi.mock('../event-editor/protocol/ProtocolSelectionContext',()=>({useProtocolSelection:()=>({protocol:{recordId:'LPR-source'}})}))
vi.mock('../event-editor/EventEditorContext',()=>({useEventEditor:()=>({state:{runId:'RUN-one',events:[]}})}))
import {ProtocolLibrarySurface} from './ProtocolLibrarySurface'
afterEach(()=>{cleanup();vi.clearAllMocks();mocks.open=true;mocks.phase='incomplete'})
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
