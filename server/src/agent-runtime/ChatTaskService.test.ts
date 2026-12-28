import {taskInferenceSignal} from '../ai/taskInference.js';
import {afterEach,expect,it,vi} from 'vitest';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {CreationJourneyCheckpoint} from '../ai-threads/CreationJourneyCheckpoint.js';
import {decisionHistoryKey, type SurfaceDecision} from '../ai/surfaceDiscovery.js';
import {committedChat} from '../ai/warm/ChatWarmup.js';
import {deriveContextCacheKey} from '../ai/systemPrompt.js';
import {holdShorthandIntent,peekHeldShorthandIntent,clearHeldShorthandIntent,parseShorthandForChat,factRequestId} from '../ai/shorthandChat.js';
import {nounCreateJourneyForCandidate} from '../compiler/journey/journeyDeclarationDoors.js';
import {ChatTaskService} from './ChatTaskService.js';
import {AgentTaskRuntime} from './AgentTaskRuntime.js';
import {MaterialTaskService} from './MaterialTaskService.js';
import {ensureScratchStudy} from '../workspace/ensureScratchStudy.js';
import {fileURLToPath} from 'node:url';
import {token} from '../revisions/RecordRevisionService.js';
import type {AgentResult,EditorContext} from '../ai/types.js';

const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[],keys:string[]=[];
afterEach(async()=>{vi.restoreAllMocks();keys.splice(0).forEach(clearHeldShorthandIntent);await Promise.all(fixtures.splice(0).map(f=>f.close()));});
async function setup(){
 const f=await recordHarness();fixtures.push(f);
 await create(f.ctx,'event-graph',{kind:'event-graph',id:'EVG-CHAT-TASK',name:'Chat task fixture',events:[],labwares:[]});
 await create(f.ctx,'run',{kind:'run',recordId:'RUN-CHAT-TASK',title:'Chat task fixture',status:'planned',methodEventGraphId:'EVG-CHAT-TASK',createdBy:'USR-CONTRACT'});
 const root=join(f.root,'var','ai-threads'),actor='USR-CONTRACT';
 const context:EditorContext={runId:'RUN-CHAT-TASK',eventGraphId:'EVG-CHAT-TASK',labwares:[],eventSummary:'Original editor',availableVerbs:[],selectedWells:{labwareId:'plate1',wells:['E4','F5']},journeyThread:{endpoint:'event-editor',scope:'RUN-CHAT-TASK',threadId:'chat-task-thread',messageId:'request-one',originRoute:'/runs/RUN-CHAT-TASK'}};
 const binding={endpoint:'event-editor' as const,scope:'RUN-CHAT-TASK',threadId:'chat-task-thread'};
 const make=()=>new ChatTaskService(f.ctx,root);
 const result:AgentResult={success:true,events:[],notes:['Original response'],toolCalls:[]};
 return {...f,root,actor,context,binding,make,result};
}
it('replays bounded registry choices from delivered turns only within the same conversation and scope',async()=>{
 const f=await setup(),thread=f.context.journeyThread!;
 const prior:SurfaceDecision[][]=[];
 async function send(i:number, originRoute:string, threadId=thread.threadId){
  const context={...f.context,journeyThread:{...thread,messageId:'lookup-'+i,originRoute,threadId}};
  const decision={revision:'fixture-v1',ids:['surface-'+i],unresolved:false};
  await f.make().run(f.actor,'Lookup '+i,'run-workspace',context,async(_emit,_instruction,effective)=>{
   prior.push(effective?.[decisionHistoryKey]??[]);
   return {success:true,notes:['Lookup complete.'],surfaceDecisions:[decision]};
  },vi.fn());
 }
 for(let i=0;i<6;i++)await send(i,thread.originRoute);
 expect(prior[5]!.map(d=>d.ids)).toEqual([['surface-4'],['surface-3']]);
 await send(6,'/splash');
 await send(7,thread.originRoute);
 await send(8,thread.originRoute,'another-thread');
 expect(prior.slice(6)).toEqual([[],[],[]]);
});
it('warms only a settled, authorized revision and rechecks pinned working records',async()=>{
 const f=await setup(),service=f.make();
 await service.run(f.actor,'Committed question','run-workspace',f.context,async()=>f.result,vi.fn());
 const {state}= (await service.attach(f.actor,f.binding))!;
 const ref={conversationId:state.conversationId,revision:state.revision};
 const prepared=await service.nextChatPrefix(f.actor,ref);
 expect(prepared.history).toEqual([{role:'user',content:'Committed question'},{role:'assistant',content:'Original response'}]);
 await expect(service.nextChatPrefix('USR-OTHER',ref)).rejects.toThrow();
 await expect(service.nextChatPrefix(f.actor,{...ref,revision:ref.revision-1})).rejects.toThrow(/revision/);
 const acl=vi.spyOn(f.ctx.authorizationService,'canAccess').mockResolvedValue(false);
 await expect(service.nextChatPrefix(f.actor,ref)).rejects.toThrow(/access denied/i);
 acl.mockRestore();
 const graph=(await f.ctx.store.get('EVG-CHAT-TASK'))!;
 await f.ctx.store.update({envelope:{...graph,payload:{...graph.payload,name:'Changed after the reply'}}});
 await expect(service.nextChatPrefix(f.actor,ref)).rejects.toThrow(/working records changed/i);
 const fresh={...f.context,journeyThread:{...f.context.journeyThread!,messageId:'after-graph-change'}};
 const run=vi.fn(async(_emit,_instruction,context?:EditorContext)=>{
   expect(context?.[committedChat]?.history).toEqual([]);
   return f.result;
 });
 await service.run(f.actor,'A new question','run-workspace',fresh,run,vi.fn());
 expect(run).toHaveBeenCalledOnce();
});
it('owns the original request before execution, persists delivery and reuses it after restart without inference',async()=>{
 const f=await setup(),before=await f.ctx.store.get('EVG-CHAT-TASK');
 const execute=vi.fn(async()=>{const state=await new AgentTaskRuntime(f.ctx,f.root,f.actor).attach({binding:f.binding});expect(state.tasks).toHaveLength(1);expect(state.tasks[0]!.context.editorContext).toEqual(f.context);expect(state.tasks[0]!.chatTurn!.phase).toBe('compiling');return f.result;});
 const emit=vi.fn();expect(await f.make().run(f.actor,'Original instruction','run-workspace',f.context,execute,emit)).toEqual(f.result);
 expect(execute).toHaveBeenCalledTimes(1);expect(emit).toHaveBeenCalledTimes(2);
 const replay=vi.fn();expect(await f.make().run(f.actor,'Original instruction','run-workspace',f.context,replay,vi.fn())).toEqual(f.result);expect(replay).not.toHaveBeenCalled();
 const attached=await f.make().attach(f.actor,f.binding);expect(attached!.state.tasks).toHaveLength(1);expect(attached!.state.tasks[0]!.chatTurn!.delivery!.result).toEqual(f.result);
 const thread=await new AiThreadStore({rootDir:f.root}).getThread(f.actor,'event-editor',f.binding.scope,f.binding.threadId);expect(thread.messages.map(m=>m.content)).toEqual(['Original instruction','Original response']);
 expect(await f.ctx.store.get('EVG-CHAT-TASK')).toEqual(before);
});
it('recovers scratch-scoped chat after workspace initialization and pins its real study revision',async()=>{
 const f=await setup(),context={...f.context,studyId:'STU-scratch'},execute=vi.fn(async()=>({...f.result,events:[{eventId:'scratch-preview',event_type:'add_material',details:{material:'DMEM',volumeUl:100}}]})),before=await f.ctx.store.get('RUN-CHAT-TASK');
 await expect(f.make().run(f.actor,'add 100 uL of DMEM','run-workspace',context,execute,vi.fn())).rejects.toThrow('The original working record STU-scratch is unavailable.');
 expect(execute).not.toHaveBeenCalled();
 await ensureScratchStudy(f.ctx.store,fileURLToPath(new URL('../../../records/seed',import.meta.url)));
 expect((await f.make().run(f.actor,'add 100 uL of DMEM','run-workspace',context,execute,vi.fn())).events).toHaveLength(1);
 expect(execute).toHaveBeenCalledTimes(1);
 const study=(await f.ctx.store.get('STU-scratch'))!,view=(await f.make().attach(f.actor,f.binding))!;
 expect(view.state.tasks[0]!.chatTurn!.sources).toContainEqual({recordId:study.recordId,revision:token(study)});
 const after=await f.ctx.store.get('RUN-CHAT-TASK');
 // Creating the scratch study advances the repository generation, not the run.
 expect(after!.payload).toEqual(before!.payload);expect(token(after!)).toBe(token(before!));
 const replay=vi.fn();await f.make().run(f.actor,'add 100 uL of DMEM','run-workspace',context,replay,vi.fn());expect(replay).not.toHaveBeenCalled();
 await f.ctx.store.update({envelope:{...study,payload:{...study.payload,description:'Changed after the preview'}}});
 await expect(f.make().attach(f.actor,f.binding)).rejects.toThrow(/changed/i);
});
it('continues to reject genuinely missing original study records before calling the model',async()=>{
 const f=await setup(),execute=vi.fn();
 await expect(f.make().run(f.actor,'Original instruction','run-workspace',{...f.context,studyId:'STU-MISSING'},execute,vi.fn())).rejects.toThrow('The original working record STU-MISSING is unavailable.');
 expect(execute).not.toHaveBeenCalled();
});
it('serializes duplicate input and refuses a reused identity with different input',async()=>{
 const f=await setup();let release:()=>void=()=>{};const gate=new Promise<void>(resolve=>{release=resolve});
 const execute=vi.fn(async()=>{await gate;return f.result});
 const first=f.make().run(f.actor,'Original instruction','run-workspace',f.context,execute,vi.fn());
 await vi.waitFor(()=>expect(execute).toHaveBeenCalledTimes(1));
 const second=f.make().run(f.actor,'Original instruction','run-workspace',f.context,execute,vi.fn());release();await Promise.all([first,second]);expect(execute).toHaveBeenCalledTimes(1);
 await expect(f.make().run(f.actor,'Different instruction','run-workspace',f.context,execute,vi.fn())).rejects.toThrow(/different input/i);
});
it('keeps late output from superseding a newer request',async()=>{
 const f=await setup();let release:()=>void=()=>{};const gate=new Promise<void>(resolve=>{release=resolve});let started=false;
 const save=(context:EditorContext,id:string)=>{
   const key=deriveContextCacheKey('run-workspace',context);
   keys.push(key);
   holdShorthandIntent(key,{yaml:id,doc:{intentId:id,actions:[]},clarifications:[]});
   return key;
 };
 let oldSignal:AbortSignal|undefined;
 const first=f.make().run(f.actor,'Old instruction','run-workspace',f.context,async(_,__,ctx)=>{
   oldSignal=taskInferenceSignal();started=true;await gate;save(ctx!,'old');return f.result;
 },vi.fn());
 const rejected=expect(first).rejects.toThrow(/superseded/i);await vi.waitFor(()=>expect(started).toBe(true));
 const newer={...f.context,journeyThread:{...f.context.journeyThread!,messageId:'request-two'}};
 let newKey='';
 await f.make().run(f.actor,'New instruction','run-workspace',{...newer,loopAskCounts:{old:4}},async(_,__,ctx)=>{
   expect(ctx?.[committedChat]).toMatchObject({history:[],questionIds:[]});
   expect(ctx?.loopAskCounts).toBeUndefined();
   expect(oldSignal?.aborted).toBe(true);
   expect(taskInferenceSignal()?.aborted).toBe(false);
   newKey=save(ctx!,'new');return f.result;
 },vi.fn());release();await rejected;
 expect(peekHeldShorthandIntent(newKey)?.yaml).toBe('new');
 const state=(await f.make().attach(f.actor,f.binding))!.state;expect(state.tasks).toHaveLength(2);expect(state.tasks[0]!.status).toBe('cancelled');expect(state.activeTaskId).toBe(state.tasks[1]!.taskId);
});
it('recovers a persisted response after publication failed without compiling again',async()=>{
 const f=await setup();const original=AiThreadStore.prototype.append;let failed=false;
 vi.spyOn(AiThreadStore.prototype,'append').mockImplementation(async function(...args){if(args[2].message.role==='assistant'&&!failed){failed=true;throw new Error('Simulated lost publication')}return original.apply(this,args)});
 await expect(f.make().run(f.actor,'Original instruction','run-workspace',f.context,async()=>f.result,vi.fn())).rejects.toThrow(/lost publication/);
 await f.make().attach(f.actor,f.binding);
 const execute=vi.fn();expect(await f.make().run(f.actor,'Original instruction','run-workspace',f.context,execute,vi.fn())).toEqual(f.result);expect(execute).not.toHaveBeenCalled();
 const thread=await new AiThreadStore({rootDir:f.root}).getThread(f.actor,'event-editor',f.binding.scope,f.binding.threadId);expect(thread.messages).toHaveLength(2);
});
it('retains one task identity from chat through a material clarification',async()=>{
 const f=await setup(),fact={label:'Task reagent',reason:'unknown-noun',actionLocation:{actionIndex:0,action:'add_material' as const,argument:'material'},journey:nounCreateJourneyForCandidate('Task reagent','unknown-noun')!};
 const yaml='intentId: chat-task-fixture\nactions:\n  - action: add_material\n    material: Task reagent\n    labware: plate1\n    targetWells: [E4, F5]\n    volumeUl: 1\n';
 const key=deriveContextCacheKey('run-workspace',f.context);keys.push(key);holdShorthandIntent(key,{yaml,doc:parseShorthandForChat(yaml),clarifications:[fact]});
 const result:AgentResult={...f.result,clarificationRequests:[{id:factRequestId(fact),kind:'material',prompt:'Choose Task reagent',options:[],journey:fact.journey,absence:{mention:fact.label,reason:'Missing local material'}}]};
 await f.make().run(f.actor,'Add Task reagent','run-workspace',f.context,async()=>{await new CreationJourneyCheckpoint(f.root,f.ctx.store).capture(f.actor,'Add Task reagent','run-workspace',f.context,result);return result},vi.fn());
 const original=(await f.make().attach(f.actor,f.binding))!.state;
 const opened=await new MaterialTaskService(f.ctx,f.root,f.actor).start({checkpoint:result.clarificationRequests![0]!.pendingCheckpoint!,requestId:factRequestId(fact),doorId:'add-from-vendor-or-ontology'});
 expect(opened.state.tasks).toHaveLength(1);expect(opened.state.activeTaskId).toBe(original.activeTaskId);expect(opened.state.tasks[0]!.prompt).toBe('Add Task reagent');
});
it('rejects changed sources before replaying an unapplied proposal and isolates actors',async()=>{
 const f=await setup();await f.make().run(f.actor,'Original instruction','run-workspace',f.context,async()=>({...f.result,events:[{eventId:'evt-fixture',event_type:'incubate',details:{duration:'PT7M'}}] as AgentResult['events']}),vi.fn());
 expect(await f.make().attach('USR-OTHER',f.binding)).toBeNull();
 const graph=(await f.ctx.store.get('EVG-CHAT-TASK'))!;await f.ctx.store.update({envelope:{...graph,payload:{...graph.payload,name:'Changed after preview'}}});
 await expect(f.make().attach(f.actor,f.binding)).rejects.toThrow(/changed/i);
});
it('retains a failed request without automatically retrying inference',async()=>{
 const f=await setup();await expect(f.make().run(f.actor,'Original instruction','run-workspace',f.context,async()=>{throw new Error('Inference interrupted')},vi.fn())).rejects.toThrow(/Inference interrupted/);
 const state=(await f.make().attach(f.actor,f.binding))!.state;expect(state.tasks[0]!.chatTurn!.phase).toBe('failed');expect(state.tasks[0]!.prompt).toBe('Original instruction');
 const execute=vi.fn();const result=await f.make().run(f.actor,'Original instruction','run-workspace',f.context,execute,vi.fn());expect(result.success).toBe(false);expect(execute).not.toHaveBeenCalled();
});
it('blocks a proposal when its original graph changes during execution',async()=>{
 const f=await setup();
 await expect(f.make().run(f.actor,'Original instruction','run-workspace',f.context,async()=>{
  const graph=(await f.ctx.store.get('EVG-CHAT-TASK'))!;await f.ctx.store.update({envelope:{...graph,payload:{...graph.payload,name:'Concurrent edit'}}});
  return {...f.result,events:[{eventId:'stale-event',event_type:'incubate',details:{duration:'PT7M'}}] as AgentResult['events']};
 },vi.fn())).rejects.toThrow(/changed/i);
 const task=(await f.make().attach(f.actor,f.binding))!.state.tasks[0]!;
 expect(task.chatTurn!.phase).toBe('failed');expect(task.chatTurn!.delivery!.result.events).toEqual([]);
});
it('revises the same root and restores the newest preview after a later question, including a lost Apply acknowledgement',async()=>{
 const f=await setup(),event={eventId:'revised-preview',event_type:'incubate',details:{labwareId:'plate1',duration:'PT8M'}};
 await f.make().run(f.actor,'Original instruction','run-workspace',f.context,async()=>f.result,vi.fn());
 let view=(await f.make().attach(f.actor,f.binding))!,taskId=view.state.activeTaskId!;
 const context=(messageId:string,purpose:'continue'|'revise')=>({...f.context,journeyThread:{...f.context.journeyThread!,messageId},agentTaskTurn:{conversationId:view.state.conversationId,taskId,purpose,expectedRevision:view.state.revision}});
 await f.make().run(f.actor,'Use eight minutes','run-workspace',context('revise-one','revise'),async()=>({...f.result,events:[event]}),vi.fn());
 view=(await f.make().attach(f.actor,f.binding))!;expect(view.state.tasks).toHaveLength(1);expect(view.projection.delivery?.payload.result.events).toEqual([event]);
 await f.make().run(f.actor,'Why eight?','run-workspace',context('question-one','continue'),async()=>({...f.result,notes:['Explained eight minutes']}),vi.fn());
 view=(await f.make().attach(f.actor,f.binding))!;expect(view.projection.delivery?.mode).toBe('dialogue');expect(view.projection.proposal?.result.events).toEqual([event]);
 const graph=(await f.ctx.store.get('EVG-CHAT-TASK'))!;await f.ctx.store.update({envelope:{...graph,payload:{...graph.payload,events:[event]}}});
 expect((await f.make().attach(f.actor,f.binding))!.state.activeTaskId).toBeNull();
});
it('distinguishes a finished prose turn from pending native work and explicitly starts the next objective',async()=>{
 const f=await setup();await f.make().run(f.actor,'Original instruction','run-workspace',f.context,async()=>f.result,vi.fn());
 const previous=(await f.make().attach(f.actor,f.binding))!;expect(previous.projection.turnPurpose).toBe('new-task');
 const context={...f.context,journeyThread:{...f.context.journeyThread!,messageId:'independent-work'},agentTaskTurn:{conversationId:previous.state.conversationId,taskId:previous.state.activeTaskId!,purpose:'new-task' as const,expectedRevision:previous.state.revision}};
 const event={eventId:'new-objective-event',event_type:'incubate',details:{labwareId:'plate1',duration:'PT8M'}};
 expect((await f.make().run(f.actor,'New objective','run-workspace',context,async()=>({...f.result,events:[event]}),vi.fn())).events).toEqual([event]);
 const current=(await f.make().attach(f.actor,f.binding))!;expect(current.state.tasks).toHaveLength(2);expect(current.state.tasks[0]!.status).toBe('cancelled');expect(current.state.tasks[1]!.prompt).toBe('New objective');expect(current.projection.turnPurpose).toBe('revise');
});
it('requires the saved placement, instance and definition before reconciling a first-graph placement',async()=>{
 const f=await setup();
 await create(f.ctx,'labware-definition',{kind:'labware-definition',id:'LW-PLACEMENT',display_name:'Reviewed single well',topology:{addressing:'single'},unanchored_reason:'Fixture declaration'});
 const run=(await f.ctx.store.get('RUN-CHAT-TASK'))!;
 const payload={...run.payload};delete payload.methodEventGraphId;
 await f.ctx.store.update({envelope:{...run,payload}});
 const context={...f.context,eventGraphId:undefined};
 const event={eventId:'place-first-graph',event_type:'create_container',details:{labwareId:'local:LW-PLACEMENT'}};
 await f.make().run(f.actor,'Place reviewed labware','run-workspace',context,async()=>({...f.result,events:[event]}),vi.fn());
 const pending=(await f.make().attach(f.actor,f.binding))!;
 await expect(new MaterialTaskService(f.ctx,f.root,f.actor).settle(pending.state.conversationId,{taskId:pending.state.activeTaskId,outcome:'accepted'})).rejects.toThrow(/backed placement/);
 const graph=(await f.ctx.store.get('EVG-CHAT-TASK'))!;
 await f.ctx.store.update({envelope:{...graph,payload:{...graph.payload,events:[{...event,details:{labwareId:'deck-placement'}}]}}});
 const currentRun=(await f.ctx.store.get(run.recordId))!;
 await f.ctx.store.update({envelope:{...currentRun,payload:{...currentRun.payload,methodEventGraphId:graph.recordId}}});
 await expect(f.make().attach(f.actor,f.binding)).rejects.toThrow(/changed/);
 await create(f.ctx,'labware-instance',{kind:'labware-instance',recordId:'LAB-INST-PROOF',labwareId:'LW-PLACEMENT'});
 const saved=(await f.ctx.store.get(graph.recordId))!;
 await f.ctx.store.update({envelope:{...saved,payload:{...saved.payload,labwares:[{labwareId:'deck-placement',labwareType:'reservoir',name:'Reviewed single well',addressing:{type:'single'},geometry:{},sourceRecordId:'LW-PLACEMENT',instanceRecordId:'LAB-INST-PROOF'}],editorLayout:{surface:'event-editor/v1',placements:[{placementId:'proof-placement',labwareId:'deck-placement',location:{kind:'lawn',xMm:0,yMm:0},orientation:'landscape'}]}}}});
 expect((await f.make().attach(f.actor,f.binding))!.state.activeTaskId).toBeNull();
});

it.each(['native','foreign-placement','unbound-event'])('reconciles a mixed placement/fill/transfer by its native placement identity among existing vessels (%s)',async proof=>{
 const f=await setup(),definition='LW-MIXED';
 await create(f.ctx,'labware-definition',{kind:'labware-definition',id:definition,display_name:'Reviewed trough',topology:{addressing:'single'},unanchored_reason:'Synthetic contract'});
 const events=[{eventId:'mixed-place',event_type:'create_container',details:{}},{eventId:'mixed-fill',event_type:'add_material',details:{labwareId:definition,wells:['1'],volume:{value:10000,unit:'uL'}}},{eventId:'mixed-transfer',event_type:'transfer',details:{source_labwareId:definition,dest_labwareId:'existing-plate',source_wells:['1'],dest_wells:['A2'],volume:{value:100,unit:'uL'}}}];
 const result={...f.result,events,resolvedLabwares:[{recordId:'existing-plate',hint:'plate1',title:'Existing plate'},{recordId:definition,hint:'trough',title:'Reviewed trough'}]} as AgentResult;
 await f.make().run(f.actor,'Place a trough, fill it and transfer to the existing plate','run-workspace',f.context,async()=>result,vi.fn());
 const pending=(await f.make().attach(f.actor,f.binding))!,task=pending.state.tasks[0]!,delivery=pending.projection.delivery!.payload;
 const {placementUuid}=await import('./TaskProjection.js');
 const placementRequestId=proof==='foreign-placement'?'foreign-request':placementUuid(JSON.stringify([pending.state.conversationId,task.taskId,delivery.deliveryId,definition]))+'-0';
 await create(f.ctx,'labware-instance',{kind:'labware-instance',recordId:'LAB-INST-MIXED',labwareId:definition});
 const graph=(await f.ctx.store.get('EVG-CHAT-TASK'))!;
 const accepted=events.map((event,index)=>({...event,details:{...event.details,...(index===0?{labwareId:'new-trough'}:index===1?{labwareId:'new-trough'}:{source_labwareId:'new-trough'})}}));
 if(proof==='unbound-event')accepted[2]!.details.source_labwareId=definition;
 await f.ctx.store.update({envelope:{...graph,payload:{...graph.payload,events:accepted,labwares:[{labwareId:'existing-plate',labwareType:'plate_96',name:'Existing',addressing:{type:'single'},geometry:{}},{labwareId:'new-trough',labwareType:'reservoir',name:'Reviewed trough',addressing:{type:'single'},geometry:{},sourceRecordId:definition,instanceRecordId:'LAB-INST-MIXED',placementRequestId}],editorLayout:{surface:'event-editor/v1',placements:[{placementId:'place-mixed',labwareId:'new-trough',location:{kind:'lawn',xMm:0,yMm:0},orientation:'landscape'}]}}}});
 if(proof!=='native')await expect(f.make().attach(f.actor,f.binding)).rejects.toThrow(/changed/);
 else{const restored=await f.make().attach(f.actor,f.binding);expect(restored!.state.activeTaskId).toBeNull();const {readAgentTask}=await import('./TaskProjection.js');expect((await readAgentTask(f.ctx,f.root,f.actor,pending.state.conversationId)).state).toEqual(restored!.state)}
})

it('uses saved record facets rather than browser notes and withholds stale AI edits and prose',async()=>{
 const f=await setup(),emit=vi.fn();
 const source=(await f.ctx.store.get('RUN-CHAT-TASK'))!;
 await f.ctx.store.update({envelope:{...source,payload:{...source.payload,experimentalNotes:{design:'Saved design'}}}});
 const response=f.make().run(f.actor,'Revise the design','run-workspace',{...f.context,recordFacets:[{fields:{design:'Forged browser design'}}]},async(send,_instruction,context)=>{
  expect(context!.recordFacets).toContainEqual(expect.objectContaining({recordId:'RUN-CHAT-TASK',fields:expect.objectContaining({design:'Saved design'})}));
  send({type:'text_delta',delta:'Stale answer'});
  send({type:'record_draft_proposal',recordDraft:{operation:'edit-record-fields',fields:{design:'Stale proposal'}}});
  const current=(await f.ctx.store.get('RUN-CHAT-TASK'))!;
  await f.ctx.store.update({envelope:{...current,payload:{...current.payload,experimentalNotes:{design:'Concurrent design'}}}});
  return f.result;
 },emit);
 await expect(response).rejects.toThrow(/changed/i);
 expect(emit.mock.calls.map(call=>call[0].type)).not.toContain('record_draft_proposal');
 expect(emit.mock.calls.filter(call=>call[0].type==='text_delta')).toEqual([]);
});

it('pins a fresh note proposal to the authorized active record revision before emitting it',async()=>{
 const f=await setup(),emit=vi.fn(),record=(await f.ctx.store.get('RUN-CHAT-TASK'))!;
 const proposal={operation:'edit-record-fields',fields:{conclusion:'An interpretation'}};
 await f.make().run(f.actor,'Draft the conclusion','run-workspace',f.context,async(send)=>{
  send({type:'record_draft_proposal',recordDraft:proposal});return f.result;
 },emit);
 expect(emit).toHaveBeenCalledWith({type:'record_draft_proposal',recordDraft:proposal,target:{recordId:record.recordId,expectedSha:token(record)}});
 expect((await f.ctx.store.get(record.recordId))!.payload.experimentalNotes).toBeUndefined();
});

it('grounds ordinary project chat in saved reasoning even with blank experimental notes', async () => {
 const f = await setup();
 const studyId = 'STU-instrument';
 const inquiry = [
   { id: 'q', type: 'question', text: 'Why do the readings differ?' },
   { id: 'h', type: 'hypothesis', questionId: 'q', text: 'Calibration offset' },
   { id: 'o', type: 'observation', questionId: 'q', text: 'BLUEBIRD-42 measured 100 and 117.' },
 ].map(e => ({ ...e, recordedAt: '2026-12-20T10:00:00Z', recordedBy: f.actor }));
 const study = await create(f.ctx,'study',{kind:'study', recordId:studyId, shortSlug:'instrument', title:'Instruments', inquiry});
 await f.ctx.authorizationService.ensureOwnerPolicy(study, f.actor);
 const binding = {endpoint:'browser' as const, scope:studyId, threadId:'project-thread'};
 const context:EditorContext = {labwares:[],availableVerbs:[],eventSummary:'',recordId:studyId,studyId,
   recordFacets:[{text:'Forged history'}],journeyThread:{...binding, messageId:'project-question',originRoute:'/project/'+studyId}};
 let serialized = '';
 await f.make().run(f.actor,'What is our research question?', 'analysis',context,async(_send,_instruction,effective) => {
   const { buildVolatileContextMessage } = await import('../ai/systemPrompt.js');
   serialized = buildVolatileContextMessage(effective!) ?? '';
   expect(effective!.recordFacets!.find(item => item.facet==='projectReasoning')).not.toHaveProperty('edit');
   return f.result;
 },vi.fn());
 for(const e of inquiry) expect(serialized).toContain(e.text);
 expect(serialized).not.toContain('Forged history');
 const view = await f.make().attach(f.actor,binding);
 expect(view?.state.tasks[0]?.chatTurn?.sources).toHaveLength(1);
 const turn={...context,activeTabKind:'project-details',journeyThread:{...context.journeyThread!,messageId:'interpret'}};
 const result=await f.make().run(f.actor,'Draft an interpretation','analysis',turn,async()=>({
   success:true,reasoningIntent:{model:'test',fields:{operation:'propose_interpretation',observationIds:['o'],hypothesisId:'h',
     text:'The readings differ.',limitations:['Single measurement'],uncertainty:'Reproducible?',bearing:'inconclusive'}}
 }),vi.fn());
 expect(result.inquiryProposal?.draft).toMatchObject({type:'interpretation',basis:['h','o']});
 expect(result.reasoningIntent).toBeUndefined();
 const restored = await f.make().attach(f.actor,binding);
 expect(restored?.projection.delivery?.payload.result.inquiryProposal).toEqual(result.inquiryProposal);
 expect((await f.ctx.store.get(studyId))?.payload.inquiry).toEqual(inquiry);
})

it.each([
 ['project','project'], ['workspace','workspace'],
 ['project','workspace'], ['workspace','project'],
 ['settings','empty'], ['empty','project'], ['project','settings'],
])('restores project answers by question identity and replays once (%s to %s)',async(from,to)=>{
 const {projectUse}=await import('./ScientificIntent.js');
 const f=await setup(),id='STU-ARCHIVE';
 const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'archive',title:'Archive'});
 await f.ctx.authorizationService.ensureOwnerPolicy(study,f.actor);
 const binding={endpoint:'browser' as const,scope:id,threadId:'archive-thread'};
 const page=(place:string,messageId:string)=>({labwares:[],availableVerbs:[],eventSummary:'',
   ...(place==='project' ? {recordId:id,studyId:id,activeTabKind:'project-details'} :
     place==='settings' ? {activeTabKind:'settings'} : place==='workspace' ? {route:'/lab/labware/new'} : {}),
   journeyThread:{...binding,messageId,originRoute:place==='project'?'/project/'+id:place==='workspace'?'/lab/labware/new':'/'+place}});
 const questions=['Width','Height'].map(id=>({id,kind:'parameter' as const,prompt:id+'?',options:[]}));
 await f.make().run(f.actor,'Review the dimensions','analysis',{...page(from,'original'),intendedUse:'design'},async()=>({success:true,clarificationRequests:questions}),vi.fn());
 const {state}= (await f.make().attach(f.actor,binding))!;
 const turn={...page(to,'answers'),agentTaskTurn:{conversationId:state.conversationId,taskId:state.activeTaskId!,expectedRevision:state.revision,purpose:'revise' as const}};
 const run=vi.fn(async (_emit:unknown,_instruction:unknown,effective?:import('../ai/types.js').EditorContext)=>{
   expect(effective?.[committedChat]).toMatchObject({taskId:state.activeTaskId,questionIds:['Width','Height']});
   expect(effective?.recordFacets).toContainEqual(expect.objectContaining({facet:'projectReasoning',recordId:id}));
   expect(effective?.[projectUse]).toMatchObject({preview:true,current:{intendedUse:'design',source:'scientist'}});
   return {success:true,clarificationRequests:questions};
 });
 for(let i=0;i<2;i++)await f.make().run(f.actor,'Use the answers','analysis',turn,run,vi.fn(),[{requestId:'Height',value:'80'},{requestId:'Width',value:'32'},{requestId:'OTHER',value:'99'}]);
 expect(run).toHaveBeenCalledTimes(1);
 const restored=(await f.make().attach(f.actor,binding))!.state;
 expect(restored.conversationId).toBe(state.conversationId);
 expect(restored.activeTaskId).toBe(state.activeTaskId);
 expect(restored.tasks).toHaveLength(1);
 const revised=restored.tasks[0]!.turns![0]!;
 expect(revised.scientificIntent).toMatchObject({intendedUse:'design',source:'scientist'});
 expect(revised.sources.some(s=>s.recordId===id)).toBe(true);
 expect(revised.answers).toEqual([{requestId:'Width',question:'Width?',value:'32'},{requestId:'Height',question:'Height?',value:'80'}]);
 const restart={...page(to,'repeat'),agentTaskTurn:{...turn.agentTaskTurn,purpose:'new-task' as const,expectedRevision:restored.revision}};
 await f.make().run(f.actor,'Review the dimensions','analysis',restart,async(_emit,_instruction,effective)=>{
   expect(effective?.[committedChat]).toMatchObject({history:[],hasCommittedTurns:true});
   expect(effective?.[projectUse]).toEqual({preview:true,projectId:id});
   return {success:true,clarificationRequests:questions};
 },vi.fn());
 const next=(await f.make().attach(f.actor,binding)).state;
 expect(next.activeTaskId).not.toBe(restored.activeTaskId);
 expect(next.tasks[0]?.turns?.[0]?.answers).toEqual(revised.answers);
});

it('tracks intended use per project instruction, permits correction and keeps the original revision',async()=>{
 const f=await setup(),id='STU-GOAL';
 const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'goal',title:'Goal'});
 await f.ctx.authorizationService.ensureOwnerPolicy(study,f.actor);
 const binding={endpoint:'browser' as const,scope:id,threadId:'goal-thread'};
 const service=f.make();
 const {projectUse}=await import('./ScientificIntent.js');
 const {buildVolatileContextMessage}=await import('../ai/systemPrompt.js');
 const base={labwares:[],availableVerbs:[],eventSummary:'',recordId:id,studyId:id,activeTabKind:'project-details'};
 const thread=(messageId:string)=>({...binding,messageId,originRoute:'/project/'+id});
 const first={...base,journeyThread:thread('initial'),scientificIntent:{intendedUse:'execute',source:'scientist'}};
 await service.run(f.actor,'What might a layout look like?','analysis',first,async(forward,_,effective)=>{
   expect(effective?.[projectUse]).toEqual({preview:true,projectId:id});
   expect(effective).not.toHaveProperty('scientificIntent');
   forward?.({type:'tool_call',toolName:'agent_intent',args:{intent:'answer',intendedUse:'explore'}});
   return {success:true,notes:['Preview']};
 },vi.fn());
 let {state}=await service.attach(f.actor,binding);
 const ref=()=>({conversationId:state.conversationId,taskId:state.activeTaskId!,expectedRevision:state.revision,purpose:'revise' as const});
 expect(state.tasks[0]?.chatTurn?.scientificIntent).toEqual({source:'model',originMessageId:'initial',intendedUse:'explore'});
 const correction={...base,journeyThread:thread('correct'),agentTaskTurn:ref(),intendedUse:'validate'};
 await service.run(f.actor,'Assess readiness','analysis',correction,async(forward,_,effective)=>{
   expect(buildVolatileContextMessage(effective!)).toContain('"intendedUse":"validate"');
   forward?.({type:'tool_call',toolName:'agent_intent',args:{intent:'answer',intendedUse:'execute'}});
   return {success:true,notes:['Review']};
 },vi.fn());
 state=(await service.attach(f.actor,binding)).state;
 await service.run(f.actor,'Continue','analysis',{...base,journeyThread:thread('again'),agentTaskTurn:ref()},async()=>({success:true,notes:['Review']}),vi.fn());
 state=(await f.make().attach(f.actor,binding)).state;
 const goal={intendedUse:'validate',source:'scientist',originMessageId:'correct'};
 expect(state.tasks[0]?.turns?.map(t=>t.scientificIntent)).toEqual([goal,goal]);
 expect(state.tasks[0]?.chatTurn?.scientificIntent?.intendedUse).toBe('explore');
 expect(state.tasks[0]?.chatTurn?.sources).toContainEqual({recordId:id,revision:token(study)});
 expect(state.tasks[0]?.actions).toEqual([]);
 const independent={...base,journeyThread:thread('fresh'),agentTaskTurn:{...ref(),purpose:'new-task' as const}};
 await expect(service.run(f.actor,'New task','analysis',{...independent,intendedUse:'approved'},vi.fn(),vi.fn())).rejects.toThrow(/intended use/);
 await service.run(f.actor,'New task','analysis',independent,async(forward,_,effective)=>{
   expect(effective?.[projectUse]).toEqual({preview:true,projectId:id});
   forward?.({type:'tool_call',toolName:'agent_intent',args:{intent:'answer',intendedUse:'approved'}});
   return {success:true,notes:['OK']};
 },vi.fn());
 expect((await service.attach(f.actor,binding)).state.tasks.at(-1)?.chatTurn?.scientificIntent).toBeUndefined();
});

it('rechecks the conversation study after revocation even on a blank workspace',async()=>{
 const f=await setup(),id='STU-PRIVATE';
 const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'private',title:'Private'});
 await f.ctx.authorizationService.ensureOwnerPolicy(study,f.actor);
 const service=f.make(),binding={endpoint:'browser' as const,scope:id,threadId:'private-chat'};
 const {conversationProjectSource}=await import('./ConversationProject.js');
 expect(await conversationProjectSource(f.ctx,f.actor,id)).toMatchObject({recordId:id});
 expect(await conversationProjectSource(f.ctx,f.actor,undefined)).toBeUndefined();
 const turn=(messageId:string)=>({labwares:[],availableVerbs:[],eventSummary:'',journeyThread:{...binding,messageId,originRoute:'/'}});
 await service.run(f.actor,'What is our research question?','analysis',turn('first'),async()=>({success:true,notes:['No entries']}),vi.fn());
 const execute=vi.fn();
 const deny=vi.spyOn(f.ctx.authorizationService,'canAccess').mockResolvedValue(false);
 try {
   await expect(service.attach(f.actor,binding)).rejects.toThrow(/access denied/i);
   await expect(service.run(f.actor,'Continue','analysis',turn('second'),execute,vi.fn())).rejects.toThrow(/access denied/i);
   expect(execute).not.toHaveBeenCalled();
 } finally {deny.mockRestore()}
});

it.each([true,false])('retains the native preview when the summary succeeds or fails and replays once (success %s)',async(ok)=>{
 const {projectUse}=await import('./ScientificIntent.js')
 const f=await recordHarness()
 fixtures.push(f)
 const actor='USR-CONTRACT',id='STU-OBJECTIVES'
 const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'objectives',title:'Objectives'})
 await f.ctx.authorizationService.ensureOwnerPolicy(study,actor)
 const service=new ChatTaskService(f.ctx,join(f.root,'var','ai-threads'))
 const binding={endpoint:'browser' as const,scope:id,threadId:'draft-summary'}
 const page={labwares:[],eventSummary:'',availableVerbs:[],studyId:id,recordId:id,
   journeyThread:{...binding,messageId:'one',originRoute:'/project/'+id}}
 const steps=['Draft a layout','Summarize the layout']
 let calls=0
 const send=()=>service.run(actor,'Can you navigate to the plate layout view and then draft a layout and then summarize it','event-editor',page,async(forward,_,context)=>{
   const scope=context![projectUse]!
   if(!scope.planning){
     expect(calls).toBe(0)
     await scope.startObjectives!([{title:steps[0]!,check:'preview'},{title:steps[1]!,check:'answer'}])
     return {success:true}
   }
   const prompt=scope.planning.begin(steps)
   if(++calls===1){
     forward!({type:'tool_call',toolName:'agent_intent',args:{intent:'event_shorthand',intendedUse:'design'}})
     return {success:true,events:[{eventId:'sample',event_type:'sample',verb:'sample',vocabPackId:'general',details:{},
      provenance:{actor:'ai-agent',timestamp:'2026-01-01T00:00:00Z',method:'automated',actionGroupId:'draft'}}],shorthand:'Layout A',notes:['Draft only.'],
       requirementsReview:{operation:'project-preview',intendedUse:'design',requirements:[],
         containers:[{id:'a',label:'Sample',mentions:[]}]}}
   }
   expect(scope.priorDraft).toBe('Layout A')
   expect(prompt).toContain('Layout A')
   forward!({type:'tool_call',toolName:'agent_intent',args:{intent:'answer'}})
   if(!ok)return {success:false,error:'Summary unavailable.'}
   forward!({type:'text_delta',delta:'Summary'})
   return {success:true}
 },vi.fn())
 expect(await send()).toMatchObject({shorthand:'Layout A',notes:['Draft only.',ok?'Summary':'Partial result. Summary unavailable.'],events:[{eventId:'sample'}]})
 expect(await send()).toMatchObject({shorthand:'Layout A'})
 expect(calls).toBe(2)
})

it('retains validation evidence and reuses only paired answers when retrying the same failed turn', async()=>{
 const f=await setup(),id='STU-ARCHIVE';
 const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'archive',title:'Archive'});
 await f.ctx.authorizationService.ensureOwnerPolicy(study,f.actor);
 const binding={endpoint:'browser' as const,scope:id,threadId:'retry-thread'};
 const page=(messageId:string)=>({labwares:[],availableVerbs:[],eventSummary:'',recordId:id,studyId:id,
   activeTabKind:'project-details',journeyThread:{...binding,messageId,originRoute:'/project/'+id}});
 await f.make().run(f.actor,'Review dimensions','analysis',page('original'),async()=>({success:true,
   clarificationRequests:[{id:'Width',kind:'parameter' as const,prompt:'Width?',options:[]}]}),vi.fn());
 const savedThread=await new AiThreadStore({rootDir:f.root}).getThread(f.actor,binding.endpoint,binding.scope,binding.threadId);
 expect(savedThread.messages.at(-1)?.content).toBe('Width?');
 const rejected=[{draft:'broken',diagnostics:['/actions'],model:'local'}];
 for(const message of ['answer','retry']){
   const {state}=(await f.make().attach(f.actor,binding))!;
   const turn={...page(message),agentTaskTurn:{conversationId:state.conversationId,taskId:state.activeTaskId!,expectedRevision:state.revision,purpose:'revise' as const}};
   await f.make().run(f.actor,'Use the answers','analysis',turn,async()=>({success:false,error:'invalid',shorthandRejections:rejected}),vi.fn(),[{requestId:'Width',value:'32'},{requestId:'extra',value:'99'}]);
   const last=(await f.make().attach(f.actor,binding))!.state.tasks[0]!.turns!.at(-1)!;
   expect(last.delivery?.result.shorthandRejections).toEqual(rejected);
   expect(last.answers).toEqual([{requestId:'Width',question:'Width?',value:'32'}]);
 }
 const {ChatCorpus}=await import('../corpus/ChatCorpus.js');
 const corpus=new ChatCorpus(f.ctx,f.root,f.actor);
 const cases=await corpus.list();
 expect(cases.map(c=>c.category)).toEqual(['regression','regression']);
 expect((await corpus.preview({id:cases[0]!.id})).example.history.at(-1)?.shorthandRejections).toEqual(rejected);
});

it('skips default retrieval for registry navigation and pins an on-demand library read across reload',async()=>{
 const f=await setup();
 const studyId='STU-discovery';
 const study=await create(f.ctx,'study',{kind:'study',recordId:studyId,shortSlug:'discovery',title:'Discovery'});
 await f.ctx.authorizationService.ensureOwnerPolicy(study,f.actor);
 const binding={endpoint:'browser' as const,scope:studyId,threadId:'discovery-test'};
 const page=(messageId:string):EditorContext=>({labwares:[],availableVerbs:[],eventSummary:'',recordId:studyId,studyId,
   journeyThread:{...binding,messageId,originRoute:'/project/'+studyId}});
 const documents=await import('../retrieval/DocumentChat.js');
 const source=(await f.ctx.store.get('RUN-CHAT-TASK'))!;
 const pin={recordId:source.recordId,revision:token(source)};
 const search=vi.spyOn(documents,'documentChat').mockResolvedValue({pins:[pin],evidence:{status:'available',documents:[]}});
 await f.make().run(f.actor,'Go to /ingestion','analysis',page('nav'),async()=>f.result,vi.fn());
 expect(search).not.toHaveBeenCalled();
 await f.make().run(f.actor,'What is our research question?','analysis',page('find'),async(_send,_instruction,effective)=>{
   const reads=effective![committedChat]!.reads!;
   await reads.search_library!('specific report');
   expect(search).toHaveBeenCalledTimes(1);
   expect(search.mock.calls[0]?.slice(1,3)).toEqual([f.actor,'specific report']);
   return f.result;
 },vi.fn());
 const view=await f.make().attach(f.actor,binding);
 expect(view!.state.tasks.at(-1)!.chatTurn!.sources).toContainEqual(pin);
});

it('keeps partial decisions across reload, rejects a stale tab and resolves a conflict once',async()=>{
 const f=await setup(),id='STU-FACTS';
 const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'facts',title:'Facts'});
 await f.ctx.authorizationService.ensureOwnerPolicy(study,f.actor);
 const binding={endpoint:'browser' as const,scope:id,threadId:'facts-thread'};
 const page=(messageId:string)=>({labwares:[],availableVerbs:[],eventSummary:'',recordId:id,studyId:id,
   journeyThread:{...binding,messageId,originRoute:'/project/'+id}});
 const questions=['Width','Height'].map(id=>({id,kind:'parameter' as const,prompt:id+'?',menuProvider:'choice' as const,options:[]}));
 await f.make().run(f.actor,'Original','analysis',page('first'),async()=>({success:true,clarificationRequests:questions}),vi.fn());
 const ref=async()=>{
   const {state}= (await f.make().attach(f.actor,binding))!;
   return {conversationId:state.conversationId,taskId:state.activeTaskId!,purpose:'revise' as const,expectedRevision:state.revision};
 };
 const tab=await ref();
 const execute=vi.fn(async()=>({success:true,notes:['ok']}));
 const submit=(messageId:string,agentTaskTurn:typeof tab,requestId:string,value:string)=>
   f.make().run(f.actor,'Use '+value,'analysis',{...page(messageId),agentTaskTurn},execute,vi.fn(),[{requestId,value}]);
 expect((await submit('partial',tab,'Width','32')).clarificationRequests?.map(q=>q.id)).toEqual(['Height']);
 const warm=await f.make().nextChatPrefix(f.actor,{conversationId:tab.conversationId,revision:(await ref()).expectedRevision});
 expect(warm.scope.job).toMatchObject({original:'Original',confirmed:[{requestId:'Width',value:'32'}]});
 await expect(submit('late',tab,'Width','44')).rejects.toThrow();
 expect((await submit('conflict',await ref(),'Width','44')).clarificationRequests?.map(q=>q.id)).toEqual(['Width','Height']);
 expect((await submit('correction',await ref(),'Width','44')).clarificationRequests?.map(q=>q.id)).toEqual(['Height']);
 expect(execute).not.toHaveBeenCalled();
 let captured:unknown;
 await f.make().run(f.actor,'Use 80','analysis',{...page('last'),agentTaskTurn:await ref()},async(_,__,effective)=>{
   captured=effective?.[committedChat]?.job;
   return {success:true,notes:['ok']};
 },vi.fn(),[{requestId:'Height',value:'80'}]);
 expect(captured).toMatchObject({original:'Original',confirmed:[
   {requestId:'Width',value:'44',basis:{supersedes:'partial'}},{requestId:'Height',value:'80'}]});
 const saved=(await f.make().attach(f.actor,binding))!.state.tasks[0]!;
 expect(saved.turns![0]).toMatchObject({answers:[{value:'32'}],answerBases:[{questionTurn:'first',revision:tab.expectedRevision}]});
});

it('withholds a pending question and its warm prefix after a source revision changes',async()=>{
 const f=await setup();
 await f.make().run(f.actor,'Review width','event-editor',f.context,async()=>({success:true,clarificationRequests:[
   {id:'Width',kind:'parameter',prompt:'Width?',options:[],menuProvider:'choice'}]}),vi.fn());
 const {state}=(await f.make().attach(f.actor,f.binding))!;
 const graph=(await f.ctx.store.get('EVG-CHAT-TASK'))!;
 await f.ctx.store.update({envelope:{...graph,payload:{...graph.payload,name:'Changed after question'}}});
 await expect(f.make().attach(f.actor,f.binding)).rejects.toThrow(/changed/i);
 await expect(f.make().nextChatPrefix(f.actor,state)).rejects.toThrow(/changed/i);
});

it('restores a CLL draft and revises it on the same task without creating events', async () => {
 const f=await setup(), id='STU-CLL';
 const {projectUse}=await import('./ScientificIntent.js');
 const {modelProposal}=await import('../cll/chat.js');
 const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'cll',title:'CLL'});
 await f.ctx.authorizationService.ensureOwnerPolicy(study,f.actor);
 const binding={endpoint:'browser' as const,scope:id,threadId:'cll-draft'};
 const page={labwares:[],availableVerbs:[],eventSummary:'',studyId:id,recordId:id,
   journeyThread:{...binding,messageId:'original',originRoute:'/project/'+id}};
 const draft=await modelProposal({cll:'DESIGN original USING read WITH mode = ?mode;'});
 expect(draft.success,draft.error).toBe(true);
 await f.make().run(f.actor,'Draft a design','event-editor',page,async()=>draft,vi.fn());
 const view=(await f.make().attach(f.actor,binding))!;
 expect(view.projection.turnPurpose).toBe('revise');
 expect(view.projection.delivery?.payload.result.cllDesign).toEqual(draft.cllDesign);
 const next={...page,journeyThread:{...page.journeyThread,messageId:'revision'},
   agentTaskTurn:{conversationId:view.state.conversationId,taskId:view.state.activeTaskId!,purpose:'revise' as const,expectedRevision:view.state.revision}};
 await f.make().run(f.actor,'Rename to revised','event-editor',next,async(_,__,ctx)=>{
   expect(ctx?.[projectUse]?.priorDesign).toEqual(draft.cllDesign);
   return modelProposal({cll:'DESIGN revised USING read WITH mode = ?mode;'});
 },vi.fn());
 const restored=(await f.make().attach(f.actor,binding))!;
 expect(restored.state.tasks).toHaveLength(1);
 expect(restored.projection.delivery?.mode).toBe('preview');
 expect(restored.projection.delivery?.payload.result.cllDesign?.statement.name).toBe('revised');
 expect(restored.projection.delivery?.payload.result.events).toBeUndefined();
 expect(restored.state.tasks[0]?.chatTurn?.delivery?.result.cllDesign?.statement.name).toBe('original');
});

it('recompiles partial CLL answers across reloads without a model call', async () => {
 const f=await setup(), id='STU-DECISIONS';
 const {modelProposal}=await import('../cll/chat.js');
 const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'decisions',title:'Decisions'});
 await f.ctx.authorizationService.ensureOwnerPolicy(study,f.actor);
 const binding={endpoint:'browser' as const,scope:id,threadId:'cll-questions'};
 const page={labwares:[{labwareId:"plate-1",labwareType:"plate",name:"Study plate"}],availableVerbs:[],eventSummary:'',studyId:id,recordId:id,
   journeyThread:{...binding,messageId:'original',originRoute:'/project/'+id}};
 const draft=await modelProposal({cll:'DESIGN sample USING read(labware=?plate, mode=?mode);'});
 const questions=draft.clarificationRequests!;
 expect(questions.map(q=>q.cllDecision?.field)).toEqual(['plate','mode']);
 await f.make().run(f.actor,'Draft a read','event-editor',page,async()=>draft,vi.fn());
 const next=async(messageId:string)=>{
   const view=(await f.make().attach(f.actor,binding))!;
   expect(view.projection.turnPurpose).toBe('revise');
   return {...page,journeyThread:{...page.journeyThread,messageId},
     agentTaskTurn:{conversationId:view.state.conversationId,taskId:view.state.activeTaskId!,purpose:'revise' as const,expectedRevision:view.state.revision}};
 };
 const execute=vi.fn();
 const partial=await f.make().run(f.actor,'Use alpha for mode','event-editor',await next('partial'),execute,vi.fn(),[{requestId:questions[1]!.id,value:'alpha'}]);
 expect(execute).not.toHaveBeenCalled();
 expect(partial.cllDesign?.source).toContain('BIND sample.mode = "alpha";');
 const remaining=partial.clarificationRequests!;
 expect(remaining.map(q=>q.cllDecision?.field)).toEqual(['plate']);
 expect(remaining[0]!.cllDecision?.suggestions).toEqual(['Study plate']);
 expect(remaining[0]!.id).not.toBe(questions[0]!.id);
 const thread=await new AiThreadStore({rootDir:f.root}).getThread(f.actor,'browser',id,binding.threadId);
 expect(thread.messages[1]?.content).toContain('DESIGN sample');
 expect(thread.messages[2]?.metadata?.clarificationAnswers).toEqual([{requestId:questions[1]!.id,value:'alpha',label:'alpha'}]);
 expect(thread.messages[3]?.metadata?.clarificationRequests).toEqual(remaining);
 await expect(f.make().run(f.actor,'Stale','event-editor',await next('stale'),execute,vi.fn(),[{requestId:questions[1]!.id,value:'beta'}])).rejects.toThrow(/no longer open/);
 const rejected=await f.make().run(f.actor,'Unverified plate','event-editor',await next('bad'),execute,vi.fn(),[{requestId:remaining[0]!.id,value:'@absent'}]);
 expect(rejected.cllDesign?.revision).toBe(partial.cllDesign?.revision);
 expect(rejected.clarificationRequests?.[0]?.prompt).toContain('could not be verified');
 const result=await f.make().run(f.actor,'Use assay plate','event-editor',await next('last'),execute,vi.fn(),[{requestId:remaining[0]!.id,value:'assay'}]);
 expect(execute).not.toHaveBeenCalled();
 expect(result.cllDesign?.source).toContain('BIND sample.plate = labware("assay");');
 expect(result.cllDesign?.bindings.map(b=>b.slot)).toEqual(['mode','plate']);
 expect(result.cllDesign?.applied).toBe(false);
 expect(result.clarificationRequests).toBeUndefined();
 expect(result.events).toBeUndefined();
});

it('links a hypothetical CLL plate on a restored project task without reserving stock',async()=>{
 const f=await setup(), id='STU-PLATES';
 const {modelProposal}=await import('../cll/chat.js');
 const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'plates',title:'Plates'});
 const spec=await create(f.ctx,'labware',{kind:'labware',recordId:'LBW-PLATE',name:'Plate',labwareType:'plate',format:{rows:8,cols:12}});
 const plate=await create(f.ctx,'labware-instance',{kind:'labware-instance',recordId:'LWI-PLATE',labwareId:spec.recordId,label:'Plate A',state:'available'});
 for(const r of [study,spec,plate])await f.ctx.authorizationService.ensureOwnerPolicy(r,f.actor);
 const before=await f.ctx.store.get(plate.recordId);
 const binding={endpoint:'browser' as const,scope:id,threadId:'cll-plates'};
 const page={labwares:[],availableVerbs:[],eventSummary:'',studyId:id,recordId:id,journeyThread:{...binding,messageId:'original',originRoute:'/project/'+id}};
 const draft=await modelProposal({cll:'DESIGN sample USING serial_dilution ON ?dest WITH factor=10, points=8, finalWellVolumeUl=100[uL], targetFormat="96-well";'});
 const result=await f.make().run(f.actor,'Draft a dilution','event-editor',page,async()=>draft,vi.fn());
 expect(result.cllDesign?.review.resources[0]).toMatchObject({status:'hypothetical',slot:'dest',format:'96-well'});
 expect(result.clarificationRequests).toBeUndefined();
 const initial=result.cllDesign?.inventory!;
 expect(initial?.plates.map(p=>p.recordId)).toEqual([plate.recordId]);
 const next=async(messageId:string)=>{
   const view=(await f.make().attach(f.actor,binding))!;
   return {...page,journeyThread:{...page.journeyThread,messageId},
     agentTaskTurn:{conversationId:view.state.conversationId,taskId:view.state.activeTaskId!,purpose:'revise' as const,expectedRevision:view.state.revision}};
 };
 const execute=vi.fn();
 const refresh=await f.make().run(f.actor,'Refresh available plates','event-editor',await next('refresh'),execute,vi.fn(),[{requestId:initial.requestId+'-refresh',value:'refresh'}]);
 const offer=refresh.cllDesign?.inventory!;
 expect(offer?.plates).toEqual(initial.plates);
 expect(offer.requestId).not.toBe(initial.requestId);
 const link=async(messageId:string,value:string)=>f.make().run(f.actor,'Link plate','event-editor',await next(messageId),execute,vi.fn(),[{requestId:offer.requestId,value}]);
 await expect(link('invalid','OTHER')).rejects.toThrow(/no longer open/);
 const linked=await link('link',plate.recordId);
 expect(linked.cllDesign?.review.resources[0],linked.error).toMatchObject({status:'bound',inventory:{recordId:plate.recordId,designId:spec.recordId}});
 expect(linked.cllDesign?.revision).not.toBe(result.cllDesign?.revision);
 expect(linked.cllDesign?.review.derivations).toEqual(result.cllDesign?.review.derivations);
 expect(linked.cllDesign?.review.readiness.simulation).toBe(false);
 expect(linked.cllDesign?.inventory).toBeUndefined();
 await expect(link('stale',plate.recordId)).rejects.toThrow(/no longer open/);
 expect(execute).not.toHaveBeenCalled();
 expect(await f.ctx.store.get(plate.recordId)).toEqual(before);
});

it('keeps prose attached without deriving fields from English during delivery or reload', async()=>{
 const f=await setup()
 const text='I found the document.\n\nTo proceed, tell me:\n- Which run should this protocol be attached to? (Select one first.)\n- A run is required.'
 const result=await f.make().run(f.actor,'Attach the document','run-workspace',f.context,async emit=>{
   emit?.({type:'tool_call',toolName:'agent_intent',args:{intent:'answer',text}})
   emit?.({type:'text_delta',delta:text})
   return {success:true}
 },vi.fn())
 const id='answer-question-request-one-1'
 expect(result.clarificationRequests).toBeUndefined()
 expect(result.notes).toEqual([text])
 const view=(await f.make().attach(f.actor,f.binding))!
 expect(view.projection.turnPurpose).toBe('revise')
 const task=view.state.tasks[0]!
 task.chatTurn!.delivery!.result={success:true,notes:[text]}
 const {bindDecisions}=await import('./TaskFacts.js')
 expect(bindDecisions(task,2,[{requestId:id,value:'Example'}]).answers).toEqual([])
 expect(bindDecisions(task,2,[{requestId:id+'x',value:'Example'}]).answers).toEqual([])
})

it('recovers the authorized attachment when the run thread submits from a page without a deck', async () => {
  const f = await setup()
  const revisionRef = {kind:'record', type:'record-revision', id:'REV-0123456789ABCDEF0123456789ABCDEF'}
  const ref = {kind:'record',type:'protocol',id:'PRT-attached',revisionRef}
  const runId = 'RUN-attached'
  await create(f.ctx,'run',{kind:'run',recordId:runId,title:'Run with attachment',status:'planned',
    localProtocolRefs:[ref],createdBy:f.actor})
  const view = await import('../protocol/RunProtocolView.js')
  vi.spyOn(view,'readRunProtocolView').mockResolvedValue({
    protocolId:ref.id,revisionRef,protocol:{payload:{steps:[{stepId:'first',label:'Check equipment',ordinal:1}]}},
  } as never)
  let observed:EditorContext|undefined
  await f.make().run(f.actor,'implement step 1','analysis',{
    labwares:[],eventSummary:'',vocabPackId:'general',availableVerbs:[],
    journeyThread:{...f.context.journeyThread!,scope:runId,originRoute:'/workspace?view=Jobs'},
  },async (_forward,_instruction,ctx)=>{observed=ctx;return f.result},vi.fn())
  expect(observed?.runId).toBe(runId)
  expect(observed?.attachedProtocol).toMatchObject({recordId:ref.id,revisionRef:{id:revisionRef.id},
    steps:[{stepId:'first',ordinal:1}]})
})

it('pins the saved deck for a run question started on an empty material search',async()=>{
 const f=await setup()
 const graph=(await f.ctx.store.get('EVG-CHAT-TASK'))!
 const flask={labwareId:'lw-1',name:'T25 Flask',labwareType:'flask_t25',addressing:{type:'single'},geometry:{}}
 await f.ctx.store.update({envelope:{...graph,payload:{...graph.payload,labwares:[flask]}}})
 const context={...f.context,journeyThread:{...f.context.journeyThread!,originRoute:'/ingestion/materials?prefillName=blue'}}
 delete context.eventGraphId
 delete context.selectedWells
 let seen:EditorContext|undefined
 await f.make().run(f.actor,'implement step 6','analysis',context,async(_send,_instruction,effective)=>{
   seen=effective
   return f.result
 },vi.fn())
 expect(seen?.labwares).toEqual([{labwareId:'lw-1',name:'T25 Flask',labwareType:'flask_t25',addressing:{type:'single'},wellIds:['1']}])
 const saved=await f.make().attach(f.actor,f.binding)
 expect(saved!.state.tasks[0]!.chatTurn!.sources.map(s=>s.recordId)).toContain(graph.recordId)
})

it('carries open questions and a held draft through a prose reply without confirming values',async()=>{
 const f=await setup();
 const asked='Which container should I use, and can the amount wait?';

 const shorthand='intentId: draft\nactions:\n  - action: transfer\n    source: A\n';
 const first=await f.make().run(f.actor,'Plan a transfer','run-workspace',f.context,async()=>({
   success:true,shorthand,clarificationNeeded:asked,clarificationRequests:['Container','Amount'].map(id=>({
     id,kind:'parameter' as const,origin:'harness' as const,prompt:id+'?',options:[]
   }))
 }),vi.fn());
 expect(first.clarificationNeeded).toBe(asked);
 const {state}=await f.make().attach(f.actor,f.binding);
 const context={...f.context,journeyThread:{...f.context.journeyThread!,messageId:'reply'},
   agentTaskTurn:{conversationId:state.conversationId,taskId:state.activeTaskId!,expectedRevision:state.revision,purpose:'revise' as const}};
 const next=vi.fn(async (_emit:unknown,_instruction:unknown,effective?:EditorContext)=>{
   expect(effective?.[committedChat]?.job).toMatchObject({kind:'revise',original:'Plan a transfer',confirmed:[],
     clarificationContext:{asked,draft:shorthand,open:[{prompt:'Container?'},{prompt:'Amount?'}]}});
   return {success:true,notes:['The amount can wait.']};
 });
 const reply=await f.make().run(f.actor,'Use B. I do not know the amount yet. Can it wait?','run-workspace',context,next,vi.fn());
 expect(reply.error).toBeUndefined();
 expect(next).toHaveBeenCalledOnce();
 const restored=(await f.make().attach(f.actor,f.binding)).state;
 expect(restored.activeTaskId).toBe(state.activeTaskId);
 expect(restored.tasks[0]!.turns?.[0]?.answers).toBeUndefined();
});

it('restricts lookup to readable metadata and keeps the original draft across an answer and reload',async()=>{
 const f=await setup();
 const study=await create(f.ctx,'study',{kind:'study',recordId:'STU-LOOKUP',shortSlug:'lookup',title:'Blue Ribbon'});
 await f.ctx.authorizationService.ensureOwnerPolicy(study,f.actor);
 const draft='intentId: fixture\nactions: []';
 const first=await f.make().run(f.actor,'Prepare a report','run-workspace',f.context,async()=>({
   success:true,shorthand:draft,clarificationNeeded:'Which study and dates?',
   clarificationRequests:[{id:'range',origin:'harness',kind:'parameter',prompt:'Which dates?',options:[]}]
 }),vi.fn());
 expect(first.error).toBeUndefined();
 const {state}=await f.make().attach(f.actor,f.binding);
 const records=vi.fn(async()=>[study]);
 f.ctx.sourceReads={view:async()=>({ids:new Set([study.recordId]),records,entries:new Map([
   [study.recordId,{recordId:study.recordId,title:'Blue Ribbon',kind:'study'}],
   ['hidden',{recordId:'hidden',title:'Blue Secret',kind:'study'}]
 ])})} as never;
 const context={...f.context,journeyThread:{...f.context.journeyThread!,messageId:'lookup'},
   agentTaskTurn:{conversationId:state.conversationId,taskId:state.activeTaskId!,expectedRevision:state.revision,purpose:'revise' as const}};
 const reply=await f.make().run(f.actor,'Is Blue available?','run-workspace',context,async(emit,_,effective)=>{
   const read=await effective![committedChat]!.reads!.query_cll!('SELECT r.title FROM records AS r WHERE r.kind = "study";',3);
   expect(read).toMatchObject({partial:false,rows:[{recordId:study.recordId,revision:token(study),values:['Blue Ribbon']}]});
   expect(records).toHaveBeenCalledTimes(1);
   expect(records).toHaveBeenCalledWith([study.recordId]);
   const hits=await effective![committedChat]!.reads!.search_records!('Blue');
   expect(hits).toEqual([{recordId:study.recordId,title:'Blue Ribbon',kind:'study',revision:token(study)}]);
   emit?.({type:'tool_call',toolName:'agent_intent',args:{intent:'answer'}});
   emit?.({type:'text_delta',delta:'I found Blue Ribbon.\n\nWhich one should I use?'});
   return {success:true};
 },vi.fn());
 expect(reply.error).toBeUndefined();
 expect(records).toHaveBeenCalledWith([study.recordId]);
 const restored=await f.make().attach(f.actor,f.binding);
 expect(restored.projection.turnPurpose).toBe('revise');
 const task=restored.state.tasks.at(-1)!;
 expect(task.turns?.at(-1)?.sources).toContainEqual({recordId:study.recordId,revision:token(study)});
 expect(task.turns?.at(-1)?.mode).toBe('dialogue');
 expect(task.chatTurn?.delivery?.result.shorthand).toBe(draft);
 expect(task.turns?.at(-1)?.delivery?.result.notes?.[0]).toContain('Blue Ribbon');
});
