import {openQuestions} from '../ai/conversationalClarification.js';
import {clarificationText} from '../ai/clarificationText.js';
import {loadFormulaContext, formulaContext} from '../ai/FormulaContext.js';
import {savedDeckSummaries} from '../ai/deckAddresses.js';
import {normalizeWorkspace, controllerWorkspace, controllerRoute, prepareAssociation, pendingAssociation,
        libraryComponent, prefetchLibrary} from './UniversalController.js';
import {loadProtocolEquipment,loadStepFormulation,offerStepCalculations} from '../ai/protocolEquipment.js';
import {runProcedureContext} from '../ingestion/resolveRunProcedure.js';
import {closingQuestions} from '../ai/closingQuestions.js';
import {draftInspection} from './editorInspection.js';
import { bindDecisions, clarificationForm, isDesignAnswer, taskFacts } from './TaskFacts.js';
import { withTaskInference } from '../ai/taskInference.js';
import {ObjectiveLoop} from './ObjectiveLoop.js';
import {proposeGraph,type GraphFallback} from '../ai/graphFallback.js';
import {ChatCorpus} from '../corpus/ChatCorpus.js';
import {resolveAiProfile} from '../config/types.js';
import {draftDeckObservation} from './draftDeckObservation.js';
import {conversationProjectSource} from './ConversationProject.js';
import {isIntendedUse,projectUse,type ScientificIntent} from './ScientificIntent.js';
import {documentEvidence,type DocumentEvidence} from '../ai/DocumentEvidence.js';
import {documentChat} from '../retrieval/DocumentChat.js';
import { proposalsFor } from '../knowledge/InquiryProposal.js';
import { reasoningScope } from '../knowledge/InquiryIntent.js';
import { committedChat, type WarmRef } from '../ai/warm/ChatWarmup.js';
import {loadDefaultSurfacesRegistry} from '../surfaces/surfaces.js';
import { createSurfaceDiscovery, navigationPrefix, discoveryPolicy, decisionHistoryKey, recentDecisions } from '../ai/surfaceDiscovery.js';
import {loadInteractionAdapters} from './InteractionAdapters.js';
import {currentAction} from '../provenance/ActionContext.js';
import {readableCitationReferences} from '../retrieval/SourceTools.js';
import {withReadActor} from '../security/SourceReadService.js';
import {projectWorkspaceTask} from './WorkspaceTaskEntry.js';
import {CompositionService} from './CompositionService.js';
import {discoverComponents} from './ComponentCatalogue.js';
import type {CompositionProposer} from './compositionTypes.js';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import type {AgentClarificationAnswer,AgentEvent,AgentResult,EditorContext,JourneyCheckpointRef} from '../ai/types.js';
import {isDeckSurface,type AiSurface} from '../ai/systemPrompt.js';
import {PendingIntentStore} from '../ai-threads/PendingIntentStore.js';
import {contentHash,object,token} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {AgentRuntimeError,AgentTaskRuntime} from './AgentTaskRuntime.js';
import {projectAgentTask,readAgentTask} from './TaskProjection.js';
import {publishChatTurn,hasNativeTaskProposal} from './ChatTaskDelivery.js';
import type {AgentTaskState,ChatTurn,ConversationBinding,RuntimeTask} from './types.js';
import type {NativeReadTools} from '../ai/NativeReadTools.js';
import {recordContextFacets} from '../ai/RecordContextFacets.js';

export class ChatTaskService {
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly proposer?:CompositionProposer,private readonly compiler?:import('./MaterialTaskService.js').MaterialTaskCompile){}
 async attach(actor:string,binding:ConversationBinding){
  const state=await new AgentTaskRuntime(this.ctx,this.root,actor).attach({binding});
  await conversationProjectSource(this.ctx,actor,state.binding.scope);
  if(state.tasks.find(t=>t.taskId===state.activeTaskId)?.composition?.status==='running')return new CompositionService(this.ctx,this.root,actor,this.compiler).get(state.conversationId);
  return state.activeTaskId?readAgentTask(this.ctx,this.root,actor,state.conversationId):null;
 }
 async run(actor:string,prompt:string,surface:AiSurface,context:EditorContext,execute:(forward?:(event:AgentEvent)=>void,discussionInstruction?:string,effectiveContext?:EditorContext,nativeReadTool?:NativeReadTools['execute'])=>Promise<AgentResult>,emit:(event:AgentEvent)=>void,submitted?:AgentClarificationAnswer[]):Promise<AgentResult>{
  const provenance=this.ctx.actionProvenance,thread=context.journeyThread,reference=context.agentTaskTurn;
  const work=async()=>{
    const done=this.ctx.scientificWorkspace?.jobs.foreground()
    try{return await withReadActor({userId:actor},()=>this.runCaptured(actor,prompt,surface,context,execute,emit,submitted))}
    finally{done?.()}
  };
  if(!provenance?.admits('chat-task')||!thread||context.materialReturn||context.journeyReturn)return work();
  return provenance.withRequest(actor,{key:thread.messageId,origin:{kind:'chat',endpoint:thread.endpoint,threadId:thread.threadId,messageId:thread.messageId,route:thread.originRoute,...(reference?{conversationId:reference.conversationId,taskId:reference.taskId}:{})},text:prompt,...(reference&&reference.purpose!=='new-task'?{binding:'task/'+reference.conversationId+'/'+reference.taskId,relation:reference.purpose==='revise'?'supersedes' as const:'continues' as const}:{})},work);
 }
 private async runCaptured(actor:string,prompt:string,surface:AiSurface,context:EditorContext,execute:(forward?:(event:AgentEvent)=>void,discussionInstruction?:string,effectiveContext?:EditorContext,nativeReadTool?:NativeReadTools['execute'])=>Promise<AgentResult>,emit:(event:AgentEvent)=>void,submitted?:AgentClarificationAnswer[]):Promise<AgentResult>{
  const thread=context.journeyThread;
  const designSubmission=submitted?.some(isDesignAnswer);
  if(designSubmission && (!thread || context.materialReturn || context.journeyReturn ||
     context.agentTaskTurn?.purpose!=='revise' || context.agentTaskTurn.actionId))
    throw new AgentRuntimeError('Open the current design before answering its questions.',409);
  // Older callers retain their existing contract; the native return controller
  // already owns legacy receipt delivery and must not be replaced by a new turn.
  if(!thread||context.materialReturn||context.journeyReturn)return execute();
  const runtime=new AgentTaskRuntime(this.ctx,this.root,actor);
  let state=await runtime.attach({binding:{endpoint:thread.endpoint,threadId:thread.threadId,...(thread.scope?{scope:thread.scope}:{})}});
  const policy=await this.chatPolicy();
  const reference=context.agentTaskTurn;
  if(reference){
   const checked=this.ctx.validator.validate(reference,'https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml#/$defs/boundTurn');
   if(!checked.valid||reference.conversationId!==state.conversationId)throw new AgentRuntimeError('The turn is not bound to this conversation.',400);
  }
  const followup=Boolean(reference&&reference.purpose!=='new-task');
  const sources:NonNullable<RuntimeTask['chatTurn']>['sources']=[];
  const project=await conversationProjectSource(this.ctx,actor,state.binding.scope);
  context=await normalizeWorkspace(this.ctx,context,project?undefined:state.binding.scope);
  if (project) sources.push(project);
  for(const field of policy.sourceContextFields){
   const id=object(context)[field];if(typeof id!=='string'||!id||sources.some(source=>source.recordId===id))continue;
   const record=await this.ctx.store.get(id),revision=record&&token(record);
   if(!record||!revision)throw new AgentRuntimeError(`The original working record ${id} is unavailable.`);
   if(!await this.ctx.authorizationService.canAccess(actor,'read',record))throw new AgentRuntimeError(`Original working record access denied: ${id}.`,403);
   sources.push({recordId:id,revision,...(object(record.payload).kind==='run'?{placementSnapshot:object(record.payload)}:{})});
  }
  // A run-bound conversation can start on a material page without a mounted
  // deck. Pin its graph before capturing the task and any creation checkpoint.
  if(context.runId && context.runId===state.binding.scope && !context.eventGraphId &&
     !context.activeDeckScope && !context.labwares?.length && surface!=='run-workspace' && surface!=='event-editor'){
   const graphId=sources.find(s=>s.recordId===context.runId)?.placementSnapshot?.methodEventGraphId;
   if(typeof graphId==='string' && graphId){
    const graph=await this.ctx.store.get(graphId),revision=graph&&token(graph);
    if(graph&&revision&&object(graph.payload).kind==='event-graph'&&await this.ctx.authorizationService.canAccess(actor,'read',graph)){
     const labwares=savedDeckSummaries(object(graph.payload).labwares);
     if(labwares.length){
      context={...context,eventGraphId:graphId,labwares};
      if(!sources.some(s=>s.recordId===graphId))sources.push({recordId:graphId,revision});
     }
    }
   }
  }
  const origin=new URL(thread.originRoute,'http://task.invalid');
  if(!thread.originRoute.startsWith('/')||thread.originRoute.startsWith('//'))throw new AgentRuntimeError('The original working surface is unavailable.');
  origin.searchParams.delete('agentConversation');origin.searchParams.delete('agentTask');
  origin.searchParams.delete('agentAction');
  let library:DocumentEvidence|undefined;
  const planningChat = !!project;
  const component=libraryComponent(project?.recordId,state.binding.scope);
  if (!followup && project) {
    origin.searchParams.delete('journeyMap');
    origin.searchParams.delete('journeyStep');
  }
  // Direct recall has a definitive project source. A generic heading like
  // "research question" can otherwise attach unrelated textbook citations.
  const projectRecall=planningChat && /^(?:what(?: is| are|['’]s)|show(?: me)?|list|remind me of) (?:our|my|the|this project['’]s) (?:project(?:['’]s)? )?(?:(?:saved|current|working|active|recorded|main) )?(?:research questions?|hypothes[ie]s|observations?|predictions?|interpretations?|decisions?|open questions?)(?: (?:in|for) this (?:project|study))?[?.!]*$/i.test(prompt.trim().replace(/\s+/g,' '));
  const planningOnly=planningChat && !followup && /^\/plan\s+\S/.test(prompt);
  // Browser navigation normally precedes chat. A direct server request for a
  // registry destination also needs no library search or objective planning.
  const navigationOnly=!followup && discoveryPolicy.enabled &&
    navigationPrefix(prompt) &&
    createSurfaceDiscovery(loadDefaultSurfacesRegistry(this.ctx.schemaDir)).navigation(prompt);
  if(!navigationOnly&&!planningOnly&&!followup&&!projectRecall&&prefetchLibrary(prompt,component)){
    emit({type:'status',message:'Searching saved documents…'});
    const prior=state.tasks.find(t=>t.taskId===state.activeTaskId)?.chatTurn?.sources.filter(s=>s.recordId.startsWith('VPDF-'));
    try{
      const found=await documentChat(this.ctx,actor,prompt,
        component==='add-source'?origin.searchParams.get('document'):null,
        prior?.length===1?prior[0]?.recordId:undefined,
        component);
      library=found.evidence;
      for(const pin of found.pins)if(!sources.some(s=>s.recordId===pin.recordId))sources.push(pin);
    }catch{library={status:'unavailable',documents:[]};}
  }
  // Preserve only answers paired to this task's last delivered questions.
  // The transcript never becomes a binding, an approval, or a native receipt.
  const parent=state.tasks.find(t=>t.taskId===reference?.taskId);
  const previous=parent?.turns?.at(-1)??parent?.chatTurn;
  const requested=context.intendedUse;
  if(requested!==undefined && (!planningChat || !isIntendedUse(requested)))
    throw new AgentRuntimeError('Choose a valid intended use in project chat.',400);
  const scientificIntent:ScientificIntent|undefined = isIntendedUse(requested)
    ? {intendedUse:requested,source:'scientist',originMessageId:thread.messageId}
    : followup ? previous?.scientificIntent : undefined;
  const decisions=parent && !parent.turns?.some(t=>t.messageId===thread.messageId) && reference?.purpose==='revise' && !reference.actionId && submitted?.length
    ? bindDecisions(parent,reference.expectedRevision,submitted)
    : {answers:[],answerBases:[],waiting:[]};
  const {answers,answerBases,waiting}=decisions;
  const requestId=`chat-${contentHash(thread.messageId)}`;
  const discoveryScope=contentHash({...(project ? {project:project.recordId} :
    {surface,path:origin.pathname,project:object(context).projectId}),
    action:followup?reference?.actionId:null,sources:sources.map(s=>[s.recordId,s.revision])});
  const turn:ChatTurn={...(scientificIntent?{scientificIntent}:{}),...(answers.length?{answers,answerBases}:{}),discoveryScope,messageId:thread.messageId,requestHash:contentHash({prompt,surface,context,...(submitted?.length?{submitted}:{})}),phase:'compiling',sources,requestId,prompt,...(followup?{purpose:reference!.purpose as 'continue'|'revise',mode:reference!.actionId||reference!.purpose==='continue'?'dialogue':'preview',...(reference!.actionId?{actionId:reference!.actionId}:{})}:{})};
  // The UI sends live inspection data on each turn. Don't retain the library
  // maps or deck snapshot as the task's original editor context.
  const {deckInspection: _deck, draftDeck: _draft, ...originContext}=context;
  const begin=()=>followup?runtime.beginBoundTurn(state.conversationId,reference!,turn):runtime.beginChat(state.conversationId,{requestId,prompt,context:{...(project?{conversationProjectId:project.recordId}:{}),originRoute:origin.pathname+origin.search+origin.hash,surface,editorContext:structuredClone(originContext)},turn,...(reference?{reference}:{})});
  state=await withFileLock(join(this.root,'_tasks',actor,`${state.conversationId}.flow.lock`),begin);
  emit({type:'agent_task',view:projectAgentTask(this.ctx,state)});
  const task=state.tasks.find(task=>followup?task.taskId===reference!.taskId:task.requestId===requestId)!;
  await this.ctx.actionProvenance?.bindCurrent('task/'+state.conversationId+'/'+task.taskId);
  // Separate from the flow lock: reads and newer turns remain responsive while
  // inference runs, but duplicate HTTP calls cannot execute the same turn twice.
  return withFileLock(join(this.root,'_tasks',actor,`${state.conversationId}.${task.taskId}.${contentHash(thread.messageId).slice(0,16)}.run.lock`),()=>withTaskInference(task.taskId,async signal=>{
   state=await runtime.get(state.conversationId);
   if(state.activeTaskId!==task.taskId)throw new AgentRuntimeError('This chat request was superseded.');
   let current=state.tasks.find(item=>item.taskId===task.taskId)!;
   await publishChatTurn(this.root,actor,state,task.taskId,thread.messageId);
   let currentTurn=followup?current.turns!.find(item=>item.messageId===thread.messageId)!:current.chatTurn!;
   let failure:unknown;
   let workspaceProjection:unknown;
   if(!currentTurn.delivery){
    let result:AgentResult;
    const model=this.ctx.appConfig?.ai && resolveAiProfile(this.ctx.appConfig.ai).inference?.model
    const schema=this.ctx.validator.getSchema('https://computable-lab.com/schema/computable-lab/event-graph.schema.yaml')?.schema
    const capture:NonNullable<ChatTurn['capture']>={tools:[],...(model?{model}:{}),...(schema?{eventSchemaHash:contentHash(schema)}:{})}
    let suggestion:ScientificIntent|undefined;

    try{
     const {effectiveContext, facets, deferredEvents, knownCitations, priorCitations, nativeReads, nativeSnapshot, nativeProposalBasis, interaction, effectivePolicy, controller, nativeContract}=await this.prepareContext(actor,state,current,currentTurn,context,policy,project);
     if(library){
       await this.checkSources(actor,current,currentTurn);
       effectiveContext[documentEvidence]=library;
     }
     let loop:ObjectiveLoop|undefined
     const scope=effectiveContext[projectUse]
     const reads:import('../ai/discoveryReads.js').DiscoveryReads={};
     const sourceReads=this.ctx.sourceReads;
     let inspectedRecords=false;
     if(sourceReads)reads.search_records=async query=>{
       signal.throwIfAborted();
       const view=await sourceReads.view({userId:actor});
       const needle=query.toLowerCase();
       const candidates=[...view.entries.values()].filter(e=>view.ids.has(e.recordId) &&
         (e.recordId===query || e.title?.toLowerCase().includes(needle)));
       const exact=(e:typeof candidates[number])=>Number(e.recordId===query || e.title?.toLowerCase()===needle);
       const matches=candidates.sort((a,b)=>exact(b)-exact(a)).slice(0,discoveryPolicy.batchSize+1);
       const records=await view.records(matches.map(e=>e.recordId));
       const results=[];
       for(const record of records){
         signal.throwIfAborted();
         const revision=token(record);
         const entry=view.entries.get(record.recordId);
         if(!entry || !revision)continue;
         const pin={recordId:record.recordId,revision};
         await this.checkSources(actor,current,{...currentTurn,sources:[pin]});
         if(!currentTurn.sources.some(s=>s.recordId===pin.recordId))currentTurn.sources.push(pin);
         inspectedRecords=true;
         results.push({...pin,title:entry.title,kind:entry.kind});
       }
       return results;
     };
     const catalog=(effectiveContext as EditorContext & {[formulaContext]?:string})[formulaContext];
     if(catalog)reads.inspect_plan=async query=>{
       inspectedRecords=true;
       signal.throwIfAborted();
       await this.checkSources(actor,current,currentTurn);
       return (JSON.parse(catalog) as unknown[]).filter(item=>query.toLowerCase()==='all' ||
         JSON.stringify(item).toLowerCase().includes(query.toLowerCase()));
     };
     const personal=this.ctx.scientificWorkspace
     if(personal)reads.inspect_workspace=async query=>{
       const data=await personal.dashboard(actor)
       switch(query.trim().toLowerCase()){
         case 'jobs':return [...data.jobs,...data.observed].sort((a,b)=>b.updated-a.updated)
         case 'records':return data.owned
         case 'notifications':return data.notices
         case 'intake':return data.intake
         default:return data.jobs.filter(j=>j.id===query)
       }
     }
     reads.search_library=async query=>{
       signal.throwIfAborted();
       const found=await documentChat(this.ctx,actor,query,null,undefined,component);
       signal.throwIfAborted();
       const pins=[...currentTurn.sources,...found.pins];
       await this.checkSources(actor,current,{...currentTurn,sources:pins});
       for(const pin of found.pins) if(!currentTurn.sources.some(s=>s.recordId===pin.recordId))currentTurn.sources.push(pin);
       library={status:found.evidence.status,documents:[...library?.documents??[],...found.evidence.documents]};
       return found;
     };
     effectiveContext[committedChat]!.reads=reads;
     const designAnswers=currentTurn.answers?.filter(isDesignAnswer);
     const pick = submitted?.length === 1 ? submitted[0] : undefined;
     const mapChoice = pick?.optionId && answers.some(a => a.requestId === pick.requestId) &&
       taskFacts(current, currentTurn.messageId).pending.some(q =>
         q.id === pick.requestId && q.inspectionChoice === 'sourceMap') ? pick.optionId : undefined;
     const workspace=effectiveContext[committedChat]!.controller!
     const route=controllerRoute(workspace,prompt,currentTurn,previous,!!(interaction || mapChoice || designAnswers?.length || waiting.length))
     if(route==='model' && !navigationOnly && project && scope?.preview && !library?.inventoryAnswer){
       reads.search_corpus=async query=>{
         signal.throwIfAborted();
         const found=await new ChatCorpus(this.ctx,this.root,actor).retrieve({
           prompt:query,projectId:project.recordId,surface,taskId:current.taskId,planning:planningOnly,
           ...(loop?.objective?.check?{check:loop.objective.check}:{}),
           ...(capture.eventSchemaHash?{schemaHash:capture.eventSchemaHash}:{})
         });
         signal.throwIfAborted();
         if (found.refs.length) capture.examples=[...new Map([...(capture.examples??[]),...found.refs].map(r=>[r.id,r])).values()];
         return found;
       };
       // Use the original request on clarification turns, including tasks begun
       // before automatic planning shipped. Never start a second manual plan.
       const original=current.prompt??prompt
       // A browser already on the deck has completed the navigation clause.
       // Keep the full prompt on the task and plan only the remaining work.
       const onDeck=isDeckSurface(surface) || object(context).activeTabKind==='deck'
       if(onDeck)scope.onDeck=true
       const goal=onDeck ? original.replace(/^(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:navigate\s+to|go\s+to|open|show(?:\s+me)?|return\s+to|switch\s+to)\s+(?:the\s+)?(?:plate[ -]layout(?:\s+view)?|event[ -]editor)\s*,?\s+(?:and(?:\s+then)?|then)\s+(?=\S)/i,'') : original
       const last=[current.chatTurn,...current.turns??[]].reverse().find(t=>t&&t.messageId!==currentTurn.messageId)
       const prior=last?.capture
       const lastStatus=prior?.objectives?.at(-1)?.status
       const saved=prior?.workPlan && (!lastStatus || lastStatus==='waiting'||lastStatus==='failed'||lastStatus==='blocked') ? prior : undefined
       const compound=/\b(?:and then|then|after that|followed by)\b|\band\s+(?:do|perform|create|add|open|show|navigate|draft|set up|compare|summarize|review|run|prepare|build|check)\b|(?:^|\n)\s*2[.)]\s+/i.test(original)
       if(!planningOnly&&!current.agentPlan&&!current.currentActionId&&(saved||(!followup&&compound))){
         if(saved)for(const sourceTurn of [current.chatTurn,...current.turns??[]]){
           if(sourceTurn?.capture?.workPlan)await this.checkSources(actor,current,sourceTurn)
         }
         loop=new ObjectiveLoop(goal,capture,message=>emit({type:'status',message}),saved)
         Object.defineProperty(scope,'planning',{value:loop})
       }
       const graphFallback:GraphFallback=async(result,generate)=>{
         const review=result.requirementsReview
         if(!review || !result.success || result.refusal || result.events?.length || result.clarificationRequests?.length ||
           !['design','explore'].includes(review.intendedUse) || review.requirements.some(r=>r.requiredFor==='current-request'))return
         const operation=review.requirements.find(r=>r.requiredFor==='event-generation')?.location?.action
         if(!operation)return
         emit({type:'status',message:'Checking library passages for a direct graph draft…'})
         const found=await documentChat(this.ctx,actor,operation.replaceAll('_',' '),null,undefined,'project-workspace-chat')
           .catch(()=>({pins:[],evidence:{status:'unavailable',documents:[]} as DocumentEvidence}))
         const pinned={...currentTurn,sources:[...currentTurn.sources,...found.pins]}
         await this.checkSources(actor,current,pinned)
         const turns=[current.chatTurn,...current.turns??[]].flatMap(t=>t?[{prompt:t.prompt,answers:t.answers}]:[])
         const draft=await proposeGraph(result,this.ctx.validator,{goal,turns},found.evidence,generate)
         await this.checkSources(actor,current,pinned)
         const allowed=new Set((await readableCitationReferences(this.ctx)).map(c=>c.citationId))
         if(draft.status==='proposal' && draft.citationIds.some(id=>!allowed.has(id)))
           throw new AgentRuntimeError('A library passage changed during graph review.',409)
         library={status:found.evidence.status,documents:[...library?.documents??[],...found.evidence.documents]}
         review.graphDraft=draft
         const note=draft.status==='proposal'
           ? 'Drafted a separate graph for review ('+draft.graph.events.length+' events). It passed structural checks only. Nothing was applied.'
           : 'No direct graph was produced. '+draft.reason
         result.notes=[...(result.notes??[]),note]
       }
       Object.defineProperty(scope,'graphFallback',{value:graphFallback})
       // Lazy lookup keeps examples out of compiler inputs, task snapshots and warm prefixes.
       Object.defineProperty(scope,'examples',{value:async()=>{
         try {
           // begin() selects the active objective before the orchestrator requests examples.
           const objective=loop?.objective
           const {refs,text}=await new ChatCorpus(this.ctx,this.root,actor).retrieve({
             prompt:objective?.title??(followup?current.prompt+' '+prompt:prompt),projectId:project.recordId,
             ...(objective?.check?{check:objective.check}:{}),
             surface,taskId:current.taskId,planning:planningOnly,
             ...(capture.eventSchemaHash?{schemaHash:capture.eventSchemaHash}:{})
           })
           if(objective)loop?.recordExamples(refs)
           if(refs.length){
             if(!objective)capture.examples=refs
             const prefix=objective?'Objective '+objective.number+' · ':''
             const builtins=refs.filter(ref=>ref.category==='builtin')
             if(builtins.length)emit({type:'status',message:prefix+'Using built-in corpus examples · '+builtins.map(ref=>ref.title).join(' / ')})
             const reviewed=refs.length-builtins.length
             if(reviewed)emit({type:'status',message:prefix+'Using '+reviewed+' reviewed corpus '+(reviewed===1?'example':'examples')+'…'})
           }
           return text
         }catch{return ''}
       }})
     }
     const navigations:Extract<AgentEvent,{type:'agent_action'}>[]=[];
     let streamedAnswer='';
     const association=route==='association' &&
       await prepareAssociation(this.ctx,actor,workspace,prompt,currentTurn,previous,signal,
         message=>emit({type:'status',message}));
     if(association){
       delete capture.model;
       result=association;
       streamedAnswer=association.notes?.join('\n')??'';
       if(streamedAnswer && !loop && !library && !nativeContract && !facets.facets.length)emit({type:'text_delta',delta:streamedAnswer});
     }else if(designAnswers?.length){
       const prior=taskFacts(current,currentTurn.messageId).draft?.delivery?.result.cllDesign;
       if(!prior)throw new AgentRuntimeError('The original design is unavailable.',409);
       emit({type:'status',message:'Recompiling CLL design…'});
       delete capture.model;
       const {reviseDesign}=await import('../cll/chat.js');
       if(prior.inventory && designAnswers[0]?.requestId===prior.inventory.requestId+'-refresh'){
         result=await reviseDesign(prior,[]);
       }else if(prior.inventory && designAnswers[0]?.requestId===prior.inventory.requestId){
         const {selectedPlate}=await import('./DesignInventory.js');
         const plate=project && await selectedPlate(this.ctx,actor,project.recordId,prior,designAnswers[0].value);
         if(!plate)throw new AgentRuntimeError('The plate is unavailable or changed. Refresh the design before linking inventory.',409);
         const {bindInventory}=await import('../cll/chat.js');
         result=await bindInventory(prior,plate);
         currentTurn.sources.push({recordId:plate.recordId,revision:plate.revision},{recordId:plate.designId,revision:plate.designRevision});
       }else result=await reviseDesign(prior,designAnswers);
     }else if(waiting.length){
       result=clarificationForm(waiting);
       if(previous?.capture?.workPlan) {
         capture.workPlan=previous.capture.workPlan;
         if(previous.capture.objectives) capture.objectives=previous.capture.objectives;
       }
     }else if(mapChoice){
       delete capture.model;
       streamedAnswer = scope?.inspection?.selectionSummary(mapChoice) ?? '';
       if (!streamedAnswer) throw new AgentRuntimeError('The draft source selection has changed. Reopen the plate and select the map again.', 409);
       result = {success:true, notes:[streamedAnswer]};
     }else if(library?.inventoryAnswer){
       streamedAnswer=library.inventoryAnswer;
       result={success:true,notes:[streamedAnswer]};
     }else {
      let preview:AgentResult|undefined
      for(;;){
       const beforeNavigation=navigations.length
       let boundary=false
       let intent:string|undefined
       let answer=''
       const forward=(event:AgentEvent)=>{
         if(signal.aborted)return;
         // Keep only public operations. The live model feed is never recorded here.
         if(event.type==='tool_call'){
           capture.tools.push({type:event.type,toolName:event.toolName,
             ...(typeof event.args?.intent==='string'?{intent:event.args.intent}:{})})
           if(event.toolName==='agent_intent'){
             intent=String(event.args.intent)
             const use=event.args.intendedUse
             if(planningChat && currentTurn.scientificIntent?.source!=='scientist')
               suggestion=isIntendedUse(use)?{intendedUse:use,source:'model',originMessageId:currentTurn.messageId}:scope?.current?.source==='model'?scope.current:undefined
           }
         }
         if(event.type==='tool_result')
           capture.tools.push({type:event.type,toolName:event.toolName,success:event.success,durationMs:event.durationMs})
         if(!current.currentActionId && currentTurn.mode!=='dialogue' && event.type==='agent_action' && event.action.action==='open-surface'){
           navigations.push(event)
           return
         }
         if(!['status','thinking','tool_call','tool_result','text_delta','pipeline_diagnostics'].includes(event.type))boundary=true
         if(event.type==='text_delta'){
           answer+=event.delta
           if(loop||library||nativeContract||facets.facets.length)return
         }
         if(event.type==='workstate_proposal'||facets.deferredEvents.has(event.type)){
           deferredEvents.push(event)
           return
         }
         if(currentTurn.mode!=='dialogue'||(nativeContract?['status','thinking','text_delta','error','pipeline_diagnostics']:policy.dialogueEvents).includes(event.type))emit(event)
       }
       signal.throwIfAborted();
       result=await execute(forward,currentTurn.mode==='dialogue'?effectivePolicy.dialogueInstruction:undefined,effectiveContext,nativeReads?.execute)
       signal.throwIfAborted();
       streamedAnswer=answer
       if(intent==='answer' && currentTurn.mode!=='dialogue' && result.success && !result.error &&
          !result.refusal && !result.clarificationRequests?.length && !result.clarification && !result.clarificationNeeded &&
          !hasNativeTaskProposal(result) && !result.cllDesign && !result.shorthand){
         const questions=effectiveContext[committedChat]?.job?.clarificationContext ? undefined : closingQuestions(answer, currentTurn.messageId)
         if(questions)result={...result,...questions,notes:result.notes?.length?result.notes:[answer]}
       }
       if(!loop)break
       await this.checkSources(actor,current,currentTurn)
       await facets.verifyCurrent()
       const queued=navigations.length>beforeNavigation
       const more=loop.finish(result,answer,intent,boundary||navigations.length>1,queued?navigations.at(-1)?.action.surface:undefined)
       if(loop.pauseReason){
         streamedAnswer=loop.pauseReason
         result={...(preview??result),notes:[loop.pauseReason]}
         break
       }
       if(!more){
         if(preview && !result.success && capture.objectives?.at(-1)?.status==='failed'){
           const reason=result.error || 'The final objective could not be completed.';
           result={...preview,notes:[...(preview.notes??[]),'Partial result. '+reason],
             ...(result.shorthandRejections?{shorthandRejections:result.shorthandRejections}:{})};
           streamedAnswer=result.notes!.join('\n')
         } else if(preview && capture.objectives?.at(-1)?.status==='answered'){
           result={...preview,notes:[...(preview.notes??[]),answer.trim()]}
           streamedAnswer=result.notes!.join('\n')
         }
         break
       }
       if(scope && suggestion)scope.current=suggestion
       if(result.shorthand && scope){
         preview=result
         scope.priorDraft=result.shorthand
         delete scope.draftObservation
       }
       const latest=await runtime.get(state.conversationId)
       if(latest.activeTaskId!==task.taskId||latest.revision!==state.revision)
         throw new AgentRuntimeError('The conversation changed during objective review.')
      }
     }
     const availableCitations=new Set((await readableCitationReferences(this.ctx)).map(ref=>ref.citationId));
     const usedCitations=[...priorCitations,...(currentAction()?.retrievals?.()??[]).filter(ref=>!knownCitations.has(ref.citationId))];
     if(usedCitations.some(ref=>!availableCitations.has(ref.citationId)))throw new AgentRuntimeError('A retrieved source is no longer available. Read the current sources before continuing.',409);
     if (result.success && result.reasoningIntent) {
       const scope = reasoningScope(effectiveContext);
       if (!thread.scope || !scope || scope.recordId !== thread.scope || currentTurn.mode === 'dialogue') throw new AgentRuntimeError('Open the current project before drafting.');
       const read = async (id:string) => {
         const record = await this.ctx.store.get(id);
         return record && await this.ctx.authorizationService.canAccess(actor,'read',record) ? record : null;
       };
       const study = await read(thread.scope);
       if (!study || token(study) !== scope.revision || object(study.payload).kind !== 'study') throw new AgentRuntimeError('The project changed. Reload before drafting.');
       const proposal = await proposalsFor(this.ctx.store).compileChat(study,actor,result.reasoningIntent.model,result.reasoningIntent.fields,read);
       result = {success:true, inquiryProposal:proposal, notes:['Review the proposed reasoning entry below. Nothing has been saved.']};
     }
     if(library || association || inspectedRecords)await this.checkSources(actor,current,currentTurn);
     await facets.verifyCurrent();
     if(nativeReads)await nativeReads.verifyCurrent();
     // Persist the durable chat-objective plan BEFORE any navigation. The plan
     // is compiled only from the resolved registry route and its individual
     // handoff declarations; the marker itself authorizes no navigation or
     // science. Persistence is best-effort: a failed compile never fails the
     // delivered receipt note and never fabricates a plan.
     if(result.success&&!result.refusal&&result.promptJourney){
      try{
       const {PromptJourneyService}=await import('./PromptJourney.js');
       const journey=result.promptJourney;
       const fresh=await runtime.get(state.conversationId);
       const journeyPlan=await new PromptJourneyService(this.ctx,this.root,actor).plan({routeId:journey.routeId,mode:journey.mode,entry:journey.entry,destinations:journey.destinations,prompt,origin:{requestId,binding:{endpoint:thread.endpoint,threadId:thread.threadId,...(thread.scope?{scope:thread.scope}:{})},messageId:thread.messageId}});
       await runtime.storePromptJourney(state.conversationId,task.taskId,fresh.revision,journeyPlan,{key:'journey-'+contentHash(thread.messageId),payload:{routeId:journey.routeId,mode:journey.mode,entry:journey.entry,destinations:journey.destinations,prompt,messageId:thread.messageId}});
       state=await runtime.get(state.conversationId);
       // Lightweight planning provenance: actor-private journal capture of the
       // compiled plan (plan identity, planner model when present, input and
       // candidate hashes, step list). Best-effort like the plan itself: a failed
       // capture never fails the delivered turn and never fabricates provenance.
       try{
        await this.ctx.actionProvenance?.recordJourneyCompilation?.({actor,planId:journeyPlan.id,revision:journeyPlan.revision,...(typeof journey.model==='string'&&journey.model?{plannerModel:journey.model}:{}),origin:{requestId,routeId:journey.routeId,messageId:thread.messageId},steps:journeyPlan.steps.map(step=>({id:step.id,component:step.component,title:step.title,status:step.status})),prompt,edges:journeyPlan.origin.edges});
       }catch(error){console.warn('[prompt-journey] planning provenance not captured:',(error as Error).message)}
      }catch(error){console.warn('[prompt-journey] plan not persisted:',(error as Error).message)}
     }
     if(result.success&&!result.refusal&&navigations.length){
      const registry=await loadInteractionAdapters(this.ctx);
      for(const event of navigations){
       const component=Object.entries(registry.adapters).find(([,a])=>a.implemented&&a.discovery?.chatEntry==='compiled-surface'&&a.surface===event.action.surface);
       if(!component||navigations.length!==1){deferredEvents.push(event);continue}
       const entry=await controller.enterChatSurface(component[0],state.conversationId,current.taskId,thread.messageId,prompt);
       state=entry.view.state;deferredEvents.push({type:'agent_task',view:entry.view});
       if(entry.notes.length)result={...result,notes:result.proseDeliverable?[...(result.notes??[]),...entry.notes]:entry.notes};
      }
     }
     if(nativeSnapshot?.readOnly===true&&(result.nativeProposal||result.gcReviewProposal||result.sequenceProposal||hasNativeTaskProposal(result)))throw new AgentRuntimeError('This saved producer is read-only. Choose a declared next step or explicitly reopen its native review.',422);
     if(project && result.cllDesign?.review.resources?.some(r=>r.status==='hypothetical')){
       const {inventoryOffer}=await import('./DesignInventory.js');
       const inventory=await inventoryOffer(this.ctx,actor,project.recordId,result.cllDesign,currentTurn.messageId);
       if(inventory)result={...result,cllDesign:{...result.cllDesign,inventory}};
     }
     // Offer the editor without starting a separate inference job for every open quantity.
     offerStepCalculations(effectiveContext,current.prompt,result);
     if(!waiting.length && !submitted?.length && currentTurn.mode!=='dialogue' &&
        result.success && !result.error && !result.refusal && !result.cllDesign && !result.procedureSource &&
        !result.clarificationNeeded && result.clarificationRequests?.length &&
        !result.clarificationRequests.some(q=>q.cllDecision || q.inspectionChoice || q.conflictWithTurn)){
       result.clarificationNeeded=streamedAnswer.trim() || clarificationText(result.clarificationRequests);
     }
     // Only suggest names from this task's captured deck. A label is never a record binding.
     if(result.cllDesign && result.clarificationRequests?.length){
       const deck=object(current.context.editorContext).labwares;
       if(Array.isArray(deck)){
         const names=[...new Set(deck.map(item=>object(item).name)
           .filter((name):name is string=>typeof name==='string' && !!name.trim() && !name.trim().startsWith('@'))
           .map(name=>name.trim()))].slice(0,8);
         if(names.length)result={...result,clarificationRequests:result.clarificationRequests.map(q=>
           q.cllDecision?.existingTarget ? {...q,cllDecision:{...q.cllDecision,deckNames:names}} :
           (q.cllDecision?.expected==='labware'||q.cllDecision?.labwareLabel)?{...q,cllDecision:{...q.cllDecision,suggestions:names}}:q)};
       }
     }
     // Some answer drivers return only success after streaming their prose.
     // Persist that actual answer before publication so cold recovery has the
     // same content as the live conversation, without another model request.
     if(result.success&&streamedAnswer.trim()&&!result.notes?.some(note=>note.trim())&&!result.clarificationNeeded?.trim())result={...result,notes:[streamedAnswer.trim()]};
     if(followup&&currentTurn.mode==='preview'&&!result.savedEventEdit&&!result.workingLink&&!result.procedureDraft&&!result.cllDesign&&!result.requirementsReview&&!hasNativeTaskProposal(result)&&!result.clarificationRequests?.length&&!result.sequenceProposal)currentTurn={...currentTurn,mode:'dialogue'};
     const reviewPolicy=effectivePolicy.nativeReview,proposal=reviewPolicy?object(result)[reviewPolicy.proposalField]:undefined;
     if(nativeContract&&result.success){
      await this.checkSources(actor,current,currentTurn);
      const fresh=await runtime.get(state.conversationId),owner=fresh.tasks.find(t=>t.taskId===fresh.activeTaskId),action=owner?.actions.find(a=>a.actionId===owner.currentActionId);
      if(!interaction||owner?.taskId!==current.taskId||action?.actionId!==interaction.actionId||action?.status!=='pending')throw new AgentRuntimeError('The native response belongs to a different active task.');
      const latest=await controller.nativeProposalContract(state.conversationId);
      if(latest?.component!==nativeContract.component||latest.fingerprint!==nativeContract.fingerprint)throw new AgentRuntimeError('The native component contract changed during this response. Review its current state.');
      if(action.revision!==interaction.revision){const snapshot=await controller.chatContext(state.conversationId);if(typeof nativeProposalBasis!=='string'||nativeProposalBasis!==object(snapshot).proposalBasis)throw new AgentRuntimeError('The native review changed while this request was being prepared. Review its current state.');}
     }
     if(currentTurn.mode==='dialogue'&&result.success&&result.componentTransition){
      if(proposal||result.nativeProposal||hasNativeTaskProposal(result)||result.sequenceProposal||result.protocolEdit)throw new AgentRuntimeError('Return one component transition or native proposal at a time.',422);
      const transitionId=result.componentTransition.transitionId;
      const transitionValidation=this.ctx.validator.validate(result.componentTransition,'https://computable-lab.com/schema/computable-lab/workflow/component-transition.schema.yaml#/$defs/proposal');
      const lifecycle=object(nativeSnapshot?.lifecycle),destinations=Array.isArray(lifecycle.destinations)?lifecycle.destinations.map(object):[],destination=destinations.find(d=>d.id===result.componentTransition!.transitionId);
      if(!transitionValidation.valid||!interaction||destination?.status!=='ready'||destination.transitionSupported!==true)throw new AgentRuntimeError('Choose a ready declared component transition.',422);
      const fresh=await runtime.get(state.conversationId),source=fresh.tasks.find(t=>t.taskId===current.taskId)?.actions.find(a=>a.actionId===interaction.actionId);
      if(!source||source.revision!==interaction.revision&&(typeof nativeProposalBasis!=='string'||nativeProposalBasis!==object(await controller.chatContext(state.conversationId)).proposalBasis))throw new AgentRuntimeError('The native inputs changed while this transition was being prepared.');
      result={...result,notes:[`Opened ${String(destination.title)} using saved inputs. Current edits and pending reviews are retained.`]};
      const transitioned=await controller.transition(state.conversationId,{taskId:current.taskId,sourceActionId:interaction.actionId,transitionId,expectedRevision:fresh.revision,commandId:'chat-'+thread.messageId,contractHash:lifecycle.contractHash,evidenceHash:destination.evidenceHash,disposition:'keep-working-values'},{messageId:thread.messageId,delivery:{deliveryId:thread.messageId+'-reply',prompt,result}});
      state=transitioned.state;
     }
     if(currentTurn.mode==='dialogue'&&result.success&&interaction&&reviewPolicy&&proposal){
      await this.checkSources(actor,current,currentTurn);
      const fresh=await runtime.get(state.conversationId),pending=fresh.tasks.find(t=>t.taskId===current.taskId)?.actions.find(a=>a.actionId===interaction.actionId);
      if(!pending||pending.status!=='pending')throw new AgentRuntimeError('The native review changed while this request was being prepared. Review its current state.');
      if(nativeContract){
       const shape=this.ctx.validator.validateWithSchema(proposal,nativeContract.schema);
       if(!shape.valid)throw new AgentRuntimeError('Invalid native proposal: '+shape.errors.map(error=>error.path+' '+error.message).join('; '),422);
      }
      const {InteractionController}=await import('./InteractionController.js');
      if(pending.revision!==interaction.revision){
       const latest=await new InteractionController(this.ctx,this.root,actor).chatContext(state.conversationId);
       if(typeof nativeProposalBasis!=='string'||nativeProposalBasis!==object(latest).proposalBasis)throw new AgentRuntimeError('The native review changed while this request was being prepared. Review its current state.');
      }
      const dispatch=nativeContract?.operations.find(op=>op.id===object(proposal).operation)?.dispatch??'compileReview';
      const native=object(await new InteractionController(this.ctx,this.root,actor).dispatch(state.conversationId,dispatch,{taskId:current.taskId,actionId:interaction.actionId,expectedRevision:fresh.revision,...(dispatch==='performOperation'?{requestId:'chat-'+thread.messageId}:{}),intent:proposal}));
      if(dispatch==='compileReview'&&object(native.compiled).canAccept!==true)throw new AgentRuntimeError('The native review needs attention in the main pane.');
      if(dispatch==='performOperation')state=await runtime.get(state.conversationId);
      // Keep the scientific explanation alongside the native review action.
      // Replacing it with a stock acceptance sentence hides the diagnosis.
      result={...result,notes:[...new Set([...(result.notes??[]).filter(note=>note.trim()),...(dispatch==='compileReview'?[reviewPolicy.readyMessage]:(Array.isArray(native.notes)?native.notes.filter((n):n is string=>typeof n==='string'):[nativeContract?.readyMessage??'Updated the unreleased working analysis. Results and any failures are available in the analyzer.']))])]};
     }
     if(currentTurn.mode==='dialogue')result=Object.fromEntries(Object.entries(result).filter(([key])=>key==='componentTransition'||effectivePolicy.dialogueResultFields.includes(key))) as unknown as AgentResult;
     delete result.sourceCitations;
     // Keep the prompt boundary with the reply. A source read can return a
     // longer chunk, and a later search may select different passages.
     const supplied = library && new Map(library.documents.flatMap(doc =>
       doc.passages.map(p => [p.citationId, {title: doc.title, length: p.excerpt.length}] as const)
     ));
     const sourceCitations = (await readableCitationReferences(this.ctx))
       .filter(c => !supplied || supplied.has(c.citationId) || (planningChat && !knownCitations.has(c.citationId)))
       .map(c => {
         const libraryPassage = supplied?.get(c.citationId);
         return libraryPassage && !library?.inventoryAnswer ? {...c, libraryPassage} : c;
       });
     if(sourceCitations.length)result={...result,sourceCitations};
     if(hasNativeTaskProposal(result)||result.protocolEdit)await this.checkSources(actor,current,currentTurn);
     if(result.success&&result.workstateProposal){
      workspaceProjection=await projectWorkspaceTask(this.ctx,this.root,actor,{conversationId:state.conversationId,taskId:current.taskId},result.workstateProposal,interaction?.actionId);
      if(workspaceProjection){const {workstateProposal:_projection,...rest}=result;result={...rest,notes:['Opened the requested workspace. Your current work is retained.']};state=await runtime.get(state.conversationId);}
     }

     signal.throwIfAborted();
     if (currentTurn.purpose==='revise' && !interaction)
       await this.checkSources(actor,current,{...currentTurn,sources:[...currentTurn.sources,...taskFacts(current,currentTurn.messageId).sources]});
     if(result.success){for(const event of deferredEvents.filter(event=>event.type!=='workstate_proposal'||!workspaceProjection&&result.workstateProposal&&contentHash(event.workstate)===contentHash(result.workstateProposal)))emit(event.type==='record_draft_proposal'&&event.recordDraft.operation==='edit-record-fields'&&facets.editTarget?{...event,target:facets.editTarget}:event);if((mapChoice||loop||library||nativeContract||facets.facets.length)&&streamedAnswer.trim())emit({type:'text_delta',delta:streamedAnswer});}
    }catch(error){failure=error;result={success:false,events:[],notes:[],error:(error as Error).message}}
    const checkpoint=result.clarificationRequests?.find(request=>request.pendingCheckpoint)?.pendingCheckpoint;
    const parked=checkpoint?await this.parked(actor,checkpoint):null;
    if(parked&&parked.request_anchor.message_id!==thread.messageId)throw new AgentRuntimeError('The creation checkpoint belongs to a different instruction.');
    const nativeCreationRequests:Array<{adapterId:string;creationIndex:number;name:string}>=[];
    if(result.recordCreations?.length===1&&!result.alsoPlace&&!result.events?.length&&!result.labwareAdditions?.length){const creation=result.recordCreations[0]!,component=(await discoverComponents(this.ctx)).components.find(c=>c.availability.installed&&c.contract?.directCreationKinds?.includes(creation.kind));if(component)nativeCreationRequests.push({adapterId:component.id,creationIndex:0,name:creation.name})}
    const patch={...(checkpoint?{checkpoint,checkpoints:Object.fromEntries((result.clarificationRequests??[]).filter(request=>request.pendingCheckpoint).map(request=>[request.kind,request.pendingCheckpoint])),intentPrompt:prompt,query:result.clarificationRequests?.find(request=>request.pendingCheckpoint===checkpoint)?.query??''}:{}),nativeCreationRequests,...(workspaceProjection?{workspaceProjection}:{})};
    const delivery={deliveryId:thread.messageId+'-reply',prompt,result};
    const goal=result.success ? suggestion : undefined;
    const finish=()=>followup?runtime.finishBoundTurn(state.conversationId,task.taskId,thread.messageId,delivery,patch,parked?object(parked.restoration_state.held_intent):undefined,currentTurn.mode,goal,capture,currentTurn.sources):runtime.finishChat(state.conversationId,task.taskId,delivery,patch,parked?object(parked.restoration_state.held_intent):undefined,goal,capture,currentTurn.sources);
    const already=await runtime.get(state.conversationId),delivered=already.tasks.find(t=>t.taskId===task.taskId)?.turns?.find(t=>t.messageId===thread.messageId)?.delivery;
    state=delivered?already:await withFileLock(join(this.root,'_tasks',actor,`${state.conversationId}.flow.lock`),finish);
    current=state.tasks.find(item=>item.taskId===task.taskId)!;
    // Only new failed deliveries. A regression case is never retrieved as
    // guidance. Revision zero cannot overwrite a scientist's existing review.
    if (!delivered && !result.success && result.shorthandRejections?.length) {
      try {
        const corpus = new ChatCorpus(this.ctx,this.root,actor);
        const entry = await corpus.preview({conversationId:state.conversationId, replyId:delivery.deliveryId});
        await corpus.save({digest:contentHash(entry.example),
          conversationId:state.conversationId, replyId:delivery.deliveryId, expectedRevision:0,
          category:'regression', title:'Draft validation failure · '+thread.messageId.slice(-32), notes:'',
        });
      } catch {
        console.warn('Unable to capture a private draft regression. The failed turn retains the diagnostics.');
      }
    }
   }
   currentTurn=followup?current.turns!.find(item=>item.messageId===thread.messageId)!:current.chatTurn!;
   // A source decision or a prepared procedure already owns its continuation.
   const associationResult=currentTurn.delivery?.result.workingLink || currentTurn.delivery?.result.procedureDraft || pendingAssociation(currentTurn);
   if(!associationResult&&!currentTurn.delivery?.result.cllDesign&&!waiting.length&&!planningOnly&&this.proposer&&(!followup||(currentTurn.purpose==='revise'&&currentTurn.mode==='preview'))&&!current.composition&&!current.currentActionId)state=await new CompositionService(this.ctx,this.root,actor,undefined,this.proposer).autoPlan(state.conversationId);
   if(currentTurn.delivery&&hasNativeTaskProposal(currentTurn.delivery.result)&&!current.actions.length)await this.checkSources(actor,current,currentTurn);
   await publishChatTurn(this.root,actor,state,current.taskId,thread.messageId);
   emit({type:'agent_task',view:projectAgentTask(this.ctx,state)});
   if(failure)throw failure;
   return currentTurn.delivery!.result;
  }));
 }
 private async chatPolicy(){
  const policy=parse(await readFile(new URL('../../../config/agent/chat-task.yaml',import.meta.url),'utf8')) as {protocolLibraryContext?:boolean;sourceContextFields:string[];dialogueEvents:string[];dialogueResultFields:string[];dialogueInstruction:string;interactionOverrides?:Record<string,{dialogueResultFields:string[];dialogueInstruction:string;dialogueTool?:{intent:string;inputField:string};contextSources?:string[];nativeReview?:{proposalField:string;readyMessage:string}}>};
  const valid=this.ctx.validator.validate(policy,'https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml#/$defs/chatPolicy');
  if(!valid.valid)throw new AgentRuntimeError('The chat task policy is unavailable.',503);
  return policy;
 }
 private async prepareContext(actor:string,state:AgentTaskState,current:RuntimeTask,currentTurn:ChatTurn,
   context:EditorContext,policy:Awaited<ReturnType<ChatTaskService['chatPolicy']>>,project:{recordId:string;revision:string}|undefined) {
     const effectiveContext={...context};
     delete effectiveContext.intendedUse;
     delete effectiveContext.draftDeck;
     delete effectiveContext.draftRevision;
     const memory=taskFacts(current);
     const before=taskFacts(current,currentTurn.messageId);
     const revise=currentTurn.purpose==='revise' && currentTurn.mode==='preview';
     if(revise) await this.checkSources(actor,current,{...currentTurn,sources:before.sources});
     const correcting=memory.invalidated;
     delete object(effectiveContext).scientificIntent;
     delete effectiveContext[projectUse];
     if (project || (revise && before.draft?.delivery?.result.cllDesign)) {
       const preview=!current.currentActionId && !currentTurn.actionId && currentTurn.mode!=='dialogue'
         && (!context.runId || !!before.draft?.delivery?.result.cllDesign) && !context.eventGraphId;
       const prior=preview && revise && !correcting ? before.draft : undefined;
       const priorDraft=prior?.delivery?.result.shorthand;
       const draftObservation=priorDraft && prior && priorDraft.length<=16000
         ? draftDeckObservation(context.draftDeck,prior.messageId) : undefined;
       const answerTurns=preview && revise ? memory.answerTurns : [];
       effectiveContext[projectUse]={
         ...(answerTurns.length ? {answerTurns} : {}),
         ...(draftObservation ? {draftObservation} : {}),
         ...(project?{projectId:project.recordId}:{}),
         ...(prior?.delivery?.result.cllDesign ? {priorDesign:prior.delivery.result.cllDesign} : {}),
         ...(prior ? {inspection:draftInspection(context.draftDeck,prior.messageId,prior.delivery?.result.cllDesign)} : {}),
         ...(priorDraft && priorDraft.length <= 16000 ? {priorDraft} : {}),
         ...(preview?{preview:true}:{}),
         ...(currentTurn.scientificIntent?{current:currentTurn.scientificIntent}:{})
       };
     }
     delete effectiveContext[decisionHistoryKey];
     const priorDecisions = [];
     // Bound registry choices may survive an ordinary task transition.
     const boundary=state.tasks.reduce((index,task,i)=>{
       if(task.taskId===current.taskId) return index;
       const last=task.turns?.at(-1)??task.chatTurn;
       return last && (last.phase!=='responded' || last.delivery?.result.clarificationRequests?.length
         || last.delivery?.result.cllDesign || last.delivery?.result.shorthand) ? i : index;
     },-1);
     const historyState=boundary>=0?{...state,tasks:state.tasks.slice(boundary+1)}:state;
     const previous=[current.chatTurn,...(current.turns??[])].reverse()
       .find(turn=>turn && turn.messageId!==currentTurn.messageId);
     const delivered=previous?.delivery?.result;
     delete effectiveContext.loopAskCounts;
     if(delivered?.loopAskCounts) effectiveContext.loopAskCounts={...delivered.loopAskCounts};
     if(!previous) delete effectiveContext.draftRevision;
     const questionIds=(delivered?.clarificationRequests?.map(q=>q.id)
       ?? (delivered?.clarification ? [delivered.clarification.id] : previous?.answers?.map(a=>a.requestId)??[])).filter((id):id is string=>!!id);
     const previousTurns=historyState.tasks.flatMap(t=>[t.chatTurn,...(t.turns??[])]).reverse();
     for (const prior of previousTurns) {
       if (!prior || prior.messageId===currentTurn.messageId) continue;
       if (!currentTurn.discoveryScope || prior.discoveryScope!==currentTurn.discoveryScope) break;
       if (prior.phase==='responded') priorDecisions.push(...prior.delivery?.result.surfaceDecisions??[]);
     }
     const decisions=recentDecisions(priorDecisions);
     if (decisions.length) effectiveContext[decisionHistoryKey] = decisions;
     delete effectiveContext.recordFacets;
     const facets=await recordContextFacets(this.ctx,actor,context,project?.recordId);
     if(facets.facets.length)effectiveContext.recordFacets=facets.facets;
     const deferredEvents:AgentEvent[]=[];
     delete effectiveContext.sourceCitations;
     const knownCitations=new Set((currentAction()?.retrievals?.()??[]).map(ref=>ref.citationId));
     const priorCitations=await readableCitationReferences(this.ctx);if(priorCitations.length)effectiveContext.sourceCitations=priorCitations;
     delete effectiveContext.agentDiscussionReadTools;
     delete effectiveContext.agentDiscussionTool;
     let nativeReads:NativeReadTools|null=null;
     let nativeSnapshot:Record<string,unknown>|null=null;
     let nativeProposalBasis:unknown;
     const interaction=current.actions.find(action=>action.actionId===currentTurn.actionId),override=interaction?.adapterId?policy.interactionOverrides?.[interaction.adapterId]:undefined,effectivePolicy={...policy,...override};
     const {InteractionController}=await import('./InteractionController.js'),controller=new InteractionController(this.ctx,this.root,actor);
     const nativeContract=currentTurn.mode==='dialogue'&&interaction?await controller.nativeProposalContract(state.conversationId):null;
     if(nativeContract)Object.assign(effectivePolicy,{dialogueInstruction:nativeContract.instruction,dialogueTool:{intent:'native_proposal',inputField:'proposal'},contextSources:nativeContract.contextSources,nativeReview:{proposalField:'nativeProposal',readyMessage:nativeContract.readyMessage}});
     const contextSources=effectivePolicy.contextSources??['protocolLibrary','runExecution'];
     if(!contextSources.includes('protocolLibrary'))delete effectiveContext.protocolLibrary;
     if(!contextSources.includes('runExecution'))delete effectiveContext.runExecution;
     if(!interaction && context.runId)await loadFormulaContext(this.ctx,actor,effectiveContext,currentTurn.sources).catch(()=>undefined);
     if (!interaction && context.runId && currentTurn.mode!=='dialogue') {
       await loadProtocolEquipment(this.ctx,actor,effectiveContext,currentTurn.sources).catch(()=>undefined);
       await loadStepFormulation(this.ctx,actor,effectiveContext,currentTurn.prompt??current.prompt,currentTurn.sources).catch(()=>undefined);
     }
     if(contextSources.includes('protocolLibrary')&&policy.protocolLibraryContext&&context.runId){
      try{const {protocolLibraryContext}=await import('../protocol/ProtocolLibrary.js');const library=await protocolLibraryContext(this.ctx,actor,context.runId,effectiveContext.attachedProtocol?.recordId);const {events:_events,...deck}=object(library.graph);effectiveContext.protocolLibrary={...library,graph:deck,source:library.source?{...library.source,steps:undefined}:undefined}}catch(error){effectiveContext.protocolLibrary={unavailable:(error as Error).message}}
     }
     if (!interaction && context.runId && effectiveContext.protocolLibrary && !effectiveContext.protocolLibrary.unavailable) {
       const links=await this.ctx.scientificWorkspace?.associations.read(actor,context.runId).catch(()=>undefined)
       if(links?.length)Object.assign(effectiveContext.protocolLibrary,{workingSources:links.map(link=>({...link,rows:link.rows.slice(0,40).map(r=>({page:r.page,section:r.section.slice(0,120),quote:r.quote.slice(0,240)}))}))})
       const draft=await runProcedureContext(this.ctx,actor,context.runId).catch(()=>undefined);
       if(draft) effectiveContext.protocolLibrary.provisionalProcedure=draft;
     }
     if(contextSources.includes('runExecution')&&context.runId){try{const {readRunExecution}=await import('../execution/RunExecution.js');const execution=await readRunExecution(this.ctx,actor,context.runId);effectiveContext.runExecution=execution as unknown as Record<string,unknown>}catch(error){effectiveContext.runExecution={unavailable:(error as Error).message}}}
     if(current.currentActionId||current.context.componentSourceActionId){try{const native=await controller.chatContext(state.conversationId);nativeSnapshot=native;if(native){effectiveContext.nativeInteraction=native;nativeProposalBasis=object(native).proposalBasis}if(currentTurn.mode==='dialogue')nativeReads=await controller.chatReadTools(state.conversationId,native??undefined)}catch(error){if(nativeContract||current.context.componentSourceActionId)throw error;effectiveContext.nativeInteraction={...effectiveContext.nativeInteraction,inspectionUnavailable:(error as Error).message}}}
     if(nativeReads)effectiveContext.agentDiscussionReadTools=nativeReads.definitions;
     if(currentTurn.mode==='dialogue'&&effectivePolicy.dialogueTool)effectiveContext.agentDiscussionTool={...effectivePolicy.dialogueTool,...(nativeContract?{schema:nativeContract.schema}:{})};
     // Only registry decisions may cross a task boundary. Working dialogue
     // and prefix warmup always use the current task's authorized turns.
     const scope=await this.committedScope(actor,{...state,tasks:[current]},currentTurn.messageId);
     // Even an empty authorized history takes precedence over the browser transcript.
     scope.hasCommittedTurns=true;
     effectiveContext[committedChat]={...scope,controller:controllerWorkspace(effectiveContext,currentTurn,project?.recordId,this.ctx,current.currentActionId),taskId:current.taskId,questionIds:currentTurn.answers?.map(a=>a.requestId)??questionIds,
       job:{turn:currentTurn.messageId,revision:state.revision,requestId:currentTurn.requestId??current.requestId,
         kind:revise?'revise':'interpret',...(revise?{original:current.prompt,
           statements:before.statements,
           ...(!correcting && !currentTurn.answers?.length && before.pending.length ? {
             clarificationContext:{
               asked:before.issuer?.delivery?.result.clarificationNeeded || clarificationText(before.pending),
               open:openQuestions(before.pending),
               ...(before.draft?.delivery?.result.shorthand ? {draft:before.draft.delivery.result.shorthand} : {})
             }
           }:{}),
           confirmed:[...memory.confirmed.values()],
           ...(correcting?{invalidateDraft:true}:before.draft?{draftTurn:before.draft.messageId}:{}),
           ...(!correcting && before.draft===before.issuer && before.issuer?.delivery?.result.shorthand && before.pending.some(q=>q.unresolvedFact)
             ?{held:{yaml:before.issuer.delivery.result.shorthand,questions:before.pending}}:{})
         }:{}),
         ...(currentTurn.answers?.length?{answers:currentTurn.answers}:{})},
       workspace:contentHash([current.context.surface,object(context).route,currentTurn.sources.map(s=>[s.recordId,s.revision]),
       current.currentActionId, effectiveContext.nativeInteraction?.proposalBasis])};
     return {effectiveContext, facets, deferredEvents, knownCitations, priorCitations, nativeReads, nativeSnapshot, nativeProposalBasis, interaction, effectivePolicy, controller, nativeContract};
 }
  private async committedScope(actor: string, state: AgentTaskState, exclude: string) {
    const acl = await this.ctx.authorizationService.buildAclSnapshot();
    const access = contentHash([acl.policyEnvelopes.map((r) => [r.recordId, token(r)]).sort(), acl.groups]);
    const turns = state.tasks
      .flatMap((task) => [task.chatTurn, ...(task.turns ?? [])])
      .filter((t): t is ChatTurn => t?.phase === 'responded' && !!t.delivery && t.messageId !== exclude)
      .slice(-10);
    const history: import('../ai/types.js').ConversationHistoryMessage[] = [];
    for (const turn of turns) {
      let allowed = true;
      for (const source of turn.sources) {
        const record = await this.ctx.store.get(source.recordId);
        if (
          !record ||
          token(record) !== source.revision ||
          !(await this.ctx.authorizationService.canAccess(actor, 'read', record, acl))
        ) {
          allowed = false;
          break;
        }
      }
      if (!allowed) continue;
      const delivery = turn.delivery!,
        result = delivery.result;
      const citations = result.sourceCitations ?? [];
      if (
        citations.length &&
        (await readableCitationReferences(this.ctx, citations)).length !== citations.length
      )
        continue;
      const answer =
        result.error ||
        result.clarificationNeeded ||
        result.clarificationRequests?.map(q=>q.id+' — '+q.prompt).join('\n') ||
        result.notes?.join('\n') ||
        'The request is ready for review.';
      history.push(
        { role: 'user', content: (turn.answers?.length ? JSON.stringify(turn.answers) : delivery.prompt.trim()).slice(0, 8000) },
        { role: 'assistant', content: answer.trim().slice(0, 8000) },
      );
    }
    const records: Pick<AppContext['store'], 'list'> = {
      list: async (filter) => {
        const selected = await this.ctx.store.list(filter);
        const visible = await Promise.all(
          selected.map((r) => this.ctx.authorizationService.canAccess(actor, 'read', r, acl)),
        );
        return selected.filter((_, i) => visible[i]);
      },
    };
    return {
      actor,
      conversationId: state.conversationId,
      access,
      history,
      hasCommittedTurns: turns.length > 0,
      records,
    };
  }
  async checkWarmReference(actor: string, ref: WarmRef) {
    const runtime = new AgentTaskRuntime(this.ctx, this.root, actor),
      state = await runtime.get(ref.conversationId);
    if (state.revision !== ref.revision || !state.tasks.length)
      throw new AgentRuntimeError('Stale conversation revision.', 409);
    const projection = projectAgentTask(this.ctx, state).projection;
    const current = state.tasks.find((t) => t.taskId === projection.taskId),
      last = current?.turns?.at(-1) ?? current?.chatTurn;
    if (!current || !last?.delivery || last.phase !== 'responded')
      throw new AgentRuntimeError('The turn has not settled.', 409);
    await this.checkSources(actor, current, current.chatTurn);
    if (last !== current.chatTurn) await this.checkSources(actor, current, last);
    return { runtime, state, projection, current, last };
  }
  async nextChatPrefix(actor: string, ref: WarmRef) {
    return withReadActor({ userId: actor }, async () => {
      const { runtime, state, projection, current, last } = await this.checkWarmReference(actor, ref);
      const actionId = current.currentActionId ?? projection.componentSourceActionId;
      const turn: ChatTurn = {
        ...last,
        messageId: '',
        ...(actionId ? { actionId } : {}),
        mode: projection.turnPurpose === 'continue' ? 'dialogue' : 'preview',
      };
      if (!actionId) delete turn.actionId;
      delete turn.answers;
      delete turn.answerBases;
      if(projection.turnPurpose==='revise')turn.purpose='revise';
      else if(projection.turnPurpose==='continue')turn.purpose='continue';
      else delete turn.purpose;
      const context: EditorContext = {
        labwares: [],
        eventSummary: '',
        vocabPackId: 'general',
        availableVerbs: [],
        ...object(current.context.editorContext),
      };
      const { effectiveContext, effectivePolicy, facets, nativeReads } = await this.prepareContext(
        actor,
        state,
        current,
        turn,
        context,
        await this.chatPolicy(),
        await conversationProjectSource(this.ctx,actor,state.binding.scope),
      );
      if (turn.mode === 'dialogue')
        effectiveContext.agentDiscussionInstruction = effectivePolicy.dialogueInstruction;
      await facets.verifyCurrent();
      await nativeReads?.verifyCurrent();
      if ((await runtime.get(ref.conversationId)).revision !== ref.revision)
        throw new AgentRuntimeError('The conversation changed.', 409);
      const scope = effectiveContext[committedChat]!;
      return {
        scope,
        surface: current.context.surface as AiSurface,
        context: effectiveContext,
        history: scope.history,
      };
    });
  }
 private async checkSources(actor:string,task:RuntimeTask,turn=task.chatTurn){
  for(const source of turn?.sources??[]){
   const record=await this.ctx.store.get(source.recordId);
   if(!record||token(record)!==source.revision)throw new AgentRuntimeError('The original working records changed while the request was running. Resend it against their current state.');
   if(!await this.ctx.authorizationService.canAccess(actor,'read',record))throw new AgentRuntimeError('Original working record access denied.',403);
  }
 }
 private parked(actor:string,ref:JourneyCheckpointRef){return new PendingIntentStore({rootDir:this.root,userId:actor,endpoint:ref.endpoint,threadId:ref.threadId,...(ref.scope?{scope:ref.scope}:{})}).load(ref.checkpointId)}
}
