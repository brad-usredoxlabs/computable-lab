import {expectControllerJourney} from '../contracts/journeyAdoptionHarness.js';
import {expect,it,vi} from 'vitest';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {ChatTaskService} from './ChatTaskService.js';
import {AgentTaskRuntime} from './AgentTaskRuntime.js';
import {EquipmentCreationTaskService} from './EquipmentCreationTaskService.js';
it('owns an AI-proposed local equipment creation until the actual native record exists, then completes the same objective',async()=>{
 const f=await recordHarness();try{
  const actor='USR-CONTRACT',root=join(f.root,'var/ai-threads'),prompt='Create our local spatula called MVP.';
  await create(f.ctx,'run',{kind:'run',recordId:'RUN-EQUIP',title:'Equipment authoring',status:'planned',createdBy:actor});
  await new ChatTaskService(f.ctx,root).run(actor,prompt,'run-workspace',{runId:'RUN-EQUIP',labwares:[],eventSummary:'',vocabPackId:'general',availableVerbs:[],journeyThread:{endpoint:'event-editor',threadId:'equipment',scope:'RUN-EQUIP',messageId:'original',originRoute:'/runs/RUN-EQUIP'}},async()=>({success:true,events:[],recordCreations:[{kind:'equipment',name:'MVP',source:'user-description'}]}),vi.fn());
  const state=await new AgentTaskRuntime(f.ctx,root,actor).attach({binding:{endpoint:'event-editor',threadId:'equipment',scope:'RUN-EQUIP'}}),taskId=state.activeTaskId!,service=()=>new EquipmentCreationTaskService(f.ctx,root,actor);
  let view=await service().start({conversationId:state.conversationId,taskId,expectedRevision:state.revision,creationIndex:0});const action=view.state.tasks[0]!.actions[0]!,recordId=String((action.input.ids as Record<string,string>).equipment);
  expect(await f.ctx.store.get(recordId)).toBeNull();expect(view.projection.route).toContain('/record/new/equipment');
  const input={taskId,actionId:action.actionId,expectedRevision:view.state.revision,input:{phase:'create',payload:{kind:'equipment',id:recordId,name:'MVP'},attested:true}};
  await expect(service().save(state.conversationId,{...input,input:{...input.input,attested:false}})).rejects.toThrow();
  expect(await f.ctx.store.get(recordId)).toBeNull();
  input.expectedRevision=(await new AgentTaskRuntime(f.ctx,root,actor).get(state.conversationId)).revision;
  await expect(new EquipmentCreationTaskService(f.ctx,root,'USR-OTHER').save(state.conversationId,input)).rejects.toThrow();
  view=await service().save(state.conversationId,input);await expectControllerJourney(f.ctx,root,actor,view,'local-equipment-creation');expect((await f.ctx.store.get(recordId))!.payload).toMatchObject({kind:'equipment',name:'MVP'});expect(view.state.activeTaskId).toBeNull();expect(view.state.tasks[0]!.taskId).toBe(taskId);expect((await service().get(state.conversationId)).state).toEqual(view.state);expect(await f.ctx.store.list({kind:'equipment'})).toHaveLength(1);expect((await service().save(state.conversationId,input)).state).toEqual(view.state);
 }finally{await f.close()}
});
