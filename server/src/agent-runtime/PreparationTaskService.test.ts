import {expectControllerJourney} from '../contracts/journeyAdoptionHarness.js';
import {afterEach,expect,it,vi} from 'vitest';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {ChatTaskService} from './ChatTaskService.js';
import {AgentTaskRuntime} from './AgentTaskRuntime.js';
import {CompositionService} from './CompositionService.js';
import {projectAgentTask} from './TaskProjection.js';
import {InteractionController} from './InteractionController.js';
import {PreparationTaskService} from './PreparationTaskService.js';
import {CreationJourneyCheckpoint} from '../ai-threads/CreationJourneyCheckpoint.js';
import {deriveContextCacheKey} from '../ai/systemPrompt.js';
import {holdShorthandIntent,clearHeldShorthandIntent,parseShorthandForChat,peekHeldShorthandIntent,foldAnswersIntoShorthand,compileShorthandDeterministically,shorthandResultFromCompile,composeLabwareHintLookupWithDeck,factRequestId} from '../ai/shorthandChat.js';
import type {EditorContext,AgentResult} from '../ai/types.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[],keys:string[]=[];
afterEach(async()=>{vi.restoreAllMocks();keys.splice(0).forEach(clearHeldShorthandIntent);await Promise.all(fixtures.splice(0).map(f=>f.close()));});
async function setup(start=true,cells=false){
 const f=await recordHarness();fixtures.push(f);const actor='USR-CONTRACT',root=join(f.root,'var/ai-threads');
 await create(f.ctx,'event-graph',{kind:'event-graph',id:'EVG-PREP',name:'Original',events:[],labwares:[]});
 if(cells)await create(f.ctx,'protocol',{kind:'protocol',recordId:'PRT-CELL',title:'Cell source',parameters:[{name:'source_density',type:'number',unit:'cells/uL'}],steps:[{stepId:'count',label:'Count source',ordinal:1,kind:'other',intent:{semanticVerb:{canonical:'count'}}}],createdBy:actor});
 await create(f.ctx,'run',{...(cells?{localProtocolRefs:[{kind:'record',type:'protocol',id:'PRT-CELL'}]}:{}),kind:'run',recordId:'RUN-PREP',title:'Original',status:'planned',methodEventGraphId:'EVG-PREP',createdBy:actor});
 const context:EditorContext={runId:'RUN-PREP',eventGraphId:'EVG-PREP',labwares:[{labwareId:'plate1',name:'plate1',labwareType:'plate_96'}],eventSummary:'Original',availableVerbs:[],vocabPackId:'general',selectedWells:{labwareId:'plate1',wells:['E2','H5']},journeyThread:{endpoint:'event-editor',threadId:'preparation',scope:'RUN-PREP',messageId:'original',originRoute:'/runs/RUN-PREP'}};
 let prompt='Add 1 uL of 1 mM clofibrate in DMSO to wells E2-H5.',yaml='intentId: prepare-clofibrate\nactions:\n  - action: add_material\n    material: 1 mM clofibrate in DMSO\n    composition:\n      - {material: clofibrate, role: solute, concentration: {value: 1, unit: mM}}\n      - {material: DMSO, role: solvent}\n    labware: plate1\n    volumeUl: 1\n    targetWells: [E2:H5]\n';
 if(cells){prompt='Add 10000 HepG2 to wells A2-H5';yaml='intentId: counted-cells\nactions:\n  - action: add_material\n    material: HepG2\n    count: 10000\n    labware: plate1\n    targetWells: [A2:H5]\n'}
 const facts=(cells?['HepG2']:['clofibrate','DMSO']).map(label=>({label,reason:'unknown-noun',actionLocation:{actionIndex:0,action:'add_material' as const,argument:'composition'}}));
 const key=deriveContextCacheKey('run-workspace',context);keys.push(key);holdShorthandIntent(key,{yaml,doc:parseShorthandForChat(yaml),clarifications:facts});
 const result:AgentResult={success:true,events:[],clarificationRequests:facts.map(fact=>({id:factRequestId(fact),kind:'material',query:fact.label,prompt:'Clarify '+fact.label,options:[],absence:{mention:fact.label,reason:'Missing'}}))};
 await new ChatTaskService(f.ctx,root).run(actor,prompt,'run-workspace',context,async()=>{await new CreationJourneyCheckpoint(root,f.ctx.store).capture(actor,prompt,'run-workspace',context,result);return result},vi.fn());
 const compile=vi.fn(async(_prompt,restored,answers)=>{const folded=foldAnswersIntoShorthand(peekHeldShorthandIntent(key)!,answers)!;const output=await compileShorthandDeterministically(folded.doc,{store:f.ctx.store,answeredSlots:folded.bindings.map(b=>({label:b.label,recordId:b.ref.replace(/^local:/,''),recordLabel:b.label,formulationDeclared:true})),searchLabwareByHint:composeLabwareHintLookupWithDeck(restored.labwares,undefined)});expect(output?.outcome,JSON.stringify(output)).toBe('complete');return shorthandResultFromCompile(output!,folded.yaml,'Original preview',restored.labwares)});
 const service=()=>new PreparationTaskService(f.ctx,root,actor,compile),controller=()=>new InteractionController(f.ctx,root,actor,compile),runtime=new AgentTaskRuntime(f.ctx,root,actor);
 const view=start?await service().start({checkpoint:result.clarificationRequests![0]!.pendingCheckpoint!,requestId:result.clarificationRequests![0]!.id,doorId:'local-formulation'}):projectAgentTask(f.ctx,await runtime.attach({binding:{endpoint:'event-editor',threadId:'preparation',scope:'RUN-PREP'}}));
 await create(f.ctx,'material',{kind:'material',id:'MAT-CLO',name:'clofibrate',domain:'chemical'});await create(f.ctx,'material',{kind:'material',id:'MAT-DMSO',name:'DMSO',domain:'chemical'});
 const intent={operation:'compose-formulation-preparation',purpose:'plan',name:'1 mM clofibrate in DMSO',compound:{kind:'record',type:'material',id:'MAT-CLO',label:'clofibrate'},solvent:{kind:'record',type:'material',id:'MAT-DMSO',label:'DMSO'},concentration:{value:1,unit:'mM',basis:'molar'},preparation:{volume:{value:1000,unit:'uL'}}};
 return {...f,root,actor,key,service,controller,runtime,view,compile,intent};
}
it.each(['plan','prepared'])('returns the verified %s source once under the same original task and exact 16 wells',async purpose=>{
 const f=await setup(),id=f.view.state.conversationId,task=f.view.state.tasks[0]!,action=task.currentActionId!,intent={...f.intent,purpose,...(purpose==='prepared'?{preparation:{...f.intent.preparation,attested:true,preparedOn:'2026-11-20T15:00:00Z'}}:{})};
 const review=await f.service().compileReview(id,{taskId:task.taskId,actionId:action,expectedRevision:f.view.state.revision,intent});
 expect(review.compiled.canAccept,JSON.stringify(review.compiled.diagnostics)).toBe(true);expect(f.compile).not.toHaveBeenCalled();
 expect(await f.ctx.store.list({kind:'material-instance'})).toHaveLength(0);
 clearHeldShorthandIntent(f.key);
 const saved=await f.controller().dispatch(id,'save',{taskId:task.taskId,actionId:action,expectedRevision:review.view.state.revision,review:{draftId:review.compiled.draftId,revision:review.compiled.revision,reviewHash:review.compiled.reviewHash}}) as typeof f.view;
 await expectControllerJourney(f.ctx,f.root,f.actor,saved,'formulation-preparation');
 expect(saved.state.activeTaskId).toBe(task.taskId);expect(saved.projection.route).toContain('/runs/RUN-PREP');expect((saved.projection.delivery!.payload.result as AgentResult).events).toHaveLength(16);
 const restored=structuredClone(saved.state),origin=restored.tasks[0]!;
 origin.context.surface='analysis';
 origin.context.originRoute='/ingestion/materials?prefillName=old';
 expect(projectAgentTask(f.ctx,restored).projection.route).toMatch(/^\/runs\/RUN-PREP\?agentConversation=/);
 restored.binding.scope='RUN-unrelated';
 expect(projectAgentTask(f.ctx,restored).projection.originRoute).toBe(origin.context.originRoute);
 expect(await f.ctx.store.list({kind:'material-instance'})).toHaveLength(purpose==='prepared'?1:0);expect(await f.ctx.store.list({kind:'material-derivation'})).toHaveLength(purpose==='prepared'?1:0);
 expect(f.compile).toHaveBeenCalledTimes(1);expect((await f.service().get(id)).state).toEqual(saved.state);expect(f.compile).toHaveBeenCalledTimes(1);expect((await f.ctx.store.get('EVG-PREP'))!.payload.events).toEqual([]);
});
it('allows one whole-source formulation review to cover both ingredient facts, with server-owned scope',async()=>{
 const f=await setup(false),state=f.view.state,task=state.tasks[0]!,requestId=factRequestId((task.intent as unknown as {clarifications:any[]}).clarifications[0]);
 const proposed=await new CompositionService(f.ctx,f.root,f.actor,f.compile).compile(state.conversationId,{taskId:task.taskId,expectedRevision:state.revision,commandId:'whole-source',proposal:{steps:[{id:'formulation',component:'formulation-preparation',requestId}]}});
 expect(proposed.state.tasks[0]!.composition!.status,JSON.stringify(proposed.state.tasks[0]!.composition!.compilation.diagnostics)).toBe('proposed');expect(proposed.state.tasks[0]!.composition!.steps[0]!.coversRequestIds).toHaveLength(2);expect(proposed.state.tasks[0]!.actions).toEqual([]);
});
it.each([false,true])('binds a child identity to its exact ingredient row across restart (composed: %s)',async composed=>{
 const f=await setup(!composed),id=f.view.state.conversationId;
 let current=f.view;
 if(composed){
  const task=current.state.tasks[0]!,requestId=factRequestId((task.intent as unknown as {clarifications:any[]}).clarifications[0]),service=new CompositionService(f.ctx,f.root,f.actor,f.compile);
  current=await service.compile(id,{taskId:task.taskId,expectedRevision:current.state.revision,commandId:'compose-child',proposal:{steps:[{id:'source',component:'formulation-preparation',requestId}]}});
  current=await service.start(id,{taskId:task.taskId,expectedRevision:current.state.revision,commandId:'start-child',reviewHash:current.state.tasks[0]!.composition!.reviewHash});
 }
 const task=current.state.tasks[0]!,action=task.currentActionId!;
 let view=await f.service().update(id,{taskId:task.taskId,actionId:action,expectedRevision:current.state.revision,workingValues:{fields:{[action+'.prep.components']:[{id:'stable-row',picked:null,value:'7',unit:'mL',role:'solvent'}],[action+'.prep.name']:'Working mixture',[action+'.prep.unit']:'mM'}}});
 view=await f.service().dependency(id,{taskId:task.taskId,actionId:action,expectedRevision:view.state.revision,slotId:'ingredient',bindingId:'component.stable-row',query:'DMSO'}) as typeof view;
 expect(view.state.activeTaskId).toBe(task.taskId);expect(view.state.tasks[0]!.actions[0]!.status).toBe('suspended');
 view=await f.controller().dispatch(id,'select',{taskId:task.taskId,actionId:view.state.tasks[0]!.currentActionId,expectedRevision:view.state.revision,recordId:'MAT-DMSO'}) as typeof view;
 const restored=await f.service().get(id),parent=restored.state.tasks[0]!.actions[0]!;
 expect(parent.workingValues.fields).toMatchObject({[action+'.prep.components']:[{id:'stable-row',picked:{kind:'record',recordId:'MAT-DMSO'},value:'7',unit:'mL',role:'solvent'}],[action+'.prep.name']:'Working mixture',[action+'.prep.unit']:'mM'});
 expect(parent.status).toBe('pending');expect(restored.state.tasks[0]!.currentActionId).toBe(action);expect(f.compile).not.toHaveBeenCalled();
 if(composed){expect(restored.state.tasks[0]!.composition!.status).toBe('running');expect(restored.state.tasks[0]!.composition!.steps[0]!.status).toBe('pending');await expect(f.runtime.command(id,{expectedRevision:restored.state.revision,commandId:'skip-parent',command:{type:'consume-result',taskId:task.taskId,actionId:action}})).rejects.toThrow(/composition controller/)}
 await expect(f.service().dependency(id,{taskId:task.taskId,actionId:action,expectedRevision:restored.state.revision,slotId:'ingredient',bindingId:'component.invented-row',query:'Anything'})).rejects.toThrow(/binding|row/i);
});
it('returns successive compound and solvent sidequests to one formulation with its edited quantities intact',async()=>{
 const f=await setup(),id=f.view.state.conversationId,task=f.view.state.tasks[0]!,parent=task.currentActionId!;
 let view=await f.service().update(id,{taskId:task.taskId,actionId:parent,expectedRevision:f.view.state.revision,workingValues:{fields:{[parent+'.prep.name']:'My working stock',[parent+'.prep.concentration']:'1',[parent+'.prep.unit']:'mM',[parent+'.prep.volume']:'750',[parent+'.prep.volumeUnit']:'uL'}}});
 for(const [bindingId,query,recordId] of [['compound','clofibrate','MAT-CLO'],['solvent','DMSO','MAT-DMSO']]){
  view=await f.service().dependency(id,{taskId:task.taskId,actionId:parent,expectedRevision:view.state.revision,slotId:'ingredient',bindingId,query}) as typeof view;
  expect(view.state.activeTaskId).toBe(task.taskId);expect(view.state.tasks[0]!.actions.find(a=>a.actionId===parent)!.status).toBe('suspended');
  expect(view.projection.route).toContain('/ingestion/materials');
  const restarted=f.controller();
  view=await restarted.dispatch(id,'select',{taskId:task.taskId,actionId:view.state.tasks[0]!.currentActionId,expectedRevision:view.state.revision,recordId}) as typeof view;
  view=await f.service().get(id);
  expect(view.state.tasks[0]!.currentActionId).toBe(parent);expect(view.projection.route).toContain('/lab/formulations/new');
 }
 const fields=view.state.tasks[0]!.actions.find(a=>a.actionId===parent)!.workingValues.fields;
 expect(fields).toMatchObject({[parent+'.prep.compound']:{kind:'record',id:'MAT-CLO',type:'material'},[parent+'.prep.solvent']:{kind:'record',recordId:'MAT-DMSO'},[parent+'.prep.name']:'My working stock',[parent+'.prep.concentration']:'1',[parent+'.prep.volume']:'750',[parent+'.prep.unit']:'mM'});
 expect(f.compile).not.toHaveBeenCalled();expect(await f.ctx.store.list({kind:'material-instance'})).toHaveLength(0);
});

it.each(['plan','prepared'])('preserves the complete %s cell source and returns the original count to 32 wells',async purpose=>{
 const f=await setup(true,true),id=f.view.state.conversationId,task=f.view.state.tasks[0]!,action=task.currentActionId!;
 for(const [recordId,name] of [['MAT-HEP','HepG2'],['MAT-TRY','Trypsin-EDTA'],['MAT-MED','DMEM'],['MAT-FBS','FBS']])await create(f.ctx,'material',{kind:'material',id:recordId!,name:name!,domain:recordId==='MAT-HEP'?'cell_line':'reagent'});
 const intent={operation:'compose-formulation-preparation',purpose,name:'Counted HepG2 source',compound:{kind:'record',type:'material',id:'MAT-HEP',label:'HepG2'},components:[{ref:{kind:'record',type:'material',id:'MAT-TRY',label:'Trypsin-EDTA'},quantity:{value:50,unit:'% v/v'},role:'other'},{ref:{kind:'record',type:'material',id:'MAT-MED',label:'DMEM'},quantity:{value:45,unit:'% v/v'},role:'solvent'},{ref:{kind:'record',type:'material',id:'MAT-FBS',label:'FBS'},quantity:{value:5,unit:'% v/v'},role:'other'}],cellCulture:{density:{value:483,unit:'cells/uL',basis:'count_per_volume'},densityOrigin:'assumed',growthMode:'adherent',runId:'RUN-PREP',protocolRef:{kind:'record',type:'protocol',id:'PRT-CELL'},densityParameter:'source_density',biologicalState:{passage_number:12,qc_note:'Scientist supplied state'}},preparation:{volume:{value:1000,unit:'uL'},...(purpose==='prepared'?{attested:true,preparedOn:'2026-11-20T15:00:00Z'}:{})}};
 const review=await f.service().compileReview(id,{taskId:task.taskId,actionId:action,expectedRevision:f.view.state.revision,intent});expect(review.compiled.canAccept,JSON.stringify(review.compiled.diagnostics)).toBe(true);
 clearHeldShorthandIntent(f.key);
 const view=await f.controller().dispatch(id,'save',{taskId:task.taskId,actionId:action,expectedRevision:review.view.state.revision,review:{draftId:review.compiled.draftId,revision:review.compiled.revision,reviewHash:review.compiled.reviewHash}}) as typeof f.view;
 const events=(view.projection.delivery!.payload.result as AgentResult).events!;expect(events).toHaveLength(32);
 for(const event of events){expect((event.details as any).volume.value).toBeCloseTo(10000/483,8);expect(JSON.stringify(event)).toContain('assumed')}
 const refs=view.state.tasks[0]!.actions[0]!.boundResult!.references,recipe=(await f.ctx.store.get(refs.recipe!.recordId))!.payload as any;expect(recipe.steps[0].parameters).toMatchObject({protocol_ref:{id:'PRT-CELL'},density_origin:'assumed',passage_number:12});
 expect(await f.ctx.store.list({kind:'material-instance'})).toHaveLength(purpose==='prepared'?1:0);expect(f.compile).toHaveBeenCalledTimes(1);
})
it('validates native ownership and ingredient binding declarations before the component uses them',async()=>{
 const f=await recordHarness();fixtures.push(f);const schema='https://computable-lab.com/schema/computable-lab/workflow/native-creation-task.schema.yaml#/$defs/policy';
 const owner={journeys:['journey-noun-create'],bindings:{compound:{field:'prep.compound',outputs:['material'],shape:'ref'}}};
 expect(f.ctx.validator.validate({owners:{preparation:owner}},schema).valid).toBe(true);
 expect(f.ctx.validator.validate({owners:{preparation:{...owner,bindings:{compound:{field:'prep.compound',outputs:['material'],shape:'invented'}}}}},schema).valid).toBe(false);
 expect(f.ctx.validator.validate({owners:{preparation:{...owner,unknownPolicy:true}}},schema).valid).toBe(false);
})
it.each(['plan','prepared'])('advances a composed whole-source %s only from the actual native saved outputs',async purpose=>{
 const f=await setup(false),id=f.view.state.conversationId,task=f.view.state.tasks[0]!,requestId=factRequestId((task.intent as unknown as {clarifications:any[]}).clarifications[0]),composition=()=>new CompositionService(f.ctx,f.root,f.actor,f.compile);
 let view=await composition().compile(id,{taskId:task.taskId,expectedRevision:f.view.state.revision,commandId:'compose-preparation',proposal:{steps:[{id:'source',component:'formulation-preparation',requestId}]}});
 view=await composition().start(id,{taskId:task.taskId,expectedRevision:view.state.revision,commandId:'start-preparation',reviewHash:view.state.tasks[0]!.composition!.reviewHash});
 const actionId=view.state.tasks[0]!.currentActionId!,intent={...f.intent,purpose,...(purpose==='prepared'?{preparation:{...f.intent.preparation,attested:true,preparedOn:'2026-11-20T15:00:00Z'}}:{})};
 const compiled=await f.service().compileReview(id,{taskId:task.taskId,actionId:actionId,expectedRevision:view.state.revision,intent});expect(compiled.compiled.canAccept,JSON.stringify(compiled.compiled.diagnostics)).toBe(true);expect(f.compile).not.toHaveBeenCalled();clearHeldShorthandIntent(f.key);
 view=await f.controller().dispatch(id,'save',{taskId:task.taskId,actionId:actionId,expectedRevision:compiled.view.state.revision,review:{draftId:compiled.compiled.draftId,revision:compiled.compiled.revision,reviewHash:compiled.compiled.reviewHash}}) as typeof view;
 expect(view.state.tasks[0]!.composition!.status).toBe('completed');expect(view.state.activeTaskId).toBe(task.taskId);expect((view.projection.delivery!.payload.result as AgentResult).events).toHaveLength(16);expect(f.compile).toHaveBeenCalledTimes(1);expect((await composition().get(id)).state).toEqual(view.state);expect(f.compile).toHaveBeenCalledTimes(1);
})

it('switches an untouched vendor search to local formulation and protects edits',async()=>{
 const {controller,view,service}=await setup(false)
 const request=view.state.tasks.at(-1)!.chatTurn!.delivery!.result.clarificationRequests![0]!
 const input={checkpoint:request.pendingCheckpoint,requestId:request.id}
 const vendor={adapterId:'material-acquisition',input:{...input,doorId:'add-from-vendor-or-ontology'}}
 const local={adapterId:'formulation-preparation',input:{...input,doorId:'local-formulation'}}
 const search=await controller().start(vendor)
 expect(search.state.tasks.at(-1)?.actions.at(-1)?.adapterId).toBe('material-acquisition')
 const form=await controller().start(local)
 expect(form.projection.route).toContain('/lab/formulations/new')
 const task=form.state.tasks.at(-1)!
 expect(task.actions[0]?.status).toBe('cancelled')
 await service().update(form.state.conversationId,{taskId:task.taskId,actionId:task.currentActionId,workingValues:{fields:{'prep.name':'Edited'}}})
 await expect(controller().start(vendor)).rejects.toThrow(/Finish or cancel/)
})
