import type {AppContext} from '../server.js';
import {AgentTaskRuntime,AgentRuntimeError} from '../agent-runtime/AgentTaskRuntime.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {readAnnotatedStandardRecord} from '../analysis/GcAnnotatedStandard.js';
import {readGcSampleCollectionView} from '../analysis/GcSampleCollection.js';
import {readGcComparison} from '../analysis/GcComparison.js';
import {readGcReport} from '../analysis/GcAnalysisReport.js';
import {readGcRecord} from '../analysis/GcWorkflow.js';
import type {FactSet,FactStep,JourneyContext} from './types.js';

/** Read accepted evidence and retained working decisions. This projection never
 * selects an attempt, accepts a review or runs the integrator. */
export async function gcAnalysisFacts(ctx:AppContext,root:string,actor:string,input:JourneyContext):Promise<FactSet>{
 const state=await new AgentTaskRuntime(ctx,root,actor).get(input.conversationId!),task=state.tasks.find(t=>t.taskId===input.taskId);
 const action=task?.actions.find(a=>a.actionId===(input.actionId??task.currentActionId))??(!input.actionId?task?.actions.filter(a=>a.adapterId==='gc-analysis').at(-1):undefined);
 if(!task||action?.adapterId!=='gc-analysis'||action.input.runId!==input.runId)throw new AgentRuntimeError('The GC Analysis journey does not belong to this task and run.',422);
 const fields=object(action.workingValues.fields),steps=['standard','collection','integrate','matches','comparison','report'].map(id=>({id,component:id,verified:false,current:false,waiting:false,cancelled:task.status==='cancelled',execution:'idle',freshness:'current',pendingChanges:null,sources:[],canOpen:true} as FactStep));
 const [standard,collection,integration,matches,comparison,report]=steps as [FactStep,FactStep,FactStep,FactStep,FactStep,FactStep];
 const evidence=(step:FactStep,ref:unknown,label:string)=>{const pin=object(ref);if(pin.id)step.sources.push({recordId:String(pin.id),revision:String(object(pin.revisionRef).id),label})};
 const unavailable=(step:FactStep,error:unknown)=>{step.freshness='unresolved';step.attention=(error as Error).message};
 if(fields['analysis.annotatedStandardRef'])try{const saved=await readAnnotatedStandardRecord(ctx,actor,fields['analysis.annotatedStandardRef']);standard.verified=true;evidence(standard,saved.ref,'Selected annotated-standard version');standard.detail=`${saved.payload.assignments.length} reviewed identities; states, assumptions and unavailable components retain this version.`}catch(error){unavailable(standard,error)}
 if(fields['analysis.collectionRef'])try{
  const saved=await readGcSampleCollectionView(ctx,actor,fields['analysis.collectionRef']);
  if(contentHash(saved.payload.annotatedStandardRef)!==contentHash(fields['analysis.annotatedStandardRef']))throw new Error('The selected collection uses a different standard version.');
  collection.verified=saved.payload.samples.length>0;evidence(collection,saved.ref,'Saved collection membership');
  collection.detail=`${saved.payload.samples.length} saved sample(s). Membership drafts and later attempts do not replace selected evidence.`;
  collection.pendingChanges=contentHash(fields['analysis.collectionDraft'])!==contentHash(saved.payload.samples.map(m=>({measurementId:m.measurementRef.id,...(m.integrationRef?{analysisRunId:m.integrationRef.id}:{}),label:m.label})))?1:0;
  integration.verified=saved.payload.samples.length>0&&saved.payload.samples.every(m=>m.state==='ready'&&m.available);
  const preparing=saved.payload.samples.find(m=>m.id===fields['analysis.collectionSampleId']),latest=preparing?.attempts.at(-1),status=latest?.status;
  integration.execution=integration.verified?'succeeded':'idle';
  if(['queued','running','succeeded','failed','uncertain','interrupted'].includes(String(status)))integration.execution=status as FactStep['execution'];
  if(preparing&&fields['sampleGc.parameters']){const selected=preparing.integrationRef?await readGcRecord(ctx,actor,preparing.integrationRef.id,'analysis-run'):null;integration.pendingChanges=contentHash(fields['sampleGc.parameters'])===contentHash(object(selected?.payload).parameters)?0:1;}
  integration.detail=`${saved.payload.samples.filter(m=>m.state==='ready'&&m.available).length} sample(s) have selected successful integrations. Review each sample's settings and explicitly run new attempts.`;
  for(const member of saved.payload.samples)if(member.integrationRef)evidence(integration,member.integrationRef,member.label+' selected integration');
  const failed=saved.payload.samples.some(m=>m.attempts.some(a=>a.status==='failed'));if(failed)integration.attention='Failed attempts do not replace previously selected successful integrations.';
  const blocked=saved.payload.samples.find(m=>!m.available);if(blocked)unavailable(integration,new Error(blocked.diagnostic));
 }catch(error){unavailable(collection,error)}
 if(fields['analysis.matrixRef'])try{
  const saved=await readGcComparison(ctx,actor,fields['analysis.matrixRef']);
  if(contentHash(saved.payload.collectionRef)!==contentHash(fields['analysis.collectionRef']))throw new Error('The saved comparison uses a different collection version.');
  for(const step of [matches,comparison]){step.verified=true;evidence(step,saved.ref,'Accepted matches and matrix');}
  const draft=object(fields['analysis.matrixDraft']);matches.pendingChanges=comparison.pendingChanges=['title','notes','selectedPeaks','matches'].some(key=>draft[key]!==undefined&&contentHash(draft[key])!==contentHash(saved.payload[key]))?1:0;
  matches.detail='Saved RT correspondences remain provisional. Ambiguity, missing peaks and correction reasons remain explicit.';
  comparison.detail='Percentages use the selected compound areas in each sample; the standard is an optional reference column.';
 }catch(error){unavailable(comparison,error)}
 const receipts=[...(Array.isArray(action.workingValues.receipts)?action.workingValues.receipts:[]),action.workingValues.lastAccepted].map(object),accepted=receipts.filter(r=>r.operation==='finish-gc-comparison').at(-1);
 let ref=object(action.resolvedResult).reportRef??object(accepted?.result).reportRef;
 if(action.review){const receipt=object((await readGcRecord(ctx,actor,action.review.draftId,'form-draft')).payload);if(receipt.status==='accepted'&&object(object(receipt.input).intent).operation==='finish-gc-comparison')ref=object(object(receipt.compiled).result).reportRef;}
 if(ref)try{const saved=await readGcReport(ctx,actor,ref);if(saved.payload.runRef.id!==input.runId)throw new Error('The report belongs to a different run.');report.verified=true;evidence(report,saved.ref,'Accepted report version');report.detail=saved.payload.summary}catch(error){unavailable(report,error)}
 else report.detail='Save or discard comparison edits, then review a complete or explicitly partial report. Downloads read accepted versions only.';
 const completed=task.status!=='cancelled'&&(action.status==='consumed'||task.status==='completed')&&report.verified;
 const current=steps.find(s=>!s.verified)??report;current.current=!completed;
 return {id:'gc-analysis:'+task.taskId+':'+action.actionId,title:'GC sample analysis',completed,cancelled:task.status==='cancelled',lanes:[{id:'main',label:'GC Analysis',steps}]};
}
