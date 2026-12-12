import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {useGcAnalysisSave} from './useGcAnalysisSave';
import {GcAnalysisSaveReview,FrozenAnalysisValues} from './GcAnalysisSaveReview';
const mock=vi.hoisted(()=>({task:null as any,model:null as any,signature:vi.fn()}));
vi.mock('../../../agent/AgentTaskProvider',()=>({useAgentTask:()=>mock.task}));
vi.mock('../../../shared/api/client',()=>({apiClient:{createSignature:mock.signature},request:vi.fn()}));
const pin=(id:string)=>({kind:'record',type:'analysis-decision',id,revisionRef:{kind:'record',type:'record-revision',id:'REV-'+id}});
function snapshot(){return {title:'Tuesday samples',notes:'Selected measured areas',configuration:{samples:[],excludedStandardPeaks:[]},standard:{status:'reviewed',source:{id:'std',label:'Reviewed standard',state:'current',bindings:{},parameters:{}}},samples:[{id:'one',label:'Butter',state:'current',bindings:{integrationRef:pin('ANR-original')},parameters:{baseline_window_s:8}},{id:'failed',label:'Failed sample',state:'unresolved',jobStatus:'failed',diagnostic:'Decoder failed',bindings:{}}],metric:{id:'area_pa_min',label:'Measured area',unit:'pA·min',definition:'Integrated signal above the saved baseline.'},includeStandard:true,completeness:'partial',unresolvedCells:1,interpretation:'Provisional measured RT correspondences.',issues:['Failed sample: Decoder failed'],unavailable:[],matrix:{columns:[{id:'one',label:'Butter',role:'sample',denominator:42},{id:'failed',label:'Failed sample',role:'sample'}],rows:[{standardPeak:1,label:'C6:0 caproate',cells:{one:{state:'matched',area_pa_min:12.34567891,diagnostic:''},failed:{state:'unresolved',area_pa_min:null,diagnostic:'Decoder failed'}}}]},matches:[],resultSelection:{},previousResults:{}}}
function setup(review=true,signature=false){
 const decision={ref:pin('ADCS-real'),workingVersion:1,evidenceHash:'frozen-evidence',decisionHash:'decision-exact',snapshot:snapshot(),policy:{additionalReview:review,canSave:true,authorized:true,authority:'run-operator',diagnostic:'',partialDisposition:'allow',signatureRequirements:signature?[{action:'approved',statement:'I approve these exact values.',ruleId:'required',reason:'Regulated assay.'}]:[]}};
 const scientificReview={...decision.snapshot,...decision,decisionRef:decision.ref};
 const compiled={draftId:'DRAFT-one',revision:1,reviewHash:'native-one',canAccept:true,diagnostics:[],result:{reportId:'GCRPT-one',reportRef:pin('GCRPT-one'),decisionHash:decision.decisionHash,evidenceHash:decision.evidenceHash,scientificReview}};
 mock.model={session:{id:'WKA-one',version:1},evidence:{evidenceHash:'frozen-evidence'},flush:vi.fn().mockResolvedValue(undefined)};
 mock.task={interaction:{actionId:'action-one',workingValues:{}},freezeAnalysis:vi.fn().mockResolvedValue(decision),draftTransport:{restore:vi.fn().mockResolvedValue(null),compile:vi.fn().mockResolvedValue(compiled),accept:vi.fn().mockResolvedValue(compiled.result),reject:vi.fn().mockResolvedValue(undefined)}};
 mock.signature.mockResolvedValue({signatureId:'SIG-authentic'});return {decision,compiled};
}
function Harness(){const save=useGcAnalysisSave(mock.model);return <><button onClick={()=>void save.start()} disabled={save.busy}>Save from viewer</button><p role="status">{save.notice}</p>{save.error&&!save.review&&<p role="alert">{save.error}</p>}{save.review&&<GcAnalysisSaveReview review={save.review} busy={save.busy} error={save.error} stale={save.stale} retry={save.retry} onBack={()=>void save.back()} onSave={password=>void save.confirm(password)}/>} {save.saved&&<section aria-label="Saved exact values"><FrozenAnalysisValues review={save.saved.scientificReview}/></section>}</>}
afterEach(()=>{cleanup();vi.clearAllMocks()});beforeEach(()=>{setup()});
it('saves ordinary deliberate intent directly without an extra confirmation card',async()=>{
 setup(false);render(<Harness/>);fireEvent.click(screen.getByText('Save from viewer'));await screen.findByText(/Analysis saved/);expect(screen.queryByRole('dialog')).toBeNull();expect(mock.task.draftTransport.accept).toHaveBeenCalledTimes(1);expect(mock.task.freezeAnalysis).toHaveBeenCalledWith(expect.objectContaining({evidenceHash:'frozen-evidence',expectedVersion:1}),expect.any(String));expect(mock.signature).not.toHaveBeenCalled();
});
it('shows the exact metric, denominator, partial scope and values once, then records explicit scientific acknowledgement',async()=>{
 render(<Harness/>);fireEvent.click(screen.getByText('Save from viewer'));await screen.findByRole('dialog',{name:'Save this GC analysis'});expect(mock.task.draftTransport.accept).not.toHaveBeenCalled();expect(screen.getByText('12.34567891')).toBeTruthy();expect(screen.getByText(/Selected area denominator: 42/)).toBeTruthy();expect(screen.getAllByText(/Decoder failed/).length).toBeGreaterThan(0);expect(screen.getByRole('columnheader',{name:'Contributing'})).toBeTruthy();expect(screen.getByRole('columnheader',{name:/Mean \(/})).toBeTruthy();expect(screen.getByRole('columnheader',{name:'CV (%)'})).toBeTruthy();
 // Background evidence changes do not change the final decision under review.
 mock.model.evidence={evidenceHash:'new-background-result'};fireEvent.click(screen.getByRole('button',{name:'Save analysis'}));await screen.findByText(/Analysis saved/);expect(mock.task.draftTransport.compile).toHaveBeenLastCalledWith({adapter:'gc-review',intent:{operation:'save-working-analysis',decisionRef:pin('ADCS-real'),acknowledgement:{decisionHash:'decision-exact'},signatureRefs:[]}});expect(screen.getByText('12.34567891')).toBeTruthy();
});
it('collects password only at final signature and never submits it in analysis or native draft intents',async()=>{
 setup(true,true);render(<Harness/>);fireEvent.click(screen.getByText('Save from viewer'));await screen.findByRole('dialog');const password=screen.getByLabelText('Password to sign this exact analysis');fireEvent.change(password,{target:{value:'ephemeral-secret'}});fireEvent.click(screen.getByRole('button',{name:'Sign and save analysis'}));await screen.findByText(/Analysis saved/);expect(mock.signature).toHaveBeenCalledWith({action:'approved',subjectRecordId:'ADCS-real',statement:'I approve these exact values.',password:'ephemeral-secret'});expect(mock.task.draftTransport.compile).toHaveBeenLastCalledWith(expect.objectContaining({intent:expect.objectContaining({signatureRefs:['SIG-authentic']})}));expect(JSON.stringify(mock.task.draftTransport.compile.mock.calls)).not.toContain('ephemeral-secret');expect(JSON.stringify(mock.task.freezeAnalysis.mock.calls)).not.toContain('ephemeral-secret');
});
it('retains the exact Save receipt on a lost response and returns to the working viewer without resetting inputs',async()=>{
 mock.task.draftTransport.accept.mockRejectedValueOnce(new Error('The save outcome is not confirmed. Retry the original Save.'));render(<Harness/>);fireEvent.click(screen.getByText('Save from viewer'));await screen.findByRole('dialog');fireEvent.click(screen.getByRole('button',{name:'Save analysis'}));await screen.findByRole('alert');const original=mock.task.draftTransport.accept.mock.calls[0][0];fireEvent.click(screen.getByRole('button',{name:'Retry original Save'}));await screen.findByText(/Analysis saved/);expect(mock.task.draftTransport.accept.mock.calls[1][0]).toEqual(original);expect(mock.task.freezeAnalysis).toHaveBeenCalledTimes(1);
});
it('invalidates changed input versions and restores the same viewer on Back',async()=>{
 const ui=render(<Harness/>);fireEvent.click(screen.getByText('Save from viewer'));await screen.findByRole('dialog');await act(async()=>{mock.model.session.version=2;ui.rerender(<Harness/>)});expect(screen.getByRole('button',{name:'Save analysis'})).toBeDisabled();expect(screen.getByRole('alert').textContent).toContain('inputs changed');fireEvent.click(screen.getAllByRole('button',{name:'Back to analysis'})[0]!);await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());expect(mock.task.draftTransport.reject).toHaveBeenCalledTimes(1);expect(mock.model.session.version).toBe(2);expect(mock.task.draftTransport.accept).not.toHaveBeenCalled();
});

it('never renders a transient confirmation while ordinary Save is pending',async()=>{
 const {compiled}=setup(false);let finish!:(value:any)=>void;mock.task.draftTransport.accept.mockImplementation(()=>new Promise(resolve=>{finish=resolve}));
 render(<Harness/>);fireEvent.click(screen.getByText('Save from viewer'));
 await waitFor(()=>expect(mock.task.draftTransport.accept).toHaveBeenCalledTimes(1));
 expect(screen.queryByRole('dialog')).toBeNull();await act(async()=>finish(compiled.result));
 await screen.findByText(/Analysis saved/);expect(screen.queryByRole('dialog')).toBeNull();
});
