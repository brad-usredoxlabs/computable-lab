import {afterEach,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {AgentTaskRuntime} from '../agent-runtime/AgentTaskRuntime.js';
import type {RuntimeCommand} from '../agent-runtime/types.js';
import {token,contentHash} from '../revisions/RecordRevisionService.js';
import {readJourneyView} from './JourneyViewService.js';
import {projectAgentTask} from '../agent-runtime/TaskProjection.js';
import {InteractionController} from '../agent-runtime/InteractionController.js';
import {readOnlyJourneyContext} from './readOnlyContext.js';
import {readFile} from 'node:fs/promises';
import {parse} from 'yaml';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()))});
async function setup(){
 const h=await recordHarness();fixtures.push(h);const actor='USR-CONTRACT',root=join(h.root,'var/ai-threads'),runtime=new AgentTaskRuntime(h.ctx,root,actor);
 const attached=await runtime.attach({binding:{endpoint:'event-editor',scope:'RUN-FIXTURE',threadId:'component-adoption'}}),id=attached.conversationId;
 const send=async(command:RuntimeCommand)=>runtime.command(id,{commandId:randomUUID(),expectedRevision:(await runtime.get(id)).revision,command});
 const started=await send({type:'start-task',requestId:'original',prompt:'Choose material; then review the original addition.',context:{originRoute:'/runs/RUN-FIXTURE'}}),taskId=started.state.activeTaskId!;
 await send({type:'request-action',taskId,actionId:'material',capabilityId:'journey.material-create',surfaceId:'material-acquisition',input:{query:'Ethanol'}});
 const material=await create(h.ctx,'material',{kind:'material',id:'MAT-ADOPTION',name:'Ethanol',domain:'chemical'});
 const view=()=>readJourneyView(h.ctx,root,actor,'controller',{conversationId:id,taskId});
 const select=()=>send({type:'record-result',taskId,actionId:'material',result:{kind:'selection',records:[{recordId:material.recordId,revision:token(material)!}]}});
 return {...h,actor,root,runtime,id,taskId,send,material,view,select};
}
it('derives the same pending facts for chat and native boards without accepting or modifying the dirty review',async()=>{
 const f=await setup();await f.send({type:'update-action',taskId:f.taskId,actionId:'material',workingValues:{query:'Edited ethanol',pastedSource:{text:'Unfinished source'}}});
 const before=await f.runtime.get(f.id),science=contentHash(await f.ctx.store.list({})),view=await f.view();
 expect(view).toMatchObject({status:'active',currentStepId:'action:material'});expect(view.lanes[0]!.steps[0]).toMatchObject({completion:'absent',pendingChanges:null,canOpen:true,board:'material-acquisition'});
 expect(projectAgentTask(f.ctx,before).projection.journeyDefinition).toBe('controller');
 expect(view.lanes[0]!.steps[0]!.href).toBe(projectAgentTask(f.ctx,before).projection.route);
 expect((await new InteractionController(f.ctx,f.root,f.actor).chatContext(f.id))!.journey).toEqual(view);
 expect(await f.runtime.get(f.id)).toEqual(before);expect(contentHash(await f.ctx.store.list({}))).toBe(science);
 await expect(readJourneyView(f.ctx,f.root,'USR-OTHER','controller',{conversationId:f.id,taskId:f.taskId})).rejects.toThrow();
 await expect(readJourneyView(f.ctx,f.root,f.actor,'controller',{conversationId:f.id,taskId:f.taskId,verified:true})).rejects.toThrow(/context/);
});
it('verifies native selected evidence across restart and keeps the original Apply separate',async()=>{
 const f=await setup();await f.select();await f.send({type:'consume-result',taskId:f.taskId,actionId:'material'});
 const before=await f.runtime.get(f.id),science=contentHash(await f.ctx.store.list({})),view=await f.view();
 expect(view).toMatchObject({status:'active'});expect(view.lanes[0]!.steps[0]).toMatchObject({completion:'saved',execution:'idle',canOpen:false});
 expect(view.lanes[0]!.steps[0]!.detail).toContain('original Save or Apply remains separate');
 expect(await new AgentTaskRuntime(f.ctx,f.root,f.actor).get(f.id)).toEqual(before);expect(contentHash(await f.ctx.store.list({}))).toBe(science);
 await f.send({type:'complete-task',taskId:f.taskId});expect((await f.view()).status).toBe('completed');
});
it('does not invent historical evidence for changed outputs and rechecks access on every projection',async()=>{
 const f=await setup();await f.select();expect((await f.view()).lanes[0]!.steps[0]!.completion).toBe('saved');
 await f.ctx.store.update({envelope:{...f.material,payload:{...f.material.payload as any,name:'Changed identity'}}});
 const before=await f.runtime.get(f.id),science=contentHash(await f.ctx.store.list({}));
 expect((await f.view()).lanes[0]!.steps[0]).toMatchObject({completion:'absent',freshness:'unresolved',status:'attention'});
 vi.spyOn(f.ctx.authorizationService,'canAccess').mockResolvedValue(false);
 await expect(f.view()).rejects.toMatchObject({status:403});
 expect(await f.runtime.get(f.id)).toEqual(before);expect(contentHash(await f.ctx.store.list({}))).toBe(science);
});
it('cannot promote corrupted completion flags, empty bindings or wrong output semantics into scientific evidence',async()=>{
 const f=await setup();await f.select();const state=await f.runtime.get(f.id),action=state.tasks[0]!.actions[0]!;
 vi.spyOn(AgentTaskRuntime.prototype,'get').mockImplementation(async()=>state);
 action.boundResult!.references={};expect((await f.view()).lanes[0]!.steps[0]!.completion).toBe('absent');
 action.boundResult!.references={material:{recordId:f.material.recordId,revision:token(f.material)!,recordKind:'vendor-product'}};
 expect((await f.view()).lanes[0]!.steps[0]!.completion).toBe('absent');
 state.tasks[0]!.actions=[];state.tasks[0]!.composition={id:'broken',status:'completed',currentStep:'fake',steps:[{id:'fake',component:'material-acquisition',status:'completed'}]} as any;
 const step=(await f.view()).lanes[0]!.steps[0]!;expect(step).toMatchObject({completion:'absent',freshness:'unresolved'});
});
it('refuses an over-budget set of direct reads without truncating it into a plausible partial journey',async()=>{
 const f=await setup(),policy=parse(await readFile(new URL('../../../config/journey/presentation-policy.yaml',import.meta.url),'utf8'));
 const reads=vi.spyOn(f.ctx.store,'get').mockResolvedValue(null),context=readOnlyJourneyContext(f.ctx);
 for(let i=0;i<policy.maxReadRecords;i++)await context.store.get('missing-'+i);
 await expect(context.store.get('over-budget')).rejects.toThrow(/read bound.*no partial/);
 expect(reads).toHaveBeenCalledTimes(policy.maxReadRecords);
});

it('keeps the product phase next to its definition ahead of subsequent labware',async()=>{
 const f=await setup(), state=await f.runtime.get(f.id), task=state.tasks[0]!;
 const common={...task.actions[0]!,adapterId:'labware-creation',surfaceId:'labware-create',compositionStep:'first',compositionId:'plan'};
 task.actions=[
  {...common,actionId:'definition',status:'consumed',input:{phase:'definition'}},
  {...common,actionId:'product',status:'pending',input:{phase:'product'}},
 ];
 task.currentActionId='product';
 task.composition={id:'plan',status:'running',currentStep:'first',steps:['first','second'].map(id=>({id,component:'labware-creation',status:'pending'}))} as typeof task.composition;
 vi.spyOn(AgentTaskRuntime.prototype,'get').mockResolvedValue(state);
 const view=await f.view();
 expect(view.currentStepId).toBe('action:product');
 expect(view.lanes[0]!.steps.map(step=>step.id)).toEqual(['action:definition','action:product','step:second']);
});
