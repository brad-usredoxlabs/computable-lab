import {expectControllerJourney} from '../contracts/journeyAdoptionHarness.js';
import {afterEach,expect,it,vi} from 'vitest';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {LabwareTaskService} from './LabwareTaskService.js';
import {ChatTaskService} from './ChatTaskService.js';
import {AgentTaskRuntime} from './AgentTaskRuntime.js';
import {CreationJourneyCheckpoint} from '../ai-threads/CreationJourneyCheckpoint.js';
import {deriveContextCacheKey} from '../ai/systemPrompt.js';
import {clearHeldShorthandIntent,holdShorthandIntent,parseShorthandForChat,factRequestId,peekHeldShorthandIntent,foldAnswersIntoShorthand,compileShorthandDeterministically,shorthandResultFromCompile} from '../ai/shorthandChat.js';
import {object,token} from '../revisions/RecordRevisionService.js';
import type {AgentResult,EditorContext,AgentClarificationAnswer} from '../ai/types.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[],keys:string[]=[];
afterEach(async()=>{vi.restoreAllMocks();keys.splice(0).forEach(clearHeldShorthandIntent);await Promise.all(fixtures.splice(0).map(f=>f.close()))});
const actor='USR-CONTRACT',prompt='Place a Thermo Optical-Quality Imaging Plate, 384-well, black-walled, clear bottom (catalog number A58941) on the deck.';
async function setup(){
 const f=await recordHarness();fixtures.push(f);const root=join(f.root,'var/ai-threads');
 await create(f.ctx,'event-graph',{kind:'event-graph',id:'EVG-LABWARE-TASK',name:'Original deck',events:[],labwares:[]});
 await create(f.ctx,'run',{kind:'run',recordId:'RUN-LABWARE-TASK',title:'Original run',status:'planned',methodEventGraphId:'EVG-LABWARE-TASK',createdBy:actor});
 const context:EditorContext={runId:'RUN-LABWARE-TASK',eventGraphId:'EVG-LABWARE-TASK',labwares:[],eventSummary:'Original deck',availableVerbs:[],journeyThread:{endpoint:'event-editor',threadId:'labware-task',scope:'RUN-LABWARE-TASK',messageId:'original-request',originRoute:'/runs/RUN-LABWARE-TASK'}};
 const yaml='intentId: original-placement\nactions:\n  - action: create_container\n    labware: Thermo A58941 imaging plate\n';
 const fact={label:'Thermo A58941 imaging plate',reason:'unknown-noun',actionLocation:{actionIndex:0,action:'create_container' as const,argument:'labware'}};
 const key=deriveContextCacheKey('run-workspace',context);keys.push(key);holdShorthandIntent(key,{yaml,doc:parseShorthandForChat(yaml),clarifications:[fact]});
 const result:AgentResult={success:true,events:[],notes:[],clarificationRequests:[{id:factRequestId(fact),kind:'labware',prompt:'Create the missing plate',options:[],absence:{mention:fact.label,reason:'Missing'}}]};
 const chat=new ChatTaskService(f.ctx,root);
 await chat.run(actor,prompt,'run-workspace',context,async()=>{await new CreationJourneyCheckpoint(root,f.ctx.store).capture(actor,prompt,'run-workspace',context,result);return result},vi.fn());
 const checkpoint=result.clarificationRequests![0]!.pendingCheckpoint!;
 const compile=vi.fn(async(original:string,restored:EditorContext,answers:AgentClarificationAnswer[])=>{
  expect(original).toBe(prompt);expect(restored.runId).toBe(context.runId);
  const folded=foldAnswersIntoShorthand(peekHeldShorthandIntent(key)!,answers)!;
  const output=await compileShorthandDeterministically(folded.doc,{store:f.ctx.store,answeredSlots:folded.bindings.map(binding=>({label:binding.label,recordId:binding.ref.replace(/^local:/,''),recordLabel:'Thermo A58941'}))});
  expect(output?.outcome,JSON.stringify(output)).toBe('complete');return shorthandResultFromCompile(output!,folded.yaml,'Original placement ready');
 });
 const make=()=>new LabwareTaskService(f.ctx,root,actor,compile);
 const start=()=>make().start({checkpoint,requestId:factRequestId(fact),doorId:'author-new-definition'});
 const graph=await f.ctx.store.get(context.eventGraphId!);return {...f,root,key,context,checkpoint,compile,make,start,graph,chat};
}
const definition={kind:'labware-definition',display_name:'Thermo Optical-Quality Imaging Plate',topology:{addressing:'grid',rows:16,columns:24},unanchored_reason:'No exact term in this fixture; reviewed by the scientist.'};
const product={kind:'vendor-product',name:'Thermo A58941',vendor:'Thermo Scientific',catalog_number:'A58941'};
async function save(f:Awaited<ReturnType<typeof setup>>,view:any,phase:'definition'|'product',payload:Record<string,unknown>){return f.make().save(view.state.conversationId,{taskId:view.state.activeTaskId,actionId:view.state.tasks[0].currentActionId,expectedRevision:view.state.revision,input:{phase,payload}})}
it('preserves the root task, dirty geometry and ontology values across restart without canonical writes',async()=>{
 const f=await setup(),opened=await f.start();expect(opened.state.tasks).toHaveLength(1);
 const task=opened.state.tasks[0]!,action=task.actions[0]!,fields={name:'Edited imaging plate',geometry:{'topology.rows':'16','topology.columns':'24'},ontologyRef:{kind:'ontology',id:'LWO:fixture',namespace:'LWO',label:'Fixture plate'}};
 const changed=await f.make().update(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:opened.state.revision,workingValues:{fields}});
 expect((await f.make().get(opened.state.conversationId)).state).toEqual(changed.state);
 expect(await f.ctx.store.list({kind:'labware-definition'})).toHaveLength(0);expect(await f.ctx.store.list({kind:'vendor-product'})).toHaveLength(0);expect(await f.ctx.store.get(f.context.eventGraphId!)).toEqual(f.graph);
});
it('saves definition and product separately and returns one exact product-backed placement preview',async()=>{
 const f=await setup(),opened=await f.start(),id=opened.state.conversationId,taskId=opened.state.activeTaskId;
 const defined=await save(f,opened,'definition',definition);expect(defined.state.activeTaskId).toBe(taskId);expect(defined.state.tasks).toHaveLength(1);expect(defined.state.tasks[0]!.actions).toHaveLength(2);
 expect(defined.state.tasks[0]!.actions[0]!.boundResult).toMatchObject({type:'LabwareDefinitionReference',stage:'saved',references:{definition:{recordKind:'labware-definition'}}});
 expect(await f.ctx.store.list({kind:'vendor-product'})).toHaveLength(0);expect(f.compile).not.toHaveBeenCalled();
 clearHeldShorthandIntent(f.key);
 const finished=await save(f,defined,'product',product),action=finished.state.tasks[0]!.actions.at(-1)!;
 await expectControllerJourney(f.ctx,f.root,actor,finished,'labware-creation');
 expect(finished.projection.route).toContain('/runs/RUN-LABWARE-TASK');expect(finished.state.activeTaskId).toBe(taskId);expect(action.boundResult).toMatchObject({stage:'saved',references:{definition:{recordKind:'labware-definition'},product:{recordKind:'vendor-product'}}});
 expect((action.continuation!.result as AgentResult).events).toHaveLength(1);expect(action.continuation!.labwareBinding).toMatchObject({productId:action.boundResult!.references.product!.recordId,definitionId:action.boundResult!.references.definition!.recordId});
 expect(await f.ctx.store.list({kind:'labware-instance'})).toHaveLength(0);
 // gitCommit identifies the repository snapshot, which includes the new product.
 // Compare every graph field including both content revisions across snapshots.
 const graph=await f.ctx.store.get(f.context.eventGraphId!);
 expect(graph).toEqual({...f.graph,meta:{...f.graph!.meta,gitCommit:graph!.meta.gitCommit}});
 expect((await f.make().advance(id,{taskId})).state).toEqual(finished.state);expect(f.compile).toHaveBeenCalledTimes(1);
 expect((await save(f,defined,'product',product)).state).toEqual(finished.state);expect(await f.ctx.store.list({kind:'vendor-product'})).toHaveLength(1);
});
it.each(['definition','product'] as const)('reconciles native %s acceptance after its task acknowledgement is lost',async phase=>{
 const f=await setup();let view=await f.start();if(phase==='product')view=await save(f,view,'definition',definition);
 const original=AgentTaskRuntime.prototype.command;let lost=false;
 vi.spyOn(AgentTaskRuntime.prototype,'command').mockImplementation(async function(...args){if(object(object(args[1]).command).type==='record-result'&&!lost){lost=true;throw new Error('Lost acknowledgement')}return original.apply(this,args)});
 await expect(save(f,view,phase,phase==='definition'?definition:product)).rejects.toThrow('Lost acknowledgement');vi.restoreAllMocks();
 const restored=await f.make().advance(view.state.conversationId,{taskId:view.state.activeTaskId});expect(restored.state.tasks[0]!.actions[phase==='definition'?0:1]!.status).toBe('consumed');
 expect(await f.ctx.store.list({kind:'labware-definition'})).toHaveLength(1);expect(await f.ctx.store.list({kind:'vendor-product'})).toHaveLength(phase==='product'?1:0);expect(await f.ctx.store.list({kind:'labware-instance'})).toHaveLength(0);
});
it('blocks incomplete geometry and stale definitions before product writes, while preserving the editable form',async()=>{
 const f=await setup(),opened=await f.start();await expect(save(f,opened,'definition',{...definition,topology:{addressing:'grid',rows:16}})).rejects.toThrow(/columns/);
 const current=await f.make().get(opened.state.conversationId),defined=await save(f,current,'definition',definition),source=defined.state.tasks[0]!.actions[0]!.boundResult!.references.definition!;
 const record=(await f.ctx.store.get(source.recordId))!;await f.ctx.store.update({envelope:{...record,payload:{...object(record.payload),display_name:'Changed geometry source'}},expectedSha:token(record)!});
 await expect(save(f,defined,'product',product)).rejects.toThrow(/changed/i);expect(await f.ctx.store.list({kind:'vendor-product'})).toHaveLength(0);expect(f.compile).not.toHaveBeenCalled();
});
it('keeps a form question on the same root and rejects actor or competing-device edits',async()=>{
 const f=await setup(),opened=await f.start(),taskId=opened.state.activeTaskId!,actionId=opened.state.tasks[0]!.currentActionId!;
 const edited=await f.make().update(opened.state.conversationId,{taskId,actionId,expectedActionRevision:opened.state.tasks[0]!.actions[0]!.revision??0,workingValues:{fields:{geometry:{'topology.rows':'16'}}}});
 const context={...f.context,journeyThread:{...f.context.journeyThread!,messageId:'geometry-question'},agentTaskTurn:{conversationId:opened.state.conversationId,taskId,actionId,expectedRevision:edited.state.revision,purpose:'continue' as const}};
 await f.chat.run(actor,'Why is capacity unknown?','run-workspace',context,async(_forward,discussion)=>{expect(discussion).toContain('same pending task');return {success:true,events:[],notes:['Capacity was not supplied.']}},vi.fn());
 const returned=await f.make().get(opened.state.conversationId);
 expect(returned.state.tasks).toHaveLength(1);expect(returned.state.activeTaskId).toBe(taskId);expect(returned.state.tasks[0]!.currentActionId).toBe(actionId);
 expect(returned.state.tasks[0]!.actions[0]!.workingValues.fields).toEqual({geometry:{'topology.rows':'16'}});
 await expect(f.make().update(opened.state.conversationId,{taskId,actionId,expectedActionRevision:opened.state.tasks[0]!.actions[0]!.revision??0,workingValues:{fields:{name:'Stale device'}}})).rejects.toThrow(/another device/i);
 await expect(new LabwareTaskService(f.ctx,f.root,'USR-OTHER').get(opened.state.conversationId)).rejects.toThrow();
 expect(await f.ctx.store.list({kind:'labware-definition'})).toHaveLength(0);
});
it('rejects a product pointing at another definition and preserves its pending action',async()=>{
 const f=await setup(),defined=await save(f,await f.start(),'definition',definition);
 await expect(save(f,defined,'product',{...product,labware_definition_ref:{kind:'record',id:'LW-OTHER',type:'labware-definition'}})).rejects.toThrow(/another labware definition/);
 const restored=await f.make().get(defined.state.conversationId);expect(restored.state.tasks[0]!.currentActionId).toBe(defined.state.tasks[0]!.currentActionId);
 expect(await f.ctx.store.list({kind:'vendor-product'})).toHaveLength(0);
});

it('adopts the canonical template through review without creating physical inventory',async()=>{
 const f=await setup(),opened=await f.start()
 const defined=await save(f,opened,'definition',{registryTemplate:'flask_t25'})
 expect(defined.state.tasks[0]!.actions[0]!.boundResult?.references.definition?.recordId).toBe('lbw-def-generic-flask-t25')
 expect((await f.ctx.store.get('lbw-def-generic-flask-t25'))?.payload).toMatchObject({id:'flask_t25',display_name:'T25 Flask',render_hints:{profile:'flask'}})
 expect(await f.ctx.store.list({kind:'labware-instance'})).toHaveLength(0)
 expect(await f.ctx.store.list({kind:'vendor-product'})).toHaveLength(0)
})

it('accepts the entire generic registry through the native placement definition schema', async()=>{
 const {getLabwareDefinitionRegistry}=await import('../registry/LabwareDefinitionRegistry.js')
 const {localDefinition}=await import('../registry/labwareTemplates.js')
 const f=await setup()
 for(const template of getLabwareDefinitionRegistry().list()){
  const payload=localDefinition(template)
  if(!payload)continue
  const result=f.ctx.validator.validate(payload,'https://computable-lab.com/schema/computable-lab/labware-placement-definition.schema.yaml')
  expect(result.valid,template.id+JSON.stringify(result.errors)).toBe(true)
 }
})
