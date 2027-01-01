import {draftEdits,type DraftRequest} from './PiDraft.js';
import {portableSchema} from '../schema/portableSchema.js';
import {readJourneyView} from '../journeys/JourneyViewService.js';
import {taskJourneyDefinition} from '../journeys/TaskJourneyDefinition.js';
import type {AppContext} from '../server.js';
import type {ActivePolicyScope} from '../policy/types.js';
import {AgentRuntimeError,AgentTaskRuntime,componentActionsConnected} from './AgentTaskRuntime.js';
import {interactionAdapter,adapterForAction,type InteractionAdapter} from './InteractionAdapters.js';
import type {MaterialTaskCompile} from './MaterialTaskService.js';
import {object} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {join} from 'node:path';
import {interactionHandlers} from './InteractionHandlers.js';
import {readAgentTask,projectAgentTask} from './TaskProjection.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {nativeProposalContract,validateNativeProposal,validateNativeProposalRequest,validateNativeUserOperation,nativeOperationDispatch,NATIVE_AI_PROFILE,NATIVE_CONTEXT_SCHEMA} from './NativeProposal.js';
import {resolveOperationConsent} from './OperationConsent.js';
import {WORKING_SCHEMA} from '../analysis/WorkingAnalysis.js';
import {inspectComponentContinuation,readContinuationSource,CONTINUATION_SCHEMA,type ContinuationNativeOwner,type ComponentLifecycle} from './ComponentContinuation.js';
import {discoverComponents} from './ComponentCatalogue.js';
import {nativeSourceTools,mergeReadTools} from '../retrieval/SourceTools.js';
import type {NativeReadTools} from '../ai/NativeReadTools.js';
import type {RuntimeTask,RuntimeAction,ChatTurn} from './types.js';

/** Native adapters own compilation and scientific writes. This dispatcher owns
 * admission/restoration only; adding a declaration never makes an adapter live. */
export interface InteractionHandler extends ContinuationNativeOwner {
 initialIntent?(prompt:string):unknown;
 entrySummary?(id:string):Promise<string[]>;
 performOperation?(id:string,input:unknown):Promise<unknown>;
 operationScope?(id:string):Promise<ActivePolicyScope>;
 workingAnalysis?(id:string):Promise<unknown>;
 workingEvidence?(id:string,input?:unknown):Promise<unknown>;
 chatReadTools?(id:string,snapshot?:Record<string,unknown>):Promise<import('../ai/NativeReadTools.js').NativeReadTools|null>;
 revise?(id:string,input:unknown):Promise<unknown>;
 chatContext?(id:string):Promise<Record<string,unknown>>;
 restoreRead?(id:string):Promise<unknown>;
 start(input:unknown):Promise<unknown>;
 startPorts?(input:Record<string,unknown>):Promise<unknown>;
 compileReview?(conversationId:string,input:unknown):Promise<unknown>;
 reject?(conversationId:string,input:unknown):Promise<unknown>;
 review(conversationId:string):Promise<unknown>;
 update?(conversationId:string,input:unknown):Promise<unknown>;
 select?(conversationId:string,input:unknown):Promise<unknown>;
 save?(conversationId:string,input:unknown):Promise<unknown>;
 advance?(conversationId:string,input:unknown):Promise<unknown>;
 dependency?(conversationId:string,input:unknown):Promise<unknown>;
}
export type InteractionOperation=Exclude<keyof InteractionHandler,'start'|'startPorts'|'chatReadTools'|'verifyReusableOutput'|'inspectEntry'|'prepareTransitionEntry'|'operationScope'|'initialIntent'|'entrySummary'>;
export class InteractionController {
 private readonly handlers:Record<string,InteractionHandler>;
 private readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string,private readonly compile?:MaterialTaskCompile){

  this.runtime=new AgentTaskRuntime(ctx,root,actor);
  this.handlers=Object.fromEntries(Object.entries(interactionHandlers).map(([id,factory])=>[id,factory(ctx,root,actor,compile)]));
 }
 private readHandler(spec:InteractionAdapter){
  if(!this.ctx.sourceReads)return this.handlers[spec.restoration]!;
  const source=this.ctx.sourceReads.contextualStore(this.actor,this.actor);
  const ctx={...this.ctx,store:new Proxy(this.ctx.store,{get(target,key){
    if(key==='get'||key==='list'||key==='exists'||key==='withCommittedSnapshot')return Reflect.get(source,key);
    const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
  }})};
  return interactionHandlers[spec.restoration]!(ctx,this.root,this.actor,this.compile);
 }
 private async handler(id:string){
  const spec=await interactionAdapter(this.ctx,id),handler=this.handlers[spec.restoration];
  if(!handler)throw new AgentRuntimeError('The declared interaction has no installed native handler.',503);
  return handler;
 }
 async nativeProposalContract(id:string){
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===state.activeTaskId),action=task?.actions.find(a=>a.actionId===task.currentActionId);
  return action?.adapterId?nativeProposalContract(this.ctx,action.adapterId,await interactionAdapter(this.ctx,action.adapterId)):null;
 }
 private async continuation(id:string,task:RuntimeTask,action:RuntimeAction,spec:InteractionAdapter,owner:InteractionHandler,activePosition?:{taskId:string|null;actionId:string|null}){
  const catalogue=spec.discovery?.continuation?await discoverComponents(this.ctx):{components:[]};
  const current=catalogue.components.find(component=>component.id===action.adapterId);
  if(spec.discovery?.continuation&&(!current?.availability.installed||contentHash(current.contract?.continuation)!==contentHash(spec.discovery.continuation)))throw new AgentRuntimeError('The native continuation changed while this request was being prepared. Read its current state.',409);
  return inspectComponentContinuation({ctx:this.ctx,actor:this.actor,conversationId:id,task,action,spec,catalogue,owner,...(activePosition?{activePosition}:{}),destinationOwner:component=>{
   const restoration=catalogue.components.find(c=>c.id===component)?.restoration;
   return restoration&&Object.hasOwn(this.handlers,restoration)?this.handlers[restoration]:undefined;
  }});
 }
 /** Explicit read-only access to a producer, including a consumed action.
  * Inspection never changes the active task/owner or restores a working form. */
 async continuationContext(id:string,source:{taskId:string;actionId:string}){
  if(!this.ctx.validator.validateWithSchema(source,{type:'object',additionalProperties:false,required:['taskId','actionId'],properties:{taskId:{type:'string',minLength:1},actionId:{type:'string',minLength:1}}}).valid)throw new AgentRuntimeError('Choose an exact producer task and action.',400);
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===source.taskId),action=task?.actions.find(a=>a.actionId===source.actionId),active=state.tasks.find(t=>t.taskId===state.activeTaskId);
  if(!task||!action?.adapterId)throw new AgentRuntimeError('The producer is unavailable in this conversation.',404);
  const spec=await interactionAdapter(this.ctx,action.adapterId);
  return this.continuation(id,task,action,spec,this.handlers[spec.restoration]!,{taskId:state.activeTaskId??null,actionId:active?.currentActionId??null});
 }
 async componentContext(id:string,raw:unknown){
  const schema='https://computable-lab.com/schema/computable-lab/workflow/component-transition.schema.yaml#/$defs/source';
  if(!this.ctx.validator.validate(raw,schema).valid)throw new AgentRuntimeError('Choose an exact producer task and action.',400);
  const source=raw as {taskId:string;actionId:string;consumerActionId?:string},state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===source.taskId),action=task?.actions.find(a=>a.actionId===source.actionId);
  if(!action?.adapterId)throw new AgentRuntimeError('The component is unavailable in this conversation.',404);
  const spec=await interactionAdapter(this.ctx,action.adapterId);
  const consumer=source.consumerActionId?task!.actions.find(a=>a.actionId===source.consumerActionId):undefined;
  if(source.consumerActionId&&consumer?.componentTransition?.sourceActionId!==action.actionId)throw new AgentRuntimeError('The consumer did not select this producer.',422);
  const lifecycle=consumer?await this.frozenContinuation(id,task!,action,consumer):await this.continuationContext(id,{taskId:source.taskId,actionId:source.actionId});
  return {source:{...source,component:action.adapterId,title:spec.discovery!.title,status:action.status},lifecycle,currentRoute:projectAgentTask(this.ctx,state).projection.route,resumeAvailable:action.status==='suspended'&&Boolean((task!.currentActionId??task!.context.componentSourceActionId)&&componentActionsConnected(task!,action.actionId,String(task!.currentActionId??task!.context.componentSourceActionId))),inspectionRoute:'/agent/inspect/'+[id,source.taskId,source.actionId].map(encodeURIComponent).join('/')+'?'+new URLSearchParams({agentConversation:id,agentTask:source.taskId,agentInspect:source.actionId,...(source.consumerActionId?{forActionId:source.consumerActionId}:{})}),outputLabels:Object.fromEntries(Object.entries(spec.outputs).map(([key,value])=>[key,value.meaning]))};
 }
 private async frozenContinuation(id:string,task:RuntimeTask,source:RuntimeAction,consumer:RuntimeAction){
  const metadata=consumer.componentTransition!;
  const {result:_selection,...rest}=source;
  const pinned={...rest,workingValues:{...source.workingValues,lastAccepted:null,receipts:Object.values(metadata.outputs).map(output=>({review:output.receipt}))}};
  const spec=await interactionAdapter(this.ctx,source.adapterId!);
  return this.continuation(id,task,pinned,spec,this.handlers[spec.restoration]!);
 }
 async transition(id:string,raw:unknown,chat?:{messageId:string;delivery:NonNullable<ChatTurn['delivery']>}){
  const schema='https://computable-lab.com/schema/computable-lab/workflow/component-transition.schema.yaml';
  if(!this.ctx.validator.validate(raw,schema).valid)throw new AgentRuntimeError('Invalid component transition request.',400);
  const input=raw as {taskId:string;sourceActionId:string;transitionId:string;contractHash:string;evidenceHash:string};
  await this.runtime.get(id);
  return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),async()=>{
   const state=await this.runtime.transitionComponent(id,raw,async(state,replay)=>{
    const task=state.tasks.find(t=>t.taskId===input.taskId)!,source=task.actions.find(a=>a.actionId===input.sourceActionId)!;
    const sourceSpec=await interactionAdapter(this.ctx,source.adapterId!),declaration=sourceSpec.discovery?.continuation?.destinations.find(d=>d.id===input.transitionId);
    if(!declaration)throw new AgentRuntimeError('Choose a declared next component.',422);
    const lifecycle=replay?await this.frozenContinuation(id,task,source,replay):await this.continuation(id,task,source,sourceSpec,this.handlers[sourceSpec.restoration]!);
    const destination=lifecycle.destinations.find(d=>d.id===input.transitionId);
    if(lifecycle.contractHash!==input.contractHash)throw new AgentRuntimeError('The component contract changed. Review its declared entry again.');
    if(destination?.status!=='ready'||!destination.transitionSupported)throw new AgentRuntimeError(destination?.diagnostic??'This destination has no native transition entry.',destination?.status==='forbidden'?403:422);
    if(replay&&replay.componentTransition?.evidenceHash!==input.evidenceHash||!replay&&destination.evidenceHash!==input.evidenceHash)throw new AgentRuntimeError('The selected component inputs changed. Review their saved versions again.');
    const spec=await interactionAdapter(this.ctx,destination.component),handler=this.handlers[spec.restoration]!;
    const entry=replay?{input:replay.input,workingValues:replay.workingValues}:await handler.prepareTransitionEntry!({inputs:destination.inputs,source,task,conversationId:id});
    const actionId=replay?.actionId??'component-'+contentHash([task.taskId,source.actionId,input.transitionId,input.contractHash,destination.inputs]).slice(0,32);
    const metadata=replay?.componentTransition??{sourceActionId:source.actionId,transitionId:input.transitionId,contractHash:input.contractHash,evidenceHash:input.evidenceHash,inputs:destination.inputs,sources:[...Object.values(lifecycle.acceptedOutputs).flatMap(o=>o.sources??[]),...destination.sources],outputs:Object.fromEntries(Object.values(declaration.bindings).map(port=>[port,lifecycle.acceptedOutputs[port]!]))};
    // Use the same registered route projection as ordinary native entry before
    // committing metadata, so an invalid native entry cannot strand the task.
    const candidate:RuntimeAction={actionId,capabilityId:spec.capability,surfaceId:spec.surface,adapterId:destination.component,input:entry.input,workingValues:entry.workingValues,status:'pending',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
    projectAgentTask(this.ctx,{...state,activeTaskId:task.taskId,tasks:state.tasks.map(t=>t.taskId===task.taskId?{...t,status:'waiting',currentActionId:actionId,actions:[...t.actions.filter(a=>a.actionId!==actionId),candidate]}:t)});
    return {actionId,capabilityId:spec.capability,surfaceId:spec.surface,...entry,metadata};
   },chat);
   return projectAgentTask(this.ctx,state);
  });
 }
 async resumeComponent(id:string,raw:unknown){
  await this.runtime.get(id);
  return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),async()=>projectAgentTask(this.ctx,await this.runtime.resumeComponent(id,raw,async(state,target)=>{
   const task=state.tasks.find(t=>t.actions.includes(target))!,spec=await interactionAdapter(this.ctx,target.adapterId!),owner=this.handlers[spec.restoration]!,acl=await this.ctx.authorizationService.buildAclSnapshot();
   if(target.componentTransition){
    const source=task.actions.find(a=>a.actionId===target.componentTransition!.sourceActionId)!,lifecycle=await this.frozenContinuation(id,task,source,target),destination=lifecycle.destinations.find(d=>d.id===target.componentTransition!.transitionId);
    if(lifecycle.contractHash!==target.componentTransition.contractHash||destination?.status!=='ready')throw new AgentRuntimeError(destination?.diagnostic??'The retained input contract changed; inspect its saved evidence.',destination?.status==='forbidden'?403:409);
   }
   if(!owner.inspectEntry)throw new AgentRuntimeError('This component cannot restore its retained entry.',422);
   await owner.inspectEntry(target.componentTransition?.inputs??{},{acl,action:target});
  })));
 }
  async piDraft(request: DraftRequest) {
    const { conversationId: id, taskId, actionId, mode, operation, input = {} } = request;
    const state = await this.runtime.get(id),
      task = state.tasks.find((t) => t.taskId === state.activeTaskId);
    const action = task?.actions.find((a) => a.actionId === task.currentActionId);
    if (
      !task ||
      task.taskId !== taskId ||
      !action?.adapterId ||
      action.actionId !== actionId ||
      action.status !== 'pending' ||
      task.composition?.status === 'running'
    )
      throw new AgentRuntimeError('Reopen the active draft before continuing.', 409);
    const component = action.adapterId,
      spec = await interactionAdapter(this.ctx, component),
      handler = await this.handler(component);
    if (!spec.discovery?.aiContext || !handler.chatContext || !handler.operationScope)
      throw new AgentRuntimeError('Use the native review for this component.', 422);
    const scope = await handler.operationScope(id);
    const snapshot = await handler.chatContext(id);
    if (
      !snapshot.proposalBasis ||
      !this.ctx.validator.validate(snapshot, spec.discovery.aiContext.schema).valid
    )
      throw new AgentRuntimeError('No verified draft snapshot is available.', 409);
    if (request.document) {
      const fields = object(snapshot.fields),
        source = object(fields.source);
      const { recordId, version, evidence } = request.document;
      if (
        source.reviewId !== recordId ||
        object(object(source.pin).revisionRef).id !== version ||
        (evidence &&
          (!Array.isArray(fields.passages) || !fields.passages.some((p) => object(p).id === evidence)))
      )
        throw new AgentRuntimeError('The selected paper, edition or passage changed. Reopen the draft.', 409);
    }
    const basis = contentHash([
      this.actor,
      id,
      taskId,
      actionId,
      state.revision,
      component,
      request.document ?? null,
      snapshot.proposalBasis,
    ]);
    if (mode !== 'describe' && basis !== request.basis)
      throw new AgentRuntimeError('Draft changed. Describe it again.', 409);
    const reads = await this.chatReadTools(id, {
      ...snapshot,
      lifecycle: await this.continuation(id, task, action, spec, handler),
    });
    if (mode === 'inspect') {
      if (!reads || !operation || !spec.discovery.aiContext.readTools?.some((t) => t.name === operation))
        throw new AgentRuntimeError('Unknown draft inspection.', 422);
      const data = await reads.execute(operation, input);
      await reads.verifyCurrent();
      return { component, basis, data };
    }
    const edits = draftEdits(spec);
    const expectedVersion =
      object(snapshot.fields).expectedVersion ?? object(snapshot.workingAnalysis).version;
    if (mode === 'apply' || mode === 'validate') {
      if (!operation || !edits.some((op) => op.id === operation))
        throw new AgentRuntimeError('This operation is outside draft editing.', 403);
      await reads?.verifyCurrent();
      const intent = { ...(expectedVersion !== undefined ? { expectedVersion } : {}), ...input, operation };
      if (intent.expectedVersion !== expectedVersion)
        throw new AgentRuntimeError('Draft version changed. Describe it again.', 409);
      validateNativeProposal(this.ctx, spec, intent);
      if (mode === 'validate') {
        const consent = await resolveOperationConsent(
          this.ctx,
          { component, operation },
          { actor: this.actor, scope, trigger: 'user-request' },
        );
        if (!consent.automaticPathEligible)
          throw new AgentRuntimeError('This draft operation requires native review.', 403);
        return { component, basis, intent, requiresConfirmation: true };
      }
      const result = await this.dispatch(id, 'performOperation', {
        taskId,
        actionId,
        expectedRevision: state.revision,
        requestId: 'pi-' + contentHash([basis, intent]),
        intent,
      });
      const working = object(object(result).working);
      return {
        component,
        operation,
        status: 'draft updated',
        draftSaved: true,
        draftVersion: object(working.draft).version ?? working.version,
        published: false,
      };
    }
    const operations = await Promise.all(
      edits.map(async (op) => {
        const consent = await resolveOperationConsent(
          this.ctx,
          { component, operation: op.id },
          { actor: this.actor, scope, trigger: 'user-request' },
        );
        const payload = object(this.ctx.validator.getSchema(op.payloadSchema!)?.schema);
        const userFields = (keys: string[]) =>
          keys.filter((k) => !['operation', 'expectedVersion'].includes(k));
        return {
          operation: op.id,
          requiredInput: userFields(Array.isArray(payload.required) ? payload.required : []),
          inputFields: userFields(Object.keys(object(payload.properties))),
          effects: op.effects,
          available: consent.automaticPathEligible,
          requires: consent.automaticPathEligible
            ? 'Confirm unpublished draft edit'
            : consent.reasons.filter((r) => r.disposition !== 'allow').map((r) => r.reason),
        };
      }),
    );
    return {
      basis,
      component,
      selectedDocument: request.document,
      snapshot,
      operations,
      inspections: reads?.definitions
        .filter((t) => spec.discovery?.aiContext?.readTools?.some((r) => r.name === t.function.name))
        .map((t) => t.function),
      ...(operation && edits.some((op) => op.id === operation)
        ? { schema: portableSchema(this.ctx, [edits.find((op) => op.id === operation)!.payloadSchema!]) }
        : {}),
    };
  }
 async chatContext(id:string){
  const state=await this.runtime.get(id),task=state.tasks.find(task=>task.taskId===state.activeTaskId),action=task?.actions.find(action=>action.actionId===(task.currentActionId??task.context.componentSourceActionId));
  if(!action?.adapterId)return null;
  const spec=await interactionAdapter(this.ctx,action.adapterId),handler=this.readHandler(spec),definition=taskJourneyDefinition(task!);
  if(!task!.currentActionId&&action.status==='consumed')return {component:action.adapterId,readOnly:true,lifecycle:await this.continuation(id,task!,action,spec,handler)};
  const native=handler.chatContext?await handler.chatContext(id):{fields:object(action.workingValues.fields),review:action.review??null};
  if(spec.discovery?.conformanceProfile===NATIVE_AI_PROFILE&&!this.ctx.validator.validate(native,NATIVE_CONTEXT_SCHEMA).valid)throw new AgentRuntimeError('The component is missing required native evidence fields.',503);
  if(spec.discovery?.aiContext&&!this.ctx.validator.validate(native,spec.discovery.aiContext.schema).valid)throw new AgentRuntimeError('The component AI evidence snapshot does not match its declared contract.',503);
  const lifecycle=await this.continuation(id,task!,action,spec,handler);
  return {component:action.adapterId,...native,lifecycle,...(native.modelContext?{modelContext:{...object(native.modelContext),lifecycle}}:{}),...(definition?{journey:await readJourneyView(this.ctx,this.root,this.actor,definition,{conversationId:id,taskId:task!.taskId})}:{})};
 }
 async chatReadTools(id:string,snapshot?:Record<string,unknown>){
  const state=await this.runtime.get(id),task=state.tasks.find(task=>task.taskId===state.activeTaskId),action=task?.actions.find(action=>action.actionId===(task.currentActionId??task.context.componentSourceActionId));
  if(!action?.adapterId)return null;
  const spec=await interactionAdapter(this.ctx,action.adapterId),declared=spec.discovery?.aiContext?.readTools??[];
  const readOnly=!task!.currentActionId&&action.status==='consumed',strict=!readOnly&&spec.discovery?.conformanceProfile===NATIVE_AI_PROFILE;
  if(!declared.length&&!strict&&!spec.discovery?.continuation&&!spec.discovery?.sourceRetrieval)return null;
  const handler=this.readHandler(spec),tools=readOnly?null:await handler.chatReadTools?.(id,snapshot)??null;
  if(strict&&!tools)throw new AgentRuntimeError('The component has no current-source verifier.',503);
  if(tools&&typeof tools.verifyCurrent!=='function')throw new AgentRuntimeError('The component has no native inspection source verifier.',503);
  if(tools&&(new Set(tools.definitions.map(tool=>tool.function.name)).size!==tools.definitions.length||tools.definitions.some(tool=>tool.function.name==='agent_intent')))throw new AgentRuntimeError('The component inspection tool names conflict with native proposal transport.',503);
  if(tools?.definitions.some(tool=>!declared.some(item=>item.name===tool.function.name)))throw new AgentRuntimeError('The component offered an undeclared AI inspection tool.',503);
  const nativeTools:NativeReadTools|null=tools?{definitions:tools.definitions,verifyCurrent:()=>tools.verifyCurrent(),execute:async(name:string,args:Record<string,unknown>)=>{
   const definition=tools.definitions.find(tool=>tool.function.name===name);
   if(!definition||!this.ctx.validator.validateWithSchema(args,definition.function.parameters).valid)throw new AgentRuntimeError('Invalid arguments for the declared native inspection tool.',400);
   return tools.execute(name,args);
  }}:null;
  const withSourceTools=(reads:NativeReadTools|null)=>{
   if(!spec.discovery?.sourceRetrieval)return reads;
   const verifySourceTask=async()=>{
    const fresh=await this.runtime.get(id),current=fresh.tasks.find(t=>t.taskId===fresh.activeTaskId),selected=current?.actions.find(a=>a.actionId===(current.currentActionId??current.context.componentSourceActionId));
    if(current?.taskId!==task!.taskId||selected?.actionId!==action.actionId||selected.revision!==action.revision)throw new AgentRuntimeError('The native source discussion changed. Read its current state.',409);
   };
   return mergeReadTools(reads,nativeSourceTools(this.ctx,this.actor,spec.discovery.sourceRetrieval.tools,verifySourceTask,{transport:'native',component:action.adapterId!,componentVersion:spec.discovery.version}));
  };
  if(!spec.discovery?.continuation)return withSourceTools(nativeTools);
  const initial=snapshot??await this.chatContext(id),lifecycle=object(initial?.lifecycle) as unknown as ComponentLifecycle;
  if(!this.ctx.validator.validate(lifecycle,CONTINUATION_SCHEMA+'#/$defs/snapshot').valid)throw new AgentRuntimeError('Read the current native lifecycle context before continuation inspection.',409);
  const inspectDefinition={type:'function' as const,function:{name:'inspect_component_continuation',description:'Read verified saved outputs, destination readiness, or one declared destination contract. Never navigates, accepts, saves or executes.',parameters:{type:'object',additionalProperties:false,required:['section'],properties:{section:{enum:['completion','destinations','destination']},destination:{type:'string'}},allOf:[{if:{properties:{section:{const:'destination'}}},then:{required:['destination']}}]}}};
  if(nativeTools?.definitions.some(d=>d.function.name===inspectDefinition.function.name))throw new AgentRuntimeError('Native inspection conflicts with the shared continuation tool.',503);
  const verifyCurrent=async()=>{
   await nativeTools?.verifyCurrent();
   const fresh=await this.runtime.get(id),current=fresh.tasks.find(t=>t.taskId===fresh.activeTaskId),selected=current?.actions.find(a=>a.actionId===(current.currentActionId??current.context.componentSourceActionId));
   if(current?.taskId!==task!.taskId||selected?.actionId!==action.actionId)throw new AgentRuntimeError('The native continuation changed while this request was being prepared. Read its current state.',409);
   const acl=await this.ctx.authorizationService.buildAclSnapshot();
   for(const source of [...Object.values(lifecycle.acceptedOutputs).flatMap(o=>o.sources??[]),...lifecycle.destinations.flatMap(d=>d.sources)])await readContinuationSource(this.ctx,this.actor,source.recordId,source.revision,acl);
   const refreshed=await this.continuation(id,current!,selected!,spec,handler);
   if(contentHash(refreshed)!==contentHash(lifecycle))throw new AgentRuntimeError('Continuation readiness changed while this request was being prepared. Read its current state.',409);
  };
  return withSourceTools({definitions:[...(nativeTools?.definitions??[]),inspectDefinition],verifyCurrent,execute:async(name:string,args:Record<string,unknown>)=>{
   if(name!==inspectDefinition.function.name){if(!nativeTools)throw new AgentRuntimeError('Choose a declared native inspection tool.',400);await verifyCurrent();return nativeTools.execute(name,args)}
   if(!this.ctx.validator.validateWithSchema(args,inspectDefinition.function.parameters).valid)throw new AgentRuntimeError('Invalid continuation inspection arguments.',400);
   await verifyCurrent();
   if(args.section==='completion')return {pendingReview:lifecycle.pendingReview,acceptedOutputs:lifecycle.acceptedOutputs,completion:lifecycle.completion,execution:lifecycle.execution,position:lifecycle.position};
   if(args.section==='destinations')return lifecycle.destinations;
   const destination=lifecycle.destinations.find(d=>d.id===args.destination);
   if(!destination)throw new AgentRuntimeError('Choose a declared destination.',400);
   const catalogue=await discoverComponents(this.ctx,{componentId:destination.component});
   await verifyCurrent();return {readiness:destination,component:catalogue.components[0]??null};
  }});
 }
 async get(id:string):Promise<Awaited<ReturnType<typeof readAgentTask>>>{
  let state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===state.activeTaskId);
  if(task?.composition?.status==='running'){const {CompositionService}=await import('./CompositionService.js');return new CompositionService(this.ctx,this.root,this.actor,this.compile).get(id);}
  // Restore and advance a durable chat-objective journey from verified native
  // receipts; reload, tab switch and restart all read through this path.
  if(task?.promptJourney&&task.promptJourney.status!=='completed'&&task.promptJourney.status!=='partial'){
   const {PromptJourneyService}=await import('./PromptJourney.js');
   const progressed=await new PromptJourneyService(this.ctx,this.root,this.actor).progress(id);
   if(progressed.plan)state=progressed.state;
  }
  const action=task?.actions.find(action=>action.actionId===task.currentActionId);if(action?.adapterId){const spec=await interactionAdapter(this.ctx,action.adapterId),handler=this.handlers[spec.restoration];if(handler?.restoreRead){try{return await handler.restoreRead(id) as Awaited<ReturnType<typeof readAgentTask>>}catch(error){
    // A save can finish while this reader waits for the owner's flow lock.
    // Restore the new current owner, rather than report the old owner's scope error.
    const fresh=await this.runtime.get(id),current=fresh.tasks.find(t=>t.taskId===fresh.activeTaskId);
    if(fresh.activeTaskId!==state.activeTaskId||current?.currentActionId!==task?.currentActionId)return this.get(id);
    throw error;
   }}}
  return readAgentTask(this.ctx,this.root,this.actor,id);
 }
 async start(raw:unknown){
  const checked=this.ctx.validator.validate(raw,'https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml#/$defs/interactionStart');if(!checked.valid)throw new AgentRuntimeError('Invalid interaction request.',400);
  const {adapterId,input}=raw as {adapterId:string;input:Record<string,unknown>},checkpoint=object(input.checkpoint);
  if(checkpoint.endpoint&&checkpoint.threadId){
   const state=await this.runtime.attach({binding:{endpoint:checkpoint.endpoint,threadId:checkpoint.threadId,...(checkpoint.scope?{scope:checkpoint.scope}:{})}}),task=state.tasks.find(t=>t.taskId===state.activeTaskId),plan=task?.composition;
   if(plan?.status==='blocked'&&!task?.currentActionId&&plan.steps.every(step=>step.status==='pending'&&!step.result)){
    // A failed, unstarted planner proposal cannot veto an explicit native door.
    // Native admission still validates its original checkpoint and source scope.
    await this.runtime.rejectComposition(state.conversationId,task!.taskId,state.revision,{key:'native-door-'+contentHash({plan:plan.id,raw}),payload:raw});
    return this.nativeStart(raw);
   }
   if(plan&&['proposed','running','blocked'].includes(plan.status)){
    const step=plan.steps.find(s=>s.id===(plan.currentStep??plan.steps[0]?.id));
    if(!step||step.component!==adapterId||contentHash(step.origin)!==contentHash(input))throw new AgentRuntimeError('Use the compiled journey to continue the next planned interaction.');
    const {CompositionService}=await import('./CompositionService.js'),service=new CompositionService(this.ctx,this.root,this.actor,this.compile);
    if(plan.status==='running')return service.get(state.conversationId);
    return service.start(state.conversationId,{taskId:task!.taskId,expectedRevision:state.revision,commandId:'door-'+plan.reviewHash,reviewHash:plan.reviewHash});
   }
  }
  return this.nativeStart(raw);
 }
 async startPorts(adapterId:string,ports:Record<string,unknown>){const handler=await this.handler(adapterId);if(!handler.startPorts)throw new AgentRuntimeError('This adapter has no native composition input owner.',422);return handler.startPorts(ports);}
 /** A compiled surface navigation can open a declared standalone owner in this same chat. */
 async enterChatSurface(component:string,id:string,taskId:string,messageId:string,prompt:string){
  const spec=await interactionAdapter(this.ctx,component);
  if(spec.discovery?.chatEntry!=='compiled-surface')throw new AgentRuntimeError('Component has no direct chat entry.',422);
  const handler=await this.handler(component);
  await this.nativeStart({adapterId:component,input:{taskOwner:{conversationId:id,taskId}}});
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===taskId);
  const intent=handler.initialIntent?.(prompt);
  if(intent)await this.dispatch(id,'performOperation',{taskId,actionId:task?.currentActionId,expectedRevision:state.revision,requestId:'entry-'+messageId,intent});
  return {view:projectAgentTask(this.ctx,await this.runtime.get(id)),notes:await handler.entrySummary?.(id)??[]};
 }
 async nativeStart(raw:unknown){
  const valid=this.ctx.validator.validate(raw,'https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml#/$defs/interactionStart');
  if(!valid.valid)throw new AgentRuntimeError('Invalid interaction request.',400);
  const {adapterId,input}=raw as {adapterId:string;input:unknown};
  const spec=await interactionAdapter(this.ctx,adapterId);
  if(!this.ctx.validator.validate(input,spec.startInputSchema).valid)throw new AgentRuntimeError('Invalid input for this interaction adapter.',400);
  return (await this.handler(adapterId)).start(input);
 }
 async dispatch(id:string,operation:InteractionOperation,input?:unknown){
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===state.activeTaskId);
  if(task?.composition?.status==='running'){const {CompositionService}=await import('./CompositionService.js');return new CompositionService(this.ctx,this.root,this.actor,this.compile).dispatch(id,operation,input);}
  return this.nativeDispatch(id,operation,input);
 }
 async nativeDispatch(id:string,operation:InteractionOperation,input?:unknown){
  const state=await this.runtime.get(id),task=state.tasks.find(task=>task.taskId===(operation==='revise'?object(input).taskId:state.activeTaskId));
  if(!task)throw new AgentRuntimeError('This conversation has no active interaction.');
  const requested=object(input).actionId;
  const action=task.actions.find(action=>action.actionId===(requested??task.currentActionId))??(!requested?task.actions.at(-1):undefined);
  if(!action)throw new AgentRuntimeError('This interaction is no longer available.');
  const adapterId=action.adapterId??await adapterForAction(this.ctx,action.capabilityId,action.surfaceId);
  if(!adapterId)throw new AgentRuntimeError('This interaction has no installed adapter.',422);
  const handler=await this.handler(adapterId);
  if(operation==='performOperation'){
   const spec=await interactionAdapter(this.ctx,adapterId),request=object(input),intent=object(request.intent);
   if(!this.ctx.validator.validate(input,WORKING_SCHEMA+'#/$defs/request').valid||request.taskId!==task.taskId||request.actionId!==action.actionId||action.actionId!==task.currentActionId||action.status!=='pending')throw new AgentRuntimeError('The working operation is not bound to the current task.',409);
   validateNativeUserOperation(this.ctx,spec,intent);const declared=spec.discovery!.operations!.find(op=>op.id===intent.operation)!;
   if(nativeOperationDispatch(spec,declared)!=='performOperation'||!handler.operationScope)throw new AgentRuntimeError('This native operation has no direct admission owner.',422);
   const consent=await resolveOperationConsent(this.ctx,{component:adapterId,operation:intent.operation},{actor:this.actor,scope:await handler.operationScope(id),trigger:'user-request'});
   if(!consent.automaticPathEligible)throw Object.assign(new AgentRuntimeError(consent.reasons.filter(r=>r.disposition!=='allow').map(r=>r.reason).join(' ')||'Use this scientific operation’s review/Save path.',403),{decision:consent});
  }
  if(operation==='compileReview'){
   const spec=await interactionAdapter(this.ctx,adapterId);
   if(spec.discovery?.nativeProposal){
    const request=object(input),intent=object(request.intent),declared=spec.discovery.operations?.find(op=>op.id===intent.operation);
    // Deliberate UI Save can own an operation not exposed to AI proposal tools.
    // The same task/version/payload checks still apply; AI membership is unchanged.
    if(declared?.acceptance==='native-save'&&!spec.discovery.nativeProposal.operations.includes(String(intent.operation))){
     if(!this.ctx.validator.validate(input,'https://computable-lab.com/schema/computable-lab/workflow/native-creation-task.schema.yaml').valid||request.taskId!==task.taskId||request.actionId!==action.actionId||request.expectedRevision!==state.revision||action.actionId!==task.currentActionId||action.status!=='pending')throw new AgentRuntimeError('The scientific Save is not bound to the current task and revision.',409);
     if(!declared.payloadSchema||!this.ctx.validator.validate(intent,declared.payloadSchema).valid)throw new AgentRuntimeError('Invalid scientific Save input.',422);
    }else validateNativeProposalRequest(this.ctx,spec,state,task,action,input);
   }
  }
  const method=handler[operation];if(!method)throw new AgentRuntimeError('This operation is not owned by the native interaction.',422);
  const provenance=this.ctx.actionProvenance;
  if(!provenance?.admits('interaction-controller')||!provenance.policy.journal.interactionOperations.includes(operation))return method.call(handler,id,input);
  const request=object(input),intent=object(request.intent),binding='task/'+id+'/'+task.taskId;
  const scientificSave=operation==='save'&&typeof request.operation==='string'&&provenance.policy.journal.scientificOperations[adapterId]?.includes(request.operation);
  return provenance.withOperation(this.actor,{component:adapterId,operation:String(intent.operation??(scientificSave?request.operation:operation)),key:contentHash([id,task.taskId,action.actionId,operation,input]),values:request,binding},async()=>{
   const result=await method.call(handler,id,input);await provenance.bindCurrent(binding);return result;
  });
 }
}
