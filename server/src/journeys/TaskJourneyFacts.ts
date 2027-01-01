import type {JourneyReadContext} from './readOnlyContext.js';
import {AgentTaskRuntime,AgentRuntimeError} from '../agent-runtime/AgentTaskRuntime.js';
import {loadInteractionAdapters,bindInteractionResult} from '../agent-runtime/InteractionAdapters.js';
import {actionInComposition} from '../agent-runtime/compositionTypes.js';
import {object,token,contentHash} from '../revisions/RecordRevisionService.js';
import {loadDefaultSurfacesRegistry} from '../surfaces/surfaces.js';
import {fact} from './JourneyFacts.js';
import type {RuntimeAction} from '../agent-runtime/types.js';
import type {FactSet,JourneyContext} from './types.js';
import type {Definition} from './PresentationRegistry.js';

/** Read native bindings again. Never reconcile, save, capture revisions or
 * execute. The controller skeleton is composition-driven (task state), not a
 * fixed declaration order, so the definition is only the declared vocabulary
 * that projectJourney enforces on emitted components. */
export async function taskFacts(ctx:JourneyReadContext,_definition:Definition,root:string,actor:string,input:JourneyContext):Promise<FactSet>{
 const state=await new AgentTaskRuntime(ctx,root,actor).get(input.conversationId!);
 const task=state.tasks.find(item=>item.taskId===input.taskId);
 if(!task)throw new AgentRuntimeError('Journey task is unavailable.',404);
 const registry=await loadInteractionAdapters(ctx),surfaces=loadDefaultSurfacesRegistry(ctx.schemaDir);
 const records=new Map<string,Awaited<ReturnType<JourneyReadContext['store']['get']>>>();
 async function read(id:string){
  if(!records.has(id)){
   const record=await ctx.store.get(id);
   if(record&&!await ctx.authorizationService.canAccess(actor,'read',record))throw new AgentRuntimeError('Journey evidence access denied.',403);
   records.set(id,record);
  }
  return records.get(id);
 }
 async function evidence(action:RuntimeAction){
  const spec=registry.adapters[action.adapterId!],result=action.result;
  if(!spec||!action.boundResult||!result||!['selection','accepted-draft'].includes(result.kind))return false;
  let accepted:Record<string,unknown>|undefined;
  if(result.kind==='accepted-draft'){
   const draft=object((await read(result.review.draftId))?.payload),compiled=object(draft.compiled);
   if(draft.kind!=='form-draft'||draft.actor!==actor||draft.status!=='accepted'||draft.revision!==result.review.revision||compiled.reviewHash!==result.review.reviewHash||object(draft.input).adapter!==spec.nativeReviewAdapter||contentHash(action.review)!==contentHash(result.review))return false;
   accepted=object(compiled.result);
  }
  try{
   const observed=await bindInteractionResult(ctx,actor,action.adapterId!,result,accepted);
   return Boolean(observed&&Object.keys(observed.references).length&&contentHash(observed)===contentHash(action.boundResult));
  }catch(error){
   if(error instanceof AgentRuntimeError&&[409,422].includes(error.status))return false;
   throw error;
  }
 }
 async function make(action:RuntimeAction){
  const step=fact('action:'+action.actionId,action.adapterId??'unregistered');
  step.current=task!.currentActionId===action.actionId;step.waiting=action.status==='suspended';step.cancelled=action.status==='cancelled';
  step.detail=step.waiting&&action.intakeDeferred?'Product review deferred. The journey will return to this draft before completion.':action.status==='saving'?'The accepted review is saving. Inspect the existing operation before retrying.':step.waiting?'The parent form and unfinished values are retained while its dependency is resolved.':action.review?'A native review is ready. Opening this board does not accept it.':'Unfinished values remain with the native tool.';
  if(['consumed','result-ready'].includes(action.status)){
   if(action.boundResult){
    step.verified=await evidence(action);
    step.sources=Object.entries(action.boundResult.references).map(([label,ref])=>({label,recordId:ref.recordId,revision:ref.revision}));
   }
   if(step.verified)step.detail=action.boundResult!.stage==='selected'?'Existing native identity verified at its observed revision. The original Save or Apply remains separate.':'Saved native records verified at their observed revisions. Completion covers only the outputs listed here.';
   else{step.freshness='unresolved';step.attention='The saved native result cannot be verified at its recorded revisions. Inspect its sources and review with the native tool; no replacement was saved.';}
  }
  for(const binding of Object.values(action.boundInputs??{})){
   for(const ref of Object.values(binding.references)){
    const record=await read(ref.recordId);
    if(!record||token(record)!==ref.revision||object(record.payload).kind!==ref.recordKind){step.freshness='needs-review';step.attention='A consumed input changed. Accepted outputs retain their recorded references; review the affected native decision explicitly.';}
   }
  }
  const operation=object(action.workingValues.nativeOperation);
  if(operation.phase==='failed'){step.freshness='unresolved';step.attention=String(operation.error??'The native operation failed. Inspect it before retrying.');}
  if(action.workingValues.saveError){step.freshness='unresolved';step.attention=String(action.workingValues.saveError);}
  const subject=String(action.input.query??action.input.name??'').trim();
  if(subject)step.detail=subject+'. '+step.detail;
  // Reopen only the current pending owner; saved records are inspected by reference.
  if(step.current&&['pending','saving'].includes(action.status)){
   const surface=surfaces.get(action.surfaceId);
   if(surface){
    const path=surface.path.replace(/:([A-Za-z0-9_]+)/g,(_match,key:string)=>{
     const value=action.input[key];if(typeof value!=='string'||!value)throw new AgentRuntimeError('Native journey route parameter is unavailable.',503);return encodeURIComponent(value);
    });
    if(!path.startsWith('/')||path.startsWith('//'))throw new AgentRuntimeError('Native journey route must be local.',503);
    const url=new URL(path,'http://journey.invalid');url.searchParams.set('agentConversation',state.conversationId);url.searchParams.set('agentTask',task!.taskId);url.searchParams.set('agentAction',action.actionId);
    url.searchParams.set('prefillName',String(action.input.query??task!.context.query??''));
    step.href=url.pathname+url.search;step.canOpen=true;
   }
  }
  return step;
 }
 const roots=task.actions.filter(action=>!action.parent),main:FactSet['lanes'][number]['steps']=[],represented=new Set<string>();
 for(const planned of task.composition?.steps??[]){
  // A single planned stop can open successive native forms (definition, then product).
  const phases=roots.filter(item=>item.compositionStep===planned.id&&actionInComposition(item,task.composition!));
  if(phases.length){
   for(const action of phases){main.push(await make(action));represented.add(action.actionId);}
  }
  else{
   const step=fact('step:'+planned.id,planned.component);
   step.detail=planned.query;
   step.current=task.composition!.currentStep===planned.id;
   step.cancelled=['cancelled','rejected'].includes(task.composition!.status);
   if(planned.status==='completed'){step.freshness='unresolved';step.attention='A completed plan entry has no native action evidence. Inspect the original decision before continuing.';}
   main.push(step);
  }
 }
 for(const action of roots.filter(item=>!represented.has(item.actionId)))main.push(await make(action));
 const lanes:FactSet['lanes']=[{id:'main',label:'Original request',steps:main}];
 for(const parent of task.actions){const children=task.actions.filter(action=>action.parent?.actionId===parent.actionId);if(children.length)lanes.push({id:'children:'+parent.actionId,label:'Resolve dependency',parentStepId:'action:'+parent.actionId,steps:await Promise.all(children.map(make))});}
 // Acquisition belongs to the workbench action. Only a native checkpoint
 // for this task, run and actor can attest to the selected document.
 for (const lane of lanes) {
  const expanded: typeof lane.steps = []
  for (const review of lane.steps) {
   const action = task.actions.find(a => review.id === 'action:' + a.actionId)
   if (action?.adapterId === 'protocol-workbench') {
    const intake = fact('source:' + action.actionId, 'add-source')
    const native = object(action.workingValues.nativeState)
    const checkpoint = typeof native.recordId === 'string' ? await read(native.recordId) : undefined
    const payload = object(checkpoint?.payload)
    if (payload.kind === 'protocol-source-workbench' && payload.ownerUserId === actor &&
        payload.runId === action.input.runId && payload.status === 'ready' &&
        typeof native.sourceId === 'string' && native.sourceId === payload.sourceId) {
     const source = await read(native.sourceId)
     const revision = source && token(source)
     if (revision && object(source?.payload).kind === 'vendor-pdf') {
      intake.verified = true
      intake.sources = [{label:'Stored document', recordId:native.sourceId, revision}]
     }
    }
    intake.cancelled = review.cancelled
    intake.waiting = review.waiting
    if (review.current && !intake.verified) {
     intake.current = true
     review.current = false
     intake.canOpen = review.canOpen
     if (review.href) intake.href = review.href
    }
    expanded.push(intake)
   }
   expanded.push(review)
  }
  lane.steps = expanded
 }
 const steps=lanes.flatMap(lane=>lane.steps);
 return {id:task.taskId,title:task.prompt,completed:task.status==='completed'&&steps.length>0&&steps.every(step=>step.verified||step.cancelled),cancelled:task.status==='cancelled',lanes};
}
