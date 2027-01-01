import {vendorReview} from './vendorReviewFixture.js';
import {MaterialTaskService} from './MaterialTaskService.js';
import {afterEach,expect,it,vi} from 'vitest';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {createAgentOrchestrator} from '../ai/AgentOrchestrator.js';
import {ChatTaskService} from './ChatTaskService.js';
import {AgentTaskRuntime} from './AgentTaskRuntime.js';
import {CompositionService} from './CompositionService.js';
import {InteractionController} from './InteractionController.js';
import * as catalogueModule from './ComponentCatalogue.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import Fastify from 'fastify';
import {registerMaterialTaskRoutes} from '../api/routes/material-tasks.js';
import type {AppContext} from '../server.js';
import {CreationJourneyCheckpoint} from '../ai-threads/CreationJourneyCheckpoint.js';
import {holdShorthandIntent,parseShorthandForChat,factRequestId,clearHeldShorthandIntent,peekHeldShorthandIntent,foldAnswersIntoShorthand,compileShorthandDeterministically,shorthandResultFromCompile,composeLabwareHintLookupWithDeck} from '../ai/shorthandChat.js';
import {deriveContextCacheKey} from '../ai/systemPrompt.js';
import {discoverComponents} from './ComponentCatalogue.js';
import type {CompositionProposer} from './compositionTypes.js';
import type {AgentResult,EditorContext} from '../ai/types.js';

const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[],keys:string[]=[];
afterEach(async()=>{vi.restoreAllMocks();keys.splice(0).forEach(clearHeldShorthandIntent);await Promise.all(fixtures.splice(0).map(f=>f.close()));});
async function setup(mixed=false,cold=false,project:boolean|string=false,placed=false){
 const f=await recordHarness();fixtures.push(f);const actor='USR-CONTRACT',root=join(f.root,'var/ai-threads');
 await create(f.ctx,'event-graph',{kind:'event-graph',id:'EVG-COMPOSITION',name:'Original',events:[],labwares:placed?[{labwareId:'plate1',labwareType:'plate_96'}]:[]});
 await create(f.ctx,'run',{kind:'run',recordId:'RUN-COMPOSITION',title:'Original',status:'planned',methodEventGraphId:'EVG-COMPOSITION',createdBy:actor});
 const prompt=mixed?'Create an imaging plate and add one ingredient to the original selected wells.':'Add two separately reviewed ingredients to the original selected wells.',context:EditorContext={runId:'RUN-COMPOSITION',eventGraphId:'EVG-COMPOSITION',labwares:[{labwareId:'plate1',name:'plate1',labwareType:'plate_96'}],eventSummary:'Original',vocabPackId:'general',availableVerbs:[],selectedWells:{labwareId:'plate1',wells:['E4','F5']},journeyThread:{endpoint:'event-editor',threadId:'composition',scope:'RUN-COMPOSITION',messageId:'original',originRoute:'/runs/RUN-COMPOSITION'}};
 if(cold){delete context.eventGraphId;context.labwares=[];}
 const yaml=placed?'intentId: placed\nactions:\n  - action: add_material\n    labware: plate1\n    material: first ingredient\n    volumeUl: 1\n    targetWells: [E4, F5]\n':mixed?'intentId: mixed-composition\nactions:\n  - action: create_container\n    labware: Imaging plate fixture\n  - action: add_material\n    labware: plate1\n    material: first ingredient\n    volumeUl: 1\n    targetWells: [E4, F5]\n':'intentId: ad-hoc-composition\nactions:\n  - action: add_material\n    labware: plate1\n    material: first ingredient\n    volumeUl: 1\n    targetWells: [E4, F5]\n  - action: add_material\n    labware: plate1\n    material: second ingredient\n    volumeUl: 2\n    targetWells: [E4, F5]\n';
 const materialFacts=['first ingredient','second ingredient'].map((label,actionIndex)=>({label,reason:'unknown-noun',actionLocation:{actionIndex,action:'add_material' as const,argument:'material'}}));
 const facts=placed?[materialFacts[0]!,{label:'plate1',reason:'unknown-noun',actionLocation:{actionIndex:0,action:'add_material' as const,argument:'labware'}}]:mixed?[{...materialFacts[0]!,actionLocation:{...materialFacts[0]!.actionLocation,actionIndex:1}},{label:'Imaging plate fixture',reason:'unknown-noun',actionLocation:{actionIndex:0,action:'create_container' as const,argument:'labware'}}]:materialFacts;
 const surface=project?'analysis':'run-workspace';
 if(project){
   await create(f.ctx,'study',{kind:'study',recordId:'STU-ARCHIVE',shortSlug:'archive',title:'Archive'});
   delete context.runId;delete context.eventGraphId;
   if(project===true)Object.assign(context,{recordId:'STU-ARCHIVE',studyId:'STU-ARCHIVE',activeTabKind:'project-details'});
   Object.assign(context.journeyThread!,{endpoint:'browser',scope:'STU-ARCHIVE',originRoute:typeof project==='string'?project:'/project/STU-ARCHIVE'});
 }
 const key=deriveContextCacheKey(surface,context);keys.push(key);holdShorthandIntent(key,{yaml,doc:parseShorthandForChat(yaml),clarifications:facts});
 const result:AgentResult={success:true,events:[],notes:[],clarificationRequests:facts.map(fact=>({id:factRequestId(fact),kind:mixed&&fact.actionLocation.argument==='labware'?'labware':'material',prompt:'Clarify '+fact.label,query:fact.label,options:[],absence:{mention:fact.label,reason:'Missing'}}))};
 await new ChatTaskService(f.ctx,root).run(actor,prompt,surface,context,async()=>{await new CreationJourneyCheckpoint(root,f.ctx.store).capture(actor,prompt,surface,context,result);return result;},vi.fn());
 const runtime=new AgentTaskRuntime(f.ctx,root,actor),state=await runtime.attach({binding:{endpoint:context.journeyThread!.endpoint,threadId:'composition',scope:context.journeyThread!.scope!}}),id=state.conversationId,taskId=state.activeTaskId!;
 const compile=vi.fn(async(_prompt,restored,answers)=>{
   if(project){
     const orchestrator=createAgentOrchestrator({} as never,{getToolDefinitions:()=>[],executeTool:vi.fn()},
       {baseUrl:'http://test.invalid',model:'',temperature:0,maxTokens:512},{maxTurns:1},{store:f.ctx.store});
     return orchestrator.run({prompt:_prompt,context:restored,clarificationAnswers:answers,surface,ledgerActor:actor});
   }
   const folded=foldAnswersIntoShorthand(peekHeldShorthandIntent(key)!,answers)!;const output=await compileShorthandDeterministically(folded.doc,{store:f.ctx.store,answeredSlots:folded.bindings.map(b=>({label:b.label,recordId:b.ref.replace(/^local:/,''),recordLabel:b.label})),searchLabwareByHint:composeLabwareHintLookupWithDeck(restored.labwares,undefined)});expect(output?.outcome,JSON.stringify(output)).toBe('complete');return shorthandResultFromCompile(output!,folded.yaml,'Original preview',restored.labwares);});
 const make=()=>new CompositionService(f.ctx,root,actor,compile),controller=()=>new InteractionController(f.ctx,root,actor,compile);
 const proposal={steps:facts.map((fact,i)=>({id:'step-'+(i+1),component:mixed&&i===1?'labware-creation':'material-acquisition',requestId:factRequestId(fact),...(i?{after:['step-1']}:{})}))};
 const propose=async(body:unknown=proposal)=>make().compile(id,{taskId,expectedRevision:(await runtime.get(id)).revision,commandId:crypto.randomUUID(),proposal:body});
 const start=async()=>{const view=await propose();return make().start(id,{taskId,expectedRevision:view.state.revision,commandId:'start-plan',reviewHash:view.state.tasks[0]!.composition!.reviewHash});};
 return {...f,actor,root,key,prompt,context,result,runtime,id,taskId,compile,make,controller,proposal,propose,start};
}
it('compiles before projection without scientific writes and rejects unavailable, cyclic, missing or incompatible bindings',async()=>{
 const f=await setup(),before=await f.ctx.store.list({}),view=await f.propose();
 expect(view.state.tasks[0]!.composition).toMatchObject({status:'proposed',steps:[{component:'material-acquisition'},{component:'material-acquisition'}]});
 expect(view.projection.route).toContain('/runs/RUN-COMPOSITION');expect(view.state.tasks[0]!.actions).toEqual([]);expect(await f.ctx.store.list({})).toEqual(before);
 const invalid=[{steps:[{...f.proposal.steps[0]!,component:'qpcr-analysis'}]}, {steps:[{...f.proposal.steps[0]!,component:'oligo-comparison'}]}, {steps:[{...f.proposal.steps[0]!,requestId:'invented'}]}, {steps:[{...f.proposal.steps[0]!,after:['step-2']},f.proposal.steps[1]!]},{steps:[f.proposal.steps[0]!,{...f.proposal.steps[1]!,inputs:{origin:{step:'step-1',output:'material'}}}]}];
 for(const proposal of invalid){const rejected=await f.propose(proposal as typeof f.proposal);expect(rejected.state.tasks[0]!.composition!.status).toBe('blocked');expect(rejected.state.tasks[0]!.composition!.compilation.diagnostics.length).toBeGreaterThan(0);}
 await expect(f.propose({steps:[]})).rejects.toThrow(/invalid composition request/i);
 expect(await f.ctx.store.list({})).toEqual(before);
});
it('normalizes an exact echo of a supplied origin but refuses a fabricated checkpoint or cross-thread binding',async()=>{
 const f=await setup(),view=await f.propose(),steps=view.state.tasks[0]!.composition!.steps;
 const proposal={steps:f.proposal.steps.map((step,i)=>({...step,inputs:{origin:{value:steps[i]!.origin}}}))};
 const echoed=await f.propose(proposal);expect(echoed.state.tasks[0]!.composition!.status).toBe('proposed');
 const forged=structuredClone(proposal);forged.steps[0]!.inputs.origin.value.checkpoint.threadId='different-thread';
 expect((await f.propose(forged)).state.tasks[0]!.composition!.status).toBe('blocked');
});
it.each([false,true,'/lab/labware/new?journeyMap=old&prefillName=other','/settings'])('advances from real selections through one objective and compiles only after both steps, including a lost acknowledgement and restart (project=%s)',async project=>{
 const f=await setup(false,false,project);let view=await f.start();const taskId=f.taskId;
 expect(view.state.activeTaskId).toBe(taskId);expect(view.projection.route).toContain('/ingestion/materials');
 await create(f.ctx,'material',{kind:'material',id:'MAT-PLAN-FIRST',name:'first ingredient',domain:'chemical'});
 await create(f.ctx,'material',{kind:'material',id:'MAT-PLAN-SECOND',name:'second ingredient',domain:'chemical'});
 if(project){
   const reloaded=await f.make().get(f.id);
   expect(reloaded.projection.originRoute).toBe('/project/STU-ARCHIVE');
   expect(reloaded.projection.route).toBe(view.projection.route);
 }
 const first=view.state.tasks[0]!.currentActionId!;
 const input={taskId,actionId:first,expectedRevision:view.state.revision,recordId:'MAT-PLAN-FIRST'};
 view=await f.controller().dispatch(f.id,'select',input) as typeof view;
 expect(view.state.tasks).toHaveLength(1);expect(view.state.activeTaskId).toBe(taskId);expect(view.state.tasks[0]!.composition!.steps[0]!.result?.references.material?.recordId).toBe('MAT-PLAN-FIRST');expect(f.compile).not.toHaveBeenCalled();
 expect((await f.controller().dispatch(f.id,'select',input) as typeof view).state.tasks[0]!.actions).toHaveLength(2);
 clearHeldShorthandIntent(f.key);
 view=await f.make().get(f.id);const action=view.state.tasks[0]!.actions.at(-1)!;
 view=await f.controller().dispatch(f.id,'select',{taskId,actionId:action.actionId,expectedRevision:view.state.revision,recordId:'MAT-PLAN-SECOND'}) as typeof view;
 expect(view.state.tasks[0]!.composition!.status).toBe('completed');expect(view.state.activeTaskId).toBe(taskId);expect(view.projection.route).toContain(project?'/project/STU-ARCHIVE':'/runs/RUN-COMPOSITION');
 expect((view.projection.delivery!.payload.result as AgentResult).events).toHaveLength(4);expect(f.compile).toHaveBeenCalledTimes(1);
 expect((await f.make().get(f.id)).state).toEqual(view.state);expect(f.compile).toHaveBeenCalledTimes(1);
 expect((await f.ctx.store.get('EVG-COMPOSITION'))!.payload.events).toEqual([]);
});
it('preserves pending edits on explicit replan, rejects concurrent replan, and refuses changed saved sources before the next step',async()=>{
 const f=await setup();let view=await f.start();const action=view.state.tasks[0]!.actions[0]!;
 view=await f.controller().dispatch(f.id,'update',{taskId:f.taskId,actionId:action.actionId,expectedRevision:view.state.revision,workingValues:{query:'typed query',components:[{id:'stable-row',quantity:7}]}}) as typeof view;
 const revision=view.state.revision,replanned=await f.propose();expect(replanned.state.tasks[0]!.actions[0]!.workingValues.components).toEqual([{id:'stable-row',quantity:7}]);
 await expect(f.make().compile(f.id,{taskId:f.taskId,expectedRevision:revision,commandId:'stale-replan',proposal:f.proposal})).rejects.toThrow(/newer|changed/i);
 const reordered={steps:[f.proposal.steps[1]!,f.proposal.steps[0]!]};await expect(f.propose(reordered)).rejects.toThrow(/current|pending|completed/i);
 await expect(new CompositionService(f.ctx,f.root,'USR-OTHER',f.compile).get(f.id)).rejects.toThrow(/not found/i);
});
it('combines material selection and both native labware save phases before resuming the actual mixed instruction',async()=>{
 const f=await setup(true);let view=await f.start();
 await create(f.ctx,'material',{kind:'material',id:'MAT-MIXED',name:'first ingredient',domain:'chemical'});
 const firstSelection={taskId:f.taskId,actionId:view.state.tasks[0]!.currentActionId,expectedRevision:view.state.revision,recordId:'MAT-MIXED'};
 view=await f.controller().dispatch(f.id,'select',firstSelection) as typeof view;
 expect(view.state.tasks[0]!.actions.at(-1)!.adapterId).toBe('labware-creation');expect(f.compile).not.toHaveBeenCalled();
 const save=async(phase:string,payload:Record<string,unknown>)=>f.controller().dispatch(f.id,'save',{taskId:f.taskId,actionId:view.state.tasks[0]!.currentActionId,expectedRevision:view.state.revision,input:{phase,payload}}) as Promise<typeof view>;
 view=await save('definition',{kind:'labware-definition',display_name:'Imaging plate fixture',topology:{addressing:'grid',rows:16,columns:24},unanchored_reason:'Explicit test geometry.'});
 expect(view.state.tasks[0]!.composition!.steps[1]!.status).toBe('pending');expect(f.compile).not.toHaveBeenCalled();
 expect((await f.controller().dispatch(f.id,'select',firstSelection) as typeof view).state).toEqual(view.state);
 clearHeldShorthandIntent(f.key);
 view=await save('product',{kind:'vendor-product',name:'Imaging plate fixture',vendor:'Fixture supplier',catalog_number:'MIXED-384'});
 expect(view.state.tasks[0]!.composition!.status).toBe('completed');expect(view.state.tasks[0]!.actions).toHaveLength(3);
 const delivery=view.projection.delivery!.payload,result=delivery.result as AgentResult;
 const origins=delivery.originRecordRevisions as Array<{record_id:string;revision:string;placementSnapshot?:Record<string,unknown>}>;
 expect(new Set(origins.map(source=>source.record_id)).size).toBe(origins.length);
 expect(origins.find(source=>source.record_id==='RUN-COMPOSITION')?.placementSnapshot?.methodEventGraphId).toBe('EVG-COMPOSITION');
 expect(result.events?.filter(e=>e.event_type==='create_container')).toHaveLength(1);expect(result.events?.filter(e=>e.event_type==='add_material')).toHaveLength(2);
 expect(delivery.labwareBinding).toBeTruthy();expect(f.compile).toHaveBeenCalledTimes(1);
 expect(await f.ctx.store.list({kind:'labware-instance'})).toHaveLength(0);expect((await f.ctx.store.get('EVG-COMPOSITION'))!.payload.events).toEqual([]);
});
it.each(['step','continuation'] as const)('recovers after persisting %s but losing its acknowledgement without repeating compilation or a native effect',async boundary=>{
 const f=await setup();let view=await f.start();
 await create(f.ctx,'material',{kind:'material',id:'MAT-RECOVER-1',name:'first ingredient',domain:'chemical'});await create(f.ctx,'material',{kind:'material',id:'MAT-RECOVER-2',name:'second ingredient',domain:'chemical'});
 const select=(recordId:string)=>f.controller().dispatch(f.id,'select',{taskId:f.taskId,actionId:view.state.tasks[0]!.currentActionId,expectedRevision:view.state.revision,recordId}) as Promise<typeof view>;
 if(boundary==='continuation')view=await select('MAT-RECOVER-1');
 const method=boundary==='step'?'completeCompositionStep':'recordContinuation',original=AgentTaskRuntime.prototype[method];
 vi.spyOn(AgentTaskRuntime.prototype,method).mockImplementation(async function(this:AgentTaskRuntime,...args:Parameters<typeof original>){await original.apply(this,args);throw new Error('Acknowledgement lost');});
 await expect(select(boundary==='step'?'MAT-RECOVER-1':'MAT-RECOVER-2')).rejects.toThrow('Acknowledgement lost');vi.restoreAllMocks();
 const count=f.compile.mock.calls.length;view=await f.make().get(f.id);
 expect(f.compile).toHaveBeenCalledTimes(count);expect(view.state.tasks[0]!.actions).toHaveLength(2);
 expect(view.state.tasks[0]!.composition!.status).toBe(boundary==='step'?'running':'completed');
 const thread=await new AiThreadStore({rootDir:f.root}).getThread(f.actor,'event-editor','RUN-COMPOSITION','composition');expect(thread.messages.filter(m=>m.metadata?.materialSelectionLabel==='first ingredient')).toHaveLength(1);
});
it('requires explicit review after a contract change and refuses changed or unreadable completed results',async()=>{
 const f=await setup(),proposed=await f.propose(),actual=catalogueModule.discoverComponents;
 vi.spyOn(catalogueModule,'discoverComponents').mockImplementation(async(...args)=>{const result=await actual(...args);result.components.find(c=>c.id==='material-acquisition')!.contract!.version='changed';return result;});
 await expect(f.make().start(f.id,{taskId:f.taskId,expectedRevision:proposed.state.revision,commandId:'stale-contract',reviewHash:proposed.state.tasks[0]!.composition!.reviewHash})).rejects.toThrow(/contract changed/i);vi.restoreAllMocks();
 let view=await f.start();await create(f.ctx,'material',{kind:'material',id:'MAT-PINNED',name:'first ingredient',domain:'chemical'});
 view=await f.controller().dispatch(f.id,'select',{taskId:f.taskId,actionId:view.state.tasks[0]!.currentActionId,expectedRevision:view.state.revision,recordId:'MAT-PINNED'}) as typeof view;
 const source=(await f.ctx.store.get('MAT-PINNED'))!;await f.ctx.store.update({envelope:{...source,payload:{...source.payload,name:'changed after selection'}}});
 await expect(f.make().get(f.id)).rejects.toThrow(/result changed/i);expect(f.compile).not.toHaveBeenCalled();
});
it('pins the run-owned graph even when the initial client context omitted its graph identity',async()=>{
 const f=await setup(false,true),proposed=await f.propose();
 const graph=(await f.ctx.store.get('EVG-COMPOSITION'))!;await f.ctx.store.update({envelope:{...graph,payload:{...graph.payload,name:'Changed on another device'}}});
 await expect(f.make().start(f.id,{taskId:f.taskId,expectedRevision:proposed.state.revision,commandId:'stale-graph',reviewHash:proposed.state.tasks[0]!.composition!.reviewHash})).rejects.toThrow(/source.*changed|changed.*source/i);
});
it('checks every saved component before native Apply, not just the last returned material',async()=>{
 const f=await setup();let view=await f.start();
 for(const [i,name] of ['first ingredient','second ingredient'].entries()){
  await create(f.ctx,'material',{kind:'material',id:'MAT-BEFORE-APPLY-'+i,name,domain:'chemical'});
  view=await f.controller().dispatch(f.id,'select',{taskId:f.taskId,actionId:view.state.tasks[0]!.currentActionId,expectedRevision:view.state.revision,recordId:'MAT-BEFORE-APPLY-'+i}) as typeof view;
 }
 const source=(await f.ctx.store.get('MAT-BEFORE-APPLY-0'))!;await f.ctx.store.update({envelope:{...source,payload:{...source.payload,name:'changed before Apply'}}});
 await expect(f.controller().get(f.id)).rejects.toThrow(/result changed/i);expect((await f.ctx.store.get('EVG-COMPOSITION'))!.payload.events).toEqual([]);
});
it('only proposes on explicit request and replays that request without inference',async()=>{
 const f=await setup(),propose=vi.fn(async()=>f.proposal),execute=vi.fn(),chats=new ChatTaskService(f.ctx,f.root),before=await f.ctx.store.list({});
 for(let i=0;i<2;i++)await chats.run(f.actor,f.prompt,'run-workspace',f.context,execute,vi.fn());
 const state=await f.runtime.get(f.id);
 expect(state.tasks[0]!.composition).toBeUndefined();
 expect(execute).not.toHaveBeenCalled();
 const service=new CompositionService(f.ctx,f.root,f.actor,f.compile,propose);
 const command={taskId:f.taskId,expectedRevision:state.revision,commandId:'explicit',instruction:f.prompt};
 for(let i=0;i<2;i++)expect((await service.compile(f.id,command)).state.tasks[0]!.composition!.status).toBe('proposed');
 expect(propose).toHaveBeenCalledTimes(1);expect(await f.ctx.store.list({})).toEqual(before);
});
it('plans from the declared candidate sections only, never a full component contract',async()=>{
 const f=await setup(),received:unknown[]=[];
 const propose=vi.fn(async(input:Parameters<CompositionProposer>[0])=>{received.push(input);return f.proposal;});
 const view=await new CompositionService(f.ctx,f.root,f.actor,f.compile,propose).compile(f.id,{taskId:f.taskId,expectedRevision:(await f.runtime.get(f.id)).revision,commandId:'bounded-planning',instruction:f.prompt});
 expect(propose).toHaveBeenCalledTimes(1);
 expect(view.state.tasks[0]!.composition!.status).toBe('proposed');
 const catalogue=await discoverComponents(f.ctx),wire=JSON.stringify(received[0]);
 // The planner keeps the shared composition policy and the candidates' declared
 // planning sections; every other component is reduced to its compact index entry.
 const planning=JSON.parse(wire).components;
 const selectedIds=[...new Set((received[0] as {candidates:Array<{component:string}>}).candidates.map(c=>c.component))];
 expect(selectedIds).toContain('material-acquisition');
 expect(planning.composition).toEqual(catalogue.composition);
 const selected=planning.components.find((c:{id:string})=>c.id==='material-acquisition');
 expect(selected['contract.inputs']).toBeDefined();
 expect(selected).not.toHaveProperty('contract.purpose');
 expect(selected).not.toHaveProperty('contract.useWhen');
 expect(selected).not.toHaveProperty('contract.limitations');
 // Every component the planner did not select keeps only its compact index entry.
 for(const component of planning.components.filter((c:{id:string})=>!selectedIds.includes(c.id)))
  expect(Object.keys(component).sort()).toEqual(['availability','contract.title','contract.version','id']);
 // No full contract body of any unselected component reaches the planner request.
 expect(wire).not.toContain('Collect GC samples against an exact annotated-standard version');
 expect(wire).not.toContain('Download a scientific paper, summarize its scoped findings');
 expect(wire).not.toContain('"nativeReview"');
 expect(wire.length).toBeLessThan(JSON.stringify(catalogue).length);
 expect(view.state.tasks[0]!.composition!.steps.map(s=>s.component)).toEqual(['material-acquisition','material-acquisition']);
 expect(view.state.tasks[0]!.actions).toEqual([]);
});
it('keeps a failed model proposal as compiler diagnostics without starting any interaction',async()=>{
 const f=await setup(),make=()=>new CompositionService(f.ctx,f.root,f.actor,f.compile,async()=>({saved:true,steps:[]}));
 const view=await make().compile(f.id,{taskId:f.taskId,expectedRevision:(await f.runtime.get(f.id)).revision,commandId:'invalid-model',instruction:f.prompt});
 expect(view.state.tasks[0]!.composition!.status).toBe('blocked');expect(view.state.tasks[0]!.actions).toEqual([]);expect(f.compile).not.toHaveBeenCalled();
});
it('reports inference failure without inventing an empty proposal, and permits an explicit retry on the same task',async()=>{
 const f=await setup(),before=await f.ctx.store.list({}),propose=vi.fn().mockRejectedValueOnce(new Error('private provider credentials')).mockResolvedValue(f.proposal);
 const make=()=>new CompositionService(f.ctx,f.root,f.actor,f.compile,propose);
 let view=await make().compile(f.id,{taskId:f.taskId,expectedRevision:(await f.runtime.get(f.id)).revision,commandId:'failed-inference',instruction:f.prompt});
 const plan=view.state.tasks[0]!.composition!;
 expect(plan.status).toBe('blocked');expect(plan.proposal).toEqual({});
 expect(plan.compilation.diagnostics.map(d=>d.code)).toEqual(['COMPOSITION_PLANNER_UNAVAILABLE']);
 expect(JSON.stringify(plan)).not.toContain('private provider credentials');
 expect(view.state.tasks[0]!.actions).toEqual([]);expect(f.compile).not.toHaveBeenCalled();
 view=await make().compile(f.id,{taskId:f.taskId,expectedRevision:view.state.revision,commandId:'retry-inference',instruction:f.prompt});
 expect(view.state.activeTaskId).toBe(f.taskId);expect(view.state.tasks[0]!.composition!.status).toBe('proposed');
 expect(await f.ctx.store.list({})).toEqual(before);expect(f.compile).not.toHaveBeenCalled();
});
it.each(['proposed','completed'] as const)('retires a %s route on an explicit original-instruction revision while preserving root history',async phase=>{
 const f=await setup();let old=await f.propose();const heldOriginal=peekHeldShorthandIntent(f.key)!;
 if(phase==='completed'){
  old=await f.make().start(f.id,{taskId:f.taskId,expectedRevision:old.state.revision,commandId:'start-original',reviewHash:old.state.tasks[0]!.composition!.reviewHash});
  for(const [i,name] of ['first ingredient','second ingredient'].entries()){await create(f.ctx,'material',{kind:'material',id:'MAT-ROOT-REV-'+i,name,domain:'chemical'});old=await f.controller().dispatch(f.id,'select',{taskId:f.taskId,actionId:old.state.tasks[0]!.currentActionId,expectedRevision:old.state.revision,recordId:'MAT-ROOT-REV-'+i}) as typeof old;}
 }
 const oldPlan=old.state.tasks[0]!.composition!,propose=vi.fn(async()=>f.proposal),context={...f.context,journeyThread:{...f.context.journeyThread!,messageId:'revised-original'},agentTaskTurn:{conversationId:f.id,taskId:f.taskId,expectedRevision:old.state.revision,purpose:'revise' as const}};
 const prompt='Use 3 uL of the first ingredient and 2 uL of the second in the original wells.';
 await new ChatTaskService(f.ctx,f.root).run(f.actor,prompt,'run-workspace',context,async()=>{
  const held=heldOriginal,yaml=held.yaml.replace('volumeUl: 1','volumeUl: 3');holdShorthandIntent(f.key,{...held,yaml,doc:parseShorthandForChat(yaml)});
  const result=structuredClone(f.result);await new CreationJourneyCheckpoint(f.root,f.ctx.store).capture(f.actor,prompt,'run-workspace',context,result);return result;
 },vi.fn());
 const revised=await f.runtime.get(f.id);
 expect(revised.tasks[0]!.composition).toBeUndefined();
 const current=(await new CompositionService(f.ctx,f.root,f.actor,f.compile,propose).compile(f.id,{taskId:f.taskId,expectedRevision:revised.revision,commandId:'explicit-revision',instruction:prompt})).state;
 const task=current.tasks[0]!;expect(current.activeTaskId).toBe(f.taskId);expect(current.tasks).toHaveLength(1);expect(task.composition!.id).not.toBe(oldPlan.id);expect(propose).toHaveBeenCalledTimes(1);
 expect(task.compositionHistory?.at(-1)?.id).toBe(oldPlan.id);expect(task.context.intentPrompt).toBe(prompt);expect(task.actions).toHaveLength(phase==='completed'?2:0);
 if(phase==='completed'){
  let next=await f.make().start(f.id,{taskId:f.taskId,expectedRevision:current.revision,commandId:'start-revised',reviewHash:task.composition!.reviewHash});
  for(const i of [0,1])next=await f.controller().dispatch(f.id,'select',{taskId:f.taskId,actionId:next.state.tasks[0]!.currentActionId,expectedRevision:next.state.revision,recordId:'MAT-ROOT-REV-'+i}) as typeof next;
  expect(next.state.tasks[0]!.composition!.status).toBe('completed');expect(next.state.tasks[0]!.actions).toHaveLength(4);expect(f.compile).toHaveBeenCalledTimes(2);
 }
});
it('exposes authenticated composition endpoints, refuses forged execution/results and replays duplicate requests',async()=>{
 const f=await setup(),app=Fastify();
 const ctx={...f.ctx,localIdentityService:{resolveRequestUser:async(request:{headers:Record<string,unknown>})=>({userId:request.headers['x-cl-session']==='owner'?f.actor:request.headers['x-user-id']??null})} as AppContext['localIdentityService']};
 registerMaterialTaskRoutes(app,ctx,f.root,()=>f.compile);await app.ready();
 try{
  const state=await f.runtime.get(f.id),body={taskId:f.taskId,expectedRevision:state.revision,commandId:'http-proposal',proposal:f.proposal},url='/agent/compositions/'+f.id+'/compile';
  expect((await app.inject({method:'POST',url,payload:body})).statusCode).toBe(401);
  expect((await app.inject({method:'POST',url,payload:body,headers:{'x-user-id':'USR-OTHER'}})).statusCode).toBe(404);
  const headers={'x-cl-session':'owner','x-user-id':'USR-SPOOF'},accepted=await app.inject({method:'POST',url,payload:body,headers});expect(accepted.statusCode,accepted.body).toBe(200);
  expect((await app.inject({method:'POST',url,payload:body,headers})).json()).toEqual(accepted.json());
  expect((await app.inject({method:'POST',url,payload:{...body,commandId:'forged',execute:true},headers})).statusCode).toBe(400);
  const planned=accepted.json(),start={taskId:f.taskId,expectedRevision:planned.state.revision,commandId:'http-start',reviewHash:'forged'};
  expect((await app.inject({method:'POST',url:'/agent/compositions/'+f.id+'/start',payload:start,headers})).statusCode).toBe(409);
  expect((await f.runtime.get(f.id)).tasks[0]!.actions).toEqual([]);
 }finally{await app.close();}
});
it('lets an explicit native door replace an unstarted blocked planner proposal under the original objective',async()=>{
 const f=await setup(),before=await f.ctx.store.list({}),blocked=await new CompositionService(f.ctx,f.root,f.actor,f.compile,async()=>({steps:[]})).compile(f.id,{taskId:f.taskId,expectedRevision:(await f.runtime.get(f.id)).revision,commandId:'invalid-planner-output',instruction:f.prompt});expect(blocked.state.tasks[0]!.composition!.status).toBe('blocked');
 const question=f.result.clarificationRequests![0]!,opened=await f.controller().start({adapterId:'material-acquisition',input:{checkpoint:question.pendingCheckpoint,requestId:question.id,doorId:'add-from-vendor-or-ontology'}}) as any;
 expect(opened.state.activeTaskId).toBe(f.taskId);expect(opened.state.tasks[0].composition.status).toBe('rejected');expect(opened.state.tasks[0].actions[0].adapterId).toBe('material-acquisition');expect(await f.ctx.store.list({})).toEqual(before);expect(f.compile).not.toHaveBeenCalled();
});

it('rechecks an old blocked project plan without starting it or asking a model to replace it',async()=>{
 const f=await setup(false,false,true),actual=catalogueModule.discoverComponents;
 const spy=vi.spyOn(catalogueModule,'discoverComponents').mockImplementation(async(...args)=>{
   const result=structuredClone(await actual(...args));
   delete result.composition.origins?.['project-details'];
   return result;
 });
 const old=await f.propose();
 expect(old.state.tasks[0]!.composition?.status).toBe('blocked');
 spy.mockRestore();
 const fresh=await f.make().compile(f.id,{taskId:f.taskId,expectedRevision:old.state.revision,commandId:'recheck'});
 expect(fresh.state.tasks[0]!.composition?.status).toBe('proposed');
 expect(fresh.state.tasks[0]!.actions).toEqual([]);
 expect(f.compile).not.toHaveBeenCalled();
});

it.each([true,false])('parks intake only for independent steps and resumes before final compilation (dependent=%s)',async dependent=>{
 const f=await setup(false,false,true);
 if(!dependent)delete f.proposal.steps[1]!.after;
 const {taskId}=f;
 let view=await f.start();
 const actionId=view.state.tasks[0]!.currentActionId!;
 expect(Boolean(view.projection.nextAfterIntake)).toBe(!dependent);
 view=await f.controller().dispatch(f.id,'update',{taskId,actionId,workingValues:{vendorCandidate:{url:'https://vendor.example/item'}},expectedRevision:view.state.revision}) as typeof view;
 const request={taskId,actionId,expectedRevision:view.state.revision,commandId:'park'};
 if(dependent){await expect(f.make().defer(f.id,request)).rejects.toThrow(/remaining steps/);return}
 view=await f.make().defer(f.id,request);
 expect(view.state.tasks[0]!.actions[0]).toMatchObject({status:'suspended',intakeDeferred:true});
 expect(view.state.tasks[0]!.composition!.steps[0]!.result).toBeUndefined();
 const second=view.state.tasks[0]!.currentActionId!;
 expect(second).not.toBe(actionId);
 expect((await f.make().defer(f.id,request)).state.tasks[0]!.currentActionId).toBe(second);
 await create(f.ctx,'material',{kind:'material',id:'MAT-PLAN-SECOND',name:'second ingredient',domain:'chemical'});
 await create(f.ctx,'material',{kind:'material',id:'MAT-PLAN-FIRST',name:'first ingredient',domain:'chemical'});
 view=await f.controller().dispatch(f.id,'select',{taskId,actionId:second,expectedRevision:view.state.revision,recordId:'MAT-PLAN-SECOND'}) as typeof view;
 view=await f.make().get(f.id);
 expect(view.state.tasks[0]!.currentActionId).toBe(actionId);
 expect(f.compile).not.toHaveBeenCalled();
 view=await f.controller().dispatch(f.id,'select',{taskId,actionId,expectedRevision:view.state.revision,recordId:'MAT-PLAN-FIRST'}) as typeof view;
 expect(view.state.tasks[0]!.composition!.status).toBe('completed');
 expect(f.compile).toHaveBeenCalledTimes(1);
})

it('attaches a finished background draft without moving the active project form',async()=>{
 const f=await setup(true,false,true);
 delete f.proposal.steps[1]!.after;
 const {taskId}=f;
 let view=await f.start();
 const actionId=view.state.tasks[0]!.currentActionId!;
 const vendorCandidate={url:'https://vendor.example/reagent'};
 view=await f.controller().dispatch(f.id,'update',{taskId,actionId,workingValues:{vendorCandidate},expectedRevision:view.state.revision}) as typeof view;
 view=await f.make().defer(f.id,{taskId,actionId,expectedRevision:view.state.revision,commandId:'park'});
 const active=view.state.tasks[0]!.currentActionId!;
 expect(active).not.toBe(actionId);
 const review=await vendorReview(f);
 await new MaterialTaskService(f.ctx,f.root,f.actor,f.compile).linkReview(f.id,taskId,actionId,review,{vendorCandidate,extractionId:'XDR-TASK'});
 const restored=await f.make().get(f.id);
 expect(restored.state.tasks[0]!.currentActionId).toBe(active);
 expect(restored.state.tasks[0]!.actions.find(a=>a.actionId===actionId)).toMatchObject({review,status:'suspended'});
 expect(f.compile).not.toHaveBeenCalled();
})

it('resumes one project checkpoint from a different workspace without creating a plan or writing a graph', async()=>{
 const f=await setup(false,false,'/lab/labware/new?journeyMap=other');
 const question=f.result.clarificationRequests![0]!;
 await create(f.ctx,'material',{kind:'material',id:'MAT-PLAN-FIRST',name:'first ingredient',domain:'chemical'});
 const opened=await f.controller().start({adapterId:'material-acquisition',input:{
   checkpoint:question.pendingCheckpoint,requestId:question.id,doorId:'add-from-vendor-or-ontology'
 }}) as Awaited<ReturnType<typeof f.start>>;
 const restored=await f.make().get(f.id);
 expect(restored.state.activeTaskId).toBe(f.taskId);
 expect(restored.projection.route).toBe(opened.projection.route);
 const input={taskId:f.taskId,actionId:restored.state.tasks[0]!.currentActionId,expectedRevision:restored.state.revision,recordId:'MAT-PLAN-FIRST'};
 const view=await f.controller().dispatch(f.id,'select',input) as typeof restored;
 expect(view.projection.originRoute).toBe('/project/STU-ARCHIVE');
 expect(view.projection.route).not.toContain('journeyMap');
 expect(view.projection.delivery?.payload.result).toMatchObject({success:true,events:[]});
 const remaining=(view.projection.delivery?.payload.result as AgentResult).clarificationRequests??[];
 expect(remaining.map(request=>request.id)).toContain(f.result.clarificationRequests![1]!.id);
 expect(remaining.map(request=>request.id)).not.toContain(question.id);
 expect(view.state.tasks[0]!.composition).toBeUndefined();
 await f.controller().dispatch(f.id,'select',input);
 expect(f.compile).toHaveBeenCalledTimes(1);
 expect((await f.ctx.store.get('EVG-COMPOSITION'))!.payload.events).toEqual([]);
});

it('rechecks an unstarted labware stop against the original saved graph before leaving material review',async()=>{
 const f=await setup(true,false,false,true)
 // Simulate an older planner that could not see the existing placement.
 const get=f.ctx.store.get.bind(f.ctx.store)
 const old=vi.spyOn(f.ctx.store,'get').mockImplementation(async (...args)=>{
   const record=await get(...args)
   return record && args[0]==='EVG-COMPOSITION' ? {...record,payload:{...record.payload,labwares:[]}} : record
 })
 let view=await f.start()
 old.mockRestore()
 expect(view.state.tasks[0]!.composition?.steps).toHaveLength(2)
 await create(f.ctx,'material',{kind:'material',id:'MAT-PLACED',name:'first ingredient',domain:'chemical'})
 view=await f.controller().dispatch(f.id,'select',{taskId:f.taskId,actionId:view.state.tasks[0]!.currentActionId,expectedRevision:view.state.revision,recordId:'MAT-PLACED'}) as typeof view
 expect(view.state.tasks[0]!.composition?.steps).toHaveLength(1)
 expect(view.state.tasks[0]!.composition?.status).toBe('completed')
 expect(f.compile).toHaveBeenCalledTimes(1)
},60000)
