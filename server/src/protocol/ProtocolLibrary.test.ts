import {afterEach,expect,it,vi} from 'vitest';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {RecordRevisionService,revisionRef,object,contentHash} from '../revisions/RecordRevisionService.js';
import {libraryBindingContext} from './ProtocolInstantiation.js';
import {readRunProtocolInspection} from './ProtocolInspection.js';
import {ChatTaskService} from '../agent-runtime/ChatTaskService.js';
import {AgentTaskRuntime} from '../agent-runtime/AgentTaskRuntime.js';
import {taskRoot} from '../agent-runtime/WorkspaceTaskEntry.js';
import {listPublishedMethods,readPublishedMethod} from './ProtocolLibrary.js';
const actor='USR-CONTRACT',runId='RUN-ORIGIN';
const roots:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(roots.splice(0).map(h=>h.close()))});
const tuple=(d:{draftId:string;revision:number;reviewHash:string})=>({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash});
const plate=(id:string)=>({labwareId:id,labwareType:'plate_96',name:id,addressing:{type:'grid',rows:8,columns:12,rowLabels:['A','B','C','D','E','F','G','H'],columnLabels:Array.from({length:12},(_,i)=>String(i+1))},geometry:{maxVolume_uL:300,minVolume_uL:10,wellShape:'round'}});
async function setup(opts:{vendorProvenance?:boolean;declaredPinnedMaterialRole?:boolean;declaredUnboundInstrumentRole?:boolean}={}){
 const h=await recordHarness();roots.push(h);const native=new FormDraftService(h.ctx,actor),revisions=new RecordRevisionService(h.ctx.store);
 const save=async(schema:string,payload:Record<string,unknown>)=>{const r=await create(h.ctx,schema,payload);await h.ctx.authorizationService.ensureOwnerPolicy(r,actor);return r};
 await save('material',{kind:'material',id:'MAT-BUFFER',name:'Reviewed buffer',domain:'reagent'});
 let provPin:ReturnType<typeof revisionRef>|undefined;
 if(opts.vendorProvenance){const vp=await save('vendor-pdf',{kind:'vendor-pdf',recordId:'VPDF-PROV0001',title:'Vendor document',state:'extracted',source:{engine:'upload',ingestedAt:'2026-01-01T00:00:00.000Z',url:'file:///vendor/CellROX.pdf'},vendorProtocolCandidateRef:{kind:'record',type:'vendor-protocol-candidate',id:'graph-lemur-dangling-000000'}});provPin=revisionRef((await revisions.capture(vp,actor,'derivation')).recordId);}
 const stepGraph=await save('event-graph',{kind:'event-graph',id:'EVG-STEP',events:[{eventId:'effect',event_type:'add_material',details:{labwareId:'origin-plate',wells:['A1'],volume:{value:10,unit:'uL'},material_ref:{kind:'record',type:'material',id:'MAT-BUFFER'}}}],labwares:[]});
 const graphPin=revisionRef((await revisions.capture(stepGraph,actor,'derivation')).recordId);
 await save('protocol',{kind:'protocol',recordId:'PRT-SOURCE',title:'Source recipe',createdBy:actor,roles:{labwareRoles:[{roleId:'sample-plate',description:'Sample plate'}],...(opts.declaredPinnedMaterialRole?{materialRoles:[{roleId:'mat-buffer',description:'Reviewed buffer'}]}:{}),...(opts.declaredUnboundInstrumentRole?{instrumentRoles:[{roleId:'plate-reader',description:'Plate reader'}]}:{})},parameters:[{name:'dose',type:'number',default:10,unit:'uL',required:true,constraints:{minimum:1,maximum:100}}],steps:[{stepId:'step-1',ordinal:1,kind:'other',label:'Add buffer',intent:{semanticVerb:{canonical:'prepare'}},subGraphRef:{kind:'record',type:'event-graph',id:stepGraph.recordId,revisionRef:graphPin}}],...(opts.vendorProvenance?{source:{type:'vendor',ref:{kind:'record',type:'vendor-pdf',id:'VPDF-PROV0001',revisionRef:provPin}}}:{})});
 await save('run',{kind:'run',recordId:runId,title:'Original scientist run',status:'planned',createdBy:actor});
 const local=await native.compile({adapter:'local-method',intent:{operation:'save-local-method',runId,sourceId:'PRT-SOURCE',edits:[],review:{rationale:'Reviewed lab recipe',substitutions:[]}}});expect(local.canAccept,JSON.stringify(local.diagnostics)).toBe(true);const saved=await native.accept(tuple(local));
 const attach=await native.compile({adapter:'workstate',intent:{operation:'compose-workstate',tabs:[{surface:'run-plan',target:{recordId:runId},protocol:{savedReviewId:local.draftId,attach:true}}]}});expect(attach.canAccept).toBe(true);await native.accept(tuple(attach));
 const intent={operation:'publish-method',runId,sourceId:saved.localProtocolId,sourceRevisionRef:saved.localProtocolRevisionRef,title:'Reusable buffer addition',rationale:'Publish reviewed source and realized graph',roleAssignments:[{category:'labware',sourceId:'origin-plate',roleId:'sample-plate'}],parameterBindings:[{stepId:'step-1',eventId:'effect',path:'/details/volume/value',parameter:'dose'}]};
 return {...h,native,intent,save,graphPin};
}
it('treats vendor ingestion sidecar refs as provenance, not reusable recipe dependencies (run-17 regression)',async()=>{
 const f=await setup({vendorProvenance:true});
 const d=await f.native.compile({adapter:'protocol-publication',intent:f.intent});expect(d.canAccept,JSON.stringify(d.diagnostics)).toBe(true);
 const result=await f.native.accept(tuple(d));
 const published=await readPublishedMethod(f.ctx,actor,String(result.localProtocolId),result.localProtocolRevisionRef as any);
 expect(JSON.stringify(published.publication.dependencies)).not.toContain('graph-lemur-dangling-000000');
 expect(JSON.stringify(published.publication.dependencies)).toContain('VPDF-PROV0001');
},30000);
it('instantiates a published method with a declared but unbound value=id role (run-22 regression)',async()=>{
 const f=await setup({declaredUnboundInstrumentRole:true});
 const d=await f.native.compile({adapter:'protocol-publication',intent:f.intent});expect(d.canAccept,JSON.stringify(d.diagnostics)).toBe(true);
 const pub=await f.native.accept(tuple(d));
 const methods=await listPublishedMethods(f.ctx,actor);expect(methods).toHaveLength(1);
 const intent={operation:'instantiate-method',runId,methodId:String(methods[0].methodId),methodRevisionRef:pub.localProtocolRevisionRef,autoAttachAndInitPlan:true,bindings:{labware:[{roleId:'sample-plate',labwareId:'origin-plate',labwareType:'plate_96',name:'origin-plate'}],materials:[]},parameters:{dose:10}};
 const inst=await f.native.compile({adapter:'protocol-instantiation',intent});expect(inst.canAccept,JSON.stringify(inst.diagnostics)).toBe(true);
 expect(await f.native.accept(tuple(inst))).toBeTruthy();
},30000);
it('reads the protocol view of an instantiated method whose declared material role stays pinned (inspection demands only placeholder roles)',async()=>{
 const f=await setup({declaredPinnedMaterialRole:true});
 const d=await f.native.compile({adapter:'protocol-publication',intent:f.intent});expect(d.canAccept,JSON.stringify(d.diagnostics)).toBe(true);
 const pub=await f.native.accept(tuple(d));
 const methods=await listPublishedMethods(f.ctx,actor);expect(methods).toHaveLength(1);
 const intent={operation:'instantiate-method',runId,methodId:String(methods[0].methodId),methodRevisionRef:pub.localProtocolRevisionRef,autoAttachAndInitPlan:true,bindings:{labware:[{roleId:'sample-plate',labwareId:'origin-plate',labwareType:'plate_96',name:'origin-plate'}],materials:[]},parameters:{dose:10}};
 const inst=await f.native.compile({adapter:'protocol-instantiation',intent});expect(inst.canAccept,JSON.stringify(inst.diagnostics)).toBe(true);
 expect(await f.native.accept(tuple(inst))).toBeTruthy();
 // The run is attached to the published method with a committed instance. The
 // protocol view (the run rail's source) must resolve under the SAME binding
 // contract instantiation used: the declared material role stays pinned in the
 // published graphs, so no run binding is demanded for it (run-20 semantics).
 // Demanding every declared role here 409'd protocol-view with UNBOUND_ROLE on
 // a method instantiation had already accepted (independent review round 1).
 const view=await readRunProtocolInspection(f.ctx,actor,runId,String(methods[0].methodId));
 expect(view.steps[0]?.status,view.steps[0]?.diagnostics.join(' ')).toBe('reviewed');
 expect(view.steps[0]?.graph?.events, 'the pinned realization resolves into the view').toHaveLength(1);
},30000);
it('instantiates a published method whose declared material role stays pinned in its graphs (run-20 regression)',async()=>{
 const f=await setup({declaredPinnedMaterialRole:true});
 const d=await f.native.compile({adapter:'protocol-publication',intent:f.intent});expect(d.canAccept,JSON.stringify(d.diagnostics)).toBe(true);
 const pub=await f.native.accept(tuple(d));
 const methods=await listPublishedMethods(f.ctx,actor);expect(methods).toHaveLength(1);
 const intent={operation:'instantiate-method',runId,methodId:String(methods[0].methodId),methodRevisionRef:pub.localProtocolRevisionRef,autoAttachAndInitPlan:true,bindings:{labware:[{roleId:'sample-plate',labwareId:'origin-plate',labwareType:'plate_96',name:'origin-plate'}],materials:[]},parameters:{dose:10}};
 const inst=await f.native.compile({adapter:'protocol-instantiation',intent},'run-20-stability');expect(inst.canAccept,JSON.stringify(inst.diagnostics)).toBe(true);
 // Same draft recompiled (idempotency scope): the capture revision is re-minted
 // per compile and the git envelope moves, but neither is a review input.
 const again=await f.native.compile({adapter:'protocol-instantiation',intent},'run-20-stability');expect(again.reviewHash, 'review identity must survive a recompile (infrastructure timestamps are not review inputs)').toBe(inst.reviewHash);
 expect(await f.native.accept(tuple(inst))).toBeTruthy();
},30000);
it('stages and publishes the complete pinned closure without copying run instances or changing the source',async()=>{
 const f=await setup(),before=(await f.ctx.store.list({})).filter(r=>['protocol','local-protocol','event-graph','run'].includes(String(object(r.payload).kind))).map(r=>[r.recordId,contentHash(r.payload)]);
 const d=await f.native.compile({adapter:'protocol-publication',intent:f.intent});expect(d.canAccept,JSON.stringify(d.diagnostics)).toBe(true);expect(await listPublishedMethods(f.ctx,actor)).toEqual([]);
 expect(await f.ctx.store.get(String(d.result.localProtocolId))).toBeNull();
 const result=await f.native.accept(tuple(d));expect(await f.native.accept(tuple(d))).toEqual(result);
 const published=await readPublishedMethod(f.ctx,actor,String(result.localProtocolId),result.localProtocolRevisionRef as any);
 expect(published.publication.dependencies.length).toBeGreaterThanOrEqual(4);expect(published.publication.steps[0].graph.revisionRef.id).toBeTruthy();
 expect(JSON.stringify(published.graphs)).not.toContain('origin-plate');expect(JSON.stringify(published.graphs)).toContain('sample-plate');expect(JSON.stringify(published.protocol)).toContain('"maximum":100');
 for(const [id,hash] of before)expect(contentHash((await f.ctx.store.get(String(id)))!.payload)).toBe(hash);
 expect(await listPublishedMethods(f.ctx,actor)).toHaveLength(1);expect(await listPublishedMethods(f.ctx,'USR-OTHER')).toEqual([]);
},30000);
it('rechecks every dependency at accept and never substitutes a newer graph head',async()=>{
 const f=await setup(),draft=await f.native.compile({adapter:'protocol-publication',intent:f.intent});expect(draft.canAccept).toBe(true);
 const graph=(await f.ctx.store.get('EVG-STEP'))!;await f.ctx.store.update({envelope:{...graph,payload:{...object(graph.payload),name:'Changed after review'}},actor});
 await expect(f.native.accept(tuple(draft))).rejects.toThrow(/changed/i);expect(await listPublishedMethods(f.ctx,actor)).toEqual([]);
 const recompile=await f.native.compile({adapter:'protocol-publication',intent:f.intent});expect(recompile.canAccept).toBe(false);expect(JSON.stringify(recompile.diagnostics)).toMatch(/changed|pin/i);
},30000);
it('rolls back publication, retries the same review once and preserves reject',async()=>{
 const f=await setup(),d=await f.native.compile({adapter:'protocol-publication',intent:f.intent});expect(d.canAccept).toBe(true);const original=f.ctx.store.create.bind(f.ctx.store);let fail=true;
 vi.spyOn(f.ctx.store,'create').mockImplementation(async input=>{if(input.envelope.recordId===d.result.localProtocolId&&fail){fail=false;return {success:false,error:'Injected storage interruption'}}return original(input)});
 await expect(f.native.accept(tuple(d))).rejects.toMatchObject({status:503,transaction:{status:'not-committed'}});expect((await f.ctx.store.get(d.draftId))!.payload.status).toBe('review');for(const write of d.writes)expect(await f.ctx.store.get(write.recordId)).toBeNull();expect(await listPublishedMethods(f.ctx,actor)).toEqual([]);const accepted=await f.native.accept(tuple(d));expect(await f.native.accept(tuple(d))).toEqual(accepted);expect(await listPublishedMethods(f.ctx,actor)).toHaveLength(1);
 const rejected=await f.native.compile({adapter:'protocol-publication',intent:{...f.intent,title:'Reject this version'}});await f.native.reject(tuple(rejected));await expect(f.native.accept(tuple(rejected))).rejects.toThrow(/rejected/i);expect(await listPublishedMethods(f.ctx,actor)).toHaveLength(1);
},30000);
it('attaches without graph replacement, then explicitly binds and appends a scoped run plan',async()=>{
 const f=await setup(),d=await f.native.compile({adapter:'protocol-publication',intent:f.intent}),published=await f.native.accept(tuple(d));
 const baseline=await f.save('event-graph',{kind:'event-graph',id:'EVG-NEW-RUN',runId:'RUN-FRESH',events:[{eventId:'baseline',event_type:'other',details:{description:'Preserve me'}}],labwares:[plate('fresh-plate')]});
 await f.save('run',{kind:'run',recordId:'RUN-FRESH',title:'Fresh run',createdBy:actor,status:'planned',methodEventGraphId:baseline.recordId,localProtocolRefs:[{kind:'record',type:'protocol',id:'PRT-SOURCE'}],methodDeckLock:{locked:true,source:'method-attach',platformId:'manual',variantId:'manual_freeform',lockedAt:'2026-11-20T00:00:00Z'}});
 const original=(await f.ctx.store.get('RUN-FRESH'))!,attach=await f.native.compile({adapter:'workstate',intent:{operation:'compose-workstate',tabs:[{surface:'run-plan',target:{recordId:'RUN-FRESH'},protocol:{recordId:published.localProtocolId,attach:true}}]}});expect(attach.canAccept,JSON.stringify(attach.diagnostics)).toBe(true);await f.native.accept(tuple(attach));
 const attached=object((await f.ctx.store.get('RUN-FRESH'))!.payload);expect(attached.methodEventGraphId).toBe(baseline.recordId);expect(attached.methodDeckLock).toEqual(object(original.payload).methodDeckLock);expect((attached.localProtocolRefs as any[])[0].id).toBe('PRT-SOURCE');expect(object((await f.ctx.store.get(baseline.recordId))!.payload).events).toEqual(object(baseline.payload).events);
 const intent={operation:'instantiate-method',runId:'RUN-FRESH',methodId:published.localProtocolId,methodRevisionRef:published.localProtocolRevisionRef,bindings:{labware:[{roleId:'sample-plate',labwareId:'fresh-plate'}]},parameters:{dose:25}};
 const missing=await f.native.compile({adapter:'protocol-instantiation',intent:{...intent,bindings:{}}});expect(missing.canAccept).toBe(false);
 const invalid=await f.native.compile({adapter:'protocol-instantiation',intent:{...intent,parameters:{dose:101}}});expect(invalid.canAccept).toBe(false);
 const plan=await f.native.compile({adapter:'protocol-instantiation',intent});expect(plan.canAccept,JSON.stringify(plan.diagnostics)).toBe(true);expect(object((await f.ctx.store.get(baseline.recordId))!.payload).events).toEqual(object(baseline.payload).events);
 const saved=await f.native.accept(tuple(plan));expect(await f.native.accept(tuple(plan))).toEqual(saved);const graph=object((await f.ctx.store.get(baseline.recordId))!.payload),events=graph.events as any[];
 expect(events).toHaveLength(2);expect(events[0]).toEqual((object(baseline.payload).events as any[])[0]);expect(events[1].details.labwareId).toBe('fresh-plate');expect(events[1].details.volume.value).toBe(25);expect(graph.methodInstances).toHaveLength(1);expect((await f.ctx.store.get('RUN-FRESH'))!.payload).toEqual(attached);
 const inspection=await readRunProtocolInspection(f.ctx,actor,'RUN-FRESH',String(published.localProtocolId));expect(inspection.steps[0]!.status).toBe('reviewed');expect(inspection.steps[0]!.graph!.events).toEqual([events[1]]);expect(inspection.attributedPlanEventIds).toEqual([events[1].eventId]);
 const head=(await f.ctx.store.get('EVG-STEP'))!;await f.ctx.store.update({envelope:{...head,payload:{...object(head.payload),name:'Later source edit'}},actor});expect((await readPublishedMethod(f.ctx,actor,String(published.localProtocolId),published.localProtocolRevisionRef as any)).publication.effectiveHash).toBeTruthy();
},30000);

it('restores the exact controller-owned native review, revises it and reconciles a lost accept acknowledgement',async()=>{
 const f=await setup(),binding={endpoint:'event-editor' as const,scope:runId,threadId:'library-native-review'},chat=()=>new ChatTaskService(f.ctx,taskRoot(f.ctx));
 await chat().run(actor,'Publish this reviewed method','run-workspace',{runId,labwares:[],eventSummary:'Saved method',availableVerbs:[],journeyThread:{...binding,messageId:'publish-once',originRoute:'/runs/'+runId}},async()=>({success:true,events:[],protocolMethodProposal:f.intent}),()=>{});
 const view=(await chat().attach(actor,binding))!,taskOwner={conversationId:view.state.conversationId,taskId:view.state.activeTaskId!};
 const [first,duplicate]=await Promise.all([f.native.compile({adapter:'protocol-publication',intent:f.intent,taskOwner}),f.native.compile({adapter:'protocol-publication',intent:f.intent,taskOwner})]);expect(duplicate.draftId).toBe(first.draftId);expect(first.canAccept,JSON.stringify(first.diagnostics)).toBe(true);
 const restored=await new FormDraftService(f.ctx,actor).get(first.draftId);expect(restored.compiled.reviewHash).toBe(first.reviewHash);
 expect((await chat().attach(actor,binding))!.state.tasks[0]!.context.nativeReview).toMatchObject(tuple(first));
 const revised=await f.native.compile({adapter:'protocol-publication',draftId:first.draftId,revision:first.revision,intent:{...f.intent,title:'Reviewed title revision'},taskOwner});expect(revised.draftId).toBe(first.draftId);expect(revised.revision).toBe(first.revision+1);
 await expect(f.native.accept(tuple(first))).rejects.toThrow(/changed|stale|revision/i);
 const accepted=await f.native.accept(tuple(revised));expect(accepted.agentTaskView).toBeTruthy();expect(await f.native.accept(tuple(revised))).toEqual(accepted);
 const current=await new AgentTaskRuntime(f.ctx,taskRoot(f.ctx),actor).get(taskOwner.conversationId);expect(current.activeTaskId).toBeNull();expect(current.tasks[0]!.status).toBe('completed');
},30000);
it('blocks unresolved roles and duplicate or unknown parameter mappings before publication',async()=>{
 const f=await setup();
 for(const intent of [{...f.intent,roleAssignments:[]},{...f.intent,parameterBindings:[...f.intent.parameterBindings,...f.intent.parameterBindings]},{...f.intent,parameterBindings:[{...f.intent.parameterBindings[0],stepId:'missing'}]}]){const d=await f.native.compile({adapter:'protocol-publication',intent});expect(d.canAccept).toBe(false)}
 expect(await listPublishedMethods(f.ctx,actor)).toEqual([]);
},30000);
it('publishes improvements as new versions with source-run provenance and inherited parameter mappings',async()=>{
 const f=await setup(),initial=await f.native.compile({adapter:'protocol-publication',intent:f.intent}),old=await f.native.accept(tuple(initial));
 const oldView=await readPublishedMethod(f.ctx,actor,String(old.localProtocolId),old.localProtocolRevisionRef as any),before=contentHash(oldView.localProtocol.payload);
 const {parameterBindings:_bindings,...intent}=f.intent;
 const improved=await f.native.compile({adapter:'protocol-publication',intent:{...intent,sourceId:old.localProtocolId,sourceRevisionRef:old.localProtocolRevisionRef,title:'Improved reviewed method',rationale:'Accepted improvement from original run',roleAssignments:[]}});expect(improved.canAccept,JSON.stringify(improved.diagnostics)).toBe(true);
 const result=await f.native.accept(tuple(improved));expect(result.localProtocolId).not.toBe(old.localProtocolId);const next=await readPublishedMethod(f.ctx,actor,String(result.localProtocolId),result.localProtocolRevisionRef as any);
 expect(next.publication.sourceRun.id).toBe(runId);expect(next.publication.sourceMethod.id).toBe(old.localProtocolId);expect(next.graphs[0]!.roleTemplate).toEqual(oldView.graphs[0]!.roleTemplate);expect(contentHash((await f.ctx.store.get(String(old.localProtocolId)))!.payload)).toBe(before);
 expect(await listPublishedMethods(f.ctx,actor)).toHaveLength(2);
},30000);

it('native reject cancels only its matching controller proposal and preserves an unrelated pending event proposal',async()=>{
 const f=await setup(),chat=new ChatTaskService(f.ctx,taskRoot(f.ctx)),binding={endpoint:'event-editor' as const,scope:runId,threadId:'library-reject'};
 const context={runId,labwares:[],eventSummary:'Saved method',availableVerbs:[],journeyThread:{...binding,messageId:'reject-review',originRoute:'/runs/'+runId}};
 await chat.run(actor,'Publish this method','run-workspace',context,async()=>({success:true,events:[],protocolMethodProposal:f.intent}),()=>{});
 const pending=(await chat.attach(actor,binding))!,owner={conversationId:pending.state.conversationId,taskId:pending.state.activeTaskId!};
 const draft=await f.native.compile({adapter:'protocol-publication',intent:f.intent,taskOwner:owner});expect(draft.canAccept).toBe(true);await f.native.reject(tuple(draft));await f.native.reject(tuple(draft));
 const rejected=await new AgentTaskRuntime(f.ctx,taskRoot(f.ctx),actor).get(owner.conversationId);expect(rejected.activeTaskId).toBeNull();expect(rejected.tasks[0]!.status).toBe('cancelled');
 const second={...binding,threadId:'unrelated-pending'},event={eventId:'pending-event',event_type:'other',details:{description:'Preserve this preview'}};
 await chat.run(actor,'Unrelated pending change','run-workspace',{...context,journeyThread:{...second,messageId:'pending-event',originRoute:'/runs/'+runId}},async()=>({success:true,events:[event]}),()=>{});
 const unrelated=(await chat.attach(actor,second))!,taskOwner={conversationId:unrelated.state.conversationId,taskId:unrelated.state.activeTaskId!};
 const manual=await f.native.compile({adapter:'protocol-publication',intent:f.intent,taskOwner});expect(manual.canAccept).toBe(true);await f.native.accept(tuple(manual));
 const preserved=await new AgentTaskRuntime(f.ctx,taskRoot(f.ctx),actor).get(taskOwner.conversationId);expect(preserved.activeTaskId).toBe(taskOwner.taskId);expect(preserved.tasks[0]!.chatTurn!.delivery!.result.events).toEqual([event]);
},30000);

it('binds instrument roles to real saved equipment revisions and rejects a material in that role',async()=>{
 const f=await setup(),equipment=await f.save('equipment',{kind:'equipment',id:'EQP-LIBRARY',name:'Reviewed heat block',equipmentClassRef:{kind:'ontology',namespace:'CL',id:'CL:heat_block',label:'Heat block'}}),protocol={roles:{instrumentRoles:[{roleId:'heater'}]}};
 const bound=await libraryBindingContext(f.ctx,actor,protocol,{}, {instruments:[{roleId:'heater',instrumentRef:{kind:'record',type:'equipment',id:equipment.recordId}}]}, {},true);
 expect(object(bound.context.instruments).heater).toBe(equipment.recordId);expect(object((bound.bindings.instruments as any[])[0].instrumentRef).revisionRef).toBeTruthy();
 await expect(libraryBindingContext(f.ctx,actor,protocol,{}, {instruments:[{roleId:'heater',instrumentRef:{kind:'record',type:'material',id:'MAT-BUFFER'}}]}, {})).rejects.toThrow(/kind.*role/);
},30000);

it('auto-classifies unrealized steps as documentation-only only when the declared option is reviewed',async()=>{
 const f=await setup();
 const graph2=await f.save('event-graph',{kind:'event-graph',id:'EVG-STEP-2',events:[{eventId:'incubate',event_type:'other',details:{labwareId:'origin-plate',description:'Reviewed incubation instructions'}}],labwares:[]});
 const pin2=revisionRef((await new RecordRevisionService(f.ctx.store).capture(graph2,actor,'derivation')).recordId);
 await f.save('protocol',{kind:'protocol',recordId:'PRT-MIXED',title:'Mixed realization method',createdBy:actor,roles:{labwareRoles:[{roleId:'sample-plate',description:'Sample plate'}]},parameters:[{name:'dose',type:'number',default:10,unit:'uL',required:true,constraints:{minimum:1,maximum:100}}],steps:[
  {stepId:'step-1',ordinal:1,kind:'other',label:'Add buffer',intent:{semanticVerb:{canonical:'prepare'}},subGraphRef:{kind:'record',type:'event-graph',id:'EVG-STEP',revisionRef:f.graphPin}},
  {stepId:'step-2',ordinal:2,kind:'other',label:'Incubate',intent:{semanticVerb:{canonical:'prepare'}},subGraphRef:{kind:'record',type:'event-graph',id:graph2.recordId,revisionRef:pin2}},
  {stepId:'step-3',ordinal:3,kind:'other',label:'Documented observation',intent:{semanticVerb:{canonical:'prepare'}}},
  {stepId:'step-4',ordinal:4,kind:'other',label:'Documented note',intent:{semanticVerb:{canonical:'prepare'}}}]});
 const local=await f.native.compile({adapter:'local-method',intent:{operation:'save-local-method',runId,sourceId:'PRT-MIXED',edits:[],review:{rationale:'Reviewed mixed method',substitutions:[]}}});expect(local.canAccept,JSON.stringify(local.diagnostics)).toBe(true);const saved=await f.native.accept(tuple(local));
 const intent={...f.intent,sourceId:saved.localProtocolId,sourceRevisionRef:saved.localProtocolRevisionRef,title:'Mixed reviewed method'};
 const strict=await f.native.compile({adapter:'protocol-publication',intent});expect(strict.canAccept).toBe(false);
 const d=await f.native.compile({adapter:'protocol-publication',intent:{...intent,defaultUnrealizedToDocumentationOnly:true}});expect(d.canAccept,JSON.stringify(d.diagnostics)).toBe(true);
 const listed=(d.result.recordFields as Array<Record<string,unknown>>).find(field=>field.label==='Auto-classified documentation-only steps');expect(listed?.value).toBe('step-3\nstep-4');
 const result=await f.native.accept(tuple(d));
 const published=await readPublishedMethod(f.ctx,actor,String(result.localProtocolId),result.localProtocolRevisionRef as any);
 expect(published.publication.steps.map(step=>[step.stepId,step.mode])).toEqual([['step-1','executable'],['step-2','executable'],['step-3','documentation-only'],['step-4','documentation-only']]);
 expect(object(published.publication.steps[0].graph).id).toBeTruthy();
 expect(object(published.publication.steps[1].graph).id).toBeTruthy();
 const auto=await f.native.compile({adapter:'protocol-publication',intent:{...intent,defaultUnrealizedToDocumentationOnly:true,parameterBindings:[{stepId:'step-3',eventId:'incubate',path:'/details/volume/value',parameter:'dose'}]}});
 expect(auto.canAccept).toBe(false);
 const strictAgain=await f.native.compile({adapter:'protocol-publication',intent});expect(strictAgain.canAccept).toBe(false);
},30000);

it('attaches, initializes a fresh run plan and binds roles and parameters in one reviewed gesture',async()=>{
 const f=await setup(),published=await f.native.accept(tuple(await f.native.compile({adapter:'protocol-publication',intent:f.intent})));
 await f.save('run',{kind:'run',recordId:'RUN-AUTO',title:'Fresh auto run',createdBy:actor,status:'planned'});
 const intent={operation:'instantiate-method',runId:'RUN-AUTO',methodId:published.localProtocolId,methodRevisionRef:published.localProtocolRevisionRef,autoAttachAndInitPlan:true,bindings:{labware:[{roleId:'sample-plate',labwareId:'auto-plate',labwareType:'plate_96',name:'Auto plate',addressing:{type:'grid',rows:8,columns:12},geometry:{maxVolume_uL:300,minVolume_uL:10,wellShape:'round'}}]},parameters:{dose:42}};
 const strict=await f.native.compile({adapter:'protocol-instantiation',intent:{operation:'instantiate-method',runId:'RUN-AUTO',methodId:published.localProtocolId,methodRevisionRef:published.localProtocolRevisionRef,bindings:intent.bindings,parameters:intent.parameters}});
 expect(strict.canAccept).toBe(false);expect(JSON.stringify(strict.diagnostics)).toMatch(/deck|actual/i);
 const d=await f.native.compile({adapter:'protocol-instantiation',intent});expect(d.canAccept,JSON.stringify(d.diagnostics)).toBe(true);
 expect(object((await f.ctx.store.get('RUN-AUTO'))!.payload).methodEventGraphId).toBeUndefined();
 const result=await f.native.accept(tuple(d));
 const run=object((await f.ctx.store.get('RUN-AUTO'))!.payload);
 expect(typeof run.methodEventGraphId).toBe('string');
 const refs=run.localProtocolRefs as Array<Record<string,unknown>>;
 const attached=refs.find(ref=>ref.id===published.localProtocolId);expect(attached?.type).toBe('local-protocol');
 expect(object(attached?.revisionRef).id).toBe(object(published.localProtocolRevisionRef).id);
 const graph=object((await f.ctx.store.get(run.methodEventGraphId as string))!.payload);
 expect(graph.runId).toBe('RUN-AUTO');
 expect((graph.labwares as Array<Record<string,unknown>>)[0]).toMatchObject({labwareId:'auto-plate',labwareType:'plate_96'});
 expect(graph.events).toHaveLength(1);
 expect(object((graph.events as Array<Record<string,unknown>>)[0]).details).toMatchObject({labwareId:'auto-plate',volume:{value:42,unit:'uL'}});
 const instance=object((graph.methodInstances as Array<Record<string,unknown>>)[0]);
 expect(object(instance.method).revisionRef.id).toBe(object(published.localProtocolRevisionRef).id);
 expect(object(instance.parameters)).toMatchObject({dose:42});
 expect(await f.native.accept(tuple(d))).toEqual(result);
 const inspection=await readRunProtocolInspection(f.ctx,actor,'RUN-AUTO',String(published.localProtocolId));
 expect(inspection.steps[0]!.status).toBe('reviewed');
},30000);
