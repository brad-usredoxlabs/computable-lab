import {nativeCreationPolicy} from './nativeCreationPolicy.js';
import {randomUUID} from 'node:crypto';
import type {AppContext} from '../server.js';
import type {RuntimeAction,BoundResult} from './types.js';
import type {RuntimeTask} from './types.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {PendingIntentStore} from '../ai-threads/PendingIntentStore.js';
import type {MaterialTaskCompile} from './MaterialTaskService.js';
import {NativeCreationTaskService} from './NativeCreationTaskService.js';
import {object,token,contentHash} from '../revisions/RecordRevisionService.js';
import {AgentRuntimeError} from './AgentTaskRuntime.js';
import {projectAgentTask} from './TaskProjection.js';
import type {EditorContext,JourneyCheckpointRef} from '../ai/types.js';

export class LocalCreationTaskService extends NativeCreationTaskService {
 static override readonly compositionInputSchema='https://computable-lab.com/schema/computable-lab/workflow/native-local-creation-start.schema.yaml';
 constructor(ctx:AppContext,root:string,actor:string,compiler?:MaterialTaskCompile,adapterId='local-record-creation'){super(ctx,root,actor,compiler,adapterId)}
 async prepareInsert(kind:string,payload:Record<string,unknown>,attested:boolean,source:string,key:string){
  const input=this.initialInput('',contentHash([this.actor,key]).slice(0,32).toUpperCase());
  if(!input.allowedKinds.includes(kind))throw new AgentRuntimeError('Unavailable creation kind.',422);
  const {FormDraftService}=await import('../drafts/FormDraftService.js');
  return new FormDraftService(this.ctx,this.actor).compile({
    adapter:'local-record-creation', userRequest:source,
    intent:{operation:'create-local-record',owner:this.adapterId,kind,recordId:input.ids[kind],payload,
      requestId:'cll-insert/'+contentHash(source),...(attested?{attested:true}:{})}
  },key);
 }
 protected initialInput(query:string,suffix=randomUUID().replaceAll('-','').toUpperCase()){const kinds=object(nativeCreationPolicy(this.ctx,this.adapterId).kinds);return {query,nodeType:Object.keys(kinds)[0],editablePaths:Object.fromEntries(Object.entries(kinds).map(([kind,definition])=>[kind,object(definition).creationEditablePaths??[]])),ids:Object.fromEntries(Object.entries(kinds).map(([kind,definition])=>[kind,String(object(definition).prefix)+suffix])),allowedKinds:Object.keys(kinds),physicalKinds:Object.entries(kinds).filter(([,definition])=>object(definition).physical===true).map(([kind])=>kind)}}
 async startPorts(ports:Record<string,unknown>){if(!this.ctx.validator.validate(ports,LocalCreationTaskService.compositionInputSchema).valid)throw new AgentRuntimeError('Invalid native local creation ports.',422);return this.start(ports.origin)}
 async start(raw:unknown){
  if(object(raw).checkpoint)return super.start(raw);
  if(!this.ctx.validator.validate(raw,'https://computable-lab.com/schema/computable-lab/workflow/local-creation-start.schema.yaml').valid)throw new AgentRuntimeError('Invalid conversation-owned record creation.',400);
  const input=raw as {conversationId:string;taskId:string;expectedRevision:number;creationIndex:number};
  return this.locked(input.conversationId,async()=>{
   let state=await this.runtime.get(input.conversationId);const task=this.task(state,input.taskId),policy=nativeCreationPolicy(this.ctx,this.adapterId);
   const turn=[...(task.chatTurn?[task.chatTurn]:[]),...(task.turns??[])].filter(t=>t.mode!=='dialogue'&&t.delivery).at(-1),result=turn?.delivery?.result,creations=result?.recordCreations??[],creation=creations[input.creationIndex];
   const {interactionAdapter}=await import('./InteractionAdapters.js'),spec=await interactionAdapter(this.ctx,this.adapterId);
   if(!turn||!result||creations.length!==1||!creation||spec.discovery?.directCreationKinds?.includes(creation.kind)!==true||result.alsoPlace||result.events?.length||result.labwareAdditions?.length)throw new AgentRuntimeError('This native component owns a single explicit record-creation objective. Placement retains its separate native review.',422);
   if(task.currentActionId){const current=this.action(task);if(current.adapterId!==this.adapterId||object(current.input.ownedTurn).messageId!==turn.messageId)throw new AgentRuntimeError('Finish the current native interaction first.');return projectAgentTask(this.ctx,state)}
   if(state.revision!==input.expectedRevision)throw new AgentRuntimeError('The original record-creation proposal changed. Review it again.');
   const ref={checkpointId:'cp-native-record:'+turn.messageId,endpoint:state.binding.endpoint,threadId:state.binding.threadId,...(state.binding.scope?{scope:state.binding.scope}:{})},requestId='native-record-'+contentHash({messageId:turn.messageId,index:input.creationIndex}).slice(0,32);
   for(const source of turn.sources)if(token(await this.read(source.recordId))!==source.revision)throw new AgentRuntimeError('The original working sources changed.');
   const checkpointStore=new PendingIntentStore({rootDir:this.root,userId:this.actor,...state.binding});
   if(!await checkpointStore.load(ref.checkpointId)){const saved=await checkpointStore.save({checkpoint_id:ref.checkpointId,journey_ref:String(policy.directJourney),revision:'1',thread_ref:state.binding.threadId,request_anchor:{message_id:turn.messageId,verbatim_text:turn.prompt??task.prompt},pending_intent:{intent_id:requestId,intent_revision:'1'},unresolved_slots:[{name:'record',semantic_type:String(policy.directReturnType)}],origin:{surface:String(task.context.surface),route:String(task.context.originRoute),active_tab:String(task.context.surface),record_revisions:turn.sources.map(s=>({record_id:s.recordId,revision:s.revision}))},restoration_state:{context:task.context.editorContext,request_ids:[requestId],recordCreation:creation},expected_return_type:String(policy.directReturnType) as 'MaterialReference'|'CommittedRecordReference',status:'pending',concurrency_version:1});if(!saved.ok)throw new AgentRuntimeError(saved.diagnostics.map(d=>d.message).join('; '))}
   state=await this.command(input.conversationId,{type:'request-action',taskId:task.taskId,actionId:'creation-'+randomUUID(),capabilityId:spec.capability,surfaceId:spec.surface,input:{...this.initialInput(creation.name),nodeType:creation.kind,checkpoint:ref,requestId,doorId:String(spec.discovery?.composition?.doorId),ownedTurn:{messageId:turn.messageId,creationIndex:input.creationIndex}}});return projectAgentTask(this.ctx,state);
  });
 }
 protected async finishOriginal(id:string,task:RuntimeTask,action:RuntimeAction){
  if(!action.input.ownedTurn)return undefined;
  const parked=await this.origin(action),refs=action.boundResult!.references,source=refs.identity??refs.material;
  if(!source)throw new AgentRuntimeError('The native authoring result is incomplete.');
  const record=await this.read(source.recordId),label=String(object(record.payload).name??record.recordId),deliveryId='delivery-'+action.actionId;
  if(!action.continuation)await this.runtime.recordContinuation(id,task.taskId,action.actionId,{deliveryId,prompt:parked.request_anchor.verbatim_text,result:{success:true,events:[],notes:['Created '+label+'. The saved record completes this authoring instruction.']},nativeSavedRecords:refs});
  const state=await this.runtime.get(id);await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:deliveryId,message:{role:'assistant',content:'Created '+label+' · '+source.recordKind+' · '+source.recordId,metadata:{agentTaskDelivery:deliveryId,nativeSavedRecords:refs}}},state.binding.scope,state.binding.threadId);
  return projectAgentTask(this.ctx,await this.runtime.finishNativeTask(id,task.taskId,action.actionId));
 }
 static async bindDependency(ctx:AppContext,actor:string,parent:RuntimeAction,bindingId:string,result:BoundResult){
  if(bindingId!=='concept'||!result.references.material)throw new AgentRuntimeError('The local creation concept binding is not declared.',422);
  const source=result.references.material,record=await ctx.store.get(source.recordId);if(!record||token(record)!==source.revision||!await ctx.authorizationService.canAccess(actor,'read',record))throw new AgentRuntimeError('The selected source concept changed.');
  const fields=object(parent.workingValues.fields),key=parent.actionId+'.record.fields';return {...parent.workingValues,fields:{...fields,[key]:{...object(fields[key]),material_ref:{kind:'record',type:'material',id:source.recordId,label:object(record.payload).name}}}};
 }
 async dependency(id:string,raw:unknown){if(object(raw).bindingId!=='concept')throw new AgentRuntimeError('The local creation concept binding is not declared.',422);return super.dependency(id,raw)}
 protected async nativeIntent(action:RuntimeAction,intent:Record<string,unknown>){
  const kind=String(action.workingValues.kindChoice??action.input.nodeType),policy=nativeCreationPolicy(this.ctx,this.adapterId);
  if(!Object.hasOwn(object(policy.kinds),kind))throw new AgentRuntimeError('Choose a declared local record type.',422);
  return {operation:'create-local-record',owner:this.adapterId,kind,recordId:object(action.input.ids)[kind],payload:object(intent.payload),...(intent.attested===true?{attested:true}:{})};
 }
 async save(id:string,raw:unknown){
  if('review' in object(raw))return super.save(id,raw);
  if(!this.ctx.validator.validate(raw,'https://computable-lab.com/schema/computable-lab/workflow/local-creation-intent.schema.yaml#/$defs/save').valid)throw new AgentRuntimeError('Invalid local creation Save.',400);
  const input=raw as {taskId:string;actionId:string;expectedRevision:number;input:{payload:Record<string,unknown>;attested?:boolean}};
  const state=await this.runtime.get(id),prior=state.tasks.find(t=>t.taskId===input.taskId)?.actions.find(a=>a.actionId===input.actionId),hash=contentHash(input.input);
  if(prior?.status==='consumed'||prior?.continuation){if(prior.adapterId!==this.adapterId||prior.workingValues.nativePayloadHash!==hash)throw new AgentRuntimeError('This Save does not match the completed native creation.');return projectAgentTask(this.ctx,state)}
  const task=this.task(state,input.taskId);
  const action=this.action(task,input.actionId);if(action.status==='saving'){if(action.workingValues.nativePayloadHash!==hash)throw new AgentRuntimeError('Finish the original in-progress Save before changing its fields.');return this.advance(id,{taskId:task.taskId})}
  const compiled=await this.compileReview(id,{taskId:task.taskId,actionId:action.actionId,expectedRevision:input.expectedRevision,intent:{payload:input.input.payload,attested:input.input.attested===true}});
  if(!compiled.compiled.canAccept)throw new AgentRuntimeError(compiled.compiled.diagnostics.map(d=>d.message).join('; '),422);
  const review={draftId:compiled.compiled.draftId,revision:compiled.compiled.revision,reviewHash:compiled.compiled.reviewHash};
  const updated=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,review,workingValues:{...this.action(this.task(compiled.view.state)).workingValues,nativePayloadHash:hash}});
  return super.save(id,{taskId:task.taskId,actionId:action.actionId,expectedRevision:updated.revision,review});
 }
 protected async returned(action:RuntimeAction){
  const refs=action.boundResult!.references,source=refs.instance??refs.product??refs.material??refs.identity;if(!source)throw new AgentRuntimeError('The saved local creation has no verified identity.');
  const record=await this.read(source.recordId),parked=await this.origin(action),checkpoint=action.input.checkpoint as unknown as JourneyCheckpointRef;
  const context:EditorContext={...parked.restoration_state.context as EditorContext};
  if(source.recordKind==='material'||source.recordKind==='vendor-product'){const material=refs.material!;context.materialReturn={checkpoint,materialId:material.recordId,materialRevision:material.revision,...(refs.product?{productId:refs.product.recordId,productRevision:refs.product.revision}:{})}}
  else context.recordReturn={checkpoint,recordId:record.recordId,recordKind:source.recordKind,revision:source.revision};
  return {answer:{requestId:String(action.input.requestId),label:String(object(record.payload).name??record.recordId),ref:{kind:'record' as const,id:record.recordId,type:source.recordKind}},context};
 }
}
