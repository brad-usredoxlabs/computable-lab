import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {MemoryRouter,Route,Routes} from 'react-router-dom'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {GcAnalysisPage} from './GcAnalysisPage'
import {apiClient} from '../../shared/api/client'
const mock=vi.hoisted(()=>({controller:null as any,request:vi.fn(),getRecord:vi.fn(),send:vi.fn(),review:vi.fn(),save:vi.fn()}))
vi.mock('../../agent/AgentTaskProvider',()=>({useAgentTask:()=>mock.controller}))
vi.mock('../../agent/useSurfaceChat',()=>({useSurfaceChat:()=>({chat:{isStreaming:false,isThreadLoading:false,sendPrompt:mock.send}})}))
vi.mock('../../shared/shell',()=>({AppShell:({leftPane}:any)=><>{leftPane}</>}))
vi.mock('../../shared/shell/WorkspaceTabStrip',()=>({WorkspaceTabStrip:()=>null}))
vi.mock('../../shared/shell/OpenTabsContext',()=>({useOptionalOpenTabs:()=>null}))
vi.mock('../../agent/HarnessChatPane',()=>({HarnessChatPane:()=>null}))
vi.mock('../../shared/surfaces/registry',()=>({useSurfaceRegistry:()=>[]}))
vi.mock('../../shared/session/useWorkstateExecutor',()=>({useWorkstateExecutor:()=>({})}))
vi.mock('../../shared/api/client',()=>({request:mock.request,apiClient:{getRecord:mock.getRecord,getAnalysisRun:vi.fn(),getGcCompoundLibraries:vi.fn().mockResolvedValue({libraries:[]}),listStorageDevices:vi.fn().mockResolvedValue({devices:[]})}}))
vi.mock('../../shared/ai/useWorkstateProposalFlow',()=>({useWorkstateProposalFlow:()=>({card:null,invalidateWorkstate:vi.fn(),proposeWorkstate:mock.review})}))
vi.mock('../../journeys/useTaskDecision',()=>({useTaskDecision:()=>mock.save}))
vi.mock('./useGcNativeReview',()=>({useGcNativeReview:()=>{}}))
vi.mock('./GcIntegrationReview',()=>({GcIntegrationReview:()=><p>Editable integration owner</p>}))
vi.mock('./gcReviewClient',()=>({gcReviewApi:{load:vi.fn().mockResolvedValue(null)}}))
vi.mock('../../editor/taptab/RefCombobox',()=>({RefCombobox:()=>null}))
vi.mock('../../analysis/ChromatogramView',()=>({ChromatogramView:()=>null}))
const pin=(id:string)=>({id,revisionRef:{id:'REV-'+id}}),standard=pin('GCSTD-OLD'),collection=pin('GCCOL-SAVED'),comparison=pin('GCCMP-SAVED')
const steps=['standard','collection','integrate','matches','comparison','report'],labels=['Select standard','Collect samples','Prepare integrations','Review peak matches','Compare samples','Publish and export']
const journey={id:'journey',title:'Retained analysis',definitionId:'gc-analysis',definitionVersion:1,status:'completed',lanes:[{id:'main',label:'GC Analysis',steps:steps.map((id,i)=>({id,label:labels[i],description:labels[i],board:'gc-analysis-'+id,status:'completed',completion:'saved',execution:'idle',freshness:'current',sources:[],canOpen:true}))}]}
const fields={'analysis.annotatedStandardRef':standard,'analysis.collectionRef':collection,'analysis.matrixRef':comparison,'analysis.collectionDraft':[]}
let action:any,view:any
function inspection(){return {collectionRef:collection,evidenceHash:'fixed',matrixDiagnostic:'',selectedPeaks:[1],matches:[{sampleId:'one',standardPeak:1,samplePeak:1}],compounds:[{standardPeak:1,label:'C6:0 caproate',rtMin:1,rtWindowMin:.1,supported:true,diagnostic:''}],samples:[{id:'one',label:'One',state:'ready',diagnostic:'',rows:[{peak:1,rt_min:1,area_pa_min:20}]}],policy:{defaultMetric:'selected_area_percent',interpretation:'Within-sample areas only',metrics:[{id:'selected_area_percent',label:'Selected areas',unit:'%',definition:'Selected-area denominator'},{id:'area_pa_min',label:'Area',unit:'pA·min',definition:'Measured area'}]},saved:{ref:comparison,title:'Saved matches',notes:'Reviewed sources',selectedPeaks:[1],matches:[{sampleId:'one',standardPeak:1,samplePeak:1}]},matrix:{columns:[{id:'one',label:'One',role:'sample',denominator:20,diagnostic:''}],rows:[{standardPeak:1,label:'C6:0 caproate',cells:{one:{peak:1,state:'matched',diagnostic:'',selected_area_percent:100,area_pa_min:20}}}]}}}
beforeEach(()=>{
 vi.clearAllMocks();action={actionId:'ACTION-OLD',adapterId:'gc-analysis',status:'consumed',input:{runId:'RUN-TEST'},workingValues:{fields}};view={run:{recordId:'RUN-TEST',payload:{title:'Analysis'}},measurements:[],jobs:[],reports:[{ref:pin('GCRPT-SAVED'),title:'Published report',available:true}],sampleCollections:[{recordId:collection.id,ref:collection,payload:{title:'Saved members',annotatedStandardRef:standard,samples:[{id:'one',label:'One',state:'ready',measurementRef:pin('MSR-ONE'),integrationRef:pin('ANR-ONE'),available:true,attempts:[]}]}}],annotatedStandards:[{recordId:standard.id,ref:standard,available:true,payload:{title:'Original standard',assignments:[]}}],sampleSources:[],comparisons:[],policy:{requiredAttestations:[]}}
 mock.controller={view:{state:{conversationId:'CNV',revision:1,activeTaskId:null,binding:{endpoint:'event-editor',scope:'RUN-TEST'},tasks:[{taskId:'TASK-OLD',status:'completed',actions:[action]}]},projection:{taskId:'TASK-OLD',componentSourceActionId:action.actionId}},loading:false,update:vi.fn(),beginEdit:vi.fn(),returnToCurrent:vi.fn(),saveInput:mock.save}
 mock.request.mockImplementation(async(path:string)=>path.startsWith('/journey/')?journey:path.endsWith('/gc-comparison/inspect')?inspection():path.endsWith('/gc-report/inspect')?{completeness:'complete',summary:'Complete report',metric:{definition:'Selected areas'}}:path.endsWith('/gc-review')?{run:view.run,measurements:[],methods:[],packages:[],entries:[],policy:{sourceDocumentRoles:[]}}:view)
 mock.getRecord.mockImplementation(async(id:string)=>({recordId:id,payload:{kind:'record-revision',snapshot:id==='REV-GCSTD-OLD'?{kind:'gc-annotated-standard',title:'Frozen standard',assignments:[]}:{kind:'analysis-run',id:'ANR-ONE',status:'succeeded',parameters:{peak_width_s:9},outputManifest:{},engineProvenance:{engineRecordId:'ENG-SAVED'}}}}))
})
afterEach(cleanup)
function mount(route='/runs/RUN-TEST/analysis?agentConversation=CNV&agentTask=TASK-OLD'){return render(<MemoryRouter initialEntries={[route]}><Routes><Route path="/runs/:runId/analysis" element={<GcAnalysisPage/>}/></Routes></MemoryRouter>)}
it('opens every completed journey board without mounting an editor or changing the selected task, and retains metric inspection and downloads',async()=>{
 // A later review for the same run must not replace the bookmarked action.
 mock.controller.view.state.tasks.push({taskId:'TASK-LATER',status:'completed',actions:[{...action,actionId:'ACTION-LATER'}]});mount()
 await screen.findByRole('heading',{name:'Frozen standard'});await screen.findByRole('table',{name:/Saved comparison/});await screen.findByRole('button',{name:'Publish and export Done'});expect(screen.queryByText('Editable integration owner')).toBeNull()
 for(let i=0;i<steps.length;i++){fireEvent.click(screen.getByRole('button',{name:labels[i]+' Done'}));fireEvent.click(await screen.findByRole('button',{name:'Open '+labels[i]}));expect(document.querySelector(`[data-journey-board="gc-analysis-${steps[i]}"]`)).toHaveFocus()}
 expect(screen.getByRole('button',{name:'Review comparison'})).toBeDisabled();fireEvent.change(screen.getByLabelText('GC comparison field'),{target:{value:'area_pa_min'}});expect(screen.getByRole('cell',{name:'C6:0 caproate, One: 20.000 pA·min'})).toBeVisible();expect(screen.getByRole('button',{name:'Download CSV'})).toBeEnabled()
 expect(mock.review).not.toHaveBeenCalled();expect(mock.save).not.toHaveBeenCalled();expect(mock.controller.update).not.toHaveBeenCalled();expect(mock.request.mock.calls.filter(([p]:any)=>String(p).startsWith('/journey/')).every(([p]:any)=>String(p).includes('actionId=ACTION-OLD'))).toBe(true)
})
it('renders the collection workflow and all six registered boards on the active owner, keeping calibration optional',async()=>{
 action.status='pending';mock.controller.view.state.activeTaskId='TASK-OLD';mock.controller.view.state.tasks[0].currentActionId=action.actionId;mock.controller.interaction={...action,workingValues:action.workingValues};mount();await screen.findByTestId('gc-analysis-page');await screen.findByRole('heading',{name:'Sample collection'});await screen.findByRole('table',{name:/Saved comparison/});for(const id of steps)expect(document.querySelector(`[data-journey-board="gc-analysis-${id}"]`)).toBeTruthy();expect(screen.queryByLabelText('Stock concentration (ng/µL)')).toBeNull();expect(mock.save).not.toHaveBeenCalled()
})
it('allows independent conversation entry before a standard is selected without inventing a ready comparison',async()=>{
 mock.controller.view=null;mount('/runs/RUN-TEST/analysis');const start=await screen.findByRole('button',{name:'Start GC Analysis in conversation'});fireEvent.click(start);expect(mock.send).toHaveBeenCalledWith(expect.stringContaining('Open GC Analysis'));expect(mock.review).not.toHaveBeenCalled();expect(mock.save).not.toHaveBeenCalled()
})
it('refuses historical source details when access to the selected standard or sample evidence is lost',async()=>{
 view.annotatedStandards[0].available=false;view.annotatedStandards[0].diagnostic='Standard source access revoked.';view.sampleCollections[0].payload.samples[0].available=false;view.sampleCollections[0].payload.samples[0].diagnostic='Sample source access revoked.'
 const request=mock.request.getMockImplementation()!;mock.request.mockImplementation((path:string,...args:any[])=>path.endsWith('/gc-comparison/inspect')?Promise.reject(new Error('Comparison source access revoked.')):request(path,...args));mount();await screen.findByText('Standard source access revoked.');await screen.findByText('Comparison source access revoked.');expect(mock.getRecord).not.toHaveBeenCalled();expect(mock.save).not.toHaveBeenCalled()
})

it('does not read optional pairwise artifacts for the primary collection workflow',async()=>{
 action.status='pending';action.workingValues.fields={...fields,'analysis.standardRunId':'ANR-standard','analysis.sampleRunId':'ANR-queued'};mock.controller.view.state.activeTaskId='TASK-OLD';mock.controller.view.state.tasks[0].currentActionId=action.actionId;mock.controller.interaction={...action,workingValues:action.workingValues};mount();await screen.findByRole('heading',{name:'Sample collection'});expect(apiClient.getAnalysisRun).not.toHaveBeenCalled();
})
it('does not request an undefined peak artifact while a pairwise integration is queued',async()=>{
 action.status='pending';action.workingValues.fields={'analysis.standardRunId':'ANR-queued','analysis.sampleRunId':'ANR-queued'};mock.controller.view.state.activeTaskId='TASK-OLD';mock.controller.view.state.tasks[0].currentActionId=action.actionId;mock.controller.interaction={...action,workingValues:action.workingValues};vi.mocked(apiClient.getAnalysisRun).mockResolvedValue({record:{recordId:'ANR-queued',payload:{status:'queued'}}} as any);mount();await screen.findByRole('heading',{name:'Sample collection'});await waitFor(()=>expect(apiClient.getAnalysisRun).toHaveBeenCalledWith('ANR-queued'));expect(mock.getRecord).not.toHaveBeenCalledWith('undefined');expect(mock.getRecord).not.toHaveBeenCalled();
})

it('restores a visible collection-save receipt from server state without accepting or integrating again',async()=>{
 action.status='pending';mock.controller.view.state.activeTaskId='TASK-OLD';mock.controller.view.state.tasks[0].currentActionId=action.actionId;mock.controller.interaction={...action,workingValues:{...action.workingValues,lastAccepted:{operation:'save-gc-sample-collection',result:{collectionTitle:'202610-Butters',sampleInputs:Array.from({length:5},(_,i)=>({measurementId:'MSR-'+i}))}}}};mount();expect(await screen.findByTestId('gc-collection-save-receipt')).toHaveTextContent('Saved collection 202610-Butters with 5 samples.');expect(mock.save).not.toHaveBeenCalled();expect(mock.review).not.toHaveBeenCalled()
})
