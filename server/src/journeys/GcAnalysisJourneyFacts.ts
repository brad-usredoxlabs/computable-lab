import {WorkingAnalysisReader} from '../analysis/WorkingAnalysis.js';
import type {JourneyReadContext} from './readOnlyContext.js';
import {AgentTaskRuntime,AgentRuntimeError} from '../agent-runtime/AgentTaskRuntime.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {readAnnotatedStandardRecord} from '../analysis/GcAnnotatedStandard.js';
import {readGcSampleCollectionView} from '../analysis/GcSampleCollection.js';
import {readGcComparison} from '../analysis/GcComparison.js';
import {readGcReport} from '../analysis/GcAnalysisReport.js';
import {readGcRecord} from '../analysis/GcWorkflow.js';
import type {FactSet,FactStep,JourneyContext} from './types.js';
import {assertStepConformance,mainStepOrder,type Definition} from './PresentationRegistry.js';

/** Read accepted evidence and retained working decisions. This projection never
 * selects an attempt, accepts a review or runs the integrator. */
export async function gcAnalysisFacts(ctx:JourneyReadContext,definition:Definition,root:string,actor:string,input:JourneyContext):Promise<FactSet>{
 const state=await new AgentTaskRuntime(ctx,root,actor).get(input.conversationId!),task=state.tasks.find(t=>t.taskId===input.taskId);
 const action=task?.actions.find(a=>a.actionId===(input.actionId??task.currentActionId))??(!input.actionId?task?.actions.filter(a=>a.adapterId==='gc-analysis').at(-1):undefined);
 if(!task||action?.adapterId!=='gc-analysis'||action.input.runId!==input.runId)throw new AgentRuntimeError('The GC Analysis journey does not belong to this task and run.',422);
 const fields=object(action.workingValues.fields),steps=mainStepOrder(definition).map(id=>({id,component:id,verified:false,current:false,waiting:false,cancelled:task.status==='cancelled',execution:'idle',freshness:'current',pendingChanges:null,sources:[],canOpen:true} as FactStep));
 const [select,integrateCompare,publish]=steps as [FactStep,FactStep,FactStep]; // positional assignment follows the gc-analysis.yaml declaration order (select, integrate-compare, publish); a reordering of declared steps must keep semantic roles aligned
 const evidence=(step:FactStep,ref:unknown,label:string)=>{const pin=object(ref);if(pin.id)step.sources.push({recordId:String(pin.id),revision:String(object(pin.revisionRef).id),label})};
 const unavailable=(step:FactStep,error:unknown)=>{step.freshness='unresolved';step.attention=(error as Error).message};
 if(action.workingValues.workingAnalysisId){
  const store=new WorkingAnalysisReader(ctx,actor),session=(await store.read(String(action.workingValues.workingAnalysisId))).session;
  if(session.id!==store.idFor({component:'gc-analysis',runId:String(action.input.runId),taskOwner:{conversationId:state.conversationId,taskId:task.taskId,actionId:action.actionId}}))throw new AgentRuntimeError('The working view belongs to another GC task.',403);
  await store.verifySources(session);
  const config=object(session.configuration),samples=Array.isArray(config.samples)?config.samples:[],jobs=Object.values(session.jobs).filter(j=>session.desiredJobs[j.sampleId]===j.id),running=jobs.filter(j=>['queued','running'].includes(j.status));
  select.verified=!!(config.standardRef||config.standardSource)&&samples.length>0;select.detail=`${samples.length} selected acquisitions; a saved collection is not required.`;
  integrateCompare.verified=select.verified&&samples.every(sample=>!!session.selectedResults[String(object(sample).id)]);integrateCompare.execution=running.length?'running':jobs.some(j=>j.status==='failed')?'failed':jobs.length?'succeeded':'idle';integrateCompare.detail='Inspect the overlaid chromatograms and measured areas. Matches and unknowns remain provisional.';
  publish.verified=session.frozenViews.length>0;publish.pendingChanges=session.dirty?1:0;publish.detail='A saved working view retains these numbers; it does not release a scientific report.';
  (!select.verified?select:running.length||!integrateCompare.verified?integrateCompare:publish).current=true;
  const working={id:'gc-analysis:'+task.taskId+':'+action.actionId,title:'Compare GC samples',completed:false,cancelled:task.status==='cancelled',lanes:[{id:'main',label:'GC Analysis',steps}]};
  assertStepConformance(definition,working);
  return working;
 }
 let collectionSaved:Awaited<ReturnType<typeof readGcSampleCollectionView>>|null=null;
 if(fields['analysis.annotatedStandardRef'])try{const saved=await readAnnotatedStandardRecord(ctx,actor,fields['analysis.annotatedStandardRef']);select.verified=true;evidence(select,saved.ref,'Selected annotated-standard version');select.detail=`${saved.payload.assignments.length} reviewed identities; states, assumptions and unavailable components retain this version.`}catch(error){unavailable(select,error)}
 if(fields['analysis.collectionRef'])try{
  const saved=await readGcSampleCollectionView(ctx,actor,fields['analysis.collectionRef']);
  collectionSaved=saved;
  if(contentHash(saved.payload.annotatedStandardRef)!==contentHash(fields['analysis.annotatedStandardRef']))throw new Error('The selected collection uses a different standard version.');
  select.verified=select.verified&&saved.payload.samples.length>0;evidence(select,saved.ref,'Saved collection membership');
  select.detail=`${select.detail??''} ${saved.payload.samples.length} saved sample(s). Membership drafts and later attempts do not replace selected evidence.`.trim();
  select.pendingChanges=contentHash(fields['analysis.collectionDraft'])!==contentHash(saved.payload.samples.map(m=>({measurementId:m.measurementRef.id,...(m.integrationRef?{analysisRunId:m.integrationRef.id}:{}),label:m.label})))?1:0;
  const readyCount=saved.payload.samples.filter(m=>m.state==='ready'&&m.available).length;
  const allReady=readyCount===saved.payload.samples.length&&saved.payload.samples.length>0;
  integrateCompare.execution=allReady?'succeeded':'idle';
  const preparing=saved.payload.samples.find(m=>m.id===fields['analysis.collectionSampleId']),latest=preparing?.attempts.at(-1),status=latest?.status;
  if(['queued','running','succeeded','failed','uncertain','interrupted'].includes(String(status)))integrateCompare.execution=status as FactStep['execution'];
  if(preparing&&fields['sampleGc.parameters']){const selected=preparing.integrationRef?await readGcRecord(ctx,actor,preparing.integrationRef.id,'analysis-run'):null;integrateCompare.pendingChanges=contentHash(fields['sampleGc.parameters'])===contentHash(object(selected?.payload).parameters)?0:1;}
  integrateCompare.detail=`${readyCount} of ${saved.payload.samples.length} sample(s) have selected successful integrations.`;
  for(const member of saved.payload.samples)if(member.integrationRef)evidence(integrateCompare,member.integrationRef,member.label+' selected integration');
  const failed=saved.payload.samples.some(m=>m.attempts.some(a=>a.status==='failed'));if(failed)integrateCompare.attention='Failed attempts do not replace previously selected successful integrations.';
  const blocked=saved.payload.samples.find(m=>!m.available);if(blocked)unavailable(integrateCompare,new Error(blocked.diagnostic));
 }catch(error){unavailable(select,error);unavailable(integrateCompare,error)}
 if(fields['analysis.matrixRef'])try{
  const saved=await readGcComparison(ctx,actor,fields['analysis.matrixRef']);
  if(collectionSaved&&contentHash(saved.payload.collectionRef)!==contentHash(collectionSaved.ref))throw new Error('The saved comparison uses a different collection version.');
  integrateCompare.verified=true;evidence(integrateCompare,saved.ref,'Accepted matches and matrix');
  const draft=object(fields['analysis.matrixDraft']);integrateCompare.pendingChanges=['title','notes','selectedPeaks','matches'].some(key=>draft[key]!==undefined&&contentHash(draft[key])!==contentHash(saved.payload[key]))?1:0;
  integrateCompare.detail='Saved RT correspondences remain provisional. Ambiguity, missing peaks and correction reasons remain explicit.';
 }catch(error){unavailable(integrateCompare,error)}
 const receipts=[...(Array.isArray(action.workingValues.receipts)?action.workingValues.receipts:[]),action.workingValues.lastAccepted].map(object),accepted=receipts.filter(r=>r.operation==='finish-gc-comparison').at(-1);
 let ref=object(action.resolvedResult).reportRef??object(accepted?.result).reportRef;
 if(action.review){const receipt=object((await readGcRecord(ctx,actor,action.review.draftId,'form-draft')).payload);if(receipt.status==='accepted'&&object(object(receipt.input).intent).operation==='finish-gc-comparison')ref=object(object(receipt.compiled).result).reportRef;}
 if(ref)try{const saved=await readGcReport(ctx,actor,ref);if(saved.payload.runRef.id!==input.runId)throw new Error('The report belongs to a different run.');publish.verified=true;evidence(publish,saved.ref,'Accepted report version');publish.detail=saved.payload.summary}catch(error){unavailable(publish,error)}
 else publish.detail='Save or discard comparison edits, then review a complete or explicitly partial report. Downloads read accepted versions only.';
 const completed=task.status!=='cancelled'&&(action.status==='consumed'||task.status==='completed')&&publish.verified;
 const current=steps.find(s=>!s.verified)??publish;current.current=!completed;
 const facts={id:'gc-analysis:'+task.taskId+':'+action.actionId,title:'GC sample analysis',completed,cancelled:task.status==='cancelled',lanes:[{id:'main',label:'GC Analysis',steps}]};
 assertStepConformance(definition,facts);
 return facts;
}
