import {afterEach,expect,it,vi} from 'vitest';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {SequenceLibraryTaskService} from './SequenceLibraryTaskService.js';
import {InteractionController} from './InteractionController.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {object} from '../revisions/RecordRevisionService.js';
import type {ToolRegistry} from '../ai/ToolRegistry.js';
const fixtures:Awaited<ReturnType<typeof recordHarness>>[]=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()))});
async function setup(){const f=await recordHarness();fixtures.push(f);const make=()=>new SequenceLibraryTaskService(f.ctx,taskRoot(f.ctx),'USR-CONTRACT');const input={binding:{endpoint:'sequences',scope:'library',threadId:'library-contract'},requestId:'library-entry',projectIds:[]};const view=await make().start(input);return {...f,make,view,input,id:view.state.conversationId};}
const current=(view:any)=>{const task=view.state.tasks.find((t:any)=>t.taskId===view.state.activeTaskId);return {task,action:task.actions.find((a:any)=>a.actionId===task.currentActionId)}};
const scope=(view:any)=>{const {task,action}=current(view);return {taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision}};
const tuple=(draft:any)=>({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
it('imports and saves/revises a standalone collection, restores its board and completes without running an engine',async()=>{
 const f=await setup();let view=f.view;const before=await f.ctx.store.list();await new InteractionController(f.ctx,taskRoot(f.ctx),'USR-CONTRACT').get(f.id);expect(await f.ctx.store.list()).toEqual(before);
 view=await f.make().update(f.id,{...scope(view),workingValues:{fields:{importText:'>A\nACGT\n>B\nACGA',label:'References'}}});
 const draft=await f.make().compileReview(f.id,{...scope(view),intent:{operation:'import_sequences',sequences:[{label:'A',residues:'ACGT',alphabet:'iupac_dna',topology:'linear'},{label:'B',residues:'ACGA',alphabet:'iupac_dna',topology:'linear'}]}});
 expect(draft.compiled.canAccept,JSON.stringify(draft.compiled.diagnostics)).toBe(true);expect(await f.ctx.store.list({kind:'sequence'})).toHaveLength(0);
 view=await f.make().save(f.id,{...scope(draft.view),review:tuple(draft.compiled)});
 const selection=object(current(view).action.workingValues.fields).selection as string[];expect(selection).toHaveLength(2);
 const collection=await f.make().compileReview(f.id,{...scope(view),intent:{operation:'save_collection',label:'References',members:selection.map(id=>({kind:'record',id,type:'sequence'}))}});
 expect(collection.compiled.canAccept,JSON.stringify(collection.compiled.diagnostics)).toBe(true);
 view=await f.make().save(f.id,{...scope(collection.view),review:tuple(collection.compiled)});
 const saved=object(current(view).action.workingValues.collection),revision=object(saved.revisionRef).id;
 expect((await f.make().restoreRead(f.id)).state.activeTaskId).toBe(view.state.activeTaskId);
 const finish=await f.make().compileReview(f.id,{...scope(view),intent:{operation:'finish-sequence-library',collectionRef:saved.revisionRef}});
 expect(finish.compiled.canAccept,JSON.stringify(finish.compiled.diagnostics)).toBe(true);
 view=await f.make().save(f.id,{...scope(finish.view),review:tuple(finish.compiled)});
 expect((await f.make().save(f.id,{...scope(finish.view),review:tuple(finish.compiled)})).state.activeTaskId).toBeNull();
 expect(view.state.activeTaskId).toBeNull();expect(view.state.tasks[0]!.actions[0]!.boundResult?.references.collectionRevision?.recordId).toBe(revision);
 expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
 const controller=new InteractionController(f.ctx,taskRoot(f.ctx),'USR-CONTRACT'),source=view.state.tasks[0]!.actions[0]!,taskId=view.state.tasks[0]!.taskId;
 const {ChatTaskService}=await import('./ChatTaskService.js'),chat=new ChatTaskService(f.ctx,taskRoot(f.ctx)),{DnaAlignmentTaskService}=await import('./DnaAlignmentTaskService.js');
 const writes=(['create','update','delete'] as const).map(method=>vi.spyOn(f.ctx.store,method));
 // A completed producer stays consumed; ordinary continuation chat opens its
 // declared consumer in the same task without republishing the collection.
 const result=await chat.run('USR-CONTRACT','Align the collection I just saved','sequences',{labwares:[],availableVerbs:[],eventSummary:'Saved collection',agentTaskTurn:{conversationId:f.id,taskId,actionId:source.actionId,expectedRevision:view.state.revision,purpose:'continue'},journeyThread:{...f.input.binding,messageId:'align-saved',originRoute:view.projection.route}},async(_emit,_instruction,context)=>{
  expect(context?.nativeInteraction).toMatchObject({readOnly:true,lifecycle:{completion:{status:'available'}}});
  return {success:true,componentTransition:{transitionId:'align-collection'}};
 },()=>{});
 expect(result.success).toBe(true);view=await controller.get(f.id);
 expect(view.state.tasks).toHaveLength(1);expect(view.state.tasks[0]!.taskId).toBe(taskId);expect(view.state.tasks[0]!.actions[0]!.status).toBe('consumed');
 const consumer=view.state.tasks[0]!.actions[1]!;expect(consumer.adapterId).toBe('dna-alignment');expect(object(consumer.input.collectionRef).id).toBe(revision);expect(view.projection.route).toContain('/ingestion/dna?');
 const inspected=await controller.componentContext(f.id,{taskId,actionId:source.actionId,consumerActionId:consumer.actionId});expect(inspected.resumeAvailable).toBe(false);expect((await controller.get(f.id)).state.tasks[0]!.currentActionId).toBe(consumer.actionId);
 const independent=await new DnaAlignmentTaskService(f.ctx,taskRoot(f.ctx),'USR-CONTRACT').start({binding:{...f.input.binding,threadId:'independent-alignment'},requestId:'independent-alignment',projectIds:[],collectionRef:consumer.input.collectionRef});
 expect(independent.state.tasks[0]!.actions[0]!.input.collectionRef).toEqual(consumer.input.collectionRef);
 for(const write of writes)expect(write).not.toHaveBeenCalled();
},30000);
it('refuses invented bases, rejects proposals without writes, and guards source and working-field freshness',async()=>{
 const f=await setup();let view=await f.make().update(f.id,{...scope(f.view),workingValues:{fields:{importText:'>Supplied\nACGT'}}});
 await expect(f.make().compileReview(f.id,{...scope(view),intent:{operation:'import_sequences',sequences:[{label:'Invented',residues:'GGGG',alphabet:'iupac_dna',topology:'linear'}]}})).rejects.toThrow(/supplied/i);
 const sequence=await new SequenceService(f.ctx,'USR-CONTRACT').apply({operation:'save_sequence',requestId:'source',sequence:{label:'Existing',residues:'ACGT',alphabet:'iupac_dna',topology:'linear'}});
 view=await f.make().update(f.id,{...scope(view),workingValues:{fields:{selection:[sequence.recordId]}}});
 const controller=new InteractionController(f.ctx,taskRoot(f.ctx),'USR-CONTRACT'),snapshot=await controller.chatContext(f.id),tools=(await controller.chatReadTools(f.id,snapshot!))!;
 const before=await f.ctx.store.list();await tools.execute('inspect_sequence_library',{section:'record',recordId:sequence.recordId});await tools.execute('inspect_sequence_library',{section:'working'});expect(await f.ctx.store.list()).toEqual(before);
 await expect(tools.execute('inspect_sequence_library',{section:'record',recordId:'SEQ-OTHER'})).rejects.toThrow(/selected/i);
 const proposal=await f.make().compileReview(f.id,{...scope(view),intent:{operation:'save_collection',label:'No save',members:[{kind:'record',type:'sequence',id:sequence.recordId}]}});
 await f.make().reject(f.id,{...scope(proposal.view),workingValues:{}});expect(await f.ctx.store.list({kind:'sequence-collection'})).toHaveLength(0);
 const original=(await f.ctx.store.get(String(sequence.recordId)))!;
 expect((await f.ctx.store.update({envelope:{...original,payload:{...original.payload,label:'Changed source label'}}})).success).toBe(true);
 await expect(tools.verifyCurrent()).rejects.toThrow(/changed/i);
});
it('reconciles a lost continuation after native save with no duplicate scientific writes',async()=>{
 const f=await setup(),saved=await new SequenceService(f.ctx,'USR-CONTRACT').apply({operation:'save_sequence',requestId:'prior',sequence:{label:'A',residues:'ACGT',alphabet:'iupac_dna',topology:'linear'}});
 const draft=await f.make().compileReview(f.id,{...scope(f.view),intent:{operation:'save_collection',label:'Recover',members:[{kind:'record',type:'sequence',id:saved.recordId}]}});
 const accept=FormDraftService.prototype.accept;let lost=false;vi.spyOn(FormDraftService.prototype,'accept').mockImplementation(async function(...args){const result=await accept.apply(this,args);if(!lost){lost=true;throw new Error('Lost acknowledgment')}return result});
 await expect(f.make().save(f.id,{...scope(draft.view),review:tuple(draft.compiled)})).rejects.toThrow(/lost acknowledgment/i);
 await f.make().restoreRead(f.id);expect(await f.ctx.store.list({kind:'sequence-collection'})).toHaveLength(1);
});
it('retrieves exact accession versions and retains provider provenance before import',async()=>{
 const f=await setup(),registry={get:(name:string)=>name==='ncbi_sequence_fetch'?{handler:async()=>({content:[{type:'text',text:JSON.stringify({sequence:'>AB123456.2 Example\nACGT',url:'https://example.test/AB123456.2'})}]})}:undefined} as unknown as ToolRegistry;
 const view=await f.make().fetch(f.id,{...scope(f.view),accession:'AB123456'},registry),rows=current(view).action.workingValues.fetched;
 expect(rows[0].source).toMatchObject({accession:'AB123456.2',url:'https://example.test/AB123456.2'});
 expect(await f.ctx.store.list({kind:'sequence'})).toHaveLength(0);
 const draft=await f.make().compileReview(f.id,{...scope(view),intent:{operation:'import_sequences',sequences:rows}});expect(draft.compiled.canAccept).toBe(true);
 await f.make().save(f.id,{...scope(draft.view),review:tuple(draft.compiled)});expect(object((await f.ctx.store.list({kind:'sequence'}))[0]!.payload).source).toMatchObject({accession:'AB123456.2'});
});

it('accepts a generic native AI proposal through the shared task transport with no domain intent branch',async()=>{
 const f=await setup(),saved=await new SequenceService(f.ctx,'USR-CONTRACT').apply({operation:'save_sequence',requestId:'ai-source',sequence:{label:'AI source',residues:'ACGT',alphabet:'iupac_dna',topology:'linear'}});
 const view=await f.make().update(f.id,{...scope(f.view),workingValues:{fields:{selection:[saved.recordId]}}}),{task,action}=current(view);
 const {ChatTaskService}=await import('./ChatTaskService.js'),chat=new ChatTaskService(f.ctx,taskRoot(f.ctx));
 const result=await chat.run('USR-CONTRACT','Save this collection','sequences',{labwares:[],availableVerbs:[],eventSummary:'Library selection',agentTaskTurn:{conversationId:f.id,taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'continue'},journeyThread:{...view.state.binding,messageId:'library-ai-proposal',originRoute:'/sequences/library'}},async(_emit,_instruction,context)=>{
  expect(context?.agentDiscussionTool?.intent).toBe('native_proposal');expect(context?.nativeInteraction?.contextVersion).toBe(1);
  return {success:true,nativeProposal:{operation:'save_collection',label:'AI reviewed collection',members:[{kind:'record',type:'sequence',id:saved.recordId}]}};
 },()=>{});
 expect(result.success).toBe(true);const review=(await f.make().review(f.id))!;expect(review.canAccept).toBe(true);expect(await f.ctx.store.list({kind:'sequence-collection'})).toHaveLength(0);
 const state=await f.make().restoreRead(f.id);await f.make().save(f.id,{...scope(state),review:tuple(review)});expect(await f.ctx.store.list({kind:'sequence-collection'})).toHaveLength(1);
});

it('retains searched candidates, explicit exclusion reasons and exact retrieved versions on the collection',async()=>{
 const f=await setup(),registry={get:(name:string)=>({handler:async()=>({content:[{type:'text',text:JSON.stringify(name==='ncbi_nucleotide_search'?{total:20,results:[{accessionVersion:'AB123456.2',title:'Selected'},{accessionVersion:'AB987654.1',title:'Excluded'}],queryTranslation:'native provider query'}:{sequence:'>AB123456.2 Selected\nACGT',url:'https://example.test/AB123456.2'})}]})})} as unknown as ToolRegistry;
 let view=await f.make().searches().search(f.id,{...scope(f.view),query:'reference sequences',filters:{}},registry);
 const searches=current(view).action.workingValues.searches as Array<{id:string}>;
 expect((await f.make().searches().searchEvidence(f.id))[0]).toMatchObject({truncated:true,reportedTotal:20,returnedCount:2});
 view=await f.make().update(f.id,{...scope(view),workingValues:{fields:{searchDecisions:{[searches[0]!.id]:{'AB123456.2':{status:'selected'},'AB987654.1':{status:'rejected',reason:'Outside target scope'}}}}}});
 view=await f.make().fetch(f.id,{...scope(view),accession:'AB123456.2'},registry);
 const imported=await f.make().compileReview(f.id,{...scope(view),intent:{operation:'import_sequences',sequences:current(view).action.workingValues.fetched}});
 view=await f.make().save(f.id,{...scope(imported.view),review:tuple(imported.compiled)});
 const members=(current(view).action.workingValues.fields.selection as string[]).map(id=>({kind:'record',type:'sequence',id}));
 const draft=await f.make().compileReview(f.id,{...scope(view),intent:{operation:'save_collection',label:'Searched scope',members}});expect(draft.compiled.canAccept).toBe(true);
 view=await f.make().save(f.id,{...scope(draft.view),review:tuple(draft.compiled)});
 const collection=object(current(view).action.workingValues.collection),record=(await f.ctx.store.get(String(collection.recordId)))!;
 expect(record.payload).toMatchObject({searchRefs:searches,searchDecisions:{[searches[0]!.id]:{'AB987654.1':{status:'rejected',reason:'Outside target scope'}}}});
});

it('enters from the accepted generic workspace review in its original project task',async()=>{
 const f=await recordHarness();fixtures.push(f);const actor='USR-CONTRACT';
 const project=await create(f.ctx,'study',{kind:'study',recordId:'STU-LIBRARY-ENTRY',title:'Library entry',shortSlug:'library-entry'});await f.ctx.authorizationService.ensureOwnerPolicy(project,actor);
 const {ChatTaskService}=await import('./ChatTaskService.js'),root=taskRoot(f.ctx),chat=new ChatTaskService(f.ctx,root),binding={endpoint:'sequences' as const,scope:project.recordId,threadId:'library-workspace-entry'};
 const intent={operation:'compose-workstate',tabs:[{surface:'sequence-library',target:{recordId:project.recordId}}],activeTab:{index:0}};
 await chat.run(actor,'Curate a sequence collection','sequences',{studyId:project.recordId,labwares:[],availableVerbs:[],eventSummary:'Project library',journeyThread:{...binding,messageId:'library-start',originRoute:'/project/'+project.recordId}},async()=>({success:true,workstateProposal:intent}),()=>{});
 const initial=(await chat.attach(actor,binding))!,taskOwner={conversationId:initial.state.conversationId,taskId:initial.state.activeTaskId!},native=new FormDraftService(f.ctx,actor),draft=await native.compile({adapter:'workstate',intent,taskOwner});
 expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);await native.accept(tuple(draft));
 const service=new SequenceLibraryTaskService(f.ctx,root,actor),view=await service.start({taskOwner,review:tuple(draft)});
 expect(view.state.activeTaskId).toBe(taskOwner.taskId);expect(current(view).action.input.projectIds).toEqual([project.recordId]);expect(view.projection.route).toContain('/sequences/library?');
 await expect(service.update(taskOwner.conversationId,{...scope(view),workingValues:{fields:{alphabet:'invented'}}})).rejects.toThrow(/alphabet/);
 await expect(service.advance(taskOwner.conversationId,{taskId:'TASK-OTHER'})).rejects.toThrow(/changed/);
 expect(await f.ctx.store.list({kind:'sequence'})).toHaveLength(0);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
});
