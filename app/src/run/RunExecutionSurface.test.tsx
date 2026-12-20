import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {useState} from 'react'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
const mocks=vi.hoisted(()=>({get:vi.fn(),restore:vi.fn(async()=>{}),propose:vi.fn(async()=>{}),invalidate:vi.fn(),save:vi.fn(),card:null as unknown,metadata:{working:{} as Record<string,unknown>,draftId:'DRAFT-execution'},onTabsSave:undefined as undefined|((next:unknown)=>void)}))
vi.mock('../shared/api/client',()=>({apiClient:{getRunExecution:mocks.get,getNativeDraft:vi.fn(async()=>({input:{intent:{runId:'RUN-one'}}}))}}))
vi.mock('../shared/shell/OpenTabsContext',()=>({useOptionalOpenTabs:()=>({state:{tabs:[{tab:{id:'run:RUN-one',kind:'run',runId:'RUN-one',runExecution:mocks.metadata}}]},setRunExecution:(id:string,next:unknown)=>{mocks.save(id,next);mocks.metadata=next as typeof mocks.metadata;mocks.onTabsSave?.(next)}})}))
vi.mock('../shared/context/AiPanelContext',()=>({useOptionalAiPanel:()=>({proposalFlow:{card:mocks.card,restoreNativeDraft:mocks.restore,proposeWorkstate:mocks.propose,invalidateWorkstate:mocks.invalidate}})}))
vi.mock('../event-editor/EventEditorContext',()=>({useEventEditor:()=>({state:{events:[{eventId:'planned',event_type:'other',details:{description:'Reviewed operation'}}]}})}))
vi.mock('../event-editor/right-pane/ai/WorkstateProposalCard',()=>({WorkstateProposalCard:()=>null}))
import {RunExecutionSurface} from './RunExecutionSurface'
beforeEach(()=>{const getRandomValues=crypto.getRandomValues.bind(crypto);vi.stubGlobal('crypto',{getRandomValues})})
afterEach(()=>{cleanup();vi.clearAllMocks();mocks.card=null;mocks.metadata.working={};mocks.onTabsSave=undefined;vi.unstubAllGlobals()})
const view={runId:'RUN-one',legacyStatus:'planned',plan:{id:'EVG-one',events:[{eventId:'planned',event_type:'other',details:{description:'Reviewed operation'}}],labwares:[]},attempts:[],pendingReviews:[],backendAttempts:[],milestones:{planned:{label:'Planned',verified:true},executed:{label:'Executed',verified:false},analyzed:{label:'Analyzed',verified:false}},analysis:{available:false,reason:'Accepted analysis contracts are unavailable'}}
it('restores the exact native review and treats opening execution as a read',async()=>{
 mocks.get.mockResolvedValue(view);render(<MemoryRouter initialEntries={['/runs/RUN-one?mode=execute']}><RunExecutionSurface runId="RUN-one" active><span>Deck</span></RunExecutionSurface></MemoryRouter>)
 await waitFor(()=>expect(mocks.restore).toHaveBeenCalledWith('DRAFT-execution'));await screen.findByText('Review execution start');expect(mocks.propose).not.toHaveBeenCalled();expect(screen.getByTestId('milestone-executed')).toHaveAttribute('data-verified','false');expect(screen.getByTestId('milestone-analyzed')).toHaveAttribute('data-verified','false');
 fireEvent.click(screen.getByRole('button',{name:'Review execution start'}));await waitFor(()=>expect(mocks.propose).toHaveBeenCalledWith('run-execution',expect.objectContaining({operation:'start-execution',runId:'RUN-one'})));
})
it('does not restore an old execution review over a design or library review',async()=>{
 mocks.get.mockResolvedValue(view);render(<MemoryRouter><RunExecutionSurface runId="RUN-one" active={false}><span>Deck</span></RunExecutionSurface></MemoryRouter>);expect(screen.getByText('Deck')).toBeVisible();expect(mocks.restore).not.toHaveBeenCalled();expect(mocks.get).not.toHaveBeenCalled();
})

it('records actuals through labeled unit-aware fields and a date/time control — no hand-written JSON or ISO required (criterion 5)',async()=>{
 const plan={id:'EVG-one',events:[{eventId:'inc',event_type:'incubate',details:{labwareInstanceId:{id:'LW-1'},duration:'45',temperature:{value:37,unit:'C'}}}],labwares:[]};
 mocks.get.mockResolvedValue({...view,plan,activeAttemptId:'EXR-one',attempts:[{attemptId:'EXR-one',state:'running',status:'running',operator:'USR-one',history:[],plan,actual:{events:[],labwares:[]},outcomes:[],coherent:true,planRef:{id:'EVG-one',revisionRef:{id:'REV-one'}}}]});
 // The real OpenTabsProvider re-renders on setRunExecution; the mock mirrors
 // that by bumping a parent state so edited actuals flow back into the surface.
 // (The parent must OWN the surface element — a stable `children` reference
 // would let React bail out of the subtree.)
 let bump!:()=>void;const Host=()=>{const [,set]=useState(0);bump=()=>{set((n:number)=>n+1)};return <RunExecutionSurface runId="RUN-one" active><span>Deck</span></RunExecutionSurface>}
 mocks.onTabsSave=()=>bump?.()
 render(<MemoryRouter><Host/></MemoryRouter>);
 // The date/time control is a real control with an explicit timezone statement.
 const observed=await screen.findByLabelText('Observed at');
 expect(observed).toHaveAttribute('type','datetime-local');
 expect(screen.getByTestId('observed-timezone').textContent).toMatch(/Timezone:/);
 // Labeled, unit-aware fields exist for the planned scientific values.
 expect(screen.getByLabelText('Actual Duration')).toBeTruthy();
 expect(screen.getByLabelText('Actual Duration')).toHaveValue(45);
 expect(screen.getByLabelText('Actual Temperature')).toHaveValue(37);
 expect(screen.getByLabelText('Temperature unit')).toHaveValue('C');
 // The biologist edits through the labeled fields; the raw JSON textarea is
 // OPTIONAL technical detail only (collapsed behind its summary).
 fireEvent.change(screen.getByLabelText('Actual Duration'),{target:{value:'48'}});
 fireEvent.change(screen.getByLabelText('Actual Temperature'),{target:{value:'37.1'}});
 fireEvent.click(screen.getByRole('button',{name:'Review completed outcome'}));
 await waitFor(()=>expect(mocks.propose).toHaveBeenCalledWith('run-execution',expect.objectContaining({operation:'record-outcome',eventId:'inc',actualDetails:expect.objectContaining({duration:48,temperature:expect.objectContaining({value:37.1,unit:'C'})})})));
})
it('retains incomplete scientific JSON in the native field and sends it to the compiler for a diagnostic',async()=>{
 const plan=view.plan;mocks.metadata.working={operation:'record-outcome',eventId:'planned',actualDetails:'{"description":'};mocks.get.mockResolvedValue({...view,activeAttemptId:'EXR-one',attempts:[{attemptId:'EXR-one',state:'running',status:'running',operator:'USR-one',history:[],plan,actual:{events:[],labwares:[]},outcomes:[],coherent:true,planRef:{id:'EVG-one',revisionRef:{id:'REV-one'}}}]});
 render(<MemoryRouter><RunExecutionSurface runId="RUN-one" active><span>Deck</span></RunExecutionSurface></MemoryRouter>);
 await waitFor(()=>expect(screen.getByLabelText('Actual scientific values')).toHaveValue('{"description":'));fireEvent.click(screen.getByRole('button',{name:'Review completed outcome'}));await waitFor(()=>expect(mocks.propose).toHaveBeenCalledWith('run-execution',expect.objectContaining({actualDetails:'{"description":'})));
})
