import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {MemoryRouter,Route,Routes} from 'react-router-dom'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {AgentTaskProvider} from '../../agent/AgentTaskProvider'
import {agentTaskApi} from '../../shared/api/agentTaskClient'
import {apiClient,request} from '../../shared/api/client'
import {gcReviewApi} from './gcReviewClient'
import {GcReviewLegacyPage} from './GcReviewLegacyPage'

vi.mock('../../shared/shell',()=>({AppShell:({leftPane}:any)=><>{leftPane}</>}))
vi.mock('../../shared/shell/WorkspaceTabStrip',()=>({WorkspaceTabStrip:()=>null}))
vi.mock('../../shared/shell/OpenTabsContext',()=>({useOptionalOpenTabs:()=>null}))
vi.mock('../../agent/HarnessChatPane',()=>({HarnessChatPane:()=>null}))
vi.mock('../../agent/useSurfaceChat',()=>({useSurfaceChat:()=>({chat:{isStreaming:false,isThreadLoading:false}})}))
vi.mock('../../journeys/NativeJourneyMap',()=>({NativeJourneyMap:()=>null}))
vi.mock('../../shared/surfaces/registry',()=>({useSurfaceRegistry:()=>[]}))
vi.mock('../../shared/session/useWorkstateExecutor',()=>({useWorkstateExecutor:()=>({})}))
vi.mock('../../editor/taptab/RefCombobox',()=>({RefCombobox:()=>null}))
vi.mock('../../analysis/ChromatogramView',()=>({ChromatogramView:()=>null}))
vi.mock('./GcSampleComparison',()=>({GcSampleComparison:()=>null}))
vi.mock('./gcReviewClient',()=>({gcReviewApi:{load:vi.fn()}}))
vi.mock('../../shared/api/client',()=>({request:vi.fn(),apiClient:{getAnalysisRun:vi.fn(),getRecord:vi.fn(),getGcCompoundLibraries:vi.fn(),getNativeDraft:vi.fn()}}))
vi.mock('../../shared/api/agentTaskClient',()=>({agentTaskApi:{continuation:vi.fn(),get:vi.fn(),advance:vi.fn(),update:vi.fn(),compileReview:vi.fn(),save:vi.fn()}}))

const tuple={draftId:'DRAFT-GC',revision:1,reviewHash:'native-review'}
const compound=(i:number)=>({kind:'ontology',id:'FAME-LOCAL:compound-'+i,namespace:'FAME-LOCAL',label:'C'+i+':0 compound '+i})
const original=Array.from({length:36},(_,i)=>({label:compound(i+1).label,compound_ref:compound(i+1),expected_rt_min:i+1,rt_window_min:.15,assignment_state:'provisional',provenance:{source_run_ref:{id:'ANR-GC'},source_peak_label:String(i+1)}}))
const rows=original.map((a,i)=>({peak:i+1,rt_min:a.expected_rt_min,area_pa_min:12,flags:[]}))
const policy={title:'GC',methodNotes:'Fixture',parameterSchema:{type:'object',properties:{}},assignmentSchema:{properties:{rtWindowMin:{default:.15}}},outputs:{signal:'signal',peaks:'peaks'},peakFields:{id:'peak',rt:'rt_min',area:'area_pa_min',height:'height_pa',flags:'flags',saturated:'saturated'},peakColumns:[]}
let state:any,stored:any[],releaseSave:()=>void,saveGate:Promise<void>,intents:Record<string,any>[]
const action=()=>state.state.tasks[0].actions[0]
const copy=(value:any)=>structuredClone(value)
beforeEach(()=>{
 vi.mocked(agentTaskApi.continuation).mockResolvedValue({source:{taskId:'TASK-GC',actionId:'ACTION-GC'},lifecycle:{acceptedOutputs:{},destinations:[]}} as any)
 stored=copy(original);intents=[];saveGate=new Promise(resolve=>{releaseSave=resolve})
 const binding={endpoint:'event-editor',threadId:'gc-thread',scope:'RUN-GC'}
 state={state:{conversationId:'CNV-GC',revision:1,activeTaskId:'TASK-GC',binding,tasks:[{taskId:'TASK-GC',status:'waiting',context:{},currentActionId:'ACTION-GC',actions:[{actionId:'ACTION-GC',adapterId:'gc-review',status:'pending',revision:1,input:{runId:'RUN-GC'},workingValues:{fields:{measurementId:'MSR-GC','gc.selectedRunId':'ANR-GC','gc.parameters':{},'gc.draftNames':{},'gc.clearedNames':{}}}}]}]},projection:{route:'/runs/RUN-GC/gc?agentConversation=CNV-GC&agentTask=TASK-GC&agentAction=ACTION-GC',originRoute:'/runs/RUN-GC',taskId:'TASK-GC',binding}}
 vi.mocked(agentTaskApi.get).mockImplementation(async()=>copy(state))
 vi.mocked(agentTaskApi.advance).mockImplementation(async()=>copy(state))
 vi.mocked(agentTaskApi.update).mockImplementation(async(_id,input)=>{action().workingValues=copy(input.workingValues);action().revision++;state.state.revision++;return copy(state)})
 vi.mocked(agentTaskApi.compileReview).mockImplementation(async(_id,input)=>{
  intents.push(copy(input.intent));action().review=tuple;action().workingValues.reviewBaseline=copy(action().workingValues.fields);action().workingValues.pendingCompile={intent:input.intent};
  action().workingValues.fields['gc.draftNames']=Object.fromEntries((input.intent.assignments as any[]).map((a:any)=>[a.peak,{peak:a.peak,sourceRunId:'ANR-GC',compoundRef:a.compoundRef,state:a.assignmentState==='verified'?'confirmed':'suggested',rtWindowMin:a.rtWindowMin}]))
  state.state.revision++;action().revision++;return {view:copy(state),compiled:{...tuple,canAccept:true,diagnostics:[],result:{}}} as any
 })
 vi.mocked(agentTaskApi.save).mockImplementation(async()=>{
  await saveGate
  stored=intents.at(-1)!.assignments.map((a:any)=>({...copy(original[a.peak-1]),assignment_state:a.assignmentState,compound_ref:a.compoundRef}))
  delete action().review;action().workingValues={...action().workingValues,fields:{...action().workingValues.fields,'gc.draftNames':{},'gc.clearedNames':{}},nativeReview:null,pendingCompile:null,reviewBaseline:null,lastAccepted:{review:tuple,operation:'identify-gc-standard',result:{methodRevisionId:'REV-SAVED',completion:{reviewed:true}}}};state.state.revision++;action().revision++;return copy(state)
 })
 vi.mocked(apiClient.getNativeDraft).mockResolvedValue({status:'review',input:{adapter:'gc-review'},compiled:{...tuple,canAccept:true,diagnostics:[],result:{}}} as any)
 action().workingValues.fields['standard.libraryId']='fixture-standard'
 vi.mocked(apiClient.getGcCompoundLibraries).mockResolvedValue({libraries:[{id:'fixture-standard',name:'Fixture standard',candidates:original.map(a=>({compoundId:a.compound_ref.id,name:a.label}))}]} as any)
 vi.mocked(apiClient.getAnalysisRun).mockResolvedValue({record:{recordId:'ANR-GC',payload:{status:'succeeded',outputManifest:{artifactRefs:{signal:{artifactRecordId:'AOUT-SIGNAL'},peaks:{artifactRecordId:'AOUT-PEAKS'}}}}}} as any)
 vi.mocked(apiClient.getRecord).mockImplementation(async id=>({recordId:id,payload:{name:id,dataKind:'table',inlineValue:id==='AOUT-PEAKS'?{rows,columns:[]}:{axis:[0,40],values:[0,0]}}}) as any)
 vi.mocked(gcReviewApi.load).mockImplementation(async()=>({entry:{recordId:'ISEN-GC',payload:{}},method:{recordId:'GCM-GC',payload:{analysis:{compound_assignments:copy(stored)}}},package:{recordId:'ACQP-GC',payload:{}},runs:[{recordId:'ANR-GC',status:'succeeded',title:'GC'}],policy}) as any)
 vi.mocked(request).mockResolvedValue({run:{recordId:'RUN-GC',payload:{title:'Standard'}},measurements:[{recordId:'MSR-GC',payload:{}}],methods:[],packages:[],entries:[],policy:{sourceDocumentRoles:[]}})
 sessionStorage.clear()
})
afterEach(()=>{cleanup();vi.resetAllMocks();sessionStorage.clear()})
function mount(){return render(<MemoryRouter initialEntries={[state.projection.route]}><AgentTaskProvider><Routes><Route path="/runs/:runId/gc" element={<GcReviewLegacyPage/>}/></Routes></AgentTaskProvider></MemoryRouter>)}

it('reopens a completed bookmarked review at the frozen standard version with saved statuses and no editable owner',async()=>{
 state.state.activeTaskId=null;state.state.tasks[0].status='completed';delete state.state.tasks[0].currentActionId;action().status='consumed';state.projection.route='/runs/RUN-GC/gc?agentConversation=CNV-GC&agentTask=TASK-GC';state.projection.componentSourceActionId='ACTION-GC'
 // A later completed review of the same run must not replace this bookmark.
 state.state.tasks.push({...copy(state.state.tasks[0]),taskId:'TASK-LATER',actions:[{...copy(action()),actionId:'ACTION-LATER'}]})
 vi.mocked(agentTaskApi.continuation).mockResolvedValue({source:{taskId:'TASK-GC',actionId:'ACTION-GC',component:'gc-review',title:'GC standard review',status:'consumed'},lifecycle:{acceptedOutputs:{annotatedStandard:{status:'ready',value:{id:'GCSTD-existing',revisionRef:{id:'REV-existing'}}}},destinations:[{id:'compare-multiple-samples',status:'ready',transitionSupported:true,evidenceHash:'frozen'}]},resumeAvailable:false} as any)
 vi.mocked(apiClient.getRecord).mockResolvedValue({recordId:'REV-existing',payload:{kind:'record-revision',snapshot:{kind:'gc-annotated-standard',title:'Original reviewed standard',assignments:original.map(a=>({...a,assignment_state:'verified'})),unavailable:[{label:'C4:0 butyrate',reason:'Buried in solvent front'}],orderingAssumption:'Scientist-declared order',limitations:['This standard does not establish calibration.']}}} as any)
 mount();expect(await screen.findByRole('heading',{name:'Original reviewed standard'})).toBeTruthy();expect(agentTaskApi.continuation).toHaveBeenCalledWith('CNV-GC',{taskId:'TASK-GC',actionId:'ACTION-GC'});expect(screen.getAllByText('Confirmed by scientist')).toHaveLength(36);expect(screen.getByText('C4:0 butyrate: Buried in solvent front')).toBeTruthy();expect(screen.getByRole('button',{name:'Compare multiple samples'})).toBeEnabled();expect(screen.queryByRole('button',{name:'Resume standard edits'})).toBeNull();expect(agentTaskApi.compileReview).not.toHaveBeenCalled();expect(agentTaskApi.save).not.toHaveBeenCalled();expect(agentTaskApi.update).not.toHaveBeenCalled()
})

it('saves 36 confirmations with one deliberate click, no temporary acceptance popup, and retains saved rows after reload',async()=>{
 const rendered=mount();await screen.findByRole('button',{name:'Confirm all suggested'})
 fireEvent.click(screen.getByRole('button',{name:'Confirm all suggested'}))
 await waitFor(()=>expect(Object.values(action().workingValues.fields['gc.draftNames']).filter((v:any)=>v.state==='confirmed')).toHaveLength(36))
 expect(screen.getByText('36 status changes: suggested → confirmed.')).toBeVisible()
 const writesBeforeSave=vi.mocked(agentTaskApi.update).mock.calls.length
 fireEvent.click(screen.getByRole('button',{name:/Save names & finish standard/}))
 await waitFor(()=>expect(agentTaskApi.save).toHaveBeenCalledOnce())
 expect(screen.queryByRole('button',{name:'Accept assignments and save'})).toBeNull()
 expect(screen.queryByRole('region',{name:'Review proposed form changes'})).toBeNull()
 expect(intents).toHaveLength(1);expect(intents[0].assignments.every((a:any)=>a.assignmentState==='verified')).toBe(true)
 await act(async()=>releaseSave());await screen.findByText(/standard is marked reviewed/)
 await waitFor(()=>expect(screen.queryByText(/not saved/)).toBeNull())
 expect(agentTaskApi.update).toHaveBeenCalledTimes(writesBeforeSave)
 expect(stored.every(a=>a.assignment_state==='verified')).toBe(true)
 rendered.unmount();mount();await screen.findByRole('button',{name:'Confirm all suggested'})
 expect(screen.getByText(/36 of 36 peaks assigned.*36 confirmed/)).toBeVisible()
 expect(Object.keys(action().workingValues.fields['gc.draftNames'])).toHaveLength(0)
 expect(agentTaskApi.save).toHaveBeenCalledOnce()
 expect(screen.getByRole('button',{name:'Confirm all suggested'})).toBeDisabled()
})

it('keeps a restored proposal explicit, shows its status changes against saved facts, and saves only after acceptance',async()=>{
 const assignments=original.map((a,i)=>({peak:i+1,compoundRef:a.compound_ref,assignmentState:'verified',rtWindowMin:.15}))
 intents.push({operation:'identify-gc-standard',assignments});action().review=tuple;action().workingValues.pendingCompile={intent:intents[0]}
 action().workingValues.fields['gc.draftNames']=Object.fromEntries(assignments.map(a=>[a.peak,{...a,state:'confirmed',sourceRunId:'ANR-GC'}]))
 // Manual confirmations may already be in the review's working baseline.
 // The change list must still compare with the persisted suggested statuses.
 action().workingValues.reviewBaseline=copy(action().workingValues.fields)
 mount();await screen.findByRole('button',{name:'Accept assignments and save'})
 expect(screen.getByText('36 status changes: suggested → confirmed.')).toBeVisible()
 expect(agentTaskApi.save).not.toHaveBeenCalled()
 fireEvent.click(screen.getByText('Inspect changes to 36 peaks'))
 expect(screen.getByText('Peak 1 · C1:0 compound 1')).toBeVisible()
 await act(async()=>releaseSave());fireEvent.click(screen.getByRole('button',{name:'Accept assignments and save'}))
 await waitFor(()=>expect(stored.every(a=>a.assignment_state==='verified')).toBe(true))
 await waitFor(()=>expect(screen.queryByRole('region',{name:'Review proposed form changes'})).toBeNull())
 expect(agentTaskApi.save).toHaveBeenCalledOnce()
})
