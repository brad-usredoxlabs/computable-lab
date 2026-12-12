import {readFile,writeFile} from "node:fs/promises";
import {contentHash} from "../revisions/RecordRevisionService.js";
import {writeGcRecord,gcPin} from "./GcWorkflow.js";
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {gcVisualHarness} from '../contracts/gcVisualHarness.js';
import {computeGcSampleSummary} from './GcSampleSummary.js';
import {AgentTaskRuntime} from '../agent-runtime/AgentTaskRuntime.js';
import {GcWorkingAnalysis} from './GcWorkingAnalysis.js';
import {WorkingAnalysisStore} from './WorkingAnalysis.js';
import {createSignatureHandlers} from '../api/handlers/SignatureHandlers.js';
import {CredentialStore,hashPassword} from '../security/CredentialStore.js';
import Fastify from 'fastify';
import {AnalysisRunner} from './analysisRunner.js';
let f:Awaited<ReturnType<typeof gcVisualHarness>>;
beforeEach(async()=>{f=await gcVisualHarness()},180000);afterEach(async()=>f?.close());
function body(view:any,intent:Record<string,unknown>,requestId=crypto.randomUUID()) {const t=view.state.tasks.find((t:any)=>t.taskId===view.state.activeTaskId);return {taskId:t.taskId,actionId:t.currentActionId,expectedRevision:view.state.revision,requestId,intent}}
async function post(view:any,intent:Record<string,unknown>,requestId?:string){const r=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/operations',payload:body(view,intent,requestId)});expect(r.statusCode,r.body).toBe(200);return r.json()}
async function open(){const runtime=new AgentTaskRuntime(f.ctx,f.taskRoot,f.actor),state=await runtime.attach({binding:{endpoint:'event-editor',scope:'RUN-GCA-TEST',threadId:'finalize-'+crypto.randomUUID()}}),started=(await runtime.command(state.conversationId,{expectedRevision:state.revision,commandId:crypto.randomUUID(),command:{type:'start-task',requestId:crypto.randomUUID(),prompt:'Compare my GC samples and save the intended results',context:{originRoute:'/runs/RUN-GCA-TEST',editorContext:{runId:'RUN-GCA-TEST'}}}})).state;const r=await f.app.inject({method:'POST',url:'/api/runs/RUN-GCA-TEST/gc-analysis/open',payload:{conversationId:started.conversationId}});expect(r.statusCode,r.body).toBe(200);return r.json()}
async function evidence(view:any){const r=await f.app.inject('/api/agent/interactions/'+view.state.conversationId+'/working-analysis/evidence');expect(r.statusCode,r.body).toBe(200);return r.json()}
it('freezes the exact real viewer and saves one coherent collection, comparison and report without re-running',async()=>{
 const view=await open(),calls=vi.spyOn(AnalysisRunner.prototype,'executeRun');
 try{
 const selected=await post(view,{operation:'update-working-analysis',expectedVersion:0,configuration:{title:'Synthetic exact comparison',standardRef:f.standard.annotatedStandardRef,samples:[{id:'sample-one',label:'Sample one',source:{folder:{deviceId:'source',directoryKey:'SAMPLE-01.D'}}}],display:{metric:'area_pa_min'}}});
 const analyzed=await post(selected.view,{operation:'analyze-working-samples',expectedVersion:selected.working.version}),shown=await evidence(analyzed.view);
 const frozen=await post(analyzed.view,{operation:'freeze-working-analysis',expectedVersion:analyzed.working.version,evidenceHash:shown.evidenceHash},'freeze-exact');expect(frozen.decision.snapshot.matrix).toEqual(shown.matrix);expect(calls).toHaveBeenCalledTimes(1);
 const request=body(frozen.view,{operation:'save-working-analysis',decisionRef:frozen.decision.ref,acknowledgement:{decisionHash:frozen.decision.decisionHash}});delete (request as any).requestId;
 const compiled=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/compile',payload:request});expect(compiled.statusCode,compiled.body).toBe(200);const native=compiled.json();expect(native.compiled.canAccept,JSON.stringify(native.compiled.diagnostics)).toBe(true);expect(native.compiled.result.scientificReview.matrix).toEqual(shown.matrix);expect(await f.ctx.store.list({kind:'gc-analysis-report'})).toHaveLength(0);
 const ref={draftId:native.compiled.draftId,revision:native.compiled.revision,reviewHash:native.compiled.reviewHash},owner=body(native.view,{});delete (owner as any).requestId;delete (owner as any).intent;
 const saved=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/save',payload:{...owner,review:ref}});expect(saved.statusCode,saved.body).toBe(200);expect(calls).toHaveBeenCalledTimes(1);
 const result=native.compiled.result,file=await f.app.inject('/api/runs/RUN-GCA-TEST/gc-reports/'+result.reportId+'/download?format=json');expect(file.statusCode,file.body).toBe(200);const exported=file.json();expect(exported.comparison.matrix).toEqual(shown.matrix);expect(exported.report.metric.id).toBe('area_pa_min');expect(exported.report.adoption.decisionHash).toBe(frozen.decision.decisionHash);expect(exported.report.rows[0].cells['sample-one'].value).toBe(shown.matrix.rows[0].cells['sample-one'].area_pa_min);
 const retry=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/save',payload:{...owner,review:ref}});expect(retry.statusCode,retry.body).toBe(200);expect(await f.ctx.store.list({kind:'gc-analysis-report'})).toHaveLength(1);expect(calls).toHaveBeenCalledTimes(1);
 }finally{calls.mockRestore()}
},300000);

function deferred(){let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r});return {promise,resolve}}
async function ready(extra:any[]=[]){
 const view=await open();
 const selected=await post(view,{operation:'update-working-analysis',expectedVersion:0,configuration:{title:'Retained exact decision',standardRef:f.standard.annotatedStandardRef,samples:[{id:'one',label:'Measured sample',source:{folder:{deviceId:'source',directoryKey:'SAMPLE-01.D'}}},...extra],display:{metric:'area_pa_min'}}});
 return post(selected.view,{operation:'analyze-working-samples',expectedVersion:selected.working.version,sampleIds:['one']});
}
async function freezeView(view:any,working:any){const shown=await evidence(view);return post(view,{operation:'freeze-working-analysis',expectedVersion:working.version,evidenceHash:shown.evidenceHash})}
async function compileDecision(view:any,decision:any,additional:Record<string,unknown>={}){
 const request:any=body(view,{operation:'save-working-analysis',decisionRef:decision.ref,...additional});delete request.requestId;
 const r=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/compile',payload:request});expect(r.statusCode,r.body).toBe(200);return r.json();
}
async function acceptDecision(native:any){const owner:any=body(native.view,{});delete owner.requestId;delete owner.intent;return f.app.inject({method:'POST',url:'/api/agent/interactions/'+native.view.state.conversationId+'/save',payload:{...owner,review:{draftId:native.compiled.draftId,revision:native.compiled.revision,reviewHash:native.compiled.reviewHash}}})}
async function refresh(view:any){const r=await f.app.inject('/api/agent/chat-tasks/'+view.state.conversationId);expect(r.statusCode,r.body).toBe(200);return r.json()}
async function back(view:any){const request:any=body(view,{});delete request.requestId;delete request.intent;const r=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/reject',payload:{...request,workingValues:{}}});expect(r.statusCode,r.body).toBe(200);return r.json()}
it('enforces actual final acknowledgement and current policy, and recovers the retained viewer after a refused Save',async()=>{
 const selected=await ready(),frozen=await freezeView(selected.view,selected.working),compiled=await compileDecision(frozen.view,frozen.decision),count=(await f.ctx.store.list({kind:'gc-analysis-report'})).length;
 expect(compiled.compiled.canAccept,JSON.stringify(compiled.compiled.diagnostics)).toBe(true);
 const denied=await acceptDecision(compiled);expect(denied.statusCode,denied.body).toBe(409);expect(denied.body).toContain('Confirm the exact scientific values');expect((await f.ctx.store.list({kind:'gc-analysis-report'})).length).toBe(count);
 let restored=await refresh(compiled.view);expect(restored.state.tasks.at(-1).actions.at(-1).status).toBe('pending');restored=await back(restored);
 const bundle=f.ctx.policyBundleService.getBundle('POL-REGULATED')!,before=structuredClone(bundle.settings);
 try{
  const approved=await compileDecision(restored,frozen.decision,{acknowledgement:{decisionHash:frozen.decision.decisionHash}});
  bundle.settings.operationConsent!.scientificCommitment='deny';
  const changed=await acceptDecision(approved);expect(changed.statusCode).toBeGreaterThanOrEqual(400);expect((await f.ctx.store.list({kind:'gc-analysis-report'})).length).toBe(count);
  expect((await new WorkingAnalysisStore(f.ctx,f.actor).read(selected.working.id)).session.configuration).toEqual(selected.working.configuration);
 }finally{bundle.settings=before}
},180000);
it('invalidates edited inputs and original source drift while preserving the working data and frozen history',async()=>{
 const selected=await ready(),frozen=await freezeView(selected.view,selected.working),compiled=await compileDecision(frozen.view,frozen.decision,{acknowledgement:{decisionHash:frozen.decision.decisionHash}});
 const owner=new GcWorkingAnalysis(f.ctx,f.actor,async()=>{}),config=structuredClone(selected.working.configuration);config.excludedStandardPeaks=[1];await owner.configure(selected.working.id,selected.working.version,config,crypto.randomUUID());
 const stale=await acceptDecision(compiled);expect(stale.statusCode).toBeGreaterThanOrEqual(400);expect(stale.body).toMatch(/changed|Review/);const restored=await back(await refresh(compiled.view));expect((await owner.sessions.read(selected.working.id)).session.configuration).toEqual(config);
 // A separate decision verifies acquisition bytes as well as record versions.
 const original=await ready(),freeze=await freezeView(original.view,original.working),review=await compileDecision(freeze.view,freeze.decision,{acknowledgement:{decisionHash:freeze.decision.decisionHash}}),method=(await f.ctx.store.get(freeze.decision.snapshot.samples[0].bindings.methodRef.id))!;
 try{expect((await f.ctx.store.update({envelope:{...method,payload:{...method.payload,name:'Changed method after final review'}}})).success).toBe(true);const changed=await acceptDecision(review);expect(changed.statusCode).toBeGreaterThanOrEqual(400);expect((await owner.sessions.read(original.working.id)).session.configuration).toEqual(original.working.configuration)}finally{await f.ctx.store.update({envelope:method})}
 expect(restored.state.activeTaskId).toBeTruthy();
},180000);
it('retains failed sample columns as unresolved scope and blocks forbidden partial Saves at commitment',async()=>{
 const selected=await ready([{id:'missing',label:'Not integrated yet',source:{folder:{deviceId:'source',directoryKey:'SAMPLE-02.D'}}}]),frozen=await freezeView(selected.view,selected.working);
 expect(frozen.decision.snapshot.completeness).toBe('partial');expect(frozen.decision.snapshot.matrix.columns.map((c:any)=>c.id)).toContain('missing');expect(frozen.decision.snapshot.samples.find((s:any)=>s.id==='missing').state).toBe('unresolved');
 const allowed=await compileDecision(frozen.view,frozen.decision,{acknowledgement:{decisionHash:frozen.decision.decisionHash}});expect(allowed.compiled.canAccept,JSON.stringify(allowed.compiled.diagnostics)).toBe(true);const saved=await acceptDecision(allowed);expect(saved.statusCode,saved.body).toBe(200);
 const file=await f.app.inject('/api/runs/RUN-GCA-TEST/gc-reports/'+allowed.compiled.result.reportId+'/download?format=json');expect(file.statusCode,file.body).toBe(200);expect(file.json().report.rows.every((r:any)=>r.cells.missing.value===null)).toBe(true);
 const bundle=f.ctx.policyBundleService.getBundle('POL-REGULATED')!,before=structuredClone(bundle.settings);
 try{bundle.settings.operationConsent!.scientificCommitments=[{id:'complete-only',component:'gc-analysis',operation:'save-working-analysis',partialResults:'deny',reason:'Complete results are required for this procedure.'}];const selected2=await ready([{id:'missing',label:'Pending sample',source:{folder:{deviceId:'source',directoryKey:'SAMPLE-02.D'}}}]),frozen2=await freezeView(selected2.view,selected2.working);expect(frozen2.decision.policy.canSave).toBe(false);const denied=await compileDecision(frozen2.view,frozen2.decision);expect(denied.compiled.canAccept).toBe(false)}finally{bundle.settings=before}
},180000);
it('saves the frozen successful result when a fresh integration finishes during final review',async()=>{
 const selected=await ready(),started=deferred(),release=deferred(),owner=new GcWorkingAnalysis(f.ctx,f.actor,async()=>{},async(ctx,id,signal)=>{started.resolve();await release.promise;await new AnalysisRunner(ctx,undefined,undefined,f.actor).executeRun(id,{signal})});
 const running=owner.perform(selected.working.id,{operation:'analyze-working-samples',expectedVersion:selected.working.version,sampleIds:['one'],rerun:true},crypto.randomUUID());await started.promise;
 try{
  const view=await refresh(selected.view),working=(await owner.sessions.read(selected.working.id)).session,frozen=await freezeView(view,working),compiled=await compileDecision(frozen.view,frozen.decision,{acknowledgement:{decisionHash:frozen.decision.decisionHash}}),old=frozen.decision.snapshot.samples[0].bindings.integrationRef.id;
  release.resolve();await running;const latest=(await owner.sessions.read(selected.working.id)).session;expect(latest.selectedResults.one!.analysisRunId).not.toBe(old);
  const accepted=await acceptDecision(compiled);expect(accepted.statusCode,accepted.body).toBe(200);
  const file=await f.app.inject('/api/runs/RUN-GCA-TEST/gc-reports/'+compiled.compiled.result.reportId+'/download?format=json');expect(file.statusCode,file.body).toBe(200);expect(file.json().decision.snapshot.samples[0].bindings.integrationRef.id).toBe(old);expect(file.json().comparison.matrix).toEqual(frozen.decision.snapshot.matrix);
 }finally{release.resolve();await running}
},240000);
it('requires an authentic current-user signature for its exact frozen subject and fails closed for insufficient authority',async()=>{
 const bundle=f.ctx.policyBundleService.getBundle('POL-REGULATED')!,before=structuredClone(bundle.settings),credentials=new CredentialStore(f.root+'/private-auth');await credentials.setVerifier(f.actor,hashPassword('synthetic-final-save-password'));
 const signatures=Fastify(),handlers=createSignatureHandlers({store:f.ctx.store,credentialStore:credentials,identityService:f.ctx.localIdentityService!,authorizationService:f.ctx.authorizationService});signatures.post('/signatures',handlers.mintSignature);
 try{
  bundle.settings.operationConsent!.scientificCommitments=[{id:'sign-science',component:'gc-analysis',operation:'save-working-analysis',reason:'Sign the scoped reported values.',signature:{action:'reviewed',statement:'I approve these exact GC results and their stated scope.'}}];
  const selected=await ready(),frozen=await freezeView(selected.view,selected.working),acknowledgement={decisionHash:frozen.decision.decisionHash};expect(frozen.decision.policy.signatureRequirements).toHaveLength(1);
  const compiled=await compileDecision(frozen.view,frozen.decision,{acknowledgement}),missing=await acceptDecision(compiled);expect(missing.statusCode).toBe(409);expect(missing.body).toContain('Sign the exact');
  const restored=await back(await refresh(compiled.view));
  const bad=await signatures.inject({method:'POST',url:'/signatures',payload:{subject:{recordId:frozen.decision.ref.id},action:'reviewed',statement:bundle.settings.operationConsent!.scientificCommitments[0]!.signature!.statement,password:'wrong'}});expect(bad.statusCode).toBe(403);
  const signed=await signatures.inject({method:'POST',url:'/signatures',payload:{subject:{recordId:frozen.decision.ref.id},action:'reviewed',statement:bundle.settings.operationConsent!.scientificCommitments[0]!.signature!.statement,password:'synthetic-final-save-password'}});expect(signed.statusCode,signed.body).toBe(200);
  const final=await compileDecision(restored,frozen.decision,{acknowledgement,signatureRefs:[signed.json().signatureId]}),saved=await acceptDecision(final);expect(saved.statusCode,saved.body).toBe(200);const report=(await f.ctx.store.get(final.compiled.result.reportId))!;expect((report.payload as any).adoption.signatureRefs).toEqual([signed.json().signatureId]);expect(JSON.stringify(report)).not.toContain('synthetic-final-save-password');
  bundle.settings.approvalAuthority='organization-admin';const other=await ready(),denied=await freezeView(other.view,other.working);expect(denied.decision.policy.canSave).toBe(false);expect((await evidence(other.view)).matrix.rows.length).toBeGreaterThan(0);
 }finally{bundle.settings=before;await signatures.close()}
},180000);
it('rolls all final records back on publication failure and retries the same decision without execution',async()=>{
 const selected=await ready(),frozen=await freezeView(selected.view,selected.working),compiled=await compileDecision(frozen.view,frozen.decision,{acknowledgement:{decisionHash:frozen.decision.decisionHash}}),ids=['collectionId','comparisonId','reportId'].map(k=>compiled.compiled.result[k]),create=f.ctx.store.create.bind(f.ctx.store),calls=vi.spyOn(AnalysisRunner.prototype,'executeRun');
 const injected=vi.spyOn(f.ctx.store,'create').mockImplementation(async input=>{if((input as any).envelope?.payload?.kind==='gc-analysis-report')throw new Error('Synthetic final publication failure');return create(input)});
 try{const failed=await acceptDecision(compiled);expect(failed.statusCode,failed.body).toBeGreaterThanOrEqual(400);for(const id of ids)expect(await f.ctx.store.get(id)).toBeNull()}finally{injected.mockRestore()}
 try{const restored=await refresh(compiled.view);expect(restored.state.tasks.at(-1).actions.at(-1).status).toBe('pending');const saved=await acceptDecision({...compiled,view:restored});expect(saved.statusCode,saved.body).toBe(200);for(const id of ids)expect(await f.ctx.store.get(id)).toBeTruthy();expect(calls).not.toHaveBeenCalled()}finally{calls.mockRestore()}
},180000);

it('saves ordinary provisional inspection directly and preserves its exact historic values after continued exploration',async()=>{
 const bundle=f.ctx.policyBundleService.getBundle('POL-REGULATED')!,before=structuredClone(bundle.settings);
 try{
  bundle.settings.operationConsent!.scientificCommitment='allow';
  const selected=await ready(),config=structuredClone(selected.working.configuration);delete config.standardRef;config.standardSource={source:{measurementId:f.standard.measurementId,analysisRunId:f.standard.analysisRunId}};
  config.display.metric='matched_area_percent';
  const updated=await post(selected.view,{operation:'update-working-analysis',expectedVersion:selected.working.version,configuration:config}),frozen=await freezeView(updated.view,updated.working);expect(frozen.decision.policy.additionalReview).toBe(false);expect(frozen.decision.snapshot.standard.status).toBe('provisional');
  const compiled=await compileDecision(frozen.view,frozen.decision),saved=await acceptDecision(compiled);expect(saved.statusCode,saved.body).toBe(200);
  const url='/api/runs/RUN-GCA-TEST/gc-reports/'+compiled.compiled.result.reportId+'/download?format=json',original=await f.app.inject(url);expect(original.statusCode,original.body).toBe(200);expect(original.json().report.annotatedStandardRef).toBeUndefined();expect(original.json().report.standardSource.status).toBe('provisional');
  const report=original.json().report;
  expect(report.metric.id).toBe('matched_area_percent');
  for(const column of report.columns){
   expect(column.matchedAreaTotal).toBeGreaterThan(0);
   const values=report.rows.map((row:any)=>row.cells[column.id].value).filter((v:number|null)=>v!==null);
   expect(values.reduce((sum:number,v:number)=>sum+v,0)).toBeCloseTo(100,8);
  }
  const derived=computeGcSampleSummary({columns:original.json().report.columns,rows:original.json().report.rows,metric:original.json().report.metric});expect(original.json().sampleSummary).toEqual(derived);expect(derived.calculationVersion).toBe(1);
  config.display.metric='rt_min';await post(saved.json(),{operation:'update-working-analysis',expectedVersion:updated.working.version,configuration:config});const historical=await f.app.inject(url);expect(historical.statusCode,historical.body).toBe(200);expect(historical.json()).toEqual(original.json());
  const denominatorLabels={csv:'matched_area_denominator_pa_min',html:'matched area:',md:'matched area denominator'};
  for(const [format,denominatorLabel] of Object.entries(denominatorLabels)){
   const file=await f.app.inject(url.replace('format=json','format='+format));
   expect(file.statusCode,file.body).toBe(200);
   expect(file.body).toContain(frozen.decision.decisionHash);
   expect(file.body).toContain(compiled.compiled.result.reportId);
   expect(file.body.toLowerCase()).toContain(denominatorLabel);
  }
  const md=await f.app.inject(url.replace('format=json','format=md'));expect(md.statusCode,md.body).toBe(200);expect(md.headers['content-type']).toBe('text/markdown; charset=utf-8');expect(md.body).toContain('Contributing | Total samples');expect(md.body).toContain('Sample acquisitions');const mdJson=await f.app.inject(url.replace('format=json','format=json'));const sum=mdJson.json().sampleSummary;for(const r of sum.rows)if(r.mean!==null)expect(md.body).toContain(String(r.mean));expect(md.body).toContain('calculation version: '+sum.calculationVersion)
 }finally{bundle.settings=before}
},180000);
it('rejects self-consistent forged scientific units and source claims against the actual frozen working revision',async()=>{
 const selected=await ready(),frozen=await freezeView(selected.view,selected.working),p:any=structuredClone((await f.ctx.store.get(frozen.decision.ref.id))!.payload);
 p.id='ADCS-'+crypto.randomUUID().replaceAll('-','').toUpperCase();p.snapshot.metric.unit='mg/mL';p.snapshot.metric.label='Calibrated concentration';p.snapshot.samples[0].parameters={baseline_window_s:999};
 p.decisionHash=contentHash({component:p.component,runId:p.runId,sessionId:p.sessionId,workingVersion:p.workingVersion,configurationHash:p.configurationHash,evidenceHash:p.evidenceHash,snapshot:p.snapshot,workingRevisionRef:p.workingRevisionRef,sources:p.sources});
 const record=await writeGcRecord(f.ctx,f.actor,{recordId:p.id,schemaId:'https://computable-lab.com/schema/computable-lab/analysis-decision.schema.yaml',payload:p});await f.ctx.authorizationService.ensureOwnerPolicy(record,f.actor);const ref=await gcPin(f.ctx,f.actor,record,()=>new Date().toISOString());
 expect((await f.ctx.store.update({envelope:{...record,payload:{...p,decisionHash:'0'.repeat(64)}}})).success).toBe(false);
 const native=await compileDecision(frozen.view,{ref});expect(native.compiled.canAccept).toBe(false);expect(JSON.stringify(native.compiled.diagnostics)).toContain('frozen source or calculation changed');
},180000);
it('rejects changed acquisition bytes at final Save without losing the selected inputs',async()=>{
 const selected=await ready(),frozen=await freezeView(selected.view,selected.working),compiled=await compileDecision(frozen.view,frozen.decision,{acknowledgement:{decisionHash:frozen.decision.decisionHash}}),path=f.source+'/SAMPLE-01.D/FID1A.CH',bytes=await readFile(path);
 try{await writeFile(path,Buffer.concat([bytes,Buffer.from('changed-after-review')]));const changed=await acceptDecision(compiled);expect(changed.statusCode).toBeGreaterThanOrEqual(400);expect((await new WorkingAnalysisStore(f.ctx,f.actor).read(selected.working.id)).session.configuration).toEqual(selected.working.configuration)}finally{await writeFile(path,bytes)}
},180000);
