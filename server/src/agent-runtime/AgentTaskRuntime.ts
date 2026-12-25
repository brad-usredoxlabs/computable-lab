import { cancelTaskInference } from '../ai/taskInference.js';
import {changePlan, planTitles, settlePhase, startPhase} from './AgentPlan.js';
import {resolveWorkflow} from "./WorkflowAdmission.js";
import {independentAfterIntake,readyForReview,actionInComposition,type CompositionState,type CompositionReturn} from './compositionTypes.js';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { AppContext } from '../server.js';
import type { ReadContext } from '../readContext.js';
import { DEFAULT_THREAD_SCOPE, isValidThreadSegment } from '../ai-threads/AiThreadStore.js';
import { AGENT_ALLOWED_TOOLS } from '../ai/ToolBridge.js';
import { loadCapabilityCatalogueDir } from '../compiler/journey/capabilityCatalogue.js';
import { contentHash, object, token } from '../revisions/RecordRevisionService.js';
import { FileLockTimeoutError, withFileLock } from '../repo/withFileLock.js';
import { loadDefaultSurfacesRegistry } from '../surfaces/surfaces.js';
import type { AgentTaskState, ConversationBinding, ReviewReference, RuntimeAction, RuntimeCommand, RuntimeCommandRequest, RuntimeCommandResponse, RuntimeTask } from './types.js';
import {adapterForAction,bindInteractionResult,interactionAdapter} from './InteractionAdapters.js';
import {nativeHandlerType} from './InteractionHandlers.js';
import type {BoundTurn,ChatTurn} from './types.js';

const SCHEMA = 'https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml';
const policyPath = fileURLToPath(new URL('../../../config/agent/task-runtime.yaml', import.meta.url));
const capabilitiesPath = fileURLToPath(new URL('../../../config/journey/capabilities', import.meta.url));
interface StoredState {
  state: AgentTaskState;
  receipts: Array<{ commandId: string; commandHash: string; revision: number; actionId?:string }>;
}
export function componentActionsConnected(task:RuntimeTask,from:string,to:string){
 const seen=new Set<string>(),queue=[from];
 while(queue.length){const id=queue.shift()!;if(id===to)return true;if(seen.has(id))continue;seen.add(id);for(const action of task.actions){const source=action.componentTransition?.sourceActionId??action.workspaceSourceActionId;if(source&&(source===id||action.actionId===id))queue.push(source===id?action.actionId:source)}}
 return false;
}
interface Transition {
  taskFrom: RuntimeTask['status'][];
  taskTo: RuntimeTask['status'];
  actionFrom?: RuntimeAction['status'][];
  actionTo?: RuntimeAction['status'];
  releaseTask?: boolean;
  releaseAction?: boolean;
}
interface Lifecycle {
  maxInteractionDepth?: number;
  initialTaskStatus: RuntimeTask['status'];
  initialActionStatus: RuntimeAction['status'];
  transitions: Record<string, Transition>;
}
export class AgentRuntimeError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}

/** Durable lifecycle only. Domain writes, dispatch, projection and inference
 * remain with their existing owners; storing a request never executes it. */
export class AgentTaskRuntime {
  constructor(private readonly ctx: Pick<ReadContext, 'validator' | 'store' | 'authorizationService' | 'schemaDir'> & Partial<Pick<AppContext,'appConfig'>>,
    private readonly rootDir: string, private readonly actor: string) {
    this.segment(actor);
  }

  private segment(value: string): string {
    if (!isValidThreadSegment(value)) throw new AgentRuntimeError('Invalid runtime identity.', 400);
    return value;
  }
  private path(id: string): string { return join(this.rootDir, '_tasks', this.actor, `${this.segment(id)}.json`); }
  private validate<T>(raw: unknown, definition?: string, status = 400): T {
    const checked = this.ctx.validator.validate(raw, SCHEMA + (definition ? `#/$defs/${definition}` : ''));
    if (!checked.valid) throw new AgentRuntimeError(`Invalid agent task ${definition ?? 'state'}: ${checked.errors.map(error => `${error.path}: ${error.message}`).join('; ')}`, status);
    return raw as T;
  }
  private id(binding: ConversationBinding): string {
    return `CNV-${contentHash({ actor: this.actor, endpoint: binding.endpoint, scope: binding.scope ?? DEFAULT_THREAD_SCOPE, threadId: binding.threadId })}`;
  }
  private async load(id: string): Promise<StoredState | null> {
    const path = this.path(id);
    let text: string;
    try { text = await readFile(path, 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
    let stored: StoredState;
    try { stored = this.validate<StoredState>(JSON.parse(text), 'stored', 503); }
    catch (error) { if (error instanceof AgentRuntimeError) throw error; throw new AgentRuntimeError('The saved agent task state is unreadable.', 503); }
    const state = stored.state;
    if (state.actor !== this.actor || state.conversationId !== id || this.id(state.binding) !== id ||
        new Set(state.tasks.map(task => task.taskId)).size !== state.tasks.length ||
        new Set(state.tasks.map(task => task.requestId)).size !== state.tasks.length ||
        (state.activeTaskId !== null && !state.tasks.some(task => task.taskId === state.activeTaskId)) ||
        state.tasks.some(task => new Set(task.actions.map(action => action.actionId)).size !== task.actions.length ||
          (task.currentActionId !== undefined && !task.actions.some(action => action.actionId === task.currentActionId))))
      throw new AgentRuntimeError('The saved agent task identity or references are inconsistent.', 503);
    for(const task of state.tasks){
      const actions=new Map(task.actions.map(action=>[action.actionId,action]));
      const plan=task.composition;
      if(plan){
        if(new Set(plan.steps.map(step=>step.id)).size!==plan.steps.length||new Set(plan.steps.map(step=>step.requestId)).size!==plan.steps.length||
          (plan.status==='running'&&!plan.steps.some(step=>step.id===plan.currentStep))||
          plan.steps.some(step=>step.status==='completed'&&!step.result)||
          task.actions.some(action=>action.compositionStep&&![...(task.compositionHistory??[]),plan].some(owner=>(!action.compositionId||owner.id===action.compositionId)&&owner.steps.some(step=>step.id===action.compositionStep))))throw new AgentRuntimeError('The saved composition identities or result references are inconsistent.',503);
        let pending=false;
        for(const step of plan.steps){
          const parked=task.actions.some(a=>a.intakeDeferred&&a.compositionStep===step.id&&actionInComposition(a,plan));
          if(step.status==='pending'){if(!parked)pending=true}
          else if(pending||!readyForReview(plan,step.id))throw new AgentRuntimeError('The saved composition result order is inconsistent.',503);
        }
      }
      for(const action of task.actions){
        if(action.componentTransition&&(!actions.has(action.componentTransition.sourceActionId)||action.componentTransition.sourceActionId===action.actionId))throw new AgentRuntimeError('The saved component source is inconsistent.',503);
        const componentSeen=new Set([action.actionId]);let source=action.componentTransition?.sourceActionId;
        while(source){if(componentSeen.has(source))throw new AgentRuntimeError('The saved component source chain is inconsistent.',503);componentSeen.add(source);source=actions.get(source)?.componentTransition?.sourceActionId}
        const seen=new Set([action.actionId]);let parent=action.parent;
        while(parent){const next=actions.get(parent.actionId);if(!next||seen.has(next.actionId))throw new AgentRuntimeError('The saved interaction dependency chain is inconsistent.',503);seen.add(next.actionId);parent=next.parent}
        const parked=action.intakeDeferred&&plan?.status==='running'&&actionInComposition(action,plan)&&
          plan.steps.some(s=>s.id===action.compositionStep&&s.component==='material-acquisition'&&s.status==='pending');
        if(action.status==='suspended'&&!parked&&!task.actions.some(child=>(child.parent?.actionId===action.actionId||child.revisionReturnTo===action.actionId)&&['pending','suspended','saving','result-ready'].includes(child.status))&&!((task.currentActionId??task.context.componentSourceActionId)&&componentActionsConnected(task,action.actionId,String(task.currentActionId??task.context.componentSourceActionId))))throw new AgentRuntimeError('A suspended interaction has no pending dependency or retained component.',503);
      }
    }
    return stored;
  }
  private async write(id: string, stored: StoredState): Promise<void> {
    this.validate(stored, 'stored', 503);
    const path = this.path(id), temporary = `${path}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, JSON.stringify(stored, null, 2), { encoding: 'utf8', mode: 0o600 }); await rename(temporary, path); }
    finally { await rm(temporary, { force: true }); }
    // Only a committed cancellation may interrupt a live model request.
    for (const task of stored.state.tasks) {
      if (task.status === 'cancelled') cancelTaskInference(task.taskId);
    }
  }
  private async locked<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const path = this.path(id); await mkdir(dirname(path), { recursive: true });
    return withFileLock(`${path}.lock`, operation);
  }

  // Look up an existing thread without creating a second conversation on a miss.
  async findByBinding(binding: ConversationBinding) {
    return (await this.load(this.id(binding)))?.state
  }

  async attach(raw: unknown): Promise<AgentTaskState> {
    const { binding: supplied } = this.validate<{ binding: ConversationBinding }>(raw, 'attach');
    const binding = structuredClone(supplied);
    if (binding.scope === DEFAULT_THREAD_SCOPE) delete binding.scope;
    const id = this.id(binding);
    return this.locked(id, async () => {
      const previous = await this.load(id);
      if (previous) return previous.state;
      const now = new Date().toISOString();
      const state: AgentTaskState = { version: 1, conversationId: id, actor: this.actor, binding, revision: 0,
        activeTaskId: null, tasks: [], createdAt: now, updatedAt: now };
      await this.write(id, { state, receipts: [] });
      return state;
    });
  }
  async get(id: string): Promise<AgentTaskState> {
    const stored = await this.load(id);
    if (!stored) throw new AgentRuntimeError('Conversation task state not found.', 404);
    return stored.state;
  }

  /** One metadata transaction after native, read-only entry preparation. No
   * public command can supply this entry or manufacture a scientific result. */
  async transitionComponent(id:string,raw:unknown,prepare:(state:AgentTaskState,replay?:RuntimeAction)=>Promise<{actionId:string;capabilityId:string;surfaceId:string;input:Record<string,unknown>;workingValues:Record<string,unknown>;metadata:NonNullable<RuntimeAction['componentTransition']>}>,chat?:{messageId:string;delivery:NonNullable<ChatTurn['delivery']>}) {
    const schema='https://computable-lab.com/schema/computable-lab/workflow/component-transition.schema.yaml';
    if(!this.ctx.validator.validate(raw,schema).valid)throw new AgentRuntimeError('Invalid component transition request.',400);
    const input=raw as {taskId:string;sourceActionId:string;expectedRevision:number;commandId:string};
    return this.locked(id,async()=>{
      const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation task state not found.',404);
      const key='component-transition-'+contentHash(input.commandId),hash=contentHash(raw),receipt=stored.receipts.find(r=>r.commandId===key);
      if(receipt&&receipt.commandHash!==hash)throw new AgentRuntimeError('This transition command identity belongs to different input.');
      const task=stored.state.tasks.find(t=>t.taskId===input.taskId),source=task?.actions.find(a=>a.actionId===input.sourceActionId),prior=receipt?.actionId?task?.actions.find(a=>a.actionId===receipt.actionId):undefined;
      if(!task||!source||!['pending','suspended','consumed'].includes(source.status)||(stored.state.activeTaskId&&stored.state.activeTaskId!==task.taskId)||task.status==='cancelled')throw new AgentRuntimeError('The original producer task is unavailable or another objective is active.');
      // Accepted outputs are immutable transition inputs; background commentary cannot alter them.
      if(!receipt&&!chat&&source.status!=='consumed'&&(task.turns?.at(-1)?.phase==='compiling'||task.chatTurn?.phase==='compiling'))throw new AgentRuntimeError('Wait for the current AI response before changing components.');
      const next=await prepare(stored.state,prior),existing=task.actions.find(a=>a.actionId===next.actionId);
      const finishChat=()=>{
        if(!chat)return;
        const turn=task.turns?.find(t=>t.messageId===chat.messageId);
        if(!turn||task.turns?.at(-1)!==turn||turn.actionId!==source.actionId||turn.phase!=='compiling'||turn.delivery)throw new AgentRuntimeError('The transition no longer belongs to the current chat request.');
        turn.delivery=structuredClone(chat.delivery);turn.phase='responded';turn.finishedAt=new Date().toISOString();turn.mode='dialogue';
      };
      if(receipt){if(!prior||prior.actionId!==next.actionId)throw new AgentRuntimeError('The saved transition receipt is inconsistent.',503);return stored.state}
      if(existing&&task.currentActionId===existing.actionId){
        finishChat();if(chat)stored.state.revision++;
        stored.receipts.push({commandId:key,commandHash:hash,revision:stored.state.revision,actionId:existing.actionId});await this.write(id,stored);return stored.state;
      }
      if(stored.state.revision!==input.expectedRevision)throw new AgentRuntimeError('Another device changed this task. Reload before continuing.');
      if(task.currentActionId&&task.currentActionId!==source.actionId)throw new AgentRuntimeError('Return to the producer before opening another component.');
      if(source.parent||source.revisionReturnTo||source.status==='pending'&&(['running','uncertain'].includes(String(object(source.workingValues.execution).phase))||object(source.workingValues.pendingSave).key)||task.composition&&['proposed','running','blocked'].includes(task.composition.status))throw new AgentRuntimeError('Finish the current native save, execution or composition before continuing.');
      if(existing&&existing.status!=='suspended')throw new AgentRuntimeError('This consumer already finished; inspect its saved result or explicitly create a new objective.');
      const now=new Date().toISOString();
      if(source.status==='pending'){source.status='suspended';source.revision=(source.revision??0)+1;source.updatedAt=now}
      delete task.currentActionId;stored.state.activeTaskId=task.taskId;task.status='active';delete task.context.componentSourceActionId;
      if(existing){existing.status='pending';existing.revision=(existing.revision??0)+1;existing.updatedAt=now;task.currentActionId=existing.actionId;task.status='waiting'}
      else{
        await this.apply(stored.state,{type:'request-action',taskId:task.taskId,actionId:next.actionId,capabilityId:next.capabilityId,surfaceId:next.surfaceId,input:next.input},await this.lifecycle());
        const action=task.actions.at(-1)!;action.workingValues=structuredClone(next.workingValues);action.componentTransition=structuredClone(next.metadata);
      }
      task.updatedAt=stored.state.updatedAt=now;stored.state.revision++;
      finishChat();
      stored.receipts.push({commandId:key,commandHash:hash,revision:stored.state.revision,actionId:next.actionId});await this.write(id,stored);return stored.state;
    });
  }
  async resumeComponent(id:string,raw:unknown,verify:(state:AgentTaskState,target:RuntimeAction)=>Promise<void>){
    const schema='https://computable-lab.com/schema/computable-lab/workflow/component-transition.schema.yaml#/$defs/resume';
    if(!this.ctx.validator.validate(raw,schema).valid)throw new AgentRuntimeError('Invalid component return request.',400);
    const input=raw as {taskId:string;actionId:string;expectedRevision:number;commandId:string};
    return this.locked(id,async()=>{
      const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation task state not found.',404);
      const task=stored.state.tasks.find(t=>t.taskId===input.taskId),target=task?.actions.find(a=>a.actionId===input.actionId),current=task?.actions.find(a=>a.actionId===(task.currentActionId??task.context.componentSourceActionId)),key='component-return-'+contentHash(input.commandId),hash=contentHash(raw),receipt=stored.receipts.find(r=>r.commandId===key);
      if(receipt&&receipt.commandHash!==hash)throw new AgentRuntimeError('This return command identity belongs to different input.');
      if(stored.state.activeTaskId!==task?.taskId||!target||!current||!componentActionsConnected(task,target.actionId,current.actionId))throw new AgentRuntimeError('The retained component is unavailable in the active task.');
      if(!receipt&&(task.turns?.at(-1)?.phase==='compiling'||task.chatTurn?.phase==='compiling'))throw new AgentRuntimeError('Wait for the current AI response before returning to another component.');
      await verify(stored.state,target);
      if(receipt||target===current)return stored.state;
      if(stored.state.revision!==input.expectedRevision||target.status!=='suspended'||!(current.status==='pending'||current.status==='consumed'&&task!.context.componentSourceActionId===current.actionId)||current.parent||current.revisionReturnTo||['running','uncertain'].includes(String(object(current.workingValues.execution).phase))||object(current.workingValues.pendingSave).key)throw new AgentRuntimeError('The task changed or a native operation must finish before returning.');
      const now=new Date().toISOString(),changed=current.status==='pending'?[current,target]:[target];if(current.status==='pending')current.status='suspended';target.status='pending';for(const action of changed){action.revision=(action.revision??0)+1;action.updatedAt=now}delete task!.context.componentSourceActionId;task!.currentActionId=target.actionId;task!.status='waiting';task!.updatedAt=stored.state.updatedAt=now;stored.state.revision++;
      stored.receipts.push({commandId:key,commandHash:hash,revision:stored.state.revision,actionId:target.actionId});await this.write(id,stored);return stored.state;
    });
  }

  /** Server-owned chat entry. Public commands cannot manufacture a turn or its
   * compiled response. One atomic replacement supersedes the old metadata task. */
  async beginChat(id: string, request: {requestId: string; prompt: string; context: Record<string, unknown>; turn: NonNullable<RuntimeTask['chatTurn']>;reference?:BoundTurn}): Promise<AgentTaskState> {
    return this.locked(id, async () => {
      const stored = await this.load(id);
      if (!stored) throw new AgentRuntimeError('Conversation task state not found.', 404);
      const previous = stored.state.tasks.find(task => task.requestId === request.requestId);
      if (previous) {
        if (!previous.chatTurn || previous.chatTurn.requestHash !== request.turn.requestHash) throw new AgentRuntimeError('This chat request identity already belongs to different input.');
        if (previous.taskId !== stored.state.activeTaskId) throw new AgentRuntimeError('This chat request was superseded or finished.');
        return stored.state;
      }
      const lifecycle = await this.lifecycle();
      if(request.reference&&(request.reference.conversationId!==id||request.reference.taskId!==stored.state.activeTaskId||request.reference.expectedRevision!==stored.state.revision||request.reference.actionId!==stored.state.tasks.find(task=>task.taskId===stored.state.activeTaskId)?.currentActionId))throw new AgentRuntimeError('The task changed before the new objective could replace it.');
      if (stored.state.activeTaskId) {
        const active = stored.state.tasks.find(task => task.taskId === stored.state.activeTaskId)!;
        if (active.actions.some(action => action.status === 'saving')) throw new AgentRuntimeError('Finish the in-progress native save before starting another request.');
        await this.apply(stored.state, {type: 'cancel-task', taskId: active.taskId, reason: 'The scientist sent a later request.'}, lifecycle);
      }
      await this.apply(stored.state, {type: 'start-task', requestId: request.requestId, prompt: request.prompt, context: structuredClone(request.context)}, lifecycle);
      stored.state.tasks.at(-1)!.chatTurn = structuredClone(request.turn);
      stored.state.revision++;
      stored.state.updatedAt = new Date().toISOString();
      await this.write(id, stored);
      return stored.state;
    });
  }

  /** Metadata-only entry. A presentation edge retains the previous owner and
   * never claims verified scientific output or human acceptance. */
  async openWorkspace(id:string,input:{taskId:string;expectedRevision:number;actionId:string;capabilityId:string;surfaceId:string;input:Record<string,unknown>;retainedWorkflow?:NonNullable<RuntimeAction['workflow']>|undefined}){
    return this.locked(id,async()=>{
      const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation not found.',404);
      const task=stored.state.tasks.find(t=>t.taskId===input.taskId);
      if(!task||stored.state.activeTaskId!==task.taskId||stored.state.revision!==input.expectedRevision)throw new AgentRuntimeError('The workspace task changed. Reload its current state.',409);
      const source=task.actions.find(a=>a.actionId===task.currentActionId),target=task.actions.find(a=>a.actionId===input.actionId);
      if(source?.actionId===target?.actionId&&target)return stored.state;
      if(source&&(source.status!=='pending'||source.parent||source.revisionReturnTo||object(source.workingValues.pendingSave).key||['running','uncertain'].includes(String(object(source.workingValues.execution).phase))))throw new AgentRuntimeError('Finish the active native save or execution before changing its owner.',409);
      if(target&&target.status!=='suspended')throw new AgentRuntimeError('Inspect the completed workspace or start a new objective.',409);
      const now=new Date().toISOString();
      if(source){source.status='suspended';source.revision=(source.revision??0)+1;source.updatedAt=now}
      delete task.currentActionId;delete task.context.componentSourceActionId;task.status='active';
      if(target){target.status='pending';target.revision=(target.revision??0)+1;target.updatedAt=now;task.currentActionId=target.actionId;task.status='waiting'}
      else{await this.apply(stored.state,{type:'request-action',taskId:task.taskId,actionId:input.actionId,capabilityId:input.capabilityId,surfaceId:input.surfaceId,input:input.input},await this.lifecycle());if(input.retainedWorkflow){const created=task.actions.at(-1)!;const retained=resolveWorkflow(this.ctx,created.adapterId!,{workingValues:{},workflow:input.retainedWorkflow});if(!retained)throw new AgentRuntimeError('The retained workflow implementation is unavailable.',409);created.workflow=retained;}if(source)task.actions.at(-1)!.workspaceSourceActionId=source.actionId;}
      task.updatedAt=stored.state.updatedAt=now;stored.state.revision++;await this.write(id,stored);return stored.state;
    });
  }

  async finishChat(id: string, taskId: string, delivery: NonNullable<NonNullable<RuntimeTask['chatTurn']>['delivery']>, context: Record<string, unknown> = {}, intent?: Record<string, unknown>, goal?:ChatTurn['scientificIntent'],capture?:ChatTurn['capture'],sources?:ChatTurn['sources']): Promise<AgentTaskState> {
    return this.locked(id, async () => {
      const stored = await this.load(id);
      if (!stored) throw new AgentRuntimeError('Conversation task state not found.', 404);
      const task = stored.state.tasks.find(task => task.taskId === taskId);
      if (!task?.chatTurn || stored.state.activeTaskId !== taskId) throw new AgentRuntimeError('This chat request was superseded. Its late response cannot replace the current proposal.');
      if (task.chatTurn.delivery) return stored.state;
      if(sources)task.chatTurn.sources=structuredClone(sources);
      if(goal)task.chatTurn.scientificIntent=structuredClone(goal);
      if (delivery.result.success && delivery.result.planTitles && task.context.conversationProjectId) {
        task.agentPlan = {status:'active', steps:planTitles(delivery.result.planTitles).map(title => ({title,status:'pending'}))};
      }
      if(capture) task.chatTurn.capture=structuredClone({...capture,...(task.agentPlan?{plan:task.agentPlan}:{})})
      task.chatTurn.delivery = structuredClone(delivery);
      task.chatTurn.phase = delivery.result.success ? 'responded' : 'failed';
      task.chatTurn.finishedAt=new Date().toISOString();
      task.context = {...task.context, ...structuredClone(context)};
      if (intent) task.intent = structuredClone(intent);
      task.updatedAt = stored.state.updatedAt = new Date().toISOString();
      stored.state.revision++;
      await this.write(id, stored);
      return stored.state;
    });
  }

  async updatePlan(id:string, input:Record<string,unknown>) {
    if (input.command==='recover') {
      const state=await this.get(id)
      const task=state.tasks.find(t=>t.taskId===state.activeTaskId)
      const turn=task?.turns?.at(-1)
      if(!task || task.taskId!==input.taskId || state.revision!==input.expectedRevision ||
         turn?.phase!=='compiling' || !task.agentPlan?.steps.some(s=>s.status==='running' && s.messageId===turn.messageId))
        throw new AgentRuntimeError('No interrupted phase to recover.')
      // Share the exact lock held by ChatTaskService through inference and publication.
      const path=join(this.rootDir,'_tasks',this.actor,id+'.'+task.taskId+'.'+contentHash(turn.messageId).slice(0,16)+'.run.lock')
      try {
        return await withFileLock(path,async()=>this.finishBoundTurn(id,task.taskId,turn.messageId,{
          deliveryId:turn.messageId+'-reply',prompt:turn.prompt!,result:{success:false,error:'Interrupted before a response was saved. Check the workspace before retrying.'}
        }),{timeoutMs:1000})
      } catch(error) {
        if(error instanceof FileLockTimeoutError) throw new AgentRuntimeError('This phase is still running. Wait for the response.')
        throw error
      }
    }
    return this.locked(id,async()=>{
      const stored=await this.load(id);
      const task=stored?.state.tasks.find(t=>t.taskId===input.taskId);
      if(!stored || !task?.agentPlan || stored.state.activeTaskId!==task.taskId ||
         stored.state.revision!==input.expectedRevision) throw new AgentRuntimeError('The plan changed. Refresh before continuing.');
      try { changePlan(task.agentPlan,input.command,input.titles); }
      catch(error) { throw new AgentRuntimeError((error as Error).message,400); }
      task.updatedAt=stored.state.updatedAt=new Date().toISOString();
      stored.state.revision++;
      await this.write(id,stored);
      return stored.state;
    });
  }
  async beginBoundTurn(id:string,reference:BoundTurn,turn:ChatTurn):Promise<AgentTaskState>{
    this.validate(reference,'boundTurn');
    return this.locked(id,async()=>{
      const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation task state not found.',404);
      const task=stored.state.tasks.find(task=>task.taskId===reference.taskId);
      if(reference.conversationId!==id||!task)throw new AgentRuntimeError('The follow-up does not belong to this task.');
      const previous=task.turns?.find(item=>item.messageId===turn.messageId);
      if(previous){if(previous.requestHash!==turn.requestHash)throw new AgentRuntimeError('This follow-up identity belongs to different input.');return stored.state}
      if(reference.expectedRevision!==stored.state.revision)throw new AgentRuntimeError('Another device changed this task. Reload its current review.');
      const source=task.actions.find(a=>a.actionId===reference.actionId),retainedSource=!task.currentActionId&&source?.status==='consumed'&&reference.purpose==='continue'&&(!stored.state.activeTaskId||stored.state.activeTaskId===task.taskId)&&task.status!=='cancelled'&&Boolean(source.adapterId&&(await interactionAdapter(this.ctx,source.adapterId)).discovery?.continuation);
      if(!retainedSource&&(task.taskId!==stored.state.activeTaskId||reference.actionId!==task.currentActionId))throw new AgentRuntimeError('The follow-up belongs to another interaction.');
      const action=task.actions.find(action=>action.actionId===task.currentActionId);
      if(task.chatTurn?.phase==='compiling')throw new AgentRuntimeError('The original request is still running.');
      if(action&&action.status!=='pending')throw new AgentRuntimeError('Finish the pending save/result before revising this interaction.');
      if(task.turns?.at(-1)?.phase==='compiling')throw new AgentRuntimeError('The previous follow-up is still running.');
      // A saved producer can discuss its declared next step without becoming
      // an editable scientific owner again. Only a transition opens an owner.
      if(retainedSource){stored.state.activeTaskId=task.taskId;task.status='active';task.context.componentSourceActionId=source!.actionId}
      if(task.agentPlan) startPhase(task.agentPlan,turn);
      task.turns=[...(task.turns??[]),structuredClone(turn)];task.updatedAt=stored.state.updatedAt=new Date().toISOString();stored.state.revision++;await this.write(id,stored);return stored.state;
    });
  }
  async finishBoundTurn(id:string,taskId:string,messageId:string,delivery:NonNullable<ChatTurn['delivery']>,patch:Record<string,unknown>={},intent?:Record<string,unknown>,mode?:ChatTurn['mode'],goal?:ChatTurn['scientificIntent'],capture?:ChatTurn['capture'],sources?:ChatTurn['sources']):Promise<AgentTaskState>{
    return this.locked(id,async()=>{
      const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation task state not found.',404);
      const task=stored.state.tasks.find(task=>task.taskId===taskId),turn=task?.turns?.find(turn=>turn.messageId===messageId);
      if(!task||task.taskId!==stored.state.activeTaskId||!turn||task.turns?.at(-1)!==turn||turn.actionId!==(task.currentActionId??task.context.componentSourceActionId))throw new AgentRuntimeError('This follow-up was superseded or its interaction finished.');
      if(turn.delivery)return stored.state;
      if(sources)turn.sources=structuredClone(sources);
      if(goal)turn.scientificIntent=structuredClone(goal);
      turn.delivery=structuredClone(delivery);turn.phase=delivery.result.success?'responded':'failed';turn.finishedAt=new Date().toISOString();if(mode)turn.mode=mode;
      if(task.agentPlan) settlePhase(task.agentPlan,turn);
      if(capture) turn.capture=structuredClone({...capture,...(task.agentPlan?{plan:task.agentPlan}:{})})
      // A new shorthand supersedes any parked creation journey. Dialogue and
      // failed turns leave the earlier recovery checkpoint intact.
      if (turn.mode !== 'dialogue' && delivery.result.success && delivery.result.shorthand && !patch.checkpoint && task.context.checkpoint) {
        delete task.intent;
        for (const key of ['checkpoint', 'checkpoints', 'intentPrompt', 'query']) delete task.context[key];
      }
      if(turn.mode!=='dialogue'){task.context={...task.context,...structuredClone(patch)};if(intent)task.intent=structuredClone(intent);if(task.composition){task.compositionHistory=[...(task.compositionHistory??[]),structuredClone(task.composition)];delete task.composition;}}
      task.updatedAt=stored.state.updatedAt=new Date().toISOString();stored.state.revision++;await this.write(id,stored);return stored.state;
    });
  }

  async bindNativeReview(id:string,taskId:string,review:Record<string,unknown>){
    return this.locked(id,async()=>{const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation task state not found.',404);const task=stored.state.tasks.find(t=>t.taskId===taskId);if(!task||stored.state.activeTaskId!==taskId||task.status!=='active'||task.currentActionId)throw new AgentRuntimeError('The original native review task changed.');if(contentHash(task.context.nativeReview)===contentHash(review))return stored.state;task.context={...task.context,nativeReview:structuredClone(review)};stored.state.revision++;stored.state.updatedAt=new Date().toISOString();await this.write(id,stored);return stored.state;});
  }
  async command(id: string, raw: unknown): Promise<RuntimeCommandResponse> {
    const request = structuredClone(this.validate<RuntimeCommandRequest>(raw, 'command'));
    return this.locked(id, async () => {
      const stored = await this.load(id);
      if (!stored) throw new AgentRuntimeError('Conversation task state not found.', 404);
      const active=stored.state.tasks.find(t=>t.taskId===stored.state.activeTaskId);
      const current=active?.actions.find(action=>action.actionId===active.currentActionId);
      // A dependency binds its verified result to its suspended native parent.
      // It does not complete a composition step or the enclosing objective.
      const returningDependency=request.command.type==='consume-result'&&current?.parent&&!current.compositionStep;
      if(active?.composition?.status==='running'&&['consume-result','complete-task'].includes(request.command.type)&&!returningDependency)throw new AgentRuntimeError('Use the composition controller to advance its verified results.');
      if(request.command.type==='complete-task'&&active?.actions.some(a=>a.status==='suspended'&&active.actions.some(child=>child.componentTransition?.sourceActionId===a.actionId)))throw new AgentRuntimeError('Finish the retained component work through its native owner before completing the task.');
      const hash = contentHash(request.command);
      const previous = stored.receipts.find(receipt => receipt.commandId === request.commandId);
      if (previous) {
        if (previous.commandHash !== hash) throw new AgentRuntimeError('This command identity already belongs to different input.');
        return { state: stored.state, replayed: true };
      }
      if (stored.state.revision !== request.expectedRevision) throw new AgentRuntimeError('A newer task state is available. Reload it before changing the task.');
      const lifecycle = await this.lifecycle();
      await this.apply(stored.state, request.command, lifecycle);
      stored.state.revision++;
      stored.state.updatedAt = new Date().toISOString();
      stored.receipts.push({ commandId: request.commandId, commandHash: hash, revision: stored.state.revision });
      await this.write(id, stored);
      return { state: stored.state, replayed: false };
    });
  }
  private async lifecycle(): Promise<Lifecycle> {
    try { return this.validate<Lifecycle>(parse(await readFile(policyPath, 'utf8')), 'lifecycle', 503); }
    catch (error) { if (error instanceof AgentRuntimeError) throw error; throw new AgentRuntimeError('The agent task lifecycle declaration is unavailable.', 503); }
  }

  private async apply(state: AgentTaskState, command: RuntimeCommand, lifecycle: Lifecycle): Promise<void> {
    const now = new Date().toISOString();
    if (command.type === 'start-task') {
      if (state.activeTaskId !== null) throw new AgentRuntimeError('Finish or cancel the active task before starting another.');
      if (state.tasks.some(task => task.requestId === command.requestId)) throw new AgentRuntimeError('This request already has a saved task.');
      const task: RuntimeTask = { taskId: `TASK-${randomUUID()}`, requestId: command.requestId, prompt: command.prompt,
        context: command.context, ...(command.intent ? { intent: command.intent } : {}),
        status: lifecycle.initialTaskStatus, actions: [], createdAt: now, updatedAt: now };
      state.tasks.push(task); state.activeTaskId = task.taskId;
      return;
    }
    const task = state.tasks.find(task => task.taskId === command.taskId);
    if (!task || task.taskId !== state.activeTaskId) throw new AgentRuntimeError('This command does not belong to the active task.');
    const transition = lifecycle.transitions[command.type];
    if (!transition) throw new AgentRuntimeError('This task transition is undeclared.', 503);
    if (!transition.taskFrom.includes(task.status)) throw new AgentRuntimeError(`The task cannot ${command.type} while ${task.status}.`);
    const action = task.actions.find(action => action.actionId === task.currentActionId);
    if ('actionId' in command && command.type !== 'request-action' && (!action || command.actionId !== action.actionId))
      throw new AgentRuntimeError('This result or edit does not belong to the pending action.');
    if (transition.actionFrom && (!action || !transition.actionFrom.includes(action.status)))
      throw new AgentRuntimeError('The pending action has already changed.');

    switch (command.type) {
      case 'set-intent': task.intent = command.intent; break;
      case 'request-action': {
        if ((!command.parent&&task.currentActionId) || task.actions.some(action => action.actionId === command.actionId))
          throw new AgentRuntimeError('This action is already pending or was previously recorded.');
        const composition=task.composition;
        if(!command.parent&&composition&&['proposed','blocked','running'].includes(composition.status)){
          const step=composition.steps.find(step=>step.id===composition.currentStep);
          if(composition.status!=='running'||!step||step.status!=='pending')throw new AgentRuntimeError('Review and start the compiled composition before invoking a component.');
          const spec=await interactionAdapter(this.ctx,step.component);
          if(spec.capability!==command.capabilityId||spec.surface!==command.surfaceId||['checkpoint','requestId','doorId'].some(key=>contentHash(command.input[key])!==contentHash(object(step.origin)[key])))throw new AgentRuntimeError('The native interaction does not match the current composition step.');
        }
        await this.checkDeclaration(command.capabilityId, command.surfaceId);
        const adapterId=await adapterForAction(this.ctx,command.capabilityId,command.surfaceId);
        if(command.parent){
          if(!action||action.actionId!==command.parent.actionId||action.status!=='pending'||!action.adapterId||!adapterId)throw new AgentRuntimeError('The parent interaction cannot be suspended.');
          const parent=await interactionAdapter(this.ctx,action.adapterId),child=await interactionAdapter(this.ctx,adapterId),slot=parent.dependencies?.[command.parent.slotId];
          if(!slot||slot.adapter!==adapterId||slot.resultType!==child.resultType)throw new AgentRuntimeError('This dependency slot is not declared for the parent interaction.',422);
          let depth=2,cursor=action;while(cursor.parent){depth++;cursor=task.actions.find(item=>item.actionId===cursor.parent!.actionId)!}
          if(depth>(lifecycle.maxInteractionDepth??1))throw new AgentRuntimeError('The declared interaction dependency depth was reached.',422);
          action.status='suspended';
        }
        const workflow=adapterId?resolveWorkflow(this.ctx,adapterId):undefined;
        task.actions.push({ ...(workflow?{workflow}:{}),actionId: command.actionId, capabilityId: command.capabilityId, surfaceId: command.surfaceId,
          input: command.input, workingValues: {}, revision:0, status: lifecycle.initialActionStatus, createdAt: now, updatedAt: now,...(adapterId?{adapterId}:{}),...(command.parent?{parent:command.parent}:{}),...(!command.parent&&task.composition?.status==='running'?{compositionStep:task.composition.currentStep!,compositionId:task.composition.id}:{}) });
        task.currentActionId = command.actionId;
        break;
      }
      case 'update-action': {
        if (command.review) await this.checkActionReview(action!,command.review);
        action!.workingValues = command.workingValues;
        if (command.review) action!.review = command.review;
        else delete action!.review; // Edited fields invalidate the prior compiled review.
        break;
      }
      case 'continue-review': {
        if(!action!.review||(await this.readReview(action!.review)).draft.status!=='accepted')throw new AgentRuntimeError('The native save must be accepted before continuing its review.');
        action!.workingValues=command.workingValues;delete action!.review;break;
      }
      case 'record-result': await this.recordResult(action!, command.result); break;
      case 'consume-result': {
        if(action?.parent){
          const parent=task.actions.find(item=>item.actionId===action.parent!.actionId);
          if(!parent||parent.status!=='suspended'||!parent.adapterId)throw new AgentRuntimeError('The suspended parent interaction is unavailable.');
          const spec=await interactionAdapter(this.ctx,parent.adapterId),slot=spec.dependencies?.[action.parent.slotId];
          if(action.boundResult){
            if(!slot||slot.resultType!==action.boundResult.type)throw new AgentRuntimeError('The dependency returned the wrong semantic result.');
            for(const source of Object.values(action.boundResult.references))if(token(await this.readable(source.recordId))!==source.revision)throw new AgentRuntimeError('A dependency result changed before it could be bound. Review it again.');
            parent.boundInputs={...parent.boundInputs,[action.parent.bindingId]:structuredClone(action.boundResult)};
            const owner=nativeHandlerType(spec.restoration);
            if(owner?.bindDependency)parent.workingValues=await owner.bindDependency(this.ctx as import('../server.js').AppContext,this.actor,parent,action.parent.bindingId,action.boundResult);
            if(slot.invalidatesReview)delete parent.review;
          }
          parent.status='pending';parent.updatedAt=now;parent.revision=(parent.revision??0)+1;action.status='consumed';action.updatedAt=now;action.revision=(action.revision??0)+1;task.currentActionId=parent.actionId;task.status='waiting';task.updatedAt=now;return;
        }
        break;
      }
      case 'begin-save':
        if (!action!.review) throw new AgentRuntimeError('Link a native review before saving.');
        await this.readReview(action!.review);
        break;
      case 'abort-save': {
        if(!action!.review||(await this.readReview(action!.review)).draft.status!=='review')throw new AgentRuntimeError('A save that has started writing must finish its original review.');
        break;
      }
      case 'complete-task': if (command.summary) task.summary = command.summary; break;
      case 'cancel-task':
        if(task.composition)task.composition.status='cancelled';
        if(task.actions.some(item=>item.status==='saving'))throw new AgentRuntimeError('Finish the in-progress native save before cancelling its task.');
        if (command.reason) task.reason = command.reason;
        for(const item of task.actions)if(['pending','suspended','result-ready'].includes(item.status)){item.status='cancelled';item.revision=(item.revision??0)+1;item.updatedAt=now}
        break;
    }
    task.status = transition.taskTo; task.updatedAt = now;
    if (action) {
      if (transition.actionTo) action.status = transition.actionTo;
      action.updatedAt = now;
      action.revision=(action.revision??0)+1;
    }
    if (transition.releaseAction) delete task.currentActionId;
    if (transition.releaseTask) state.activeTaskId = null;
  }

  /** Only server controllers may persist compiled output. This operation is
   * deliberately absent from the public command schema and HTTP dispatcher. */
  async recordContinuation(id: string, taskId: string, actionId: string, payload: Record<string, unknown>): Promise<AgentTaskState> {
    return this.locked(id, async () => {
      const stored = await this.load(id);
      if (!stored) throw new AgentRuntimeError('Conversation task state not found.', 404);
      const task = stored.state.tasks.find(task => task.taskId === taskId);
      const action = task?.actions.find(action => action.actionId === actionId);
      if (!task || stored.state.activeTaskId !== taskId || !action) throw new AgentRuntimeError('The pending continuation belongs to a different task.');
      if (action.continuation) return stored.state;
      if (task.status !== 'ready' || action.status !== 'result-ready') throw new AgentRuntimeError('An action result is required before continuation.');
      action.continuation = structuredClone(payload);
      action.updatedAt = task.updatedAt = stored.state.updatedAt = new Date().toISOString();
      stored.state.revision++;
      stored.receipts.push({ commandId: `continuation-${actionId}`, commandHash: contentHash(payload), revision: stored.state.revision });
      await this.write(id, stored);
      return stored.state;
    });
  }

  /** One metadata transition between native steps. The accepted receipt and
   * next interaction cannot be separated by a process interruption. */
  async continueWithAction(id:string,taskId:string,actionId:string,next:Extract<RuntimeCommand,{type:'request-action'}>,workingValues:Record<string,unknown>){
    return this.locked(id,async()=>{
      const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation task state not found.',404);
      this.validate({expectedRevision:stored.state.revision,commandId:'continue-'+actionId,command:next},'command');
      const hash=contentHash({next,workingValues}),prior=stored.receipts.find(receipt=>receipt.commandId==='continue-'+actionId);
      if(prior){if(prior.commandHash!==hash)throw new AgentRuntimeError('A different continuation owns this result.');return stored.state}
      const lifecycle=await this.lifecycle();
      await this.apply(stored.state,{type:'consume-result',taskId,actionId},lifecycle);
      await this.apply(stored.state,next,lifecycle);
      await this.apply(stored.state,{type:'update-action',taskId,actionId:next.actionId,workingValues},lifecycle);
      stored.state.revision++;stored.state.updatedAt=new Date().toISOString();stored.receipts.push({commandId:'continue-'+actionId,commandHash:hash,revision:stored.state.revision});await this.write(id,stored);return stored.state;
    });
  }

  /** These operations are server-only metadata transitions. Public commands
   * cannot submit compiled plans, native return contexts or completed steps. */
  /** Explicit native continuation or revision retains accepted history. A revision
   * can temporarily suspend later pending work, which retains all of its fields. */
  async reviseNativeTask(id:string,taskId:string,sourceActionId:string,expectedRevision:number,next:Extract<RuntimeCommand,{type:'request-action'}>,workingValues:Record<string,unknown>){
    return this.locked(id,async()=>{
      const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation task state not found.',404);
      const task=stored.state.tasks.find(t=>t.taskId===taskId),source=task?.actions.find(a=>a.actionId===sourceActionId),previous=task?.actions.find(a=>a.actionId===next.actionId);
      if(previous){if(task?.currentActionId!==previous.actionId)throw new AgentRuntimeError('That revision has already finished.');return stored.state}
      const pending=task?.actions.find(a=>a.actionId===task.currentActionId);
      const duringWork=stored.state.activeTaskId===taskId&&pending?.status==='pending'&&!pending.parent&&!pending.revisionReturnTo&&next.input.revisesActionId===sourceActionId&&!['queued','running','uncertain'].includes(String(object(pending.workingValues.execution).phase))&&!object(pending.workingValues.pendingSave).key;
      if(stored.state.revision!==expectedRevision||!task||!(duringWork||!stored.state.activeTaskId&&task.status==='completed')||source?.status!=='consumed'||!source.boundResult||!source.continuation||next.taskId!==taskId||next.parent||task.composition?.status==='running')throw new AgentRuntimeError('The saved decision changed or another native operation is unfinished. Reload before revising.');
      for(const reference of Object.values(source.boundResult.references))if(token(await this.readable(reference.recordId))!==reference.revision)throw new AgentRuntimeError('A saved result changed. Inspect its native evidence before revising.');
      if(duringWork){pending!.status='suspended';delete task.currentActionId;}
      stored.state.activeTaskId=taskId;task.status='active';
      await this.apply(stored.state,next,await this.lifecycle());
      task.actions.at(-1)!.workingValues=structuredClone(workingValues);
      if(duringWork)task.actions.at(-1)!.revisionReturnTo=pending!.actionId;
      stored.state.revision++;task.updatedAt=stored.state.updatedAt=new Date().toISOString();await this.write(id,stored);return stored.state;
    });
  }
  /** Both native owners validate the checkpoint and declared door before entry.
   * Only an untouched alternative for this exact question can be replaced. */
  async openCreationDoor(state:AgentTaskState,next:Extract<RuntimeCommand,{type:'request-action'}>){
    const id=state.conversationId;
    const task=state.tasks.find(t=>t.taskId===next.taskId);
    if(!task?.currentActionId)return (await this.command(id,{expectedRevision:state.revision,commandId:randomUUID(),command:next})).state;
    return this.locked(id,async()=>{
      const stored=await this.load(id);
      const current=stored?.state.tasks.find(t=>t.taskId===next.taskId);
      const previous=current?.actions.find(a=>a.actionId===current.currentActionId);
      if(!stored||stored.state.revision!==state.revision||stored.state.activeTaskId!==next.taskId||
         !current||!previous||previous.status!=='pending'||previous.parent||previous.revisionReturnTo||next.parent||
         !next.input.requestId||!next.input.checkpoint||!previous.input.checkpoint||
         previous.input.requestId!==next.input.requestId||contentHash(previous.input.checkpoint)!==contentHash(next.input.checkpoint))
        throw new AgentRuntimeError('Finish the current interaction before opening another question.');
      if(previous.surfaceId===next.surfaceId&&previous.input.doorId===next.input.doorId)return stored.state;
      if(previous.compositionId||previous.capabilityId!==next.capabilityId||previous.review||previous.boundInputs||
         previous.revision||Object.keys(previous.workingValues).length)
        throw new AgentRuntimeError('Finish or cancel the current review before switching. Your work is still saved.');
      previous.status='cancelled';previous.updatedAt=new Date().toISOString();previous.revision=1;
      delete current.currentActionId;
      await this.apply(stored.state,next,await this.lifecycle());
      stored.state.revision++;stored.state.updatedAt=previous.updatedAt;
      await this.write(id,stored);
      return stored.state;
    });
  }

  /** Explicitly update one unfinished descendant; keep its old form and runs in
   * history, and never accept a stale review or execute during this transition. */
  async replacePendingNativeAction(id:string,taskId:string,sourceActionId:string,expectedRevision:number,previousActionId:string,next:Extract<RuntimeCommand,{type:'request-action'}>,workingValues:Record<string,unknown>){
    return this.locked(id,async()=>{
      const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation task state not found.',404);
      const task=stored.state.tasks.find(t=>t.taskId===taskId),source=task?.actions.find(a=>a.actionId===sourceActionId),previous=task?.actions.find(a=>a.actionId===previousActionId);
      if(task?.actions.some(a=>a.actionId===next.actionId))return stored.state;
      if(stored.state.revision!==expectedRevision||stored.state.activeTaskId!==taskId||task?.currentActionId!==previousActionId||previous?.status!=='pending'||previous.parent||previous.revisionReturnTo||task.composition?.status==='running'||source?.status!=='consumed'||!source.boundResult||next.taskId!==taskId||next.parent||previous.capabilityId!==next.capabilityId||['queued','running','uncertain'].includes(String(object(previous.workingValues.execution).phase))||object(previous.workingValues.pendingSave).key)throw new AgentRuntimeError('The unfinished descendant changed or has a native operation in progress.');
      if(previous.review&&(await this.readReview(previous.review)).draft.status!=='review')throw new AgentRuntimeError('Finish the original native save before changing its source.');
      for(const ref of Object.values(source.boundResult.references))if(token(await this.readable(ref.recordId))!==ref.revision)throw new AgentRuntimeError('The revised upstream source changed.');
      previous.status='cancelled';previous.updatedAt=new Date().toISOString();previous.revision=(previous.revision??0)+1;delete task.currentActionId;
      await this.apply(stored.state,next,await this.lifecycle());task.actions.at(-1)!.workingValues=structuredClone(workingValues);
      stored.state.revision++;stored.state.updatedAt=new Date().toISOString();await this.write(id,stored);return stored.state;
    });
  }
  async finishNativeTask(id:string,taskId:string,actionId:string,summary='The native record creation completed the original authoring objective.'){
    return this.locked(id,async()=>{const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation task state not found.',404);const task=stored.state.tasks.find(t=>t.taskId===taskId),action=task?.actions.find(a=>a.actionId===actionId);if(action?.status==='consumed'&&action?.continuation)return stored.state;if(!task||stored.state.activeTaskId!==taskId||task.currentActionId!==actionId||action?.status!=='result-ready'||!action.boundResult||!action.continuation)throw new AgentRuntimeError('A completed native result is required.');for(const ref of Object.values(action.boundResult.references))if(token(await this.readable(ref.recordId))!==ref.revision)throw new AgentRuntimeError('A native result changed before completion.');const lifecycle=await this.lifecycle();await this.apply(stored.state,{type:'consume-result',taskId,actionId},lifecycle);if(action.revisionReturnTo){const returning=task.actions.find(a=>a.actionId===action.revisionReturnTo);if(returning?.status!=='suspended')throw new AgentRuntimeError('The retained later decision is unavailable.');returning.status='pending';task.currentActionId=returning.actionId;task.status='waiting';}else{
      const returning=task.actions.find(a=>a.actionId===action.componentTransition?.sourceActionId&&a.status==='suspended')??[...task.actions].reverse().find(a=>a.status==='suspended'&&componentActionsConnected(task,a.actionId,action.actionId));
      if(returning){
        // A completed destination remains the visible read-only result. Its
        // producer's unfinished form resumes only through an explicit return.
        task.status='active';task.context.componentSourceActionId=action.actionId;
      }
      else await this.apply(stored.state,{type:'complete-task',taskId,summary},lifecycle);
    }stored.state.revision++;stored.state.updatedAt=new Date().toISOString();await this.write(id,stored);return stored.state;});
  }
  async compositionReceipt(id:string,key:string,payload:unknown){
    const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation task state not found.',404);
    const receipt=stored.receipts.find(r=>r.commandId==='composition-'+key);
    if(!receipt)return undefined;
    if(receipt.commandHash!==contentHash(payload))throw new AgentRuntimeError('This composition request identity belongs to different input.');
    return stored.state;
  }
  private async changeComposition(id:string,taskId:string,expectedRevision:number|undefined,work:(task:RuntimeTask,state:AgentTaskState)=>Promise<void>,receipt?:{key:string;payload:unknown}){
    return this.locked(id,async()=>{
      const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation task state not found.',404);
      if(receipt){const previous=stored.receipts.find(r=>r.commandId==='composition-'+receipt.key);if(previous){if(previous.commandHash!==contentHash(receipt.payload))throw new AgentRuntimeError('This composition request identity belongs to different input.');return stored.state;}}
      if(expectedRevision!==undefined&&stored.state.revision!==expectedRevision)throw new AgentRuntimeError('Another device changed this journey. Reload its current review.');
      const task=stored.state.tasks.find(t=>t.taskId===taskId);if(!task||stored.state.activeTaskId!==taskId)throw new AgentRuntimeError('This composition does not belong to the active task.');
      await work(task,stored.state);
      stored.state.revision++;task.updatedAt=stored.state.updatedAt=new Date().toISOString();
      if(receipt)stored.receipts.push({commandId:'composition-'+receipt.key,commandHash:contentHash(receipt.payload),revision:stored.state.revision});
      await this.write(id,stored);return stored.state;
    });
  }
  async storeComposition(id:string,taskId:string,expectedRevision:number,plan:CompositionState,receipt:{key:string;payload:unknown}){
    return this.changeComposition(id,taskId,expectedRevision,async task=>{
      const old=task.composition;
      if(task.currentActionId&&!old)throw new AgentRuntimeError('A native interaction is already pending; planning cannot replace it.');
      if(task.actions.some(action=>action.status==='saving'))throw new AgentRuntimeError('Finish the in-progress native save before revising the journey.');
      if(old?.status==='completed')throw new AgentRuntimeError('The detours are complete. Review the original proposal or start a new objective.');
      if(old?.status==='running'){
        if(task.actions.some(a=>a.intakeDeferred&&a.status==='suspended'&&actionInComposition(a,old)))throw new AgentRuntimeError('Finish the outstanding product reviews before revising this journey.');
        for(const [index,step] of old.steps.entries()){
          if(step.status!=='completed'&&step.id!==old.currentStep)continue;
          const next=plan.steps[index];
          const before=object((old.proposal as {steps:unknown[]}).steps[index]),after=object((plan.proposal as {steps:unknown[]}).steps?.[index]);
          if(!next||next.id!==step.id||next.component!==step.component||next.requestId!==step.requestId||contentHash(before.inputs??{})!==contentHash(after.inputs??{}))throw new AgentRuntimeError('A revision must preserve completed steps and the current pending interaction.');
          next.status=step.status;if(step.result)next.result=structuredClone(step.result);if(step.inputRevisions)next.inputRevisions=structuredClone(step.inputRevisions);
        }
        if(plan.status==='blocked')throw new AgentRuntimeError('The revised journey is invalid; the current pending form and plan are preserved.');
        plan.status='running';plan.currentStep=old.currentStep!;
        const pending=task.actions.find(a=>a.actionId===task.currentActionId);
        if(pending&&old.steps.find(s=>s.id===pending.compositionStep)?.contractHash!==plan.steps.find(s=>s.id===pending.compositionStep)?.contractHash)delete pending.review;
      }
      if(old)task.compositionHistory=[...(task.compositionHistory??[]),structuredClone(old)];
      task.composition=structuredClone(plan);
    },receipt);
  }
  async beginComposition(id:string,taskId:string,expectedRevision:number,hash:string,receipt:{key:string;payload:unknown}){
    return this.changeComposition(id,taskId,expectedRevision,async task=>{
      const plan=task.composition;if(!plan||plan.status!=='proposed'||plan.reviewHash!==hash||!plan.steps.length||task.currentActionId)throw new AgentRuntimeError('The journey proposal changed or is not ready. Review it again.');
      plan.status='running';plan.currentStep=plan.steps[0]!.id;
    },receipt);
  }
  async deferIntake(id:string,taskId:string,actionId:string,revision:number,receipt:{key:string;payload:unknown}){
    return this.changeComposition(id,taskId,revision,async task=>{
      const plan=task.composition,action=task.actions.find(a=>a.actionId===actionId);
      if(!plan||!action||action.actionId!==task.currentActionId||!object(action.workingValues.vendorCandidate).url)
        throw new AgentRuntimeError('This product cannot be deferred.');
      const next=independentAfterIntake(plan,task.actions,action);
      if(!next)throw new AgentRuntimeError('The remaining steps need this review. You can leave and return while intake runs.');
      action.intakeDeferred=true;
      action.status='suspended';action.updatedAt=new Date().toISOString();action.revision=(action.revision??0)+1;
      delete task.currentActionId;task.status='active';plan.currentStep=next.id;
    },receipt);
  }

  async linkParkedReview(id:string,taskId:string,actionId:string,review:ReviewReference,values:Record<string,unknown>){
    return this.changeComposition(id,taskId,undefined,async task=>{
      const action=task.actions.find(a=>a.actionId===actionId);
      if(!action?.intakeDeferred||action.status!=='suspended'||task.composition?.status!=='running'||
         !actionInComposition(action,task.composition)||object(values.vendorCandidate).url!==object(action.workingValues.vendorCandidate).url)
        throw new AgentRuntimeError('This background review no longer belongs to the selected product.');
      await this.checkActionReview(action,review);
      action.review=review;action.workingValues={...action.workingValues,...values,nativeReview:review};
      action.updatedAt=new Date().toISOString();action.revision=(action.revision??0)+1;
    });
  }

  async rejectComposition(id:string,taskId:string,expectedRevision:number,receipt:{key:string;payload:unknown}){
    return this.changeComposition(id,taskId,expectedRevision,async task=>{if(!task.composition||!['proposed','blocked'].includes(task.composition.status)||task.currentActionId)throw new AgentRuntimeError('This journey is already in native review.');task.composition.status='rejected';},receipt);
  }
  async recordCompositionReturn(id:string,taskId:string,actionId:string,payload:CompositionReturn){
    const state=await this.get(id),task=state.tasks.find(t=>t.taskId===taskId),prior=task?.actions.find(a=>a.actionId===actionId);
    if(prior?.compositionReturn)return state;
    return this.changeComposition(id,taskId,undefined,async task=>{const action=task.actions.find(a=>a.actionId===actionId);if(!action?.compositionStep||action.status!=='result-ready'||!action.boundResult)throw new AgentRuntimeError('A verified native result is required for composition return.');action.compositionReturn=structuredClone(payload);});
  }
  async completeCompositionStep(id:string,taskId:string,actionId:string,inputRevisions:Record<string,string>){
    return this.changeComposition(id,taskId,undefined,async(task,state)=>{
      const plan=task.composition!,action=task.actions.find(a=>a.actionId===actionId),index=plan.steps.findIndex(s=>s.id===action?.compositionStep),step=plan.steps[index];
      if(plan.status!=='running'||!step||!action?.boundResult||!action.compositionReturn||action.status!=='result-ready')throw new AgentRuntimeError('The composition step has no verified native completion.');
      step.status='completed';step.result=structuredClone(action.boundResult);step.inputRevisions=inputRevisions;
      const available=plan.steps.filter(s=>s.status==='pending'&&readyForReview(plan,s.id));
      const parked=(id:string)=>task.actions.find(a=>a.compositionStep===id&&a.intakeDeferred&&a.status==='suspended'&&actionInComposition(a,plan));
      const next=available.find(s=>!parked(s.id))??available.find(s=>parked(s.id)?.review)??available[0];
      if(next){
        await this.apply(state,{type:'consume-result',taskId,actionId},await this.lifecycle());
        plan.currentStep=next.id;
        const resume=parked(next.id);
        if(resume){
          resume.status='pending';resume.updatedAt=new Date().toISOString();resume.revision=(resume.revision??0)+1;
          task.currentActionId=resume.actionId;task.status='waiting';
        }
      }
    });
  }
  async finishComposition(id:string,taskId:string,actionId:string){
    return this.changeComposition(id,taskId,undefined,async(task,state)=>{const plan=task.composition!,action=task.actions.find(a=>a.actionId===actionId);if(!plan.steps.every(step=>step.status==='completed')||!action?.continuation)throw new AgentRuntimeError('The original native continuation is not ready.');await this.apply(state,{type:'consume-result',taskId,actionId},await this.lifecycle());plan.status='completed';delete plan.currentStep;});
  }
  /** Persist a durable chat-objective journey on the active task. Idempotent by
   * receipt key: replaying the same command returns the stored state unchanged. */
  async storePromptJourney(id:string,taskId:string,expectedRevision:number,plan:import('./PromptJourney.js').PromptJourneyPlan,receipt:{key:string;payload:unknown}){
    return this.changeComposition(id,taskId,expectedRevision,async task=>{
      const old=task.promptJourney;
      if(old&&old.id!==plan.id)throw new AgentRuntimeError('This task already carries a different journey objective.');
      if(old&&plan.revision<old.revision)throw new AgentRuntimeError('The journey plan is older than the stored revision.');
      task.promptJourney=structuredClone(plan);
    },receipt);
  }

  private async checkDeclaration(capabilityId: string, surfaceId: string): Promise<void> {
    const catalogue = await loadCapabilityCatalogueDir(capabilitiesPath, new Set<string>(AGENT_ALLOWED_TOOLS));
    const capability = catalogue.capabilities.find(capability => capability.capability_id === capabilityId);
    if (!capability) throw new AgentRuntimeError('The requested capability is not declared in the admitted catalogue.', 422);
    if (!loadDefaultSurfacesRegistry(this.ctx.schemaDir).get(surfaceId)) throw new AgentRuntimeError('The requested surface is not registered.', 422);
    if (!Array.isArray(capability.surfaces) || !capability.surfaces.includes(surfaceId))
      throw new AgentRuntimeError('The capability does not declare this interaction surface.', 422);
  }
  private async readable(id: string) {
    const record = await this.ctx.store.get(id);
    if (!record) throw new AgentRuntimeError('A result source is missing or changed.');
    if (this.ctx.authorizationService && !await this.ctx.authorizationService.canAccess(this.actor, 'read', record))
      throw new AgentRuntimeError('Result source access denied.', 403);
    return record;
  }
  private async readReview(review: ReviewReference) {
    const record = await this.readable(review.draftId), draft = object(record.payload), compiled = object(draft.compiled);
    if (draft.kind !== 'form-draft' || draft.actor !== this.actor) throw new AgentRuntimeError('This native review does not belong to this actor.', 403);
    if (draft.revision !== review.revision || compiled.reviewHash !== review.reviewHash) throw new AgentRuntimeError('The native review changed. Reload the current review.');
    return { draft, compiled };
  }
  /** Server-only recovery after a transaction has definitively rolled back.
   * An uncertain or committed transaction must retain its original save. */
  async restoreUncommittedReview(id:string,taskId:string,actionId:string,review:ReviewReference,outcome:import('../transactions/contract.js').TransactionResult,message:string){
    if(outcome.status!=='not-committed')throw new AgentRuntimeError('The original save outcome must be resolved before returning to the viewer.');
    return this.locked(id,async()=>{
      const stored=await this.load(id);if(!stored)throw new AgentRuntimeError('Conversation task state not found.',404);
      const task=stored.state.tasks.find(t=>t.taskId===taskId),action=task?.actions.find(a=>a.actionId===actionId);
      if(stored.state.activeTaskId!==taskId||task?.currentActionId!==actionId||action?.status!=='saving'||contentHash(action.review)!==contentHash(review))throw new AgentRuntimeError('The native save changed before rollback recovery.');
      const native=await this.readReview(review);if(native.draft.status==='accepted')throw new AgentRuntimeError('An accepted decision cannot be returned to pending.');
      action.status='pending';task.status='waiting';action.workingValues={...action.workingValues,saveError:message};
      action.updatedAt=task.updatedAt=stored.state.updatedAt=new Date().toISOString();action.revision=(action.revision??0)+1;stored.state.revision++;
      await this.write(id,stored);return stored.state;
    });
  }
  private async checkActionReview(action:RuntimeAction,review:ReviewReference){
    const native=await this.readReview(review);
    if(action.adapterId&&object(native.draft.input).adapter!==(await interactionAdapter(this.ctx,action.adapterId)).nativeReviewAdapter)throw new AgentRuntimeError('This native review is not admitted by the interaction adapter.',422);
    return native;
  }
  private async recordResult(action: RuntimeAction, result: NonNullable<RuntimeAction['result']>): Promise<void> {
    if (result.kind === 'selection') {
      for (const source of result.records) {
        const record = await this.readable(source.recordId);
        if (token(record) !== source.revision) throw new AgentRuntimeError('A selected record changed. Review it again.');
      }
    } else if (result.kind === 'accepted-draft') {
      if (!action.review || contentHash(action.review) !== contentHash(result.review)) throw new AgentRuntimeError('This saved result does not match the action\'s native review.');
      const { draft, compiled } = await this.readReview(result.review);
      if(action.adapterId&&object(draft.input).adapter!==(await interactionAdapter(this.ctx,action.adapterId)).nativeReviewAdapter)throw new AgentRuntimeError('The saved review is not admitted by this interaction adapter.',422);
      if (draft.status !== 'accepted') throw new AgentRuntimeError('The native review has not finished saving.');
      action.resolvedResult = structuredClone(object(compiled.result));
    }
    if(action.adapterId){const bound=await bindInteractionResult(this.ctx,this.actor,action.adapterId,result,action.resolvedResult);if(bound)action.boundResult=bound}
    action.result = result;
  }
}
