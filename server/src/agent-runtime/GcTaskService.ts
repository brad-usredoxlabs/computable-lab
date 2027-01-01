import {resolveWorkflow} from "./WorkflowAdmission.js";
import {GcFinalization,gcFinalizationPolicy} from '../analysis/GcFinalization.js';
import {GcStandardWorking,readWorkingStandardEvidence,standardWorkingPolicy} from '../analysis/GcStandardWorking.js';
import {readWorkingStandard,WORKING_STANDARD_ID} from '../analysis/GcWorkingStandard.js';
import {readWorkingGcEvidence} from '../analysis/GcWorkingEvidence.js';
import {inspectGcReport,readGcReport} from '../analysis/GcAnalysisReport.js';
import {inspectGcComparison,readGcComparison} from '../analysis/GcComparison.js';
import {readGcSampleCollection,readGcSampleCollectionView,verifyGcCollectionMember,verifyGcCollectionIntegration} from '../analysis/GcSampleCollection.js';
import {readAnnotatedStandard,readAnnotatedStandardRecord,GC_STANDARD_SCHEMA} from '../analysis/GcAnnotatedStandard.js';
import {gcDialogueContext} from '../analysis/GcDialogueContext.js';
import {gcIntegrationChatEvidence} from '../analysis/GcChatEvidence.js';
import {inspectGcTrace,inspectGcGraph,explainGcPeaks,type GcTraceSelection} from '../analysis/GcTraceInspection.js';
import {gcEngineContract} from '../analysis/GcEngineContract.js';
import type {NativeReadTools} from '../ai/NativeReadTools.js';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {gcReferenceTable,gcAssignmentsFromFields} from '../analysis/GcFormProposal.js';
import {projectFormProposal,reviseFormProposal,proposalFields} from '../drafts/FormProposal.js';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import {object,contentHash,token} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {FormDraftService,DraftError,type CompiledDraft} from '../drafts/FormDraftService.js';
import {AnalysisRunner} from '../analysis/analysisRunner.js';
import {getAnalysisArtifactContent} from '../analysis/analysisArtifactContent.js';
import {gcAnalysisPolicy,readGcAnalysisView,readGcAnalysisJob,verifyGcAnalysisJobSources} from '../analysis/GcAnalysis.js';
import type {MaterialTaskCompile} from './MaterialTaskService.js';
import {gcWorkflowPolicy,gcReviewContext,gcMeasuredResult,readGcRecord,readGcRunReview} from '../analysis/GcWorkflow.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionAdapter,verifyInteractionReferences} from './InteractionAdapters.js';
import {acceptedActiveTab} from './WorkspaceTaskEntry.js';
import {projectAgentTask,readAgentTask} from './TaskProjection.js';
import type {AgentTaskState,RuntimeTask,RuntimeAction,RuntimeCommand,ReviewReference} from './types.js';
import {ComponentReadinessError,readContinuationSource,type ContinuationSource} from './ComponentContinuation.js';
import type {AclSnapshot} from '../security/AuthorizationService.js';
import {GcWorkingAnalysis,type WorkingIntent} from '../analysis/GcWorkingAnalysis.js';
import {WorkingAnalysisStore,WORKING_SCHEMA} from '../analysis/WorkingAnalysis.js';
import {resolveOperationConsent} from './OperationConsent.js';
import {validateNativeUserOperation,nativeOperationDispatch} from './NativeProposal.js';
const BASE='https://computable-lab.com/schema/computable-lab/workflow/';

/** Own the conversation and recovery metadata. FormDraftService owns all
 * scientific writes; the ordinary AnalysisRunner owns explicit execution. */
export class GcTaskService {
 static readonly compositionInputSchema=BASE+'gc-task.schema.yaml';
 readonly runtime:AgentTaskRuntime;
 constructor(protected readonly ctx:AppContext,protected readonly root:string,protected readonly actor:string,_compile?:MaterialTaskCompile,protected readonly adapterId='gc-review'){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 private async locked<T>(id:string,work:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),work)}
 private async command(id:string,command:RuntimeCommand){const state=await this.runtime.get(id);return(await this.runtime.command(id,{expectedRevision:state.revision,commandId:randomUUID(),command})).state}
 private validate<T>(input:unknown,ref:string):T{const shape=this.ctx.validator.validate(input,ref);if(!shape.valid)throw new AgentRuntimeError('Invalid GC interaction request: '+JSON.stringify(shape.errors),400);return input as T}
 private task(state:AgentTaskState,id=state.activeTaskId){const task=state.tasks.find(task=>task.taskId===id);if(!task||state.activeTaskId!==id)throw new AgentRuntimeError('The original GC task changed.');return task}
 private action(task:RuntimeTask,id=task.currentActionId){const action=task.actions.find(action=>action.actionId===id);if(!action||task.currentActionId!==id||action.adapterId!==this.adapterId)throw new AgentRuntimeError('This GC interaction is no longer pending.');return action}
 private async native(action:RuntimeAction,id:string,taskId:string){
  if(!action.review)return null;const draft=object((await readGcRecord(this.ctx,this.actor,action.review.draftId,'form-draft')).payload),compiled=object(draft.compiled),input=object(draft.input);
  if(draft.actor!==this.actor||draft.revision!==action.review.revision||compiled.reviewHash!==action.review.reviewHash||input.adapter!==gcWorkflowPolicy().adapter||contentHash(input.taskOwner)!==contentHash({conversationId:id,taskId}))throw new AgentRuntimeError('The native GC review changed.');if(object(input.intent).runId!==await this.reviewScope(action,object(input.intent)))throw new AgentRuntimeError('The native GC source scope changed.');return draft;
 }
 async start(raw:unknown){
  const direct=object(raw);
  if(typeof direct.runId==='string'){
   const input=this.validate<{taskOwner:{conversationId:string;taskId:string};runId:string}>(raw,GcTaskService.compositionInputSchema),id=input.taskOwner.conversationId;
   return this.locked(id,async()=>{
    const state=await this.runtime.get(id),task=this.task(state,input.taskOwner.taskId),spec=await interactionAdapter(this.ctx,this.adapterId);
    if(spec.discovery?.workspaceEntry?.admission!=='projection')throw new AgentRuntimeError('This workspace has no direct presentation entry.',422);
    if(input.runId!==(object(task.context.editorContext).runId??state.binding.scope))throw new AgentRuntimeError('This workspace belongs to another run.',403);
    await readGcRecord(this.ctx,this.actor,input.runId,'run');
    const current=task.actions.find(a=>a.actionId===task.currentActionId);
    if(current?.adapterId===this.adapterId&&current.input.runId===input.runId)return projectAgentTask(this.ctx,state);
    const actionId='workspace-'+contentHash([task.taskId,this.adapterId,input.runId]).slice(0,32);
    return projectAgentTask(this.ctx,await this.runtime.openWorkspace(id,{taskId:task.taskId,expectedRevision:state.revision,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{runId:input.runId,entryKind:'presentation'}}));
   });
  }
  const input=this.validate<{taskOwner:{conversationId:string;taskId:string};review:ReviewReference}>(raw,GcTaskService.compositionInputSchema),id=input.taskOwner.conversationId;
  return this.locked(id,async()=>{
   let state=await this.runtime.get(id);const task=this.task(state,input.taskOwner.taskId),draft=object((await readGcRecord(this.ctx,this.actor,input.review.draftId,'form-draft')).payload),compiled=object(draft.compiled),origin=object(draft.input),spec=await interactionAdapter(this.ctx,this.adapterId),entry=spec.discovery!.workspaceEntry!,tab=acceptedActiveTab(object(compiled.result),entry,spec.surface),runId=tab?.[entry.scopeField];
   if(draft.actor!==this.actor||draft.status!=='accepted'||draft.revision!==input.review.revision||compiled.reviewHash!==input.review.reviewHash||origin.adapter!==entry.reviewAdapter||contentHash(origin.taskOwner)!==contentHash(input.taskOwner)||typeof runId!=='string')throw new AgentRuntimeError('Accept the original workspace review before opening GC review.');
   if(runId!==(object(task.context.editorContext).runId??state.binding.scope))throw new AgentRuntimeError('The GC review belongs to a different run.');
   const run=await readGcRecord(this.ctx,this.actor,runId,'run'),pins=(task.turns?.at(-1)??task.chatTurn)?.sources??[];
   if(pins.some(pin=>pin.recordId===runId&&pin.revision!==token(run)))throw new AgentRuntimeError('The original run changed. Review the workspace request again.');
   const existing=task.actions.find(a=>a.actionId===task.currentActionId);if(existing?.adapterId===this.adapterId&&existing.input.runId===runId)return projectAgentTask(this.ctx,state);
   const actionId='gc-'+contentHash([task.taskId,input.review]).slice(0,32);if(task.actions.some(action=>action.actionId===actionId)){if(task.currentActionId!==actionId)throw new AgentRuntimeError('This GC review has already finished.');return projectAgentTask(this.ctx,state)}
   if(task.currentActionId)throw new AgentRuntimeError('Finish the current interaction before opening GC review.');
   state=await this.runtime.openWorkspace(id,{taskId:task.taskId,expectedRevision:state.revision,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{runId,entryReview:input.review},...(this.adapterId==='gc-analysis'?{}:{retainedWorkflow:resolveWorkflow(this.ctx,this.adapterId,{workingValues:{}})})});return projectAgentTask(this.ctx,state);
  });
 }
 get(id:string){return readAgentTask(this.ctx,this.root,this.actor,id)}
 async operationScope(id:string){
  const state=await this.runtime.get(id),action=this.action(this.task(state)),run=await readGcRecord(this.ctx,this.actor,action.input.runId,'run'),payload=object(run.payload);
  return {organizationId:String(payload.organizationId??this.ctx.appConfig?.lab?.policyBundleId??'POL-SANDBOX'),runId:run.recordId,...(typeof payload.projectId==='string'?{projectId:payload.projectId}:{}),...(typeof payload.labId==='string'?{labId:payload.labId}:{})};
 }
 private async workingConsent(id:string,operation:string){
  const decision=await resolveOperationConsent(this.ctx,{component:this.adapterId,operation},{actor:this.actor,scope:await this.operationScope(id),trigger:'user-request'});
  if(!decision.automaticPathEligible)throw Object.assign(new AgentRuntimeError(decision.reasons.filter(r=>r.disposition!=='allow').map(r=>r.reason).join(' ')||'This operation requires its deliberate scientific review path.',403),{decision});
 }
 async workingAnalysis(id:string){
  const state=await this.runtime.get(id),task=this.task(state),action=this.action(task),pointer=action.workingValues.workingAnalysisId;
  if(!pointer)return null;
  const store=new WorkingAnalysisStore(this.ctx,this.actor),input={component:this.adapterId,runId:String(action.input.runId),taskOwner:{conversationId:id,taskId:task.taskId,actionId:action.actionId}};
  if(pointer!==store.idFor(input))throw new AgentRuntimeError('The working analysis belongs to another task.',403);
  await readGcRecord(this.ctx,this.actor,action.input.runId,'run');
  return new GcWorkingAnalysis(this.ctx,this.actor,()=>this.workingConsent(id,'analyze-working-samples')).get(String(pointer));
 }
 async workingEvidence(id:string,raw:unknown={}){
  const session=await this.workingAnalysis(id);if(!session)return null;
  const query=object(raw),num=(value:unknown)=>value===undefined?undefined:Number(value),startMin=num(query.startMin),endMin=num(query.endMin),refStartMin=num(query.refStartMin),refEndMin=num(query.refEndMin);
  if((startMin!==undefined||endMin!==undefined)&&(!Number.isFinite(startMin)||!Number.isFinite(endMin)||endMin!<=startMin!))throw new AgentRuntimeError('Choose an increasing interval in minutes.',400);
  if((refStartMin!==undefined||refEndMin!==undefined)&&(!Number.isFinite(refStartMin)||!Number.isFinite(refEndMin)||refEndMin!<=refStartMin!))throw new AgentRuntimeError('The reference window is not a finite increasing interval in minutes.',400);
  const result=await (this.adapterId===standardWorkingPolicy(this.ctx).component?readWorkingStandardEvidence:readWorkingGcEvidence)(this.ctx,this.actor,session,{...(startMin!==undefined?{startMin}:{}),...(endMin!==undefined?{endMin}:{}),...(refStartMin!==undefined?{refStartMin}:{}),...(refEndMin!==undefined?{refEndMin}:{})});
  await new WorkingAnalysisStore(this.ctx,this.actor).verifySources(session);return result;
 }
 async performOperation(id:string,raw:unknown){
  const input=this.validate<{taskId:string;actionId:string;expectedRevision:number;requestId:string;intent:WorkingIntent}>(raw,WORKING_SCHEMA+'#/$defs/request');
  const selected=await this.locked(id,async()=>{
   let state=await this.runtime.get(id);const task=this.task(state,input.taskId),action=this.action(task,input.actionId),spec=await interactionAdapter(this.ctx,this.adapterId);
   if(resolveWorkflow(this.ctx,this.adapterId,action)?.presentation!=='evidence-first')throw new AgentRuntimeError('This retained task uses its legacy native review. Open a new workspace to use the visual workflow.',409);
   validateNativeUserOperation(this.ctx,spec,input.intent);
   const operation=spec.discovery?.operations?.find(op=>op.id===input.intent.operation);
   if(!operation||nativeOperationDispatch(spec,operation)!=='performOperation'||action.status!=='pending')throw new AgentRuntimeError('This is not an admitted working operation.',422);
   await this.workingConsent(id,input.intent.operation);
   const store=new WorkingAnalysisStore(this.ctx,this.actor),scope={component:this.adapterId,runId:String(action.input.runId),taskOwner:{conversationId:id,taskId:task.taskId,actionId:action.actionId}},sessionId=store.idFor(scope);
   if(state.revision!==input.expectedRevision){const prior=await this.ctx.store.get(sessionId),receipt=object(object(object(prior?.payload).requests)[input.requestId]);if(receipt.fingerprint!==contentHash(input.intent)&&object(prior?.payload).version!==input.intent.expectedVersion)throw new AgentRuntimeError('The native working context changed. Reload its current version.',409);}
   if(!action.workingValues.workingAnalysisId){await store.create(scope);state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,workingAnalysisId:sessionId}});}
   else if(action.workingValues.workingAnalysisId!==sessionId)throw new AgentRuntimeError('Working analysis scope mismatch.',403);
   return sessionId;
  });
  const saved=(await new WorkingAnalysisStore(this.ctx,this.actor).read(selected)).session;
  const authorize=async()=>{const run=await readGcRecord(this.ctx,this.actor,saved.runId,'run'),payload=object(run.payload),scope={organizationId:String(payload.organizationId??this.ctx.appConfig?.lab?.policyBundleId??'POL-SANDBOX'),runId:run.recordId,...(typeof payload.projectId==='string'?{projectId:payload.projectId}:{}),...(typeof payload.labId==='string'?{labId:payload.labId}:{})},decision=await resolveOperationConsent(this.ctx,{component:this.adapterId,operation:input.intent.operation},{actor:this.actor,scope,trigger:'user-request'});if(!decision.automaticPathEligible)throw new AgentRuntimeError(decision.reasons.filter(r=>r.disposition!=='allow').map(r=>r.reason).join(' '),403);};
  await authorize();
  const decision=input.intent.operation===gcFinalizationPolicy(this.ctx).freezeOperation?await new GcFinalization(this.ctx,this.actor).freeze(selected,input.intent as {expectedVersion:number;evidenceHash:string;operation:string},input.requestId):undefined;
  const working=decision?await new GcWorkingAnalysis(this.ctx,this.actor,authorize).get(selected):input.intent.operation===standardWorkingPolicy(this.ctx).editOperation?await new GcStandardWorking(this.ctx,this.actor).identify(selected,input.intent as unknown as {expectedVersion:number;identification:Record<string,unknown>},input.requestId):await new GcWorkingAnalysis(this.ctx,this.actor,authorize).perform(selected,input.intent,input.requestId);
  return {view:projectAgentTask(this.ctx,await this.runtime.get(id)),working,...(decision?{decision}:{})};
 }
 protected async workingChatContext(id:string):Promise<Record<string,unknown>|null>{
  const session=await this.workingAnalysis(id);
  if(!session){const state=await this.runtime.get(id),action=this.action(this.task(state));if(resolveWorkflow(this.ctx,this.adapterId,action)?.presentation!=='evidence-first')return null;return {contextVersion:1,proposalBasis:this.proposalBasis(action),runId:action.input.runId,fields:object(action.workingValues.fields),workingAnalysis:{version:0,state:'unreleased',configuration:{},selectedResults:{},jobs:{},desiredJobs:{}},displayedSources:[],workingSelections:{},evidenceLimits:['No working session or analytical result has been created yet. Select original evidence using the working operations; do not introduce a legacy intake approval.']};}
  const state=await this.runtime.get(id),task=this.task(state),action=this.action(task),displayedSources=[],selections:Record<string,GcTraceSelection>={},contracts:Record<string,unknown>={};
  const config=session.configuration as import('../analysis/GcWorkingTypes.js').GcWorkingConfiguration,reference=config.standardRef||config.standardSource?await readWorkingStandard(this.ctx,this.actor,config):null;
  const standard=config.standardRef?await readAnnotatedStandard(this.ctx,this.actor,config.standardRef):null;
  const selected={...(reference?.source?{standard:{analysisRunId:reference.source.analysisRun.recordId,peakArtifactId:reference.source.artifacts[reference.source.recipe.outputs.peaks]!.recordId,signalArtifactId:reference.source.artifacts[reference.source.recipe.outputs.signal]!.recordId}}:{}),...(session.selectedResults[WORKING_STANDARD_ID]?{standard:session.selectedResults[WORKING_STANDARD_ID]}:{}),...Object.fromEntries(Object.entries(session.selectedResults).filter(([sample])=>sample!==WORKING_STANDARD_ID).map(([sample,result])=>['sample:'+sample,result]))};
  for(const [role,value]of Object.entries(selected)){
   const selection=object(value),run=await readGcRecord(this.ctx,this.actor,selection.analysisRunId,'analysis-run'),artifacts=[];
   for(const [artifactRole,key]of [['accepted-peaks','peakArtifactId'],['signal','signalArtifactId']]){const artifact=await readGcRecord(this.ctx,this.actor,selection[key!],'analysis-output-artifact');artifacts.push({role:artifactRole,recordId:artifact.recordId,revision:token(artifact)!})}
   displayedSources.push({role,recordId:run.recordId,revision:token(run)!,artifacts});selections[role]={analysisRunId:run.recordId,peakArtifactId:String(selection.peakArtifactId),signalArtifactId:String(selection.signalArtifactId),analysisRunRevision:token(run)!};contracts[role]=gcEngineContract(object(run.payload));
  }
  return {contextVersion:1,runId:action.input.runId,fields:object(action.workingValues.fields),workingAnalysis:{id:session.id,state:session.state,component:session.component,version:session.version,configuration:session.configuration,selectedResults:session.selectedResults,desiredJobs:session.desiredJobs,jobs:Object.fromEntries(Object.values(session.jobs).filter(job=>session.desiredJobs[job.sampleId]===job.id).map(job=>[job.id,{sampleId:job.sampleId,status:job.status,error:job.error}]))},...(this.adapterId==='gc-review'?{standardReview:await (async()=>{const {identificationSchema:_schema,identitySearch:_search,...review}=(await readWorkingStandardEvidence(this.ctx,this.actor,session)).standardReview;return review})()}:{}),standard:standard?.payload??(reference?{status:reference.status,assignments:reference.assignments,parameters:reference.parameters}:null),proposalBasis:contentHash({version:session.version,selectedResults:session.selectedResults}),displayedSources,workingSelections:selections,analysisContracts:contracts,evidenceLimits:['Working state is separate from scientific adoption. Check the applicable saved decision and its acknowledgement/signature references before claiming confirmation or release.','The peak table is filtered evidence; saved signal remains independently inspectable.'],review:action.review??null};
 }
 private workingReadTools(id:string,snapshot:Record<string,unknown>):NativeReadTools{
  const before=object(snapshot.workingAnalysis),basis=snapshot.proposalBasis,selections=object(snapshot.workingSelections);
  const definition={type:'function' as const,function:{name:'inspect_working_gc',description:'Read the displayed standard/sample peak table or a bounded saved signal interval. No writes or execution.',parameters:{type:'object',additionalProperties:false,required:['source','section'],properties:{source:{enum:['standard','sample']},sampleId:{type:'string'},section:{enum:['peaks','trace','graph','explain']},startMin:{type:'number'},endMin:{type:'number'},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:1000}},allOf:[{if:{properties:{source:{const:'sample'}}},then:{required:['sampleId']}},{if:{properties:{section:{enum:['trace','explain']}}},then:{required:['startMin','endMin']}}]}}};
  const verifyCurrent=async()=>{const next=await this.workingChatContext(id);if(!next||object(next.workingAnalysis).id!==before.id||next.proposalBasis!==basis)throw new AgentRuntimeError('The displayed working evidence changed. Retry against the current selection.',409);};
  return {definitions:[definition],verifyCurrent,execute:async(name,args)=>{
   if(name!==definition.function.name||!this.ctx.validator.validateWithSchema(args,definition.function.parameters).valid)throw new AgentRuntimeError('Invalid working inspection query.',400);
   await verifyCurrent();const role=args.source==='standard'?'standard':'sample:'+String(args.sampleId),selection=selections[role] as GcTraceSelection|undefined;
   if(!selection){
    const evidence=await this.workingEvidence(id,args.section==='trace'||args.section==='explain'?{startMin:args.startMin,endMin:args.endMin}:{}),trace=evidence?.traces.find(t=>t.id===(args.source==='standard'?WORKING_STANDARD_ID:String(args.sampleId)));
    if(!trace?.raw)throw new AgentRuntimeError('Choose a displayed working source.',400);
    if(args.section==='peaks'||args.section==='explain')return {source:role,raw:true,rows:[],diagnostic:'This is the original signal before integration. No detected-peak or rejection decisions exist yet.'};
    const summary={source:role,raw:true,representation:trace.representation,sourceSampleCount:trace.sourceSampleCount,t0Min:trace.t0Min,tEndMin:trace.tEndMin,diagnostic:'Original acquisition signal. Display samples retain extrema; no integration or peak identities have been adopted.'};
    if(args.section==='graph')return {...summary,displaySampleCount:trace.timeMin.length,signalRangePa:[Math.min(...trace.signalPa),Math.max(...trace.signalPa)]};
    const offset=Number(args.offset??0),limit=Number(args.limit??1000);return {...summary,offset,total:trace.timeMin.length,truncated:offset+limit<trace.timeMin.length,timeMin:trace.timeMin.slice(offset,offset+limit),signalPa:trace.signalPa.slice(offset,offset+limit)};
   }
   if(args.section==='graph')return inspectGcGraph(this.ctx,this.actor,selection);
   if(args.section==='explain')return explainGcPeaks(this.ctx,this.actor,selection,Number(args.startMin),Number(args.endMin));
   if(args.section==='trace')return inspectGcTrace(this.ctx,this.actor,selection,Number(args.startMin),Number(args.endMin));
   const artifact=await readGcRecord(this.ctx,this.actor,selection.peakArtifactId,'analysis-output-artifact'),data=object(object(artifact.payload).inlineValue??(await getAnalysisArtifactContent(this.ctx,artifact.recordId)).content),rows=Array.isArray(data.rows)?data.rows:[],offset=Number(args.offset??0),limit=Number(args.limit??1000);
   return {source:role,artifactId:artifact.recordId,columns:data.columns??[],rows:rows.slice(offset,offset+limit),total:rows.length,offset,truncated:offset+limit<rows.length};
  }};
 }
 /** Metadata-only verification of a previously accepted version. Detailed
  * acquisition-byte checks still belong to native selection/save/execution. */
 private async inspectSavedStandard(value:unknown,scope?:{acl:AclSnapshot}){
  if(!this.ctx.validator.validate(value,GC_STANDARD_SCHEMA+'#/$defs/reference').valid)throw new ComponentReadinessError('incompatible','Choose a revision-pinned annotated standard.','Select a saved annotated-standard version.');
  const ref=object(value),pins=[String(ref.id),String(object(ref.revisionRef).id)],sources:ContinuationSource[]=[],acl=scope?.acl??await this.ctx.authorizationService.buildAclSnapshot();
  const read=async(id:string)=>{const record=await readContinuationSource(this.ctx,this.actor,id,undefined,acl);sources.push({recordId:id,revision:token(record)!});return record};
  const head=await read(pins[0]!),revision=await read(pins[1]!),frozen=object(object(revision.payload).snapshot);
  if(contentHash(head.payload)!==object(revision.payload).contentHash)throw new ComponentReadinessError('stale','The selected annotated standard changed.','Select its accepted saved version again.');
  const receipt=object(frozen.review);if(typeof receipt.draftId==='string')await read(receipt.draftId);
  for(const [role,value]of Object.entries(object(frozen.sources))){
   const pin=object(value),record=await read(String(pin.id)),saved=await read(String(object(pin.revisionRef).id));
   if(!['measurement','method','engine'].includes(role)&&contentHash(record.payload)!==object(saved.payload).contentHash)throw new ComponentReadinessError('stale','A pinned standard source changed.','Review the changed source and select an accepted standard version.');
  }
  try{return {...await readAnnotatedStandardRecord(this.ctx,this.actor,value,acl),sources}}
  catch{throw new ComponentReadinessError('incompatible','The annotated standard does not have valid accepted source lineage.','Review the standard publication and its pinned evidence.');}
 }
 async verifyReusableOutput(port:string,value:unknown,receipt:ReviewReference,inspection?:{acl:AclSnapshot}){
  if(port!=='annotatedStandard')throw new ComponentReadinessError('incompatible','This output is not owned by GC Standard Review.','Choose a declared saved output.');
  const verified=await this.inspectSavedStandard(value,inspection);
  if(verified.payload.review.draftId!==receipt.draftId||verified.payload.review.revision!==receipt.revision)throw new ComponentReadinessError('incompatible','The annotated standard belongs to another native receipt.','Select the output published by this review.');
  return {sources:verified.sources};
 }
 async inspectEntry(inputs:Record<string,unknown>,inspection?:{acl:AclSnapshot;action?:RuntimeAction}){
  if(this.adapterId==='gc-review'){
   const action=inspection?.action;if(!action)return {sources:[]};
   const run=await readContinuationSource(this.ctx,this.actor,String(action.input.runId),undefined,inspection?.acl),sources=[{recordId:run.recordId,revision:token(run)!}],measurement=object(action.workingValues.fields).measurementId;
   if(measurement){const source=await gcReviewContext(this.ctx,this.actor,{measurementId:measurement},inspection?.acl);for(const record of [source.target,source.method,source.pkg])sources.push({recordId:record.recordId,revision:token(record)!})}
   return {sources};
  }
  if(!inputs.annotatedStandard)throw new ComponentReadinessError('missing','Choose a saved annotated standard first.','Select or finish a standard review.');
  return {sources:(await this.inspectSavedStandard(inputs.annotatedStandard,inspection)).sources};
 }
 protected proposalBasis(action:RuntimeAction){
  // Source-editor choice and conversion controls may affect a subsequent intent,
  // even though changing those controls alone does not invalidate a form draft.
  const presentation=gcWorkflowPolicy().presentationFields.filter((key:string)=>!['analysis.sourceEditor','comparison.conversions'].includes(key));
  const fields=Object.fromEntries(Object.entries(object(action.workingValues.fields)).filter(([key])=>!presentation.includes(key)));
  return contentHash({fields,review:action.review??null,execution:action.workingValues.execution??null});
 }
 async chatContext(id:string){
  const working=await this.workingChatContext(id);if(working)return working;
  const state=await this.runtime.get(id),task=this.task(state),action=this.action(task),fields=object(action.workingValues.fields),result:Record<string,unknown>={runId:action.input.runId,fields,proposalBasis:this.proposalBasis(action),review:action.review??null,execution:action.workingValues.execution??null};
  if(this.adapterId==='gc-review'&&!fields.measurementId&&!fields.entryId){
   const intake=await readGcRunReview(this.ctx,this.actor,String(action.input.runId)),records=[intake.run,...intake.methods,...intake.packages,...intake.measurements];
   result.intake={devices:this.ctx.storageService?.listDevices()??[],methods:intake.methods.map(r=>({id:r.recordId,name:r.payload.name,revision:token(r)})),acquisitions:intake.packages.map(r=>({id:r.recordId,title:r.payload.title,deviceId:r.payload.storageDeviceId,directoryKey:r.payload.directoryKey,revision:token(r)})),measurements:intake.measurements.map(r=>({id:r.recordId,title:r.payload.title,revision:token(r)})),sources:records.map(r=>({recordId:r.recordId,revision:token(r)}))};
  }
  if(fields.measurementId||fields.entryId){const context=await gcReviewContext(this.ctx,this.actor,{runId:action.input.runId,...(fields.entryId?{entryId:fields.entryId}:{measurementId:fields.measurementId})}),schema=(await import('../analysis/GcReview.js')).gcReviewPolicy().schema;result.formProposal={editableFields:gcWorkflowPolicy().editableFields,revision:contentHash(fields),parameterSchema:schema.$defs.parameters,propertySchemas:{mapping:schema.$defs.peakMapping,labelFormat:schema.$defs.peakMapping.properties.labelFormat}};const libraryId=fields['standard.libraryId']??object(object(object(context.method.payload).analysis).standard).libraryId;if(typeof libraryId==='string')result.referenceTable=gcReferenceTable(libraryId);result.method={id:context.method.recordId,...object(context.method.payload)};result.acquisition={id:context.pkg.recordId,...object(context.pkg.payload)};result.experimentalContext=context.sourceContext;
   const id=fields['gc.selectedRunId'];if(typeof id==='string'&&((object(context.target.payload)[context.runList]??[]) as Array<{id:string}>).some(ref=>ref.id===id)){
    const run=await readGcRecord(this.ctx,this.actor,id,'analysis-run'),payload=object(run.payload);result.integration=gcIntegrationChatEvidence(run);
    if(payload.status==='succeeded'){const revision=await readGcRecord(this.ctx,this.actor,object(payload.revisionRef).id,'analysis-revision'),output=object(object(payload.outputManifest).artifactRefs),{gcReviewPolicy}=await import('../analysis/GcReview.js'),policy=gcReviewPolicy().recipe,artifact=await readGcRecord(this.ctx,this.actor,object(output[policy.outputs.peaks]).artifactRecordId,'analysis-output-artifact'),data=object(object(artifact.payload).inlineValue??(await getAnalysisArtifactContent(this.ctx,artifact.recordId)).content),rows=Array.isArray(data.rows)?data.rows:[];result.measuredPeaks={artifactId:artifact.recordId,revision:token(artifact),rows,columns:data.columns??[],total:rows.length,truncated:false,methodRevision:object(revision.payload).gcReview};result.displayedIntegration={analysisRunId:id,peakArtifactId:artifact.recordId,signalArtifactId:object(output[policy.outputs.signal]).artifactRecordId,acceptedPeakCount:rows.length,selectionField:'gc.selectedRunId',meaning:'This is the currently selected saved integration. The peak table lists accepted peaks only. The plot also displays saved signal samples outside these windows; use inspect_gc_trace to read them.'};}
   }
  }
  result.evidenceGuide={retentionTimes:'Certificate/reference retention times belong to their original acquisition conditions. Do not use them as this run’s measured times without a declared alignment. A mismatch does not prove that the screen is showing another integration.',signal:'An accepted-peak table is not the full plotted signal. A gap between accepted peaks is not proof of baseline or absence. Inspect the signal before diagnosing a visible missing feature.',parameters:'Stored integration.parameters produced the displayed result. fields contains the current working settings, which may include unsaved edits.',rejections:'Run-level rejection counts do not establish which rule excluded a specific feature. Height alone does not establish area; a tall narrow feature can have small area.'};
  return this.aiEvidence(result);
 }
 protected async aiEvidence(context:Record<string,unknown>):Promise<Record<string,unknown>>{
  const sources:Record<string,unknown>[]=[],analysisContracts:Record<string,unknown>={};
  const selections=object(context.displayedIntegration).analysisRunId?{displayed:context.displayedIntegration}:object(context.sources);
  const {gcReviewPolicy}=await import('../analysis/GcReview.js'),recipe=gcReviewPolicy().recipe,outputs=recipe.outputs;
  for(const [role,value]of Object.entries(selections)){
   const selection=object(value);if(typeof selection.analysisRunId!=='string')continue;
   const run=await readGcRecord(this.ctx,this.actor,selection.analysisRunId,'analysis-run'),refs=object(object(object(run.payload).outputManifest).artifactRefs),artifacts=[];
   for(const [name,key]of [['accepted-peaks',outputs.peaks],['signal',outputs.signal],['peak-decisions','peak_decisions']]){const id=object(refs[key!]).artifactRecordId;if(typeof id!=='string')continue;const record=await readGcRecord(this.ctx,this.actor,id,'analysis-output-artifact');artifacts.push({role:name,recordId:id,revision:token(record)})}
   const annotatedRef=object(selection.annotatedStandardRef);
   if(typeof annotatedRef.id==='string'){const standard=await readGcRecord(this.ctx,this.actor,annotatedRef.id,'gc-annotated-standard');artifacts.push({role:'annotated-standard',recordId:standard.recordId,revision:token(standard)})}
   analysisContracts[role]=gcEngineContract(object(run.payload));
   sources.push({role,recordId:run.recordId,revision:token(run),artifacts});
  }
  const evidence={...context,contextVersion:1,displayedSources:sources,analysisContracts,nextIntegration:{engineRef:recipe.engineRef,engineContract:gcEngineContract({engineProvenance:{engineRef:recipe.engineRef}}),meaning:'The engine for a newly compiled integration. This is not the engine of an existing selected result. A new result requires native compilation, scientist acceptance and explicit execution.'},inspectionGuide:'Use inspect_gc_graph for the complete saved graph overview and explain_gc_peaks for a missing feature before suggesting a lever. These are compact evidence reads. Use inspect_gc_trace only when every raw sample in a narrower interval is needed. The producing engine contract defines what each lever actually does; do not infer FWHM, derivative detection or a newer integration from a reference retention time.',evidenceLimits:[...Object.values(object(context.evidenceGuide)).map(String),'Continuation readiness verifies accepted standard metadata and source revisions. Original artifact bytes are rechecked on native selection and use; readiness does not authorize a save or integration.']};
  return {...evidence,modelContext:gcDialogueContext(evidence)};
 }
 async chatReadTools(id:string,snapshot?:Record<string,unknown>):Promise<NativeReadTools|null>{
  const working=snapshot??await this.workingChatContext(id);if(object(working?.workingAnalysis).id)return this.workingReadTools(id,working!);
  const context=snapshot??await this.chatContext(id),pins:Record<string,GcTraceSelection>={};
  for(const value of Array.isArray(context.displayedSources)?context.displayedSources:[]){
   const source=object(value),artifacts=(Array.isArray(source.artifacts)?source.artifacts:[]).map(object),signal=artifacts.find(a=>a.role==='signal'),peaks=artifacts.find(a=>a.role==='accepted-peaks'),decisions=artifacts.find(a=>a.role==='peak-decisions');
   if(typeof source.role==='string'&&typeof source.recordId==='string'&&signal&&peaks)pins[source.role]={analysisRunId:source.recordId,peakArtifactId:String(peaks.recordId),signalArtifactId:String(signal.recordId),analysisRunRevision:String(source.revision),peakRevision:String(peaks.revision),signalRevision:String(signal.revision),...(decisions?{decisionArtifactId:String(decisions.recordId),decisionRevision:String(decisions.revision)}:{})};
  }
  const sources=Object.keys(pins);
  const scopeKeys=['analysis.reportTitle','analysis.reportNotes','analysis.matrixMetric','analysis.matrixShowStandard','analysis.matrixDraft','analysis.matrixRef','analysis.collectionRef','analysis.collectionSampleId','analysis.annotatedStandardRef','measurementId','entryId','gc.selectedRunId',...Object.values(gcAnalysisPolicy().sourceScopes).flatMap(value=>{const scope=object(value);return [String(scope.field),String(scope.runField)]})];
  const scope=(fields:Record<string,unknown>)=>Object.fromEntries(scopeKeys.map(key=>[key,fields[key]]));
  const expectedScope=contentHash(scope(object(context.fields))),initial=await this.runtime.get(id),initialTask=this.task(initial),initialAction=this.action(initialTask);
  // Keep the source-context authorization checks without rebuilding measured
  // tables. A source record edit or revoked access must also invalidate reads.
  const fields=object(context.fields),inputs:Array<{measurementId?:unknown;entryId?:unknown}>=[];
  if(fields.measurementId||fields.entryId)inputs.push({measurementId:fields.measurementId,entryId:fields.entryId});
  for(const value of Object.values(gcAnalysisPolicy().sourceScopes)){const key=String(object(value).field);if(fields[key])inputs.push({measurementId:fields[key]})}
  const sourceRecords=new Map<string,string>();
  for(const pin of object(context.intake).sources as Array<{recordId:string;revision:string}>??[])sourceRecords.set(pin.recordId,pin.revision);
  const collectionRef=object(fields['analysis.collectionRef']);
  if(collectionRef.id){
   const collection=await readGcSampleCollection(this.ctx,this.actor,collectionRef);
   for(const id of [collectionRef.id,object(collectionRef.revisionRef).id,...collection.payload.samples.flatMap(member=>[member.measurementRef.id,member.methodRef.id,member.acquisitionRef.id,member.integrationRef?.id,member.peakArtifactRef?.id,member.signalArtifactRef?.id]).filter((id):id is string=>!!id)]){
    try{const record=await readGcRecord(this.ctx,this.actor,id),revision=token(record);if(revision)sourceRecords.set(record.recordId,revision)}catch{ /* unavailable rows are explicit diagnostics, never usable evidence */ }
   }
  }
  const annotatedRef=object(fields['analysis.annotatedStandardRef']);
  if(annotatedRef.id)for(const id of [annotatedRef.id,object(annotatedRef.revisionRef).id]){const record=await readGcRecord(this.ctx,this.actor,id),revision=token(record);if(!revision)throw new Error('The annotated standard has no observed revision.');sourceRecords.set(record.recordId,revision)}
  for(const input of inputs){
   const selected=await gcReviewContext(this.ctx,this.actor,input);
   for(const record of [selected.target,selected.run,selected.method,selected.pkg]){const revision=token(record);if(!revision)throw new Error('The GC source has no observed revision: '+record.recordId);sourceRecords.set(record.recordId,revision)}
  }
  const definitions=[...(sources.length?['gc-graph-inspection','gc-peak-explanation','gc-trace-inspection']:[]),'gc-context-inspection'].map(file=>parse(readFileSync(new URL('../../../config/agent/'+file+'.yaml',import.meta.url),'utf8')) as NativeReadTools['definitions'][number]);
  for(const definition of definitions){if(definition.function.name==='inspect_gc_context')continue;const parameters=definition.function.parameters as any;parameters.properties.source.enum=sources;if(sources.length>1)parameters.required=[...(parameters.required??[]),'source']}
  const verifyCurrent=async()=>{
   const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===state.activeTaskId),action=task?.actions.find(a=>a.actionId===task.currentActionId);
   const stale=()=>new Error('The displayed integration changed during this response. Resend the question against the current view.');
   if(task?.taskId!==initialTask.taskId||action?.actionId!==initialAction.actionId||contentHash(scope(object(action?.workingValues.fields)))!==expectedScope)throw stale();
   for(const [recordId,revision] of sourceRecords)if(token(await readGcRecord(this.ctx,this.actor,recordId))!==revision)throw stale();
   for(const pin of Object.values(pins)){
    const run=await readGcRecord(this.ctx,this.actor,pin.analysisRunId,'analysis-run');if(token(run)!==pin.analysisRunRevision)throw stale();
    for(const [recordId,revision] of [[pin.peakArtifactId,pin.peakRevision],[pin.signalArtifactId,pin.signalRevision],...(pin.decisionArtifactId?[[pin.decisionArtifactId,pin.decisionRevision]]:[])])if(token(await readGcRecord(this.ctx,this.actor,recordId,'analysis-output-artifact'))!==revision)throw stale();
   }
  };
  return {definitions,verifyCurrent,execute:async(name,args)=>{
   if(name==='inspect_gc_context'){
    const sections=['intake','method','acquisition','integration','measuredPeaks','fields','sources','referenceTable','sampleCollection','comparison','report'];
    if(Object.keys(args).some(key=>key!=='section')||!sections.includes(String(args.section)))throw new Error('Choose a declared GC context section.');
    await verifyCurrent();
    if(args.section==='report'){
     if(!fields['analysis.matrixRef'])throw new Error('Choose a saved GC comparison first.');
     const value=await inspectGcReport(this.ctx,this.actor,String(initialAction.input.runId),{comparisonRef:fields['analysis.matrixRef'],metricId:fields['analysis.matrixMetric']??'selected_area_percent',includeStandard:fields['analysis.matrixShowStandard']===true});
     await verifyCurrent();return {section:'report',value,displayedSources:context.displayedSources};
    }
    if(args.section==='comparison'){
     if(!fields['analysis.collectionRef'])throw new Error('Choose a saved GC sample collection first.');
     const draft=object(fields['analysis.matrixDraft']);
     const value=await inspectGcComparison(this.ctx,this.actor,String(initialAction.input.runId),{collectionRef:fields['analysis.collectionRef'],...(fields['analysis.matrixRef']?{comparisonRef:fields['analysis.matrixRef']}:{}),...(Array.isArray(draft.selectedPeaks)?{selectedPeaks:draft.selectedPeaks,matches:draft.matches}:{})});
     await verifyCurrent();return {section:'comparison',value,displayedSources:context.displayedSources};
    }
    const fresh=await this.chatContext(id);await verifyCurrent();
    return {section:args.section,value:fresh[String(args.section)]??null,displayedSources:fresh.displayedSources};
   }
   const graph=name==='inspect_gc_graph',allowed=graph?['source']:['source','startMin','endMin',...(name==='explain_gc_peaks'?['includeBelowFloor']:[])];
   if(!definitions.some(d=>d.function.name===name)||Object.keys(args).some(key=>!allowed.includes(key))||args.includeBelowFloor!==undefined&&typeof args.includeBelowFloor!=='boolean'||!graph&&(typeof args.startMin!=='number'||typeof args.endMin!=='number'))throw new Error('Invalid native trace inspection request.');
   const source=typeof args.source==='string'?args.source:sources.length===1?sources[0]!:'',pin=pins[source];if(!pin)throw new Error('Choose a declared source in the current GC review.');
   await verifyCurrent();
   if(graph)return inspectGcGraph(this.ctx,this.actor,pin);
   return name==='explain_gc_peaks'?explainGcPeaks(this.ctx,this.actor,pin,args.startMin as number,args.endMin as number,args.includeBelowFloor===true):inspectGcTrace(this.ctx,this.actor,pin,args.startMin as number,args.endMin as number);
  }};
 }
 /** Reconcile only metadata from durable native facts. Never execute or accept on GET. */
 async restoreRead(id:string){return this.locked(id,async()=>{
  let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);const task=this.task(state);if(!task.currentActionId)return projectAgentTask(this.ctx,state);const action=this.action(task),draft=await this.native(action,id,task.taskId);
  if(draft?.status==='accepted')return this.advanceLocked(id,false);
  const execution=object(action.workingValues.execution);if(execution.phase==='running'){
   const run=await readGcRecord(this.ctx,this.actor,execution.analysisRunId,'analysis-run'),status=object(run.payload).status,phase=status==='succeeded'?'complete':status==='failed'?'failed':status==='queued'?'queued':'running';
   if(phase!==execution.phase)state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...execution,phase}}});
  }
  return projectAgentTask(this.ctx,state);
 })}
 async update(id:string,raw:unknown){
  const input=this.validate<{taskId:string;actionId:string;expectedRevision?:number;expectedActionRevision?:number;workingValues:Record<string,unknown>}>(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');
  return this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId);
   if(action.status!=='pending'||(input.expectedActionRevision!==undefined?input.expectedActionRevision!==(action.revision??0):input.expectedRevision!==state.revision))throw new AgentRuntimeError('Another device changed this GC review. Reload before editing.');
   const draft=await this.native(action,id,task.taskId);if(draft&&draft.status!=='review'||object(action.workingValues.execution).phase==='running')throw new AgentRuntimeError('Finish the native save or integration before editing.');
   const policy=gcWorkflowPolicy(),fields=await this.prepareFields(action,object(input.workingValues.fields));for(const name of Object.keys(fields))if(!policy.editableFields.includes(name))throw new AgentRuntimeError('This GC field is not editable: '+name);
   const changed=Object.keys({...object(action.workingValues.fields),...fields}).filter(key=>contentHash(object(action.workingValues.fields)[key])!==contentHash(fields[key])),presentationOnly=changed.every(key=>policy.presentationFields.includes(key))&&!(object(object(draft?.input).intent).operation==='finish-gc-comparison'&&changed.some(key=>['analysis.matrixMetric','analysis.matrixShowStandard'].includes(key)));
   let review=presentationOnly?action.review:undefined, pendingCompile=action.workingValues.pendingCompile, reviewBaseline=action.workingValues.reviewBaseline;
   if(!presentationOnly&&draft?.status==='review'){
    const intent=object(object(draft.input).intent),prefix=this.formFieldPrefix(action,intent),paths=Object.fromEntries(Object.entries(gcWorkflowPolicy().reviewFields[String(intent.operation)]??{}).map(([key,path])=>[key,String(path).startsWith('gc.')?prefix+String(path).slice(2):String(path)])),before=object(action.workingValues.fields);
    let revised=reviseFormProposal(intent,before,fields,paths);
    if(intent.operation==='identify-gc-standard'&&changed.every(key=>[prefix+'.draftNames',prefix+'.clearedNames','standard.libraryId','standard.unavailable'].includes(key))){
     const {mapping,labelFormat:_labelFormat,assignments:_priorAssignments,...base}=intent,referenceRevision=object(mapping).libraryRevision??intent.referenceRevision,assumption=object(object(draft.compiled).result).formAssumption,names=gcAssignmentsFromFields({'gc.draftNames':fields[prefix+'.draftNames']},intent.analysisRunId);revised={...base,...(referenceRevision?{referenceRevision}:{}),...(names.length?{assignments:names}:{}),unassignedPeaks:Object.keys(object(fields[prefix+'.clearedNames'])).filter(key=>object(fields[prefix+'.clearedNames'])[key]).map(Number),...(fields['standard.libraryId']?{libraryId:fields['standard.libraryId']}:{}),...(fields['standard.unavailable']?{unavailable:fields['standard.unavailable']}:{}),...(assumption?{elutionOrderAssumption:assumption}:{})};
    }
    if(revised){const compiled=await new FormDraftService(this.ctx,this.actor).compile({adapter:'gc-review',intent:revised,...(object(draft.input).userRequest?{userRequest:String(object(draft.input).userRequest)}:{}),taskOwner:{conversationId:id,taskId:task.taskId},draftId:action.review!.draftId,revision:action.review!.revision});review={draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash};pendingCompile={intent:revised,fingerprint:contentHash(revised),baseRevision:state.revision};}
    else {await new FormDraftService(this.ctx,this.actor).reject(action.review!);pendingCompile=null;reviewBaseline=null;}
   }
   return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,...(review?{review}:{}),workingValues:{...action.workingValues,fields,pendingCompile,reviewBaseline,nativeReview:review??null,saveError:null}}));
  });
 }
 async review(id:string){const state=await this.runtime.get(id),task=this.task(state),action=this.action(task),draft=await this.native(action,id,task.taskId);return draft&&['review','incomplete'].includes(String(draft.status))?{...object(draft.compiled),status:draft.status} as unknown as CompiledDraft:null}
 async compileReview(id:string,raw:unknown){
  const input=this.validate<{taskId:string;actionId:string;expectedRevision:number;intent:Record<string,unknown>}>(raw,BASE+'native-creation-task.schema.yaml');
  return this.locked(id,async()=>{
   let state=await this.runtime.get(id);const task=this.task(state,input.taskId),action=this.action(task,input.actionId),fields=object(action.workingValues.fields),prior=await this.native(action,id,task.taskId);
   const declaration=await interactionAdapter(this.ctx,this.adapterId),operation=declaration.discovery?.operations?.find(operation=>operation.id===input.intent.operation);
   if(!operation)throw new AgentRuntimeError('This operation is not declared for the active GC interaction.');
   if(operation.interactionPolicy?.mode==='legacy-review'&&resolveWorkflow(this.ctx,this.adapterId,action)?.presentation==='evidence-first')throw new AgentRuntimeError('This retained operation belongs to the legacy GC workflow. Continue in the visual workbench.',409);
   const sourceRunId=await this.reviewScope(action,input.intent);
   if(input.intent.runId&&input.intent.runId!==sourceRunId)throw new AgentRuntimeError('The proposal belongs to a different run.');
   if(action.status!=='pending'||object(action.workingValues.execution).phase==='running')throw new AgentRuntimeError('Finish the native operation first.');
   const {proposalDeliveryId,...proposed}=input.intent;const intent:Record<string,unknown>={...proposed,runId:sourceRunId};if(gcAnalysisPolicy().sourceOperations.includes(String(intent.operation))&&!intent.entryId&&!intent.measurementId&&fields.measurementId)intent.measurementId=fields.measurementId;
   if(proposalDeliveryId){
    const turn=task.turns?.find(turn=>turn.delivery?.deliveryId===proposalDeliveryId&&turn.actionId===action.actionId),proposal=object(turn?.delivery?.result.gcReviewProposal),expected={...proposal,runId:sourceRunId,...(!proposal.entryId&&!proposal.measurementId&&intent.measurementId?{measurementId:intent.measurementId}:{})};
    if(!turn||contentHash(expected)!==contentHash(intent))throw new AgentRuntimeError('The GC proposal is not bound to this action and its original delivery.');
    const linked=object(object(action.workingValues.proposalReviews)[String(proposalDeliveryId)]);if(linked.draftId){const saved=await new FormDraftService(this.ctx,this.actor).get(String(linked.draftId));return {view:projectAgentTask(this.ctx,state),compiled:object(saved.compiled) as unknown as CompiledDraft};}
   }

   if(this.adapterId==='gc-analysis'&&Object.hasOwn(gcAnalysisPolicy().recipes,String(intent.operation))&&intent.annotatedStandardRef===undefined&&fields['analysis.annotatedStandardRef'])intent.annotatedStandardRef=fields['analysis.annotatedStandardRef'];
   if(this.adapterId==='gc-analysis'&&intent.operation==='integrate-gc'&&fields['analysis.collectionRef']&&intent.measurementId===fields['analysis.sampleMeasurementId']&&intent.collectionRef===undefined)intent.collectionRef=fields['analysis.collectionRef'];
   const fingerprint=contentHash(intent),pending=object(action.workingValues.pendingCompile);
   if(state.revision!==input.expectedRevision){if(prior?.status==='review'&&pending.fingerprint===fingerprint)return {view:projectAgentTask(this.ctx,state),compiled:object(prior.compiled) as unknown as CompiledDraft};throw new AgentRuntimeError('Another device changed this GC review. Reload before reviewing.');}
   if(prior&&prior.status!=='review')throw new AgentRuntimeError('Finish the incomplete native save before compiling another proposal.');
   if(intent.operation==='integrate-gc'){
    const prefix=this.formFieldPrefix(action,intent),base=object(fields[prefix+'.parameters']),patch=object(intent.parameterChanges),usesPatch=intent.parameterChanges!==undefined,parameters=usesPatch?{...base,...patch}:{...object(intent.parameters)},policy=gcAnalysisPolicy(),areaField=String(policy.areaRejectField),thresholdChanged=Object.hasOwn(parameters,areaField)&&contentHash(parameters[areaField])!==contentHash(base[areaField]);
    if(intent.areaReject===undefined){
     if(thresholdChanged){const unit=Object.entries(policy.areaUnits).find(([,factor])=>factor===1)?.[0];if(!unit)throw new AgentRuntimeError('The native GC area unit is not declared.');intent.areaReject={value:parameters[areaField],unit};}
     else if(fields[prefix+'.areaReject']){intent.areaReject=fields[prefix+'.areaReject'];delete parameters[areaField];}
    }else if(usesPatch&&!Object.hasOwn(patch,areaField))delete parameters[areaField];
    intent.parameters=parameters;delete intent.parameterChanges;
   }
   if(intent.operation==='identify-gc-standard'){
    if(this.adapterId==='gc-review'&&!intent.analysisRunId&&fields['gc.selectedRunId'])intent.analysisRunId=fields['gc.selectedRunId'];
    if(!intent.methodId&&intent.measurementId)intent.methodId=(await gcReviewContext(this.ctx,this.actor,intent)).method.recordId;
    if(!intent.mapping&&intent.unassignedPeaks===undefined)intent.unassignedPeaks=Object.keys(object(fields[this.formFieldPrefix(action,intent)+'.clearedNames'])).filter(key=>object(fields[this.formFieldPrefix(action,intent)+'.clearedNames'])[key]).map(Number);
    if(intent.unavailable===undefined&&Array.isArray(fields['standard.unavailable']))intent.unavailable=fields['standard.unavailable'];
    const manual=gcAssignmentsFromFields({'gc.draftNames':fields[this.formFieldPrefix(action,intent)+'.draftNames']},intent.analysisRunId),proposed=Array.isArray(intent.assignments)?intent.assignments as Record<string,unknown>[]:[];
    if(manual.length)intent.assignments=[...manual.filter(item=>!proposed.some(next=>next.peak===item.peak)),...proposed];
   }
   const turn=task.turns?.at(-1),userRequest=turn?.actionId===action.actionId&&turn.phase==='compiling'?turn.prompt:undefined;
   const native=new FormDraftService(this.ctx,this.actor),compiled=await native.compile({adapter:'gc-review',intent,...(userRequest?{userRequest}:{}),taskOwner:{conversationId:id,taskId:task.taskId},...(action.review?{draftId:action.review.draftId,revision:action.review.revision}:{})},id+':'+action.actionId+':'+state.revision+':'+fingerprint),review={draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash};
   const projection=gcWorkflowPolicy().reviewFields[String(intent.operation)]??{};
   const projected=this.projectFields(action,intent,{...projectFormProposal(fields,intent,projection,proposalFields(compiled.result.formValues,gcWorkflowPolicy().editableFields)),...Object.fromEntries(Object.entries(intent).filter(([key])=>gcWorkflowPolicy().editableFields.includes(key))),...(intent.parameters?{'gc.parameters':intent.parameters}:{}),...(intent.compoundRef?{'gc.compound':intent.compoundRef,'gc.picking':false,'gc.selected':String(compiled.result.peakIndex??fields['gc.selected']??'')}:{}),...(intent.rtWindowMin?{'gc.windowMin':intent.rtWindowMin}:{})});
   state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:projected,reviewBaseline:action.workingValues.reviewBaseline??fields,pendingCompile:{fingerprint,baseRevision:input.expectedRevision,intent},...(proposalDeliveryId?{proposalReviews:{...object(action.workingValues.proposalReviews),[String(proposalDeliveryId)]:review}}:{}),nativeReview:review},review});return {view:projectAgentTask(this.ctx,state),compiled};
  });
 }
 async reject(id:string,raw:unknown){
  const input=this.validate<{taskId:string;actionId:string;expectedRevision:number;workingValues:Record<string,unknown>}>(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');
  return this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId);if(state.revision!==input.expectedRevision||action.status!=='pending')throw new AgentRuntimeError('Another device changed this GC review. Reload before rejecting.');const draft=await this.native(action,id,task.taskId);if(draft&&draft.status!=='review')throw new AgentRuntimeError('A save has started; finish the original receipt.');if(action.review)await new FormDraftService(this.ctx,this.actor).reject(action.review);return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:action.workingValues.reviewBaseline??action.workingValues.fields,nativeReview:null,reviewBaseline:null,pendingCompile:null}}))});
 }
 async save(id:string,raw:unknown){
  const input=this.validate<{taskId:string;actionId:string;expectedRevision:number;review?:ReviewReference;input?:Record<string,unknown>}>(raw,gcWorkflowPolicy().schema+'#/$defs/save');
  if(input.input)return this.execute(id,input as typeof input&{input:Record<string,unknown>});
  return this.locked(id,async()=>{let state=await this.runtime.get(id);const task=this.task(state,input.taskId),action=this.action(task,input.actionId);
   const receipts=(action.workingValues.receipts??[]) as Array<{review:ReviewReference}>;if(receipts.some(receipt=>contentHash(receipt.review)===contentHash(input.review)))return projectAgentTask(this.ctx,state);
   if(state.revision!==input.expectedRevision||!input.review||contentHash(input.review)!==contentHash(action.review))throw new AgentRuntimeError('The GC native review changed. Review its current fields.');await this.native(action,id,task.taskId);
   if(action.status==='pending')state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});return this.advanceLocked(id,true);
  });
 }
 async advance(id:string,raw:unknown){this.validate(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialAdvance');return this.locked(id,()=>this.advanceLocked(id,true))}
 private async advanceLocked(id:string,resumeSave:boolean){
  let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);let task=this.task(state),action=this.action(task),draft=await this.native(action,id,task.taskId);
  if(draft&&action.status==='saving'&&resumeSave&&draft.status!=='accepted'){
   try{await new FormDraftService(this.ctx,this.actor).accept(action.review!)}
   catch(error){if(error instanceof DraftError&&error.transaction?.status==='not-committed')await this.runtime.restoreUncommittedReview(id,task.taskId,action.actionId,action.review!,error.transaction,error.message);throw error}
   draft=await this.native(action,id,task.taskId)
  }
  if(draft?.status==='accepted'){
   if(action.status==='pending'){state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});task=this.task(state);action=this.action(task)}
   const result=object(object(draft.compiled).result),operation=object(object(draft.input).intent).operation;
   const completion=gcWorkflowPolicy().completionOperations[this.adapterId]??gcWorkflowPolicy().completionOperation;
   if((Array.isArray(completion)?completion:[completion]).includes(operation)){
    if(operation==='finish-gc-comparison')await readGcReport(this.ctx,this.actor,result.reportRef);
    if(action.status!=='result-ready'){state=await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'accepted-draft',review:action.review!}});task=this.task(state);action=this.action(task)}
    if(!action.boundResult)throw new AgentRuntimeError('The GC review has no verified result references.');await verifyInteractionReferences(this.ctx,this.actor,action.boundResult);
    const summary=String(result.summary),delivery=action.continuation??{deliveryId:'gc-result-'+action.actionId,prompt:task.prompt,result:{success:true,notes:[summary]},nativeSelection:{runId:action.input.runId,gcReview:result}};
    if(!action.continuation)await this.runtime.recordContinuation(id,task.taskId,action.actionId,delivery);
    await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:summary,metadata:{agentTaskDelivery:delivery.deliveryId,nativeSelection:delivery.nativeSelection}}},state.binding.scope,state.binding.threadId);
    return projectAgentTask(this.ctx,await this.runtime.finishNativeTask(id,task.taskId,action.actionId,summary));
   }
   const acceptedFields=Object.fromEntries(Object.entries(gcWorkflowPolicy().acceptedFields?.[String(operation)]??{}).filter(([key])=>result[key]!==undefined).map(([key,value])=>[String(value),result[key]]));
   const fields=this.acceptedFields(action,object(object(draft.input).intent),result,{...object(action.workingValues.fields),...acceptedFields,...(result.measurementId?{measurementId:result.measurementId}:{}),...(result.packageId?{packageId:result.packageId}:{}),...(result.methodId?{methodId:result.methodId}:{}),...(operation==='identify-gc-standard'?{'gc.draftNames':{},'gc.clearedNames':{}}:{}),...(operation==='integrate-gc'?{'gc.selectedRunId':result.analysisRunId,'gc.selected':null,'gc.compound':null,'gc.draftNames':{},'gc.clearedNames':{}}:{})}),lastAccepted={review:action.review,result,operation};
   state=await this.command(id,{type:'continue-review',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields,lastAccepted,receipts:[...(action.workingValues.receipts as unknown[]??[]),lastAccepted],nativeReview:null,reviewBaseline:null,pendingCompile:null,saveError:null}});
  }
  return projectAgentTask(this.ctx,state);
 }
 private async execute(id:string,input:{taskId:string;actionId:string;expectedRevision:number;input:Record<string,unknown>}){
  const request=this.validate<{operation:string;analysisRunId:string}>(input.input,gcWorkflowPolicy().schema+'#/$defs/execution');await this.runtime.get(id);
  return withFileLock(join(this.root,'_tasks',this.actor,id+'.gc-execute.lock'),async()=>{
   await this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId),prior=object(action.workingValues.execution);
    if(action.status!=='pending'||action.review)throw new AgentRuntimeError('Finish the pending review before executing integration.');if(state.revision!==input.expectedRevision&&prior.analysisRunId!==request.analysisRunId)throw new AgentRuntimeError('Another device changed the integration selection.');
    const receipt=((action.workingValues.receipts??[]) as Record<string,any>[]).find(receipt=>gcWorkflowPolicy().executableOperations.includes(receipt.operation)&&object(receipt.result).analysisRunId===request.analysisRunId);if(!receipt)throw new AgentRuntimeError('Accept this integration and its pinned settings before running it.');
    const native=await readGcRecord(this.ctx,this.actor,object(receipt.review).draftId,'form-draft'),p=object(native.payload);if(p.status!=='accepted'||p.actor!==this.actor||object(object(p.compiled).result).analysisRunId!==request.analysisRunId)throw new AgentRuntimeError('The integration review is not accepted.');
    const intent=object(object(p.input).intent);await this.verifyExecutionContext(intent,String(action.input.runId),request.analysisRunId);
    const run=await readGcRecord(this.ctx,this.actor,request.analysisRunId,'analysis-run'),rp=object(run.payload);if(!['queued','succeeded'].includes(String(rp.status)))throw new AgentRuntimeError('Integration is '+rp.status+'. Inspect the saved attempt; a retry needs a new reviewed integration.');
    await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{phase:rp.status==='succeeded'?'complete':'running',analysisRunId:run.recordId,review:receipt.review}}});
   });
   try{await new AnalysisRunner(this.ctx,undefined,undefined,this.actor).executeRun(request.analysisRunId)}catch(error){await this.executionState(id,input,'failed',String((error as Error).message));throw error}
   return this.executionState(id,input,'complete');
  });
 }
 protected async prepareFields(_action:RuntimeAction,fields:Record<string,unknown>){return fields}
 protected async reviewScope(action:RuntimeAction,_intent:Record<string,unknown>){return String(action.input.runId)}
 protected formFieldPrefix(_action:RuntimeAction,_intent:Record<string,unknown>){return 'gc'}
 protected projectFields(_action:RuntimeAction,_intent:Record<string,unknown>,fields:Record<string,unknown>){return fields}
 protected acceptedFields(_action:RuntimeAction,_intent:Record<string,unknown>,_result:Record<string,unknown>,fields:Record<string,unknown>){return fields}
 protected async verifyExecutionContext(intent:Record<string,unknown>,runId:string,_analysisRunId:string){const context=await gcReviewContext(this.ctx,this.actor,intent);if(context.run.recordId!==runId)throw new AgentRuntimeError('This integration belongs to another run.');}
 private async executionState(id:string,input:{taskId:string;actionId:string;input:Record<string,unknown>},phase:string,error?:string){return this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId);return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...object(action.workingValues.execution),phase,...(error?{error}:{})}}}))})}
 async select(){throw new AgentRuntimeError('Choose GC inputs in the native review.',422)}
 async dependency(){throw new AgentRuntimeError('This GC review has no declared dependency slot.',422)}
}

/** Same durable native lifecycle, with a separately declared typed analysis result. */
export class GcAnalysisTaskService extends GcTaskService {
 constructor(ctx:AppContext,root:string,actor:string,compile?:MaterialTaskCompile){super(ctx,root,actor,compile,'gc-analysis')}
 async prepareTransitionEntry({inputs,source}:{inputs:Record<string,unknown>;source:RuntimeAction;task:RuntimeTask;conversationId:string}){
  const runId=String(source.input.runId??'');await readGcRecord(this.ctx,this.actor,runId,'run');
  const standard=await readAnnotatedStandard(this.ctx,this.actor,inputs.annotatedStandard);
  return {input:{runId},workingValues:{fields:{'analysis.annotatedStandardRef':standard.ref,'analysis.standardMeasurementId':standard.payload.sources.measurement.id,'analysis.standardRunId':standard.payload.sources.integration.id,'analysis.matches':[],'analysis.calibrationRunId':'','analysis.reportTitle':'GC Analysis report','analysis.reportNotes':''}}};
 }
 protected override async prepareFields(action:RuntimeAction,raw:Record<string,unknown>){
  const old=object(action.workingValues.fields),fields={...raw},ref=fields['analysis.annotatedStandardRef'];
  const collectionChanged=contentHash(fields['analysis.collectionRef'])!==contentHash(old['analysis.collectionRef']);
  if(fields['analysis.collectionRef']){
   const collection=await readGcSampleCollection(this.ctx,this.actor,fields['analysis.collectionRef']);
   if(collection.payload.runRef.id!==action.input.runId)throw new AgentRuntimeError('The collection belongs to a different analysis run.');
   if(!collectionChanged&&contentHash(ref)!==contentHash(collection.payload.annotatedStandardRef))throw new AgentRuntimeError('Save a collection revision to change its annotated standard.');
   if(collectionChanged){
    fields['analysis.collectionStandardRef']=null;
    fields['analysis.matrixDraft']=null;fields['analysis.matrixRef']=null;fields['analysis.reportTitle']='GC Analysis report';fields['analysis.reportNotes']='';
    fields['analysis.annotatedStandardRef']=collection.payload.annotatedStandardRef;fields['analysis.collectionTitle']=collection.payload.title;
    fields['analysis.collectionDraft']=collection.payload.samples.map(m=>({measurementId:m.measurementRef.id,...(m.integrationRef?{analysisRunId:m.integrationRef.id}:{}),label:m.label}));
    if(!collection.payload.samples.some(m=>m.id===fields['analysis.collectionSampleId']))fields['analysis.collectionSampleId']='';
   }
   if(collectionChanged||fields['analysis.collectionSampleId']!==old['analysis.collectionSampleId']){
    const settings={...object(old['analysis.collectionSettings'])},prior=old['analysis.collectionSampleId'];
    if(prior)settings[String(prior)+':'+String(old['analysis.sampleMeasurementId'])]=Object.fromEntries(Object.entries(old).filter(([key])=>key.startsWith('sampleGc.')));
    fields['analysis.collectionSettings']=settings;
    for(const key of Object.keys(fields))if(key.startsWith('sampleGc.'))delete fields[key];
    const member=collection.payload.samples.find(m=>m.id===fields['analysis.collectionSampleId']);
    if(member){
     await verifyGcCollectionMember(this.ctx,this.actor,member);
     const standard=await readAnnotatedStandard(this.ctx,this.actor,collection.payload.annotatedStandardRef);
     const retained=object(settings[member.id+':'+member.measurementRef.id]),parameters=member.integrationRef?object(object((await readGcRecord(this.ctx,this.actor,member.integrationRef.id,'analysis-run')).payload).parameters):{...standard.payload.parameters};if(!member.integrationRef)delete parameters.manual_splits;
     Object.assign(fields,{'sampleGc.parameters':parameters,...(typeof parameters.area_reject_pa_min==='number'?{'sampleGc.areaReject':{value:parameters.area_reject_pa_min,unit:'pA*min'}}:{}),'sampleGc.selectedRunId':member.integrationRef?.id??'',...retained});
     fields['analysis.sampleMeasurementId']=member.measurementRef.id;fields['analysis.sampleRunId']=member.integrationRef?.id??'';fields['analysis.sourceEditor']='sample';
    }else{fields['analysis.sampleMeasurementId']='';fields['analysis.sampleRunId']='';fields['analysis.sourceEditor']=''}
    fields['analysis.matches']=[];fields['analysis.calibrationRunId']='';
   }else if(fields['analysis.sampleMeasurementId']!==old['analysis.sampleMeasurementId'])throw new AgentRuntimeError('Choose a sample from the active collection.');
  }else if(collectionChanged){fields['analysis.collectionSampleId']='';fields['analysis.collectionDraft']=[];fields['analysis.collectionSettings']={};fields['analysis.sampleMeasurementId']='';fields['analysis.sampleRunId']=''}
  if(!fields['analysis.collectionRef']&&collectionChanged){fields['analysis.matrixDraft']=null;fields['analysis.matrixRef']=null;}
  if(!fields['analysis.matrixRef']&&old['analysis.matrixRef'])fields['analysis.matrixDraft']=null;
  if(fields['analysis.matrixRef']&&contentHash(fields['analysis.matrixRef'])!==contentHash(old['analysis.matrixRef'])){
   const saved=await readGcComparison(this.ctx,this.actor,fields['analysis.matrixRef']);
   if(contentHash(saved.payload.collectionRef)!==contentHash(fields['analysis.collectionRef']))throw new AgentRuntimeError('Choose a comparison for the active collection version.');
   fields['analysis.matrixDraft']={title:saved.payload.title,notes:saved.payload.notes,evidenceHash:saved.payload.evidenceHash,selectedPeaks:saved.payload.selectedPeaks,matches:saved.payload.matches};
  }
  if(contentHash(fields['analysis.matrixRef'])!==contentHash(old['analysis.matrixRef'])){fields['analysis.reportTitle']='GC Analysis report';fields['analysis.reportNotes']='';}
  const selected=fields['analysis.annotatedStandardRef'];
  if(selected&&contentHash(selected)!==contentHash(old['analysis.annotatedStandardRef'])){
   const standard=await readAnnotatedStandard(this.ctx,this.actor,selected);
   return {...fields,'analysis.standardMeasurementId':standard.payload.sources.measurement.id,'analysis.standardRunId':standard.payload.sources.integration.id,'analysis.matches':[],'analysis.calibrationRunId':''};
  }
  if(!selected&&contentHash(selected)!==contentHash(old['analysis.annotatedStandardRef']))return {...fields,'analysis.matches':[],'analysis.calibrationRunId':''};
  if(selected&&['analysis.standardMeasurementId','analysis.standardRunId'].some(key=>fields[key]!==old[key]))throw new AgentRuntimeError('Clear the annotated-standard selection before preparing a different standard.');
  return fields;
 }
 protected override async reviewScope(action:RuntimeAction,intent:Record<string,unknown>){
  if(intent.operation==='finish-gc-comparison'){
   const fields=object(action.workingValues.fields);
   if(contentHash(intent.comparisonRef)!==contentHash(fields['analysis.matrixRef']))throw new AgentRuntimeError('Select the accepted comparison before finishing its report.');
   const saved=await readGcComparison(this.ctx,this.actor,intent.comparisonRef),draft=object(fields['analysis.matrixDraft']);
   if(Object.keys(draft).length&&['title','notes','selectedPeaks','matches'].some(key=>contentHash(draft[key])!==contentHash(saved.payload[key])))throw new AgentRuntimeError('Save or discard comparison edits before reporting the accepted result.');
  }
  if(intent.operation==='save-gc-comparison'&&contentHash(intent.collectionRef)!==contentHash(object(action.workingValues.fields)['analysis.collectionRef']))throw new AgentRuntimeError('Choose the active saved collection version before reviewing its comparison.');
  if(gcAnalysisPolicy().sourceOperations.includes(intent.operation)){
   const scopes=Object.values(gcAnalysisPolicy().sourceScopes) as Array<{field:string}>;if(!scopes.some(scope=>object(action.workingValues.fields)[scope.field]===intent.measurementId))throw new AgentRuntimeError('Choose the source acquisition in this comparison before reviewing it.');
   const source=await gcReviewContext(this.ctx,this.actor,{measurementId:intent.measurementId});return source.run.recordId;
  }return String(action.input.runId);
 }
 protected override formFieldPrefix(action:RuntimeAction,intent:Record<string,unknown>){return (Object.values(gcAnalysisPolicy().sourceScopes).find((scope:any)=>object(action.workingValues.fields)[scope.field]===intent.measurementId) as {prefix:string}|undefined)?.prefix??'gc'}
 protected override projectFields(action:RuntimeAction,intent:Record<string,unknown>,fields:Record<string,unknown>){
  const policy=gcAnalysisPolicy(),original=object(action.workingValues.fields),scope=Object.values(policy.sourceScopes).find((value:any)=>original[value.field]===intent.measurementId) as {prefix:string}|undefined;
  if(scope&&policy.sourceOperations.includes(intent.operation)){for(const key of Object.keys(fields))if(key.startsWith('gc.')){fields[scope.prefix+key.slice(2)]=fields[key];delete fields[key]}}
  if(intent.operation==='save-gc-comparison')fields['analysis.matrixDraft']=Object.fromEntries(['title','notes','evidenceHash','selectedPeaks','matches'].map(key=>[key,intent[key]]));
  if(intent.sourceRole)fields['analysis.sourceEditor']=intent.sourceRole;
  if(intent.operation==='quantify-gc')fields['analysis.quantity']={...object(original['analysis.quantity']),...Object.fromEntries(['sampleDilution','sampleMultiplier','sampleExtractVolumeUl','sampleMassMg','extrapolation','extensionLow','extensionHigh'].filter(key=>intent[key]!==undefined).map(key=>[key,intent[key]]))};
  if(intent.facts)fields['analysis.facts']={...object(intent.facts),certificateId:object(object(intent.facts).certificateRef).id};
  return fields;
 }
 protected override acceptedFields(action:RuntimeAction,intent:Record<string,unknown>,result:Record<string,unknown>,fields:Record<string,unknown>){
  const policy=gcAnalysisPolicy(),original=object(action.workingValues.fields),role=Object.keys(policy.sourceScopes).find(role=>original[policy.sourceScopes[role].field]===intent.measurementId)??String(original['analysis.sourceEditor']??'standard'),scope=policy.sourceScopes[role];
  if(intent.operation==='save-gc-comparison')return {...fields,'analysis.reportTitle':'GC Analysis report','analysis.reportNotes':'','analysis.matrixRef':result.comparisonRef,'analysis.matrixDraft':Object.fromEntries(['title','notes','evidenceHash','selectedPeaks','matches'].map(key=>[key,intent[key]]))};
  if(intent.operation==='save-gc-sample-collection'){
   const settings={...object(original['analysis.collectionSettings'])};if(original['analysis.collectionSampleId'])settings[String(original['analysis.collectionSampleId'])+':'+String(original['analysis.sampleMeasurementId'])]=Object.fromEntries(Object.entries(original).filter(([key])=>key.startsWith('sampleGc.')));
   const next={...fields,'analysis.collectionStandardRef':null,'analysis.matrixDraft':null,'analysis.matrixRef':null,'analysis.collectionSettings':settings,'analysis.collectionSampleId':'','analysis.sampleMeasurementId':'','analysis.sampleRunId':'','analysis.matches':[],'analysis.calibrationRunId':'','analysis.sourceEditor':'','analysis.collectionRef':result.collectionRef,'analysis.collectionDraft':result.sampleInputs,'analysis.collectionTitle':result.collectionTitle,'analysis.annotatedStandardRef':result.annotatedStandardRef,'analysis.standardMeasurementId':result.standardMeasurementId??object(result.formValues)['analysis.standardMeasurementId']??fields['analysis.standardMeasurementId'],'analysis.standardRunId':result.standardRunId??object(result.formValues)['analysis.standardRunId']??fields['analysis.standardRunId']};
   return next;
  }
  if(['attach-gc-package','use-gc-package'].includes(String(intent.operation))&&scope)fields[scope.field]=result.measurementId;
  if(intent.operation==='identify-gc-standard'&&scope){fields[scope.prefix+'.draftNames']={};fields[scope.prefix+'.clearedNames']={}}
  if(intent.operation==='finish-gc-review'&&role==='standard'&&result.annotatedStandardRef){fields['analysis.annotatedStandardRef']=result.annotatedStandardRef;fields[scope.field]=result.measurementId;fields[scope.runField]=result.analysisRunId;fields['analysis.matches']=[];fields['analysis.calibrationRunId']=''}
  if(intent.operation==='integrate-gc'&&scope){if(role==='standard')fields['analysis.annotatedStandardRef']=null;fields['analysis.matches']=[];fields['analysis.calibrationRunId']='';fields[scope.runField]=result.analysisRunId;fields[scope.prefix+'.selectedRunId']=result.analysisRunId;fields[scope.prefix+'.selected']=null;fields[scope.prefix+'.compound']=null}
  return fields;
 }
 protected override async verifyExecutionContext(intent:Record<string,unknown>,runId:string,analysisRunId:string){
  if(intent.operation==='integrate-gc'&&intent.collectionRef)await verifyGcCollectionIntegration(this.ctx,this.actor,intent.collectionRef,intent.measurementId);
  if(intent.operation==='integrate-gc'){const source=await gcReviewContext(this.ctx,this.actor,{measurementId:intent.measurementId});return super.verifyExecutionContext(intent,source.run.recordId,analysisRunId)}
  const job=await readGcAnalysisJob(this.ctx,this.actor,analysisRunId,runId);await verifyGcAnalysisJobSources(this.ctx,this.actor,job.binding)
 }
 override async chatContext(id:string){const working=await this.workingChatContext(id);if(working)return working;const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===state.activeTaskId),action=task?.actions.find(a=>a.actionId===task.currentActionId);if(!action)throw new AgentRuntimeError('No active GC sample analysis.');const fields=object(action.workingValues.fields),sources:Record<string,unknown>={};for(const [role,scope]of Object.entries(gcAnalysisPolicy().sourceScopes) as Array<[string,{field:string;runField:string}]>){if(!fields[scope.field]||!fields[scope.runField])continue;try{const annotated=role==='standard'&&fields['analysis.annotatedStandardRef']?await readAnnotatedStandard(this.ctx,this.actor,fields['analysis.annotatedStandardRef']):undefined,source=annotated?.source??await gcMeasuredResult(this.ctx,this.actor,{measurementId:fields[scope.field],analysisRunId:fields[scope.runField]});sources[role]={sourceRunId:source.run.recordId,measurementId:source.target.recordId,analysisRunId:source.analysisRun.recordId,methodId:source.method.recordId,peakArtifactId:source.artifacts[source.recipe.outputs.peaks]!.recordId,rows:source.rows,columns:source.columns,total:source.rows.length,truncated:false,...(annotated?{annotatedStandardRef:annotated.ref,unavailable:annotated.payload.unavailable,limitations:annotated.payload.limitations}:{}),assignments:annotated?.payload.assignments??object(object(source.method.payload).analysis).compound_assignments??[]}}catch(error){sources[role]={diagnostic:(error as Error).message}}}const view=await readGcAnalysisView(this.ctx,this.actor,String(action.input.runId)),sampleCollection=fields['analysis.collectionRef']?await readGcSampleCollectionView(this.ctx,this.actor,fields['analysis.collectionRef']):null;
 return this.aiEvidence({workingAnalysis:{version:0,state:'not-started'},runId:action.input.runId,fields,proposalBasis:this.proposalBasis(action),sources,sampleCollection,comparison:{collectionRef:fields['analysis.collectionRef']??null,selectedComparisonRef:fields['analysis.matrixRef']??null,draft:fields['analysis.matrixDraft']??null,inspection:'inspect_gc_context section comparison returns complete accepted peak tables, RT candidates and matrix. These are provisional matching suggestions until a save-gc-comparison review is accepted.'},review:action.review??null,execution:action.workingValues.execution??null,gcAnalysis:{reports:view.reports,comparisons:view.comparisons,sampleSources:view.sampleSources,sampleCollections:view.sampleCollections.map(c=>({ref:c.ref,title:c.payload.title,samples:c.payload.samples.length})),annotatedStandards:view.annotatedStandards.map(s=>({ref:s.ref,title:s.payload.title,available:s.available})),jobs:view.jobs.map(r=>({id:r.recordId,status:object(r.payload).status}))},evidenceGuide:{collection:"Collection rows and candidate integration statuses are metadata. Only the selected sample and standard expose inspected signal evidence. A successful attempt is not selected collection evidence until its membership review is accepted.",signal:"Accepted peaks are a filtered result. Inspect saved signal samples to discuss a visible unaccepted feature.",referenceTimes:"Reference retention times are not aligned to this method unless explicitly declared."}})}
}
