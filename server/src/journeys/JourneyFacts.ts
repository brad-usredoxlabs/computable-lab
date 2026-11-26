import {contentHash} from '../revisions/RecordRevisionService.js';
import type {AppContext} from '../server.js';
import {object,token} from '../revisions/RecordRevisionService.js';
import {AgentTaskRuntime,AgentRuntimeError} from '../agent-runtime/AgentTaskRuntime.js';
import {verifyInteractionReferences} from '../agent-runtime/InteractionAdapters.js';
import {GenomicsContinuationService} from '../agent-runtime/GenomicsContinuationService.js';
import {gcReviewContext,gcMeasuredResult,gcHistoricalResult,readGcRunReview,readGcRecord} from '../analysis/GcWorkflow.js';
import {readGcReview} from '../analysis/GcReview.js';
import type {Execution,FactSet,FactStep,JourneyContext} from './types.js';
import {taskFacts} from './TaskJourneyFacts.js';
import {gcAnalysisFacts} from './GcAnalysisJourneyFacts.js';
export const fact=(id:string,component:string):FactStep=>({id,component,verified:false,current:false,waiting:false,cancelled:false,execution:'idle',freshness:'current',pendingChanges:null,sources:[],canOpen:false});
const phase=(value:unknown):Execution=>['queued','running','succeeded','failed','uncertain','interrupted'].includes(String(value))?value as Execution:'idle';
export async function genomicFacts(ctx:AppContext,root:string,actor:string,input:JourneyContext):Promise<FactSet>{
 const state=await new AgentTaskRuntime(ctx,root,actor).get(input.conversationId!),task=state.tasks.find(t=>t.taskId===input.taskId);if(!task)throw new AgentRuntimeError('Journey task is unavailable.',404);
 const graph=await new GenomicsContinuationService(ctx,root,actor).inspect(input.conversationId!,task.taskId),order=['sequence-library','dna-alignment','oligo-comparison','sequence-regions','primer-design','sequence-specificity'],actions=task.actions.filter(a=>order.includes(a.adapterId??''));
 if(!actions.length)throw new AgentRuntimeError('This task has no genomic decisions.',422);
 const make=async(a:typeof task.actions[number],child=false)=>{
  const f=fact((child?'action:':'genomics:')+a.actionId,a.adapterId!),done=['consumed','result-ready'].includes(a.status)&&Boolean(a.boundResult);
  if(done){await verifyInteractionReferences(ctx,actor,a.boundResult!);f.verified=true;f.sources=Object.entries(a.boundResult!.references).map(([label,r])=>({label,recordId:r.recordId,revision:r.revision}));}
  f.current=task.currentActionId===a.actionId;f.waiting=a.status==='suspended';f.cancelled=a.status==='cancelled';f.execution=phase(object(a.workingValues.execution).phase);
  const stale=graph.steps.some(s=>s.reviews.some(r=>r.actionId===a.actionId&&r.resolution==='needs-review'));f.freshness=stale?'needs-review':'current';
  if(stale)f.attention='An earlier scientific input was revised. This result retains its original inputs; review or update it explicitly.';
  const url=object(a.continuation?.nativeSelection).url;
  if(done&&typeof url==='string'){const parsed=new URL(url,'http://journey.invalid');if(parsed.origin!=='http://journey.invalid')throw new AgentRuntimeError('Native journey link must be local.');parsed.searchParams.set('agentConversation',state.conversationId);parsed.searchParams.set('agentTask',task.taskId);parsed.searchParams.set('agentInspect',a.actionId);parsed.searchParams.set('journeyMap',task.taskId);parsed.searchParams.set('journeyStep',f.id);f.href=parsed.pathname+parsed.search;}
  f.canOpen=!!f.href||f.current;f.detail=a.input.revisesActionId?'Revision. Previous accepted evidence and manual work remain available.':f.verified?'Saved native evidence at its original input revisions.':f.waiting?'The later form is retained during an earlier revision.':'Unfinished decisions remain with the native owner.';return f;
 };
 const objective={...fact('objective','objective'),verified:true},steps=[objective,...await Promise.all(actions.map(a=>make(a)))],furthest=Math.max(...actions.map(a=>order.indexOf(a.adapterId!)));
 for(const component of order.slice(furthest+1))steps.push(fact('expected:'+component,component));
 const lanes:FactSet['lanes']=[{id:'main',label:'Genomics journey',steps}];
 for(const parent of actions){const children=task.actions.filter(a=>a.parent?.actionId===parent.actionId);if(children.length)lanes.push({id:'children:'+parent.actionId,label:'Add missing oligos',parentStepId:'genomics:'+parent.actionId,steps:await Promise.all(children.map(a=>make(a,true)))});}
 return {id:task.taskId,title:task.prompt??'Genomics journey',completed:task.status==='completed'&&furthest===order.length-1,cancelled:task.status==='cancelled',lanes};
}
export async function gcFacts(ctx:AppContext,_root:string,actor:string,input:JourneyContext):Promise<FactSet>{
 if(!input.measurementId&&!input.entryId){const run=await readGcRunReview(ctx,actor,input.runId!);const steps=['attach','integrate','identify','compare'].map(c=>fact(c,c));steps[0]!.current=true;return {id:'gc:'+run.run.recordId,title:'GC standard review',completed:false,cancelled:false,lanes:[{id:'main',label:'GC workflow',steps}]};}
 const context=await gcReviewContext(ctx,actor,input),review=await readGcReview(ctx,actor,input),steps=['attach','integrate','identify','compare'].map(c=>fact(c,c)),[attach,integrate,identify,compare]=steps as [FactStep,FactStep,FactStep,FactStep];
 attach.verified=true;attach.canOpen=true;attach.sources=[{recordId:context.target.recordId,revision:token(context.target)??contentHash(context.target.payload),label:'Attached acquisition'}];
 const latest=review.runs.at(-1),chosen=input.selectedRunId?review.runs.find(r=>r.recordId===input.selectedRunId):[...review.runs].reverse().find(r=>r.status==='succeeded');
 if(input.selectedRunId&&!chosen)throw new AgentRuntimeError('Selected integration does not belong to this acquisition.',422);
 integrate.execution=phase(latest?.status);integrate.canOpen=true;
 if(latest){const attempt=await readGcRecord(ctx,actor,latest.recordId);integrate.sources.push({recordId:attempt.recordId,label:'Latest integration attempt',revision:token(attempt)??contentHash(attempt.payload)});}
 if(chosen?.status==='succeeded'){
  try{
   let measured;try{measured=await gcMeasuredResult(ctx,actor,{...input,analysisRunId:chosen.recordId})}catch{measured=await gcHistoricalResult(ctx,actor,{...input,analysisRunId:chosen.recordId});integrate.freshness=identify.freshness=compare.freshness='needs-review';integrate.attention='Saved evidence retains its original input revisions. Current source settings or bytes need review before a new save or run.'}
   const artifact=measured.artifacts[measured.recipe.outputs.peaks]!,assignments=(object(context.method.payload).analysis as any)?.compound_assignments??[],matching=assignments.filter((a:any)=>a.provenance?.source_run_ref?.id===chosen.recordId&&a.provenance?.source_peak_artifact_ref?.id===artifact.recordId);
   integrate.verified=true;integrate.sources.push({recordId:chosen.recordId,label:'Selected successful integration',revision:token(measured.analysisRun)??contentHash(measured.analysisRun.payload)});integrate.detail=`Selected integration: ${chosen.recordId} · ${measured.rows.length} measured peaks. Latest attempt: ${latest?.status??'none'}.`;
   identify.verified=matching.length>0;identify.canOpen=true;identify.sources=[{recordId:artifact.recordId,label:'Measured peaks',revision:token(artifact)??contentHash(artifact.payload)},{recordId:context.method.recordId,label:'Recorded identities',revision:token(context.method)??contentHash(context.method.payload)}];identify.detail=`${matching.length} saved identities tied to this integration and peak artifact. Unmatched peaks remain unresolved.`;
   // A provisional preview can be opened, but viewing it does not certify a saved analysis.
   compare.canOpen=identify.verified;compare.detail='Optional single-sample preview. Compare multiple samples opens GC Analysis using the saved annotated-standard version; this preview establishes no analysis completion or calibrated quantities.';
  }catch(error){integrate.freshness='unresolved';integrate.attention='The saved evidence could not be verified. Inspect its original inputs before continuing.';integrate.detail=(error as Error).message;}
 }
 if(latest?.status==='failed')integrate.attention='The latest attempt failed. Earlier saved evidence remains available; adjust the settings and run explicitly.';
 const current=!integrate.verified?integrate:!identify.verified?identify:compare;current.current=true;
 return {id:'gc:'+context.target.recordId,title:'GC standard review',completed:false,cancelled:false,lanes:[{id:'main',label:'GC workflow',steps}]};
}

export const factReaders:Record<string,(ctx:AppContext,root:string,actor:string,input:JourneyContext)=>Promise<FactSet>>={'gc-review':gcFacts,'gc-analysis':gcAnalysisFacts,genomics:genomicFacts,controller:taskFacts};
