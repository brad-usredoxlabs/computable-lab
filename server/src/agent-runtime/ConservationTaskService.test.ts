import {afterEach,expect,it,vi} from 'vitest';
import {regionFixture,closeRegionFixtures} from '../sequences/conservationNativeFixture.js';
import {ConservationTaskService} from './ConservationTaskService.js';
import {ChatTaskService} from './ChatTaskService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {ToolRegistry} from '../ai/ToolRegistry.js';
import {create} from '../contracts/recordHarness.js';
const actor='USR-CONTRACT',tuple=(c:any)=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
afterEach(async()=>{vi.restoreAllMocks();await closeRegionFixtures()});
async function setup(destinationProjectId?:string){
 const f=await regionFixture(),projectId=destinationProjectId??f.project.recordId;
 if(destinationProjectId){const project=await create(f.ctx,'study',{kind:'study',recordId:projectId,title:projectId,shortSlug:'shared-region-work'});await f.ctx.authorizationService.ensureOwnerPolicy(project,actor);}
 const chat=new ChatTaskService(f.ctx,taskRoot(f.ctx)),binding={endpoint:'sequences',scope:projectId,threadId:'regions-original'};
 const intent={operation:'compose-workstate',tabs:[{surface:'sequence-regions',target:{recordId:f.run.recordId}}],activeTab:{index:0}};
 await chat.run(actor,'Find target-conserved regions separated from my outgroup.','sequences',{studyId:projectId,labwares:[],availableVerbs:[],eventSummary:'Pinned synthetic alignment',journeyThread:{...binding,messageId:'regions-entry',originRoute:'/ingestion/dna/'+projectId+'?alignment='+f.run.recordId}},async()=>({success:true,workstateProposal:{operation:'compose-workstate',tabs:[{surface:'sequence-regions',target:{recordId:f.run.recordId}}],activeTab:{index:0}},notes:['Review the native region workspace.']}),()=>{});
 const attached=(await chat.attach(actor,binding))!,owner={conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!},native=new FormDraftService(f.ctx,actor);
 const entry=await native.compile({adapter:'workstate',taskOwner:owner,intent});expect(entry.canAccept,JSON.stringify(entry.diagnostics)).toBe(true);await native.accept(tuple(entry));
 const service=new ConservationTaskService(f.ctx,taskRoot(f.ctx),actor);
 const current=async()=>{const view=await service.runtime.get(owner.conversationId),task=view.tasks.find(t=>t.taskId===view.activeTaskId)??view.tasks[0]!,action=task.actions.find(a=>a.actionId===task.currentActionId)??task.actions.at(-1)!;return {view,task,action,scope:{taskId:task.taskId,actionId:action.actionId,expectedRevision:view.revision}}};
 const update=async(fields:Record<string,any>)=>{const c=await current();return service.update(owner.conversationId,{...c.scope,expectedActionRevision:c.action.revision,workingValues:{fields:{...object(c.action.workingValues.fields),...fields}}})};
 const membership=Object.fromEntries(f.rows.map((r,i)=>[r.sequenceId,{role:i===2?'outgroup':'target'}]));
 await update({question:'Find target-conserved regions separated from my supplied outgroup.',metric:'target_outgroup_separation_v1',denominator:'non_gap_columns',weighting:'sequence_count',gap:'exclude_column',ambiguity:'exclude_column',coverage:0,coverageDenominator:'all_columns',membership,regions:[{start:2,end:3}],notes:'Keep this manual rationale'});
 const save=async()=>{const c=await current();return service.save(owner.conversationId,{...c.scope,input:{operation:'save-regions'}})};
 return {...f,chat,owner,service,native,current,update,save};
}
it('defaults a new decision to the active project while retaining shared upstream source revisions',async()=>{
 const f=await setup('STU-DESTINATION'),before=contentHash(await f.ctx.store.list({kind:'sequence'})),current=await f.current();
 expect(current.action.input).toMatchObject({projectIds:['STU-DESTINATION'],studyId:'STU-DESTINATION'});
 const done=await f.save(),selection=object(done.state.tasks[0]!.actions[0]!.continuation?.nativeSelection);
 const saved=object((await f.ctx.store.get(String(selection.regionSetId)))!.payload);
 expect(saved).toMatchObject({projectIds:['STU-DESTINATION'],originProjectIds:['STU-DESTINATION']});
 expect(contentHash(await f.ctx.store.list({kind:'sequence'}))).toBe(before);
 expect(done.state.activeTaskId).toBeNull();
},30000);
it('owns one durable decision, previews without scientific writes and restores fields and policies after dialogue',async()=>{
 const f=await setup(),c=await f.current(),before=contentHash(await f.ctx.store.list({}));
 const preview=await f.service.preview(f.owner.conversationId,c.scope);expect(preview.results[0]!.intervals[0]!.metricValue).toBe(1);expect(contentHash(await f.ctx.store.list({}))).toBe(before);
 await f.service.get(f.owner.conversationId);expect((await f.current()).action.workingValues.fields).toEqual(c.action.workingValues.fields);
 expect(await f.ctx.store.list({kind:'conservation-region-set'})).toHaveLength(0);
 await expect(f.service.update(f.owner.conversationId,{...c.scope,expectedActionRevision:(c.action.revision??0)-1,workingValues:{fields:{question:'stale'}}})).rejects.toThrow(/device|changed/);
 await expect(f.service.update(f.owner.conversationId,{...c.scope,workingValues:{fields:{searches:[{id:'fake'}]}}})).rejects.toThrow(/server-owned/);
 await expect(new ConservationTaskService(f.ctx,taskRoot(f.ctx),'USR-OTHER').get(f.owner.conversationId)).rejects.toThrow();
},30000);
it('completes only from the scoped accepted native review and reconciles a lost save response without new scientific records',async()=>{
 const f=await setup(),c=await f.current(),source=object(c.action.input.artifactRef);
 const draft=await f.service.compileReview(f.owner.conversationId,{...c.scope,intent:{...f.intent,alignmentRef:source}});
 expect(draft.compiled.canAccept,JSON.stringify(draft.compiled.diagnostics)).toBe(true);await f.native.accept(tuple(draft.compiled));
 const done=await f.service.restoreRead(f.owner.conversationId);expect(done.state.activeTaskId).toBeNull();expect(done.state.tasks[0]!.actions[0]!.boundResult?.type).toBe('ConservationRegionsReference');
 const before=contentHash(await f.ctx.store.list({}));await f.service.get(f.owner.conversationId);expect(contentHash(await f.ctx.store.list({}))).toBe(before);
 const selection=object(done.state.tasks[0]!.actions[0]!.continuation?.nativeSelection);expect(selection.url).toContain('agentInspect=');
 await f.service.revise(f.owner.conversationId,{taskId:f.owner.taskId,actionId:c.action.actionId,expectedRevision:done.state.revision});
 await f.update({regions:[{start:2,end:4}],notes:'A later manual decision'});const revised=await f.save();expect(revised.state.activeTaskId).toBeNull();expect(revised.state.tasks[0]!.actions.filter(a=>a.adapterId==='sequence-regions')).toHaveLength(2);expect(await f.ctx.store.list({kind:'conservation-region-set'})).toHaveLength(2);
},30000);
it('does not accept an unfinished Save on restore/advance',async()=>{
 const f=await setup(),c=await f.current(),draft=await f.service.compileReview(f.owner.conversationId,{...c.scope,intent:{...f.intent,alignmentRef:c.action.input.artifactRef}}),next=await f.current();
 await f.service.runtime.command(f.owner.conversationId,{commandId:'interrupted-save',expectedRevision:next.view.revision,command:{type:'begin-save',taskId:next.task.taskId,actionId:next.action.actionId}});
 await f.service.get(f.owner.conversationId);await f.service.advance(f.owner.conversationId,{taskId:f.owner.taskId});expect((await f.native.get(draft.compiled.draftId)).status).toBe('review');expect(await f.ctx.store.list({kind:'conservation-region-set'})).toHaveLength(0);
 await f.service.save(f.owner.conversationId,{...(await f.current()).scope,review:tuple(draft.compiled)});expect((await f.current()).task.status).toBe('completed');
},30000);
it('retains server-observed search evidence and reconciles lost native search acceptance without fetching or saving twice',async()=>{
 const f=await setup(),registry=new ToolRegistry(),handler=vi.fn(async()=>({content:[{type:'text' as const,text:JSON.stringify({results:[{accession:'TEST0',accessionVersion:'TEST0.1',taxId:123,title:'Pinned source'},{accession:'REJECT.2',title:'Not selected'}],total:50,queryTranslation:['bounded query']})}]}));
 registry.register({name:'ncbi_nucleotide_search',description:'Fixture provider, not a live public search',inputSchema:{type:'object'},handler} as any);
 const original=FormDraftService.prototype.accept;
 vi.spyOn(FormDraftService.prototype,'accept').mockImplementationOnce(async function(this:FormDraftService,...args:Parameters<FormDraftService['accept']>){await original.apply(this,args);throw new Error('lost search acceptance acknowledgement')});
 const c=await f.current(),request={...c.scope,query:'target marker',filters:{organism:'explicit organism'}};
 await expect(f.service.search(f.owner.conversationId,request,registry)).rejects.toThrow(/lost search/);
 await f.service.get(f.owner.conversationId);const restored=await f.current();expect(restored.action.workingValues.searches).toHaveLength(1);expect(handler).toHaveBeenCalledTimes(1);
 await f.service.search(f.owner.conversationId,request,registry);expect(handler).toHaveBeenCalledTimes(1);
 const searches=await f.service.searchEvidence(f.owner.conversationId);expect(searches[0]!.candidates).toContainEqual({accession:'TEST0.1',label:'Pinned source',taxonId:'NCBITaxon:123'});expect(searches[0]).toMatchObject({query:'target marker',reportedTotal:50,returnedCount:2,truncated:true});
 await f.update({searchDecisions:{[object((restored.action.workingValues.searches as any[])[0]).id as string]:{'TEST0.1':{status:'selected'},'REJECT.2':{status:'rejected',reason:'Not part of this comparison'}}}});
 await f.save();expect(await f.ctx.store.list({kind:'sequence-search-snapshot'})).toHaveLength(1);
},30000);
