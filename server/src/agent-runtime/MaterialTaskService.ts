import {markProjectReturn} from './JourneyDestination.js';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import type { AppContext } from '../server.js';
import type { AgentClarificationAnswer, AgentResult, EditorContext, JourneyCheckpointRef } from '../ai/types.js';
import type { AiSurface } from '../ai/systemPrompt.js';
import { CreationJourneyCheckpoint } from '../ai-threads/CreationJourneyCheckpoint.js';
import { PendingIntentStore } from '../ai-threads/PendingIntentStore.js';
import { AiThreadStore } from '../ai-threads/AiThreadStore.js';
import { isApplianceEndpoint } from '../ai-threads/types.js';
import { loadJourneyDeclaration } from '../compiler/journey/journeyDeclarationDoors.js';
import { restoreCheckpoint } from '../compiler/journey/checkpointRestoreCheck.js';
import { factRequestId, type HeldShorthandIntent } from '../ai/shorthandChat.js';
import { contentHash, object, token } from '../revisions/RecordRevisionService.js';
import { withFileLock } from '../repo/withFileLock.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import { productIntakePolicy } from '../vendor-products/policy.js';
import { sourceView } from '../vendor-products/ProductSources.js';
import type { StoredProductExtraction } from '../vendor-products/types.js';
import { AgentRuntimeError, AgentTaskRuntime } from './AgentTaskRuntime.js';
import type { AgentTaskState, ReviewReference, RuntimeAction, RuntimeCommand, RuntimeTask } from './types.js';
import { projectAgentTask,readAgentTask } from './TaskProjection.js';
import {interactionAdapter,verifyInteractionReferences,bindInteractionResult,adapterForAction} from './InteractionAdapters.js';

const SCHEMA = 'https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml';
interface AdapterPolicy { journey: string; returnType: string; surface: string; reviewAdapter: string; layers: {concept: string; product: string; productConceptField: string; nameField: string; aliasesField: string} }
export type MaterialTaskCompile = (prompt: string, context: EditorContext, answers: AgentClarificationAnswer[], surface: AiSurface, actor: string) => Promise<AgentResult>;
export const agentTaskRoot = (ctx: Pick<AppContext, 'workspaceRoot'>) => process.env.AI_THREADS_ROOT || resolve(ctx.workspaceRoot, 'var', 'ai-threads');
export class MaterialTaskService {
 static readonly compositionInputSchema='https://computable-lab.com/schema/computable-lab/workflow/native-component-start.schema.yaml';
  readonly runtime: AgentTaskRuntime;
  constructor(private readonly ctx: AppContext, private readonly root: string, private readonly actor: string, private readonly compile?: MaterialTaskCompile) {
    this.runtime = new AgentTaskRuntime(ctx, root, actor);
  }
  private async policy(): Promise<AdapterPolicy> { return parse(await readFile(new URL('../../../config/agent/material-acquisition.yaml', import.meta.url), 'utf8')) as AdapterPolicy; }
  private validate<T>(raw: unknown, definition: string): T {
    const result = this.ctx.validator.validate(raw, `${SCHEMA}#/$defs/${definition}`);
    if (!result.valid) throw new AgentRuntimeError(`Invalid material task: ${JSON.stringify(result.errors)}`, 400);
    return raw as T;
  }
  private async command(id: string, command: RuntimeCommand, commandId: string = randomUUID(), expectedRevision?:number): Promise<AgentTaskState> {
    const state = await this.runtime.get(id);
    return (await this.runtime.command(id, { commandId, expectedRevision: expectedRevision??state.revision, command })).state;
  }
  private async locked<T>(id: string, run: () => Promise<T>): Promise<T> {
    await this.runtime.get(id); // validates actor-scoped identity before constructing a path
    const directory = join(this.root, '_tasks', this.actor); await mkdir(directory, { recursive: true });
    return withFileLock(join(directory, `${id}.flow.lock`), run);
  }
  private task(state: AgentTaskState, id: string): RuntimeTask {
    const task = state.tasks.find(task => task.taskId === id);
    if (!task || task.taskId !== state.activeTaskId) throw new AgentRuntimeError('This interaction no longer belongs to the active task.');
    return task;
  }
  private action(task: RuntimeTask, id: string): RuntimeAction {
    const action = task.actions.find(action => action.actionId === id);
    if (!action || task.currentActionId !== id) throw new AgentRuntimeError('This interaction is no longer pending.');
    return action;
  }
  private checkpoint(ref: JourneyCheckpointRef) {
    return new PendingIntentStore({ rootDir: this.root, userId: this.actor, endpoint: ref.endpoint, threadId: ref.threadId, ...(ref.scope ? { scope: ref.scope } : {}), originCheck: checkpoint => restoreCheckpoint(checkpoint, this.ctx.store) });
  }
  private async read(id: string) {
    const record = await this.ctx.store.get(id);
    if (!record) throw new AgentRuntimeError('A selected material or review is unavailable.');
    if (!await this.ctx.authorizationService.canAccess(this.actor, 'read', record)) throw new AgentRuntimeError('Material task source access denied.', 403);
    return {...record,payload:object(record.payload)};
  }
  private checkRevision(state: AgentTaskState, raw: {expectedRevision?: number}) {
    if (raw.expectedRevision !== undefined && state.revision !== raw.expectedRevision) throw new AgentRuntimeError('Another device changed this task. Reload its current review.');
  }

  async startPorts(ports:Record<string,unknown>){if(!this.ctx.validator.validate(ports,MaterialTaskService.compositionInputSchema).valid)throw new AgentRuntimeError('The native adapter does not own these start inputs.',422);return this.start(ports.origin);}
  async start(raw: unknown) {
    const input = this.validate<{checkpoint: JourneyCheckpointRef; requestId: string; doorId: string}>(raw, 'materialStart');
    if (!isApplianceEndpoint(input.checkpoint.endpoint)) throw new AgentRuntimeError('The original conversation endpoint is unavailable.', 400);
    const parked = await this.checkpoint(input.checkpoint).load(input.checkpoint.checkpointId);
    if (!parked || !Array.isArray(parked.restoration_state.request_ids) || !parked.restoration_state.request_ids.includes(input.requestId))
      throw new AgentRuntimeError('The original instruction has no recoverable bookmark. Resend it in the conversation before opening material acquisition.');
    const origin = await restoreCheckpoint(parked, this.ctx.store);
    if (!origin.restorable) throw new AgentRuntimeError(origin.message);
    const policy = await this.policy(), declaration = loadJourneyDeclaration(policy.journey);
    if(parked.journey_ref!==policy.journey||parked.expected_return_type!==policy.returnType)throw new AgentRuntimeError('This parked request needs a different kind of interaction.',422);
    const door = declaration?.doors.find(door => door.id === input.doorId && door.surface === policy.surface);
    if (!door) throw new AgentRuntimeError('This material interaction is not declared.', 422);
    const state = await this.runtime.attach({ binding: { endpoint: input.checkpoint.endpoint, threadId: input.checkpoint.threadId, ...(input.checkpoint.scope ? { scope: input.checkpoint.scope } : {}) } });
    return this.locked(state.conversationId, async () => {
      let current = await this.runtime.get(state.conversationId);
      const chatTask=current.tasks.find(task=>(task.chatTurn?.messageId===parked.request_anchor.message_id||task.turns?.some(turn=>turn.messageId===parked.request_anchor.message_id)));
      const requestId = chatTask?.requestId ?? `request-${contentHash(input.checkpoint.checkpointId).slice(0,32)}`;
      let task = current.tasks.find(task => task.requestId === requestId);
      if (task && task.taskId !== current.activeTaskId) throw new AgentRuntimeError('This request is finished. Send a new request in the conversation.');
      if (!task) {
        if (current.activeTaskId) current = await this.command(current.conversationId, { type: 'cancel-task', taskId: current.activeTaskId, reason: 'The scientist opened a later request.' });
        const held = parked.restoration_state.held_intent as HeldShorthandIntent;
        const fact = held.clarifications.find(fact => factRequestId(fact) === input.requestId);
        if (!fact) throw new AgentRuntimeError('The material question is no longer part of the parked instruction.');
        current = await this.command(current.conversationId, { type: 'start-task', requestId, prompt: parked.request_anchor.verbatim_text,
          context: { checkpoint: input.checkpoint, originRoute: parked.origin.route, surface: parked.origin.surface, query: fact.label }, intent: structuredClone(held) as unknown as Record<string, unknown> });
        task = this.task(current, current.activeTaskId!);
      }
      if (task.currentActionId) {
        if(task.actions.find(action=>action.actionId===task!.currentActionId)?.input.requestId!==input.requestId)throw new AgentRuntimeError('Finish or defer the current material question before opening another.');
        return this.view(current);
      }
      const currentFact=(parked.restoration_state.held_intent as HeldShorthandIntent).clarifications.find(fact=>factRequestId(fact)===input.requestId);
      const actionId = `material-${contentHash({requestId: input.requestId, door: input.doorId, step: task.actions.length}).slice(0,32)}`;
      current = await this.command(current.conversationId, { type: 'request-action', taskId: task.taskId, actionId, capabilityId: door.capabilityRef!, surfaceId: door.surface,
        input: { checkpoint:input.checkpoint, requestId: input.requestId, doorId: input.doorId, query: currentFact?.label??task.context.query }, });
      return this.view(current);
    });
  }
  async get(id: string) {
    return readAgentTask(this.ctx,this.root,this.actor,id);
  }
  private async view(state: AgentTaskState) {
    return projectAgentTask(this.ctx,state);
  }
  async update(id: string, raw: unknown) {
    const input = this.validate<{taskId: string; actionId: string; workingValues: Record<string,unknown>; review?: ReviewReference; expectedRevision?: number;expectedActionRevision?:number}>(raw, 'materialUpdate');
    return this.locked(id, async () => {
      const state = await this.runtime.get(id),task = this.task(state,input.taskId),action=this.action(task,input.actionId);
      if(input.expectedActionRevision!==undefined){if(input.expectedActionRevision!==(action.revision??0))throw new AgentRuntimeError('Another device changed this interaction. Reload its current review.')}else this.checkRevision(state,input);
      const updated = await this.command(id, { type: 'update-action', taskId: input.taskId, actionId: input.actionId, workingValues: {...input.workingValues,...(input.review?{saveError:null}:{})}, ...(input.review ? {review:input.review} : {}) },randomUUID(),state.revision);
      return this.view(updated);
    });
  }
  async linkReview(id: string, taskId: string, actionId: string, review: ReviewReference, values: Record<string,unknown>) {
    return this.locked(id, async () => {
      const state = await this.runtime.get(id), task = this.task(state,taskId);
      const held=task.actions.find(a=>a.actionId===actionId);
      if(held?.status==='suspended'&&held.intakeDeferred){
        return this.runtime.linkParkedReview(id,taskId,actionId,{draftId:review.draftId,revision:review.revision,reviewHash:review.reviewHash},values);
      }
      const action=this.action(task,actionId);
      if (action.status !== 'pending') throw new AgentRuntimeError('This intake is already being saved.');
      // A download that finishes after the scientist switched to pasted
      // specifications must not replace that newer source choice.
      if(action.workingValues.pastedSource&&!Object.hasOwn(values,'pastedSource'))return state;
      const expected=object(action.workingValues.vendorCandidate).url,received=object(values.vendorCandidate).url;
      if(received&&(expected||action.workingValues.vendorCandidate===null)&&expected!==received)throw new AgentRuntimeError('A newer vendor selection replaced this extraction.');
      const reference={draftId:review.draftId,revision:review.revision,reviewHash:review.reviewHash};
      return this.command(id, { type:'update-action',taskId,actionId,review:reference,workingValues:{...action.workingValues,...values,nativeReview:reference} });
    });
  }
  async acquire<T>(id:string,taskId:string,actionId:string,reuse:boolean,work:()=>Promise<T>):Promise<T|Awaited<ReturnType<MaterialTaskService['review']>>>{
    await this.runtime.get(id);
    return withFileLock(join(this.root,'_tasks',this.actor,`${id}.${contentHash(actionId)}.extract.lock`),async()=>{
      const state=await this.runtime.get(id),task=this.task(state,taskId);
      const held=task.actions.find(a=>a.actionId===actionId);
      if(held?.intakeDeferred&&held.status==='suspended')return work();
      const action=this.action(task,actionId);
      if(reuse&&(action.review||action.workingValues.nativeReview)){const restored=await this.review(id);if(restored)return restored}
      if(action.status!=='pending')throw new AgentRuntimeError('This intake is already being saved.');
      return work();
    });
  }
  async select(id: string, raw: unknown) {
    const input = this.validate<{taskId:string;actionId:string;recordId:string;expectedRevision?:number}>(raw,'materialSelection');
    return this.locked(id,async()=>{
      const state=await this.runtime.get(id);const task=this.task(state,input.taskId);
      const prior=task.actions.find(action=>action.actionId===input.actionId);
      if(prior?.result?.kind==='selection'&&prior.result.records[0]?.recordId===input.recordId)return prior.parent&&prior.status==='consumed'?this.view(state):this.advanceLocked(id,task.taskId);
      this.checkRevision(state,input);const action=this.action(task,input.actionId);
      const selected=await this.read(input.recordId),policy=await this.policy();
      if(![policy.layers.concept,policy.layers.product].includes(String(selected.payload.kind)))throw new AgentRuntimeError('Choose a material identity or catalog product.',422);
      const adapterId=action.adapterId??await adapterForAction(this.ctx,action.capabilityId,action.surfaceId);
      if(!adapterId)throw new AgentRuntimeError('The material interaction contract is unavailable.',422);
      await bindInteractionResult(this.ctx,this.actor,adapterId,{kind:'selection',records:[{recordId:selected.recordId,revision:token(selected)!}]});
      const saved=await this.rememberAlias(selected.recordId,String(action.input.query??''));
      await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'selection',records:[{recordId:saved.recordId,revision:token(saved)!}]}},`selected-${action.actionId}`,state.revision);
      return this.advanceLocked(id,task.taskId);
    });
  }
  async save(id: string, raw: unknown) {
    const input=this.validate<{taskId:string;actionId:string;review:ReviewReference;expectedRevision?:number}>(raw,'materialSave');
    return this.locked(id,async()=>{
      let state=await this.runtime.get(id); const task=this.task(state,input.taskId);
      const old=task.actions.find(action=>action.actionId===input.actionId);
      if(old?.parent&&old.status==='consumed'&&old.result?.kind==='accepted-draft'&&contentHash(old.result.review)===contentHash(input.review))return this.view(state);
      if(old?.continuation)return this.view(state);
      this.checkRevision(state,input);const action=this.action(task,input.actionId);
      if(!action.review||contentHash(action.review)!==contentHash(input.review))throw new AgentRuntimeError('The reviewed product changed. Compile and review the current fields.');
      if(action.status==='pending')state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId},`save-${action.actionId}-${input.review.revision}-${state.revision}`,state.revision);
      return this.advanceLocked(id,task.taskId);
    });
  }
  async advance(id: string, raw: unknown) {
    const input=this.validate<{taskId:string}>(raw,'materialAdvance');
    return this.locked(id,()=>this.advanceLocked(id,input.taskId));
  }
  /** Sequential child interaction; the binding destination is declared by its
   * parent's adapter. It never starts a second scientific objective. */
  async dependency(id:string,raw:unknown){
    const input=this.validate<{taskId:string;actionId:string;slotId:string;bindingId:string;query:string;expectedRevision:number}>(raw,'dependency');
    return this.locked(id,async()=>{
      const state=await this.runtime.get(id),task=this.task(state,input.taskId);
      const prior=task.actions.find(action=>action.parent?.actionId===input.actionId&&action.parent.slotId===input.slotId&&action.parent.bindingId===input.bindingId&&action.input.query===input.query&&action.input.requestRevision===input.expectedRevision);
      if(prior)return this.view(state);
      this.checkRevision(state,input);const parent=this.action(task,input.actionId);
      if(!parent.adapterId)throw new AgentRuntimeError('This interaction has no declared dependency contract.',422);
      const declaration=await interactionAdapter(this.ctx,parent.adapterId),slot=declaration.dependencies?.[input.slotId];
      if(!slot)throw new AgentRuntimeError('The dependency slot is not declared.',422);
      const child=await interactionAdapter(this.ctx,slot.adapter),actionId=`dependency-${contentHash({parent:parent.actionId,binding:input.bindingId,step:task.actions.length}).slice(0,32)}`;
      return this.view(await this.command(id,{type:'request-action',taskId:task.taskId,actionId,capabilityId:child.capability,surfaceId:child.surface,input:{query:input.query,requestRevision:input.expectedRevision},parent:{actionId:parent.actionId,slotId:input.slotId,bindingId:input.bindingId}},randomUUID(),state.revision));
    });
  }
  private async advanceLocked(id: string, taskId: string) {
    let state=await this.runtime.get(id),task=this.task(state,taskId);
    let action=task.actions.find(action=>action.actionId===task.currentActionId);
    if(!action)return this.view(state);
    if(action.review&&['pending','saving'].includes(action.status)){
      const native=await this.read(action.review.draftId);
      if(object(native.payload.input).adapter!==(await this.policy()).reviewAdapter)throw new AgentRuntimeError('This native review is not a material intake.',422);
      if(action.status==='saving'){
        try{await new FormDraftService(this.ctx,this.actor).accept(action.review)}catch(error){
          if((await this.read(action.review.draftId)).payload.status==='review'){
            await this.command(id,{type:'abort-save',taskId,actionId:action.actionId});
            await this.command(id,{type:'update-action',taskId,actionId:action.actionId,review:action.review,workingValues:{...action.workingValues,saveError:(error as Error).message}});
          }
          throw error;
        }
      }
      if(action.status==='saving'||native.payload.status==='accepted'){
        const result=object(object((await this.read(action.review.draftId)).payload.compiled).result);
        const selectedId=String(result.productId??result.materialId??'');
        if(selectedId)await this.rememberAlias(selectedId,String(action.input.query??''));
        state=await this.command(id,{type:'record-result',taskId,actionId:action.actionId,result:{kind:'accepted-draft',review:action.review}},`saved-${action.actionId}-${action.review.revision}`);
        task=this.task(state,taskId);action=this.action(task,action.actionId);
      }
    }
    if(action.status!=='result-ready')return this.view(state);
    if(action.boundResult)await verifyInteractionReferences(this.ctx,this.actor,action.boundResult);
    if(action.parent){
      state=await this.command(id,{type:'consume-result',taskId,actionId:action.actionId},`consume-${action.actionId}`);
      return this.view(state);
    }
    if(action.compositionStep&&action.compositionReturn)return this.view(state);
    if(!action.continuation){
      const policy=await this.policy();
      const selectedId=action.result?.kind==='selection'?action.result.records[0]!.recordId:String(action.resolvedResult?.productId??action.resolvedResult?.materialId??'');
      const selected=await this.read(selectedId);
      const material=selected.payload.kind===policy.layers.product?await this.read(String(object(selected.payload[policy.layers.productConceptField]).id)):selected;
      if(material.payload.kind!==policy.layers.concept)throw new AgentRuntimeError('The selected product has no matching material identity.',422);
      const checkpoint=(action.input.checkpoint??object(task.context.checkpoints).material??task.context.checkpoint) as unknown as JourneyCheckpointRef;
      const binding={checkpoint,materialId:material.recordId,materialRevision:token(material)!,...(selected.recordId!==material.recordId?{productId:selected.recordId,productRevision:token(selected)!}:{})};
      const terms=Array.isArray(material.payload.class)?material.payload.class.filter((ref:unknown)=>object(ref).kind==='ontology').map((ref:unknown)=>String(object(ref).id)):[];
      const label=String(selected.payload[policy.layers.nameField]??selected.recordId)+(terms.length?` (${[...new Set(terms)].join(', ')})`:'');
      const answer:AgentClarificationAnswer={requestId:String(action.input.requestId),label,ref:{kind:'record',id:selected.recordId,type:String(selected.payload.kind)}};
      const parked=await this.checkpoint(checkpoint).load(checkpoint.checkpointId);
      if(!parked)throw new AgentRuntimeError('The parked original instruction is unavailable.');
      const original=parked.restoration_state.context as EditorContext;
      const answers=[...task.actions.flatMap(previous=>previous.continuation?.answer?[previous.continuation.answer as unknown as AgentClarificationAnswer]:[]),answer];
      const prompt=String(task.context.intentPrompt??task.prompt);
      if(action.compositionStep)return this.view(await this.runtime.recordCompositionReturn(id,taskId,action.actionId,{answer,context:{...original,materialReturn:binding}}));
      if(!this.compile)throw new AgentRuntimeError('The agent continuation is temporarily unavailable. The saved intake is preserved.',503);
      const result=await new CreationJourneyCheckpoint(this.root,this.ctx.store).run(this.actor,prompt,task.context.surface as AiSurface,{...original,materialReturn:binding},async(context,scoped)=>{
        await markProjectReturn(this.ctx,state,task,context);
        return this.compile!(prompt,context,scoped??answers,task.context.surface as AiSurface,this.actor);
      },answers);
      state=await this.runtime.recordContinuation(id,taskId,action.actionId,{deliveryId:`delivery-${action.actionId}`,result,answer,prompt});
      task=this.task(state,taskId);action=this.action(task,action.actionId);
    }
    const delivery=action.continuation!,result=delivery.result as unknown as AgentResult;
    await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId)+'-answer',message:{role:'user',content:`Use ${String(object(delivery.answer).label)}.`,metadata:{clarificationTurnId:String(delivery.deliveryId)+'-answer',clarificationAnswers:[delivery.answer],materialSelectionLabel:object(delivery.answer).label}}},state.binding.scope,state.binding.threadId);
    await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:result.error??result.notes?.join('\n')??'The selected material is ready; continuing the original request.',metadata:{agentTaskDelivery:delivery.deliveryId,clarificationTurnId:delivery.deliveryId,events:result.events,clarificationRequests:result.clarificationRequests??[],shorthand:result.shorthand??'',materialSelectionLabel:object(delivery.answer).label}}},state.binding.scope,state.binding.threadId);
    state=await this.command(id,{type:'consume-result',taskId,actionId:action.actionId},`consume-${action.actionId}`);
    return this.view(state);
  }
  async review(id: string) {
    const state=await this.runtime.get(id),task=this.task(state,state.activeTaskId!),action=task.actions.find(action=>action.actionId===task.currentActionId);
    const baseline=action?.review??action?.workingValues.nativeReview as ReviewReference|undefined;
    if(!action||!baseline)return null;
    const native=await this.read(baseline.draftId),compiled=object(native.payload.compiled),intent=object(object(native.payload.input).intent);
    const extraction=await this.read(String(intent.extractionId)),stored=(extraction.payload.candidates as Array<{draft:StoredProductExtraction}>)[0]!.draft;
    if(stored.actor!==this.actor)throw new AgentRuntimeError('The stored extraction belongs to another actor.',403);
    const sources=await Promise.all(stored.sources.map(async ref=>sourceView(ref.id,object((await this.read(ref.id)).payload),ref.documentKind??'product_sheet')));
    const saveError=action.workingValues.saveError;
    return {extractionId:extraction.recordId,candidate:stored.candidate,sources,warnings:[],policy:productIntakePolicy(),suggestedMappings:action.workingValues.mappings??intent.mappings,ontologyLinks:action.workingValues.ontologyLinks??intent.ontologyLinks,...(stored.requiresReview||object(compiled.result).intakeKind==='material'?{requiresReview:true}:{}),compiled:saveError?{...compiled,canAccept:false,diagnostics:[...(Array.isArray(compiled.diagnostics)?compiled.diagnostics:[]),{message:String(saveError)}]}:compiled,dirty:!action.review};
  }
  private async rememberAlias(id:string,alias:string){
    const saved=await this.read(id),policy=await this.policy(),name=String(saved.payload[policy.layers.nameField]??'');
    const aliases=Array.isArray(saved.payload[policy.layers.aliasesField])?saved.payload[policy.layers.aliasesField] as string[]:[];
    const normalize=(value:string)=>value.trim().toLowerCase().replace(/\s+/gu,' ');
    if(!alias.trim()||[name,...aliases].some(value=>normalize(value)===normalize(alias)))return saved;
    if(!await this.ctx.authorizationService.canAccess(this.actor,'write',saved))throw new AgentRuntimeError('The selected material name cannot be remembered by this user.',403);
    const result=await this.ctx.store.update({envelope:{...saved,payload:{...saved.payload,[policy.layers.aliasesField]:[...aliases,alias.trim()]}},...(token(saved)?{expectedSha:token(saved)!}:{}),actor:this.actor,message:'Remember the scientist\'s accepted material name'});
    if(!result.success)throw new AgentRuntimeError('The accepted material name could not be saved.');
    return this.read(id);
  }
  async settle(id:string,raw:unknown){
    const input=this.validate<{taskId:string;outcome:'accepted'|'rejected'}>(raw,'materialSettle');
    if(input.outcome==='accepted'){
      const state=await this.runtime.get(id),task=state.tasks.find(task=>task.taskId===input.taskId);
      if(state.activeTaskId&&state.activeTaskId!==input.taskId)throw new AgentRuntimeError('This result belongs to another task.');
      const delivery=task?.actions.filter(action=>action.continuation).at(-1)?.continuation??task?.turns?.filter(turn=>turn.mode!=='dialogue'&&turn.delivery).at(-1)?.delivery??task?.chatTurn?.delivery;
      if((delivery?.result as AgentResult|undefined)?.events?.some(event=>event.event_type==='create_container')){
        const verified=await readAgentTask(this.ctx,this.root,this.actor,id);
        if(verified.state.activeTaskId===input.taskId)throw new AgentRuntimeError('The backed placement is not present in the saved event graph. Apply the native preview before completing this task.');
        return verified;
      }
    }
    return this.locked(id,async()=>{
      const state=await this.runtime.get(id);if(!state.activeTaskId)return this.view(state);
      const command:RuntimeCommand=input.outcome==='accepted'?{type:'complete-task',taskId:input.taskId,summary:'The scientist accepted the continued proposal.'}:{type:'cancel-task',taskId:input.taskId,reason:'The scientist revised or discarded the continued proposal.'};
      return this.view(await this.command(id,command,`settled-${input.taskId}-${input.outcome}`));
    });
  }
}
