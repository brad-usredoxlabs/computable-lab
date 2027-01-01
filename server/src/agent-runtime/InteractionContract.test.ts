import {afterEach,expect,it,vi} from 'vitest';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {token} from '../revisions/RecordRevisionService.js';
import {AgentTaskRuntime} from './AgentTaskRuntime.js';
import {ChatTaskService} from './ChatTaskService.js';
import {MaterialTaskService} from './MaterialTaskService.js';
import {InteractionController} from './InteractionController.js';
import Fastify from 'fastify';
import {registerMaterialTaskRoutes} from '../api/routes/material-tasks.js';
import type {AppContext} from '../server.js';
import {interactionAdapter,loadInteractionAdapters} from './InteractionAdapters.js';
import type {AgentResult,EditorContext} from '../ai/types.js';
import type {RuntimeCommand} from './types.js';

const actor='USR-CONTRACT',fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()));});
async function setup(){
 const h=await recordHarness();fixtures.push(h);const root=join(h.root,'var','ai-threads'),make=()=>new AgentTaskRuntime(h.ctx,root,actor),runtime=make();
 const binding={endpoint:'event-editor' as const,scope:'RUN-contract',threadId:'shared-contract'};
 const context:EditorContext={labwares:[],eventSummary:'Original',availableVerbs:[],journeyThread:{...binding,messageId:'root-request',originRoute:'/runs/RUN-contract'}};
 const result:AgentResult={success:true,events:[],notes:['Original answer']};
 const chats=()=>new ChatTaskService(h.ctx,root);await chats().run(actor,'Original objective','run-workspace',context,async()=>result,vi.fn());
 const attached=await runtime.attach({binding}),id=attached.conversationId,taskId=attached.activeTaskId!;
 const send=async(command:RuntimeCommand,commandId=crypto.randomUUID())=>{const state=await make().get(id);return make().command(id,{expectedRevision:state.revision,commandId,command});};
 const ask=()=>send({type:'request-action',taskId,actionId:'parent',capabilityId:'journey.material-create',surfaceId:'material-acquisition',input:{query:'Parent ingredient'}});
 return {...h,root,make,runtime,binding,context,result,chats,id,taskId,send,ask};
}
it('loads the declared material contract and reports future adapters as unimplemented',async()=>{
 const f=await setup(),registry=await loadInteractionAdapters(f.ctx);
 expect(registry.adapters['material-acquisition']).toMatchObject({implemented:true,resultType:'MaterialReference',nativeReviewAdapter:'vendor-product-ingestion'});
 expect(await interactionAdapter(f.ctx,'material-acquisition')).toMatchObject({surface:'material-acquisition'});
 expect(await interactionAdapter(f.ctx,'labware-creation')).toMatchObject({implemented:true,resultType:'LabwareDefinitionReference'});
 expect(await interactionAdapter(f.ctx,'formulation-preparation')).toMatchObject({implemented:true,resultType:'FormulationPreparationReference'});
 expect(await interactionAdapter(f.ctx,'oligo-comparison')).toMatchObject({implemented:true,resultType:'OligoComparisonReference'});
 await expect(interactionAdapter(f.ctx,'genomics-design')).rejects.toThrow(/not implemented/i);
 await expect(interactionAdapter(f.ctx,'invented')).rejects.toThrow(/not declared/i);
 expect(f.ctx.validator.validate({...registry,adapters:{broken:{implemented:true,owner:'test'}}},'https://computable-lab.com/schema/computable-lab/workflow/agent-interaction-adapters.schema.yaml').valid).toBe(false);
});
it.each(['continue','revise'] as const)('keeps the same objective and dirty form during a bound %s turn',async purpose=>{
 const f=await setup();await f.ask();await f.send({type:'update-action',taskId:f.taskId,actionId:'parent',workingValues:{grade:'98%',components:[{id:'row-one',value:7}]}});
 const before=await f.make().get(f.id),records=await f.ctx.store.list({});
 const context={...f.context,journeyThread:{...f.context.journeyThread!,messageId:'followup'},agentTaskTurn:{conversationId:f.id,taskId:f.taskId,actionId:'parent',purpose,expectedRevision:before.revision}};
 const emit=vi.fn(),execute=vi.fn(async(forward?:any)=>{forward?.({type:'workstate_proposal',workstate:{operation:'invented'}});return {...f.result,notes:['Explained grade'],events:[{eventId:'forbidden',event_type:'add_material'}] as never}});
 const response=await f.chats().run(actor,'Which grade should I choose?','analysis',context,execute,emit);
 expect(response.events).toBeUndefined();expect(emit.mock.calls.some(([event])=>event.type==='workstate_proposal')).toBe(false);
 const after=await f.make().get(f.id);expect(after.tasks).toHaveLength(1);expect(after.activeTaskId).toBe(f.taskId);expect(after.tasks[0]!.prompt).toBe('Original objective');
 expect(after.tasks[0]!.actions[0]!.workingValues).toEqual(before.tasks[0]!.actions[0]!.workingValues);expect(after.tasks[0]!.currentActionId).toBe('parent');
 expect(after.tasks[0]!.turns![0]).toMatchObject({purpose,mode:'dialogue',delivery:{prompt:'Which grade should I choose?'}});
 const replay=vi.fn();await f.chats().run(actor,'Which grade should I choose?','analysis',context,replay,vi.fn());expect(replay).not.toHaveBeenCalled();
 expect(await f.ctx.store.list({})).toEqual(records);
});
it('rejects stale, wrong-thread and wrong-action continuations before execution',async()=>{
 const f=await setup();await f.ask();const state=await f.make().get(f.id),execute=vi.fn();
 const turn={conversationId:f.id,taskId:f.taskId,actionId:'parent',purpose:'continue' as const,expectedRevision:state.revision};
 for(const override of [{expectedRevision:state.revision-1},{actionId:'not-parent'},{conversationId:'another-conversation'}])await expect(f.chats().run(actor,'Question','analysis',{...f.context,journeyThread:{...f.context.journeyThread!,messageId:crypto.randomUUID()},agentTaskTurn:{...turn,...override}},execute,vi.fn())).rejects.toThrow();
 expect(execute).not.toHaveBeenCalled();expect((await f.make().get(f.id)).tasks).toHaveLength(1);
});
it('suspends a dirty parent, binds a verified child selection, and restores that parent across restart',async()=>{
 const f=await setup();await f.ask();const values={grade:'98%',components:[{id:'row-one',value:'7.5'}]};await f.send({type:'update-action',taskId:f.taskId,actionId:'parent',workingValues:values});
 await f.send({type:'request-action',taskId:f.taskId,actionId:'child',capabilityId:'journey.material-create',surfaceId:'material-acquisition',input:{query:'Carrier'},parent:{actionId:'parent',slotId:'ingredient',bindingId:'row-one'}});
 expect((await f.make().get(f.id)).tasks[0]!.actions[0]!.status).toBe('suspended');
 const material=await create(f.ctx,'material',{kind:'material',id:'MAT-CHILD',name:'Carrier',domain:'chemical'});
 const before=await f.ctx.store.list({});
 await f.send({type:'record-result',taskId:f.taskId,actionId:'child',result:{kind:'selection',records:[{recordId:material.recordId,revision:token(material)!}]}});
 const recorded=await f.make().get(f.id);expect(recorded.tasks[0]!.actions[1]!.boundResult).toMatchObject({type:'MaterialReference',stage:'selected',references:{material:{recordId:material.recordId,recordKind:'material',revision:token(material)}}});
 const done=await f.send({type:'consume-result',taskId:f.taskId,actionId:'child'},'consume-child');
 const parent=done.state.tasks[0]!.actions[0]!;expect(done.state.tasks[0]).toMatchObject({status:'waiting',currentActionId:'parent'});expect(parent.workingValues).toEqual(values);expect(parent.boundInputs!['row-one']!.references.material!.recordId).toBe(material.recordId);
 await f.runtime.command(f.id,{commandId:'consume-child',expectedRevision:0,command:{type:'consume-result',taskId:f.taskId,actionId:'child'}});
 expect((await f.make().get(f.id)).tasks[0]!.actions).toHaveLength(2);expect(await f.ctx.store.list({})).toEqual(before);
});
it('refuses undeclared child slots and wrong result layers without changing the parent',async()=>{
 const f=await setup();await f.ask();
 await expect(f.send({type:'request-action',taskId:f.taskId,actionId:'child',capabilityId:'journey.material-create',surfaceId:'material-acquisition',input:{},parent:{actionId:'parent',slotId:'invented',bindingId:'row'}})).rejects.toThrow(/dependency|slot/i);
 await create(f.ctx,'run',{kind:'run',recordId:'RUN-WRONG',title:'Wrong semantic layer',status:'planned'});const record=(await f.ctx.store.get('RUN-WRONG'))!;
 await expect(f.send({type:'record-result',taskId:f.taskId,actionId:'parent',result:{kind:'selection',records:[{recordId:record.recordId,revision:token(record)!}]}})).rejects.toThrow(/material|kind|layer/i);
 expect((await f.make().get(f.id)).tasks[0]!.currentActionId).toBe('parent');
});
it('dispatches a child through the installed handler and restores dirty parent values without compiling the objective',async()=>{
 const f=await setup();await f.ask();await f.send({type:'update-action',taskId:f.taskId,actionId:'parent',workingValues:{grade:'98%'}});
 const controller=()=>new InteractionController(f.ctx,f.root,actor),state=await f.make().get(f.id);
 await expect(controller().start({adapterId:'genomics-design',input:{}})).rejects.toThrow(/not implemented/);
 const dependency={taskId:f.taskId,actionId:'parent',slotId:'ingredient',bindingId:'row-one',query:'Carrier',expectedRevision:state.revision};
 const opened=await controller().dispatch(f.id,'dependency',dependency) as any;
 expect(await controller().dispatch(f.id,'dependency',dependency)).toEqual(opened);
 expect(opened.projection.route).toContain('agentAction=dependency-');
 const material=await create(f.ctx,'material',{kind:'material',id:'MAT-DISPATCH',name:'Carrier',domain:'chemical'});
 const selected=await controller().dispatch(f.id,'select',{taskId:f.taskId,actionId:opened.state.tasks[0].currentActionId,recordId:material.recordId,expectedRevision:opened.state.revision}) as any;
 expect(selected.state.tasks[0]).toMatchObject({currentActionId:'parent',actions:[{workingValues:{grade:'98%'},boundInputs:{'row-one':{stage:'selected'}}},{status:'consumed'}]});
 expect(selected.projection.route).toContain('agentAction=parent');
 expect(await controller().dispatch(f.id,'select',{taskId:f.taskId,actionId:opened.state.tasks[0].currentActionId,recordId:material.recordId,expectedRevision:opened.state.revision})).toEqual(selected);
 expect(await controller().dispatch(f.id,'dependency',dependency)).toEqual(selected);
});
it('accepts form edits after chat-only revisions but rejects actual concurrent form edits',async()=>{
 const f=await setup();await f.ask();const before=await f.make().get(f.id),service=()=>new MaterialTaskService(f.ctx,f.root,actor);
 await f.chats().run(actor,'Question','analysis',{...f.context,journeyThread:{...f.context.journeyThread!,messageId:'metadata-change'},agentTaskTurn:{conversationId:f.id,taskId:f.taskId,actionId:'parent',purpose:'continue',expectedRevision:before.revision}},async()=>f.result,vi.fn());
 const input={taskId:f.taskId,actionId:'parent',expectedRevision:before.revision,expectedActionRevision:before.tasks[0]!.actions[0]!.revision??0,workingValues:{grade:'98%'}};
 await service().update(f.id,input);
 await expect(service().update(f.id,{...input,workingValues:{grade:'97%'}})).rejects.toThrow(/interaction.*changed|changed.*interaction/i);
 expect((await f.make().get(f.id)).tasks[0]!.actions[0]!.workingValues).toEqual({grade:'98%'});
});
it('persists a streamed-only answer so discussion survives reload and lost publication',async()=>{
 const f=await setup();await f.ask();const before=await f.make().get(f.id);
 const context={...f.context,journeyThread:{...f.context.journeyThread!,messageId:'stream-only-answer'},agentTaskTurn:{conversationId:f.id,taskId:f.taskId,actionId:'parent',purpose:'continue' as const,expectedRevision:before.revision}};
 const result=await f.chats().run(actor,'Explain these grades','analysis',context,async forward=>{forward?.({type:'text_delta',delta:'Both grades come from the source. '});forward?.({type:'text_delta',delta:'Choose the product you intend to use.'});return {success:true}},vi.fn());
 expect(result.notes).toEqual(['Both grades come from the source. Choose the product you intend to use.']);
 const restored=await f.chats().attach(actor,f.binding);expect(restored!.projection.delivery?.payload.result.notes).toEqual(result.notes);
});
it('rejects a child result that changes before binding and cancels the suspended stack without deleting records',async()=>{
 const f=await setup();await f.ask();await f.send({type:'request-action',taskId:f.taskId,actionId:'child',capabilityId:'journey.material-create',surfaceId:'material-acquisition',input:{},parent:{actionId:'parent',slotId:'ingredient',bindingId:'row'}});
 const material=await create(f.ctx,'material',{kind:'material',id:'MAT-STALE-CHILD',name:'Carrier',domain:'chemical'});
 await f.send({type:'record-result',taskId:f.taskId,actionId:'child',result:{kind:'selection',records:[{recordId:material.recordId,revision:token(material)!}]}});
 await f.ctx.store.update({envelope:{...material,payload:{...material.payload,name:'Changed carrier'}}});
 await expect(f.send({type:'consume-result',taskId:f.taskId,actionId:'child'})).rejects.toThrow(/changed/);
 await f.send({type:'cancel-task',taskId:f.taskId});const final=await f.make().get(f.id);expect(final.activeTaskId).toBeNull();expect(final.tasks[0]!.actions.every(action=>action.status==='cancelled')).toBe(true);expect(await f.ctx.store.get(material.recordId)).not.toBeNull();
});
it('admits generic HTTP dispatch through resolved actor identity and refuses future adapters and cross-actor edits',async()=>{
 const f=await setup();await f.ask();const app=Fastify();
 const ctx={...f.ctx,localIdentityService:{resolveRequestUser:async(request:{headers:Record<string,unknown>})=>({userId:request.headers['x-cl-session']==='owner-session'?actor:request.headers['x-user-id']??null})} as AppContext['localIdentityService']};
 registerMaterialTaskRoutes(app,ctx,f.root,()=>undefined);await app.ready();
 try{
  const state=await f.make().get(f.id),payload={taskId:f.taskId,actionId:'parent',expectedRevision:state.revision,workingValues:{grade:'98%'}};
  const url='/agent/interactions/'+f.id+'/update';
  expect((await app.inject({method:'POST',url,payload})).statusCode).toBe(401);
  expect((await app.inject({method:'POST',url,payload,headers:{'x-user-id':'USR-OTHER'}})).statusCode).toBe(404);
  const changed=await app.inject({method:'POST',url,payload,headers:{'x-cl-session':'owner-session','x-user-id':'USR-SPOOF'}});expect(changed.statusCode,changed.body).toBe(200);
  expect(changed.json().state.tasks[0].actions[0].workingValues.grade).toBe('98%');
  expect((await app.inject({method:'POST',url:'/agent/interactions/start',headers:{'x-user-id':actor},payload:{adapterId:'oligo-comparison',input:{}}})).statusCode).toBe(400);
 }finally{await app.close()}
});
