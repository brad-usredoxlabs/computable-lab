import {afterEach,expect,it,vi} from 'vitest';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {ChatTaskService} from './ChatTaskService.js';
import {AgentTaskRuntime} from './AgentTaskRuntime.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {ProtocolTaskService} from './ProtocolTaskService.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{await Promise.all(fixtures.splice(0).map(f=>f.close()))});
async function setup(activeTab=true){
 const f=await recordHarness();fixtures.push(f);const actor='USR-CONTRACT',root=join(f.root,'var/ai-threads'),binding={endpoint:'event-editor' as const,scope:'RUN-PROTO',threadId:'protocol-source'};
 await create(f.ctx,'run',{kind:'run',recordId:'RUN-PROTO',title:'Original protocol run',status:'planned',createdBy:actor});
 await new ChatTaskService(f.ctx,root).run(actor,'Find and review the source protocol','run-workspace',{runId:'RUN-PROTO',labwares:[],eventSummary:'',availableVerbs:[],journeyThread:{...binding,messageId:'original',originRoute:'/runs/RUN-PROTO'}},async()=>({success:true,notes:['Open a protocol source review.']}),vi.fn());
 const state=await new AgentTaskRuntime(f.ctx,root,actor).attach({binding});const taskOwner={conversationId:state.conversationId,taskId:state.activeTaskId!};
 const native=new FormDraftService(f.ctx,actor),compiled=await native.compile({adapter:'workstate',intent:{operation:'compose-workstate',tabs:[{surface:'protocol-workbench',target:{recordId:'RUN-PROTO'}}],...(activeTab?{activeTab:{index:0}}:{})},taskOwner});
 return {...f,root,actor,taskOwner,native,compiled,service:()=>new ProtocolTaskService(f.ctx,root,actor)};
}
it('starts the same controller task only after its native workspace review is accepted and restores without writes',async()=>{
 const f=await setup(),tuple={draftId:f.compiled.draftId,revision:f.compiled.revision,reviewHash:f.compiled.reviewHash};expect(f.compiled.canAccept,JSON.stringify(f.compiled.diagnostics)).toBe(true);
 await expect(f.service().start({taskOwner:f.taskOwner,review:tuple})).rejects.toThrow(/accept/i);
 const result=await f.native.accept(tuple),view=result.agentTaskView as Awaited<ReturnType<ProtocolTaskService['get']>>;
 expect(view.state.activeTaskId).toBe(f.taskOwner.taskId);expect(view.state.tasks).toHaveLength(1);expect(view.projection.route).toContain('/runs/RUN-PROTO/protocol?');expect(view.state.tasks[0]!.actions[0]!.adapterId).toBe('protocol-workbench');
 const before=await f.ctx.store.list({});expect((await f.service().get(view.state.conversationId)).state).toEqual(view.state);expect(await f.ctx.store.list({})).toEqual(before);
 expect((await f.native.accept(tuple)).agentTaskView).toEqual(view);expect(await f.ctx.store.list({kind:'protocol'})).toEqual([]);
});
it('retains search fields across restart and refuses cross-actor and stale interaction edits',async()=>{
 const f=await setup(),result=await f.native.accept({draftId:f.compiled.draftId,revision:f.compiled.revision,reviewHash:f.compiled.reviewHash});let view=result.agentTaskView as Awaited<ReturnType<ProtocolTaskService['get']>>;
 const action=view.state.tasks[0]!.actions[0]!,input={taskId:f.taskOwner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,expectedActionRevision:action.revision??0,workingValues:{query:'CellROX Deep Red',stage:'draft',results:[{title:'Actual source',url:'https://example.test/protocol.pdf'}]}};
 view=await f.service().update(view.state.conversationId,input);expect((await f.service().get(view.state.conversationId)).state.tasks[0]!.actions[0]!.workingValues).toMatchObject({query:'CellROX Deep Red',stage:'draft'});
 await expect(f.service().update(view.state.conversationId,{...input,workingValues:{query:'competing edit'}})).rejects.toThrow(/changed/i);
 await expect(new ProtocolTaskService(f.ctx,f.root,'USR-OTHER').get(view.state.conversationId)).rejects.toThrow();
});
it('serializes native operations, recovers their metadata after restart and refuses a different stale operation',async()=>{
 const f=await setup(),result=await f.native.accept({draftId:f.compiled.draftId,revision:f.compiled.revision,reviewHash:f.compiled.reviewHash}),view=result.agentTaskView as Awaited<ReturnType<ProtocolTaskService['get']>>;
 const action=view.state.tasks[0]!.actions[0]!,scope={...f.taskOwner,actionId:action.actionId,expectedActionRevision:action.revision??0},work=vi.fn(async()=>({saved:true}));
 expect(await f.service().native('RUN-PROTO',scope,'extract',{sourceId:'VPDF-TEST'},work)).toEqual({saved:true});
 const restored=await f.service().get(scope.conversationId);expect(restored.state.tasks[0]!.actions[0]!.workingValues.nativeOperation).toMatchObject({phase:'complete'});
 await expect(f.service().native('RUN-PROTO',scope,'choose',{choices:{cells:'live'}},work)).rejects.toThrow(/changed/i);expect(work).toHaveBeenCalledTimes(1);
 await expect(f.service().native('RUN-OTHER',scope,'extract',{sourceId:'VPDF-TEST'},work)).rejects.toThrow(/different run/i);
});
it('keeps native draft changes in the original dialogue without admitting deck or navigation actions',async()=>{
 const f=await setup(),result=await f.native.accept({draftId:f.compiled.draftId,revision:f.compiled.revision,reviewHash:f.compiled.reviewHash}),view=result.agentTaskView as Awaited<ReturnType<ProtocolTaskService['get']>>;
 const task=view.state.tasks[0]!,action=task.actions[0]!,proposal={protocolId:'PSW-TEST',ops:[{op:'step_update',stepId:'stain',description:'Use our reviewed staining time.'}]};let instruction='';
 const reply=await new ChatTaskService(f.ctx,f.root).run(f.actor,'Revise the staining step','analysis',{runId:'RUN-PROTO',labwares:[],eventSummary:'',availableVerbs:[],journeyThread:{...view.state.binding,messageId:'revise',originRoute:view.projection.route},agentTaskTurn:{...f.taskOwner,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'revise'}},async(_emit,note)=>{instruction=note??'';return {success:true,notes:['Proposed draft edit.'],protocolEdit:proposal,events:[{event_type:'add_material'} as never],workstateProposal:{operation:'compose-workstate'} as never}},vi.fn());
 expect(instruction).toContain('protocol_edit');expect(reply.protocolEdit).toEqual(proposal);expect(reply.events).toBeUndefined();expect(reply.workstateProposal).toBeUndefined();
 const restored=await f.service().get(f.taskOwner.conversationId);expect(restored.state.tasks).toHaveLength(1);expect(restored.state.tasks[0]!.currentActionId).toBe(action.actionId);expect(restored.state.tasks[0]!.turns?.at(-1)?.delivery?.result.protocolEdit).toEqual(proposal);
});
it('records an accepted working edit before acknowledging it, so a cold reader does not resurrect its proposal',async()=>{
 const f=await setup(),accepted=await f.native.accept({draftId:f.compiled.draftId,revision:f.compiled.revision,reviewHash:f.compiled.reviewHash});let view=accepted.agentTaskView as Awaited<ReturnType<ProtocolTaskService['get']>>;
 const {ProtocolSourceWorkbench}=await import('../ingestion/ProtocolSourceWorkbench.js'),{ProtocolWorkbenchDrafting}=await import('../ingestion/ProtocolWorkbenchDrafting.js'),fixture=await import('../ingestion/__fixtures__/sourceFamily.js');
 const workbench=new ProtocolSourceWorkbench(f.ctx.store),scope=()=>{const action=view.state.tasks[0]!.actions[0]!;return {...f.taskOwner,actionId:action.actionId,expectedActionRevision:action.revision??0}};
 const source={method:'url' as const,url:'https://example.test/manual.pdf'};
 await f.service().native('RUN-PROTO',scope(),'acquire',source,()=>workbench.acquire(f.actor,'RUN-PROTO',source,async()=>{await create(f.ctx,'vendor-pdf',{kind:'vendor-pdf',recordId:'VPDF-TEST',title:'Source family',state:'ingested',source:{engine:'exa',url:source.url,ingestedAt:'2026-11-20T00:00:00Z'},extractedText:fixture.pages});return {recordedArtifact:{recordId:'VPDF-TEST'}}}));
 const engine=new ProtocolWorkbenchDrafting({store:f.ctx.store,sourceWorkbench:workbench,validate:f.ctx.validator.validate.bind(f.ctx.validator),extractionVersion:'fixture-1',visible:async()=>true,extract:async()=>structuredClone(fixture.candidate),semantic:async(_candidate,id)=>{const saved=await f.ctx.store.create({envelope:{recordId:id,schemaId:'https://computable-lab.com/schema/computable-lab/workflow/extraction-draft.schema.yaml',payload:{kind:'extraction-draft',recordId:id,source_artifact:{kind:'file',id:'VPDF-TEST'},status:'pending_review',candidates:[{target_kind:'protocol',draft:fixture.family,confidence:1}]}}});if(!saved.success)throw new Error(saved.error);return id}});
 for(const operation of ['extract','choose','draft'] as const){const current=await engine.get(f.actor,'RUN-PROTO');view=await f.service().get(f.taskOwner.conversationId);const input={operation,sourceId:current.source.id,sourceToken:current.sourceToken,expectedToken:current.token,...(operation==='choose'?{choices:{'cell-type':'adherent','cell-state':'live'}}:{})};await f.service().native('RUN-PROTO',scope(),operation,input,()=>engine.run(f.actor,'RUN-PROTO',input));}
 const current=await engine.get(f.actor,'RUN-PROTO');view=await f.service().get(f.taskOwner.conversationId);const action=view.state.tasks[0]!.actions[0]!,proposal={protocolId:current.checkpoint.recordId,ops:[{op:'step_update',stepId:current.preview!.draft.steps[0]!.stepId,description:'Accepted revision'}]};
 await new ChatTaskService(f.ctx,f.root).run(f.actor,'Revise the preparation','analysis',{runId:'RUN-PROTO',recordId:current.checkpoint.recordId,labwares:[],eventSummary:'',availableVerbs:[],journeyThread:{...view.state.binding,messageId:'native-edit',originRoute:view.projection.route},agentTaskTurn:{...f.taskOwner,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'revise'}},async()=>({success:true,notes:['Proposed edit.'],protocolEdit:proposal}),vi.fn());
 view=await f.service().get(f.taskOwner.conversationId);const draft=structuredClone(current.preview!.draft);draft.steps[0]!.description='Accepted revision';const input={operation:'edit' as const,sourceId:current.source.id,sourceToken:current.sourceToken,expectedToken:current.token,draft};
 await f.service().native('RUN-PROTO',{...scope(),proposalDeliveryId:'native-edit-reply'},'edit',input,()=>engine.run(f.actor,'RUN-PROTO',input));
 const cold=await f.service().get(f.taskOwner.conversationId);expect(cold.state.tasks[0]!.actions[0]!.workingValues.proposalDisposition).toEqual({deliveryId:'native-edit-reply',status:'applied'});expect((await engine.get(f.actor,'RUN-PROTO')).preview!.draft.steps[0]!.description).toBe('Accepted revision');expect(await f.ctx.store.list({kind:'protocol'})).toEqual([]);
});

it('uses the native last-tab fallback when the accepted workspace has no explicit active tab',async()=>{
 const f=await setup(false),result=await f.native.accept({draftId:f.compiled.draftId,revision:f.compiled.revision,reviewHash:f.compiled.reviewHash});expect(result.agentTaskView).toBeTruthy();
});
it('persists an unavailable source as a recoverable failure without inventing an extraction or protocol',async()=>{
 const f=await setup(),result=await f.native.accept({draftId:f.compiled.draftId,revision:f.compiled.revision,reviewHash:f.compiled.reviewHash}),view=result.agentTaskView as Awaited<ReturnType<ProtocolTaskService['get']>>,action=view.state.tasks[0]!.actions[0]!;
 const {ProtocolSourceWorkbench}=await import('../ingestion/ProtocolSourceWorkbench.js'),workbench=new ProtocolSourceWorkbench(f.ctx.store),request={method:'url' as const,url:'https://unavailable.example.test/manual.pdf'},download=vi.fn(async()=>{throw new Error('Publisher download unavailable')});
 const saved=await f.service().native('RUN-PROTO',{...f.taskOwner,actionId:action.actionId,expectedActionRevision:action.revision??0},'acquire',request,()=>workbench.acquire(f.actor,'RUN-PROTO',request,download));expect(saved.status).toBe('failed');
 const restored=await f.service().get(f.taskOwner.conversationId);expect(restored.state.tasks[0]!.actions[0]!.workingValues.nativeOperation).toMatchObject({phase:'failed',error:'Publisher download unavailable'});const before=await f.ctx.store.list({});expect((await f.service().get(f.taskOwner.conversationId)).state).toEqual(restored.state);expect(await f.ctx.store.list({})).toEqual(before);expect(download).toHaveBeenCalledTimes(1);expect(await f.ctx.store.list({kind:'protocol'})).toEqual([]);
});

it('advances Add a source only after the native workbench confirms a readable document', async () => {
 const {readJourneyView} = await import('../journeys/JourneyViewService.js')
 const {ProtocolSourceWorkbench} = await import('../ingestion/ProtocolSourceWorkbench.js')
 const f = await setup()
 const result = await f.native.accept({draftId:f.compiled.draftId,revision:f.compiled.revision,reviewHash:f.compiled.reviewHash})
 const view = result.agentTaskView as Awaited<ReturnType<ProtocolTaskService['get']>>
 const action = view.state.tasks[0]!.actions[0]!
 const steps = async () => (await readJourneyView(f.ctx,f.root,f.actor,'controller',f.taskOwner)).lanes[0]!.steps
 expect(await steps()).toMatchObject([{board:'add-source',status:'current'},{board:'protocol-workbench',status:'expected'}])
 const scope = {...f.taskOwner, actionId:action.actionId,expectedActionRevision:action.revision??0}
 await create(f.ctx,'vendor-pdf',{kind:'vendor-pdf',recordId:'VPDF-SAVED',title:'Saved reference',state:'ingested',
   source:{engine:'exa',url:'https://example.org/file.pdf',ingestedAt:'2026-11-18T12:00:00Z'},extractedText:[{pageNumber:1,text:'Reference'}]})
 const input = {method:'existing' as const,existingId:'VPDF-SAVED'}
 await f.service().native('RUN-PROTO',scope,'acquire',input,()=>new ProtocolSourceWorkbench(f.ctx.store).acquire(f.actor,'RUN-PROTO',input,vi.fn()))
 expect(await steps()).toMatchObject([{board:'add-source',status:'completed',sources:[{recordId:'VPDF-SAVED'}]},{board:'protocol-workbench',status:'current'}])
})
