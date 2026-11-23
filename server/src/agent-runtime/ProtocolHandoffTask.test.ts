import {expectControllerJourney} from '../contracts/journeyAdoptionHarness.js';
import {afterEach,expect,it,vi} from 'vitest';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {ChatTaskService} from './ChatTaskService.js';
import {AgentTaskRuntime} from './AgentTaskRuntime.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {ProtocolTaskService} from './ProtocolTaskService.js';
import {draftSource} from '../ingestion/__fixtures__/reviewedSource.js';
import {object,token} from '../revisions/RecordRevisionService.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {projectAgentTask} from './TaskProjection.js';
import {readRunProtocolView} from '../protocol/RunProtocolView.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()))});
const tuple=(c:{draftId:string;revision:number;reviewHash:string})=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
async function setup(){
 const f=await recordHarness();fixtures.push(f);const actor='USR-CONTRACT',runId='RUN-HANDOFF',root=join(f.root,'var/ai-threads'),binding={endpoint:'event-editor' as const,scope:runId,threadId:'handoff'};
 await create(f.ctx,'run',{kind:'run',recordId:runId,title:'Original run',status:'planned',createdBy:actor,methodEventGraphId:'EVG-original',localProtocolRefs:[{kind:'record',type:'protocol',id:'PRT-lead',label:'Lead'}]});
 await new ChatTaskService(f.ctx,root).run(actor,'Review a source protocol and attach it','run-workspace',{runId,labwares:[],eventSummary:'',availableVerbs:[],journeyThread:{...binding,messageId:'original',originRoute:`/runs/${runId}?focus=deck`}},async()=>({success:true,notes:['Review source.']}),vi.fn());
 const runtime=new AgentTaskRuntime(f.ctx,root,actor),state=await runtime.attach({binding}),taskOwner={conversationId:state.conversationId,taskId:state.activeTaskId!},native=new FormDraftService(f.ctx,actor);
 const entry=await native.compile({adapter:'workstate',intent:{operation:'compose-workstate',tabs:[{surface:'protocol-workbench',target:{recordId:runId}}],activeTab:{index:0}},taskOwner});
 const opened=(await native.accept(tuple(entry))).agentTaskView as Awaited<ReturnType<ProtocolTaskService['get']>>;
 const source=await draftSource(f.ctx,actor,runId);
 const service=()=>new ProtocolTaskService(f.ctx,root,actor);
 const compile=async(view=opened)=>{const task=view.state.tasks[0]!;return service().compileReview(state.conversationId,{taskId:task.taskId,actionId:task.currentActionId!,expectedRevision:view.state.revision,intent:{workbenchToken:source.view.token,reviewedSourceContext:true}})};
 const save=async(view:typeof opened,review:ReturnType<typeof tuple>)=>{const task=view.state.tasks[0]!;return service().save(state.conversationId,{taskId:task.taskId,actionId:task.currentActionId!,expectedRevision:view.state.revision,review})};
 return {...f,actor,runId,root,taskOwner,runtime,source,opened,service,compile,save};
}
it('saves typed immutable source outputs, restores its handoff, then attaches and selects once in the original editor',async()=>{
 const f=await setup(),before=(await f.ctx.store.get(f.runId))!.payload,review=await f.compile();
 expect(review.compiled.canAccept,JSON.stringify(review.compiled.diagnostics)).toBe(true);expect(await f.ctx.store.list({kind:'protocol'})).toEqual([]);
 let view=await f.save(review.view,tuple(review.compiled));
 const task=view.state.tasks[0]!,saved=task.actions[0]!,handoff=task.actions[1]!;
 expect(view.state.tasks).toHaveLength(1);expect(saved.boundResult?.references).toMatchObject({family:{recordKind:'protocol'},procedure:{recordKind:'protocol'},familyRevision:{recordKind:'record-revision'},procedureRevision:{recordKind:'record-revision'}});
 expect(saved.status).toBe('consumed');expect(handoff.adapterId).toBe('protocol-handoff');expect(view.projection.route).toContain('/protocol/handoff?');
 expect((await f.ctx.store.get(f.runId))!.payload).toEqual(before);
 const records=await f.ctx.store.list({});expect((await f.service().get(view.state.conversationId)).state).toEqual(view.state);expect(await f.ctx.store.list({})).toEqual(records);
 const attachment=await f.service().compileReview(view.state.conversationId,{taskId:task.taskId,actionId:handoff.actionId,expectedRevision:view.state.revision,intent:{}});
 expect(attachment.compiled.canAccept,JSON.stringify(attachment.compiled.diagnostics)).toBe(true);expect((await f.ctx.store.get(f.runId))!.payload).toEqual(before);
 view=await f.save(attachment.view,tuple(attachment.compiled));
 await expectControllerJourney(f.ctx,f.root,f.actor,view,'protocol-workbench');
 await expectControllerJourney(f.ctx,f.root,f.actor,view,'protocol-handoff');
 expect(view.state.activeTaskId).toBeNull();expect(view.state.tasks[0]!.status).toBe('completed');
 expect(view.projection.route).toContain('/runs/RUN-HANDOFF?focus=deck');expect(new URL(view.projection.route,'http://test').searchParams.get('protocol')).toBe(saved.boundResult!.references.procedure!.recordId);
 const after=object((await f.ctx.store.get(f.runId))!.payload);expect(after.localProtocolRefs).toMatchObject([{id:'PRT-lead'},{id:saved.boundResult!.references.procedure!.recordId,revisionRef:{id:saved.boundResult!.references.procedureRevision!.recordId}}]);
 expect({...after,localProtocolRefs:object(before).localProtocolRefs}).toEqual(before);
 expect((await f.service().get(view.state.conversationId)).projection.route).toBe(view.projection.route);
 const legacy=structuredClone(view.state);delete legacy.tasks[0]!.context.editorContext;
 expect(projectAgentTask(f.ctx,legacy).projection.route).toBe(view.projection.route);
 expect((await f.service().advance(view.state.conversationId,{taskId:task.taskId})).projection.route).toBe(view.projection.route);
 expect(object((await f.ctx.store.get(f.runId))!.payload).localProtocolRefs).toHaveLength(2);
 const binding=view.state.binding,thread=await new AiThreadStore({rootDir:f.root}).getThread(f.actor,binding.endpoint,binding.scope,binding.threadId);
 expect(thread.messages.filter(message=>message.metadata?.agentTaskDelivery===view.state.tasks[0]!.actions[1]!.continuation?.deliveryId)).toHaveLength(1);
},30000);
it('refuses edited lab methods as global source recipes and retains the working edits',async()=>{
 const f=await setup(),draft=structuredClone(f.source.view.preview!.draft);draft.steps[0]!.description='Use our in-house buffer';
 await f.source.engine.run(f.actor,f.runId,{operation:'edit',sourceId:f.source.view.source.id,sourceToken:f.source.view.sourceToken,expectedToken:f.source.view.token,draft});
 f.source.view=await f.source.engine.get(f.actor,f.runId);
 const review=await f.compile();expect(review.compiled.canAccept).toBe(false);expect(JSON.stringify(review.compiled.diagnostics)).toMatch(/local|edited/i);expect(await f.ctx.store.list({kind:'protocol'})).toEqual([]);expect((await f.source.engine.get(f.actor,f.runId)).preview!.draft.steps[0]!.description).toBe('Use our in-house buffer');
},30000);
it('recovers interrupted attachment after restart without overwriting other run fields or duplicating refs',async()=>{
 const f=await setup(),review=await f.compile();let view=await f.save(review.view,tuple(review.compiled)),task=view.state.tasks[0]!;
 const attach=await f.service().compileReview(view.state.conversationId,{taskId:task.taskId,actionId:task.currentActionId!,expectedRevision:view.state.revision,intent:{}});
 const ensure=f.ctx.authorizationService.ensureOwnerPolicy.bind(f.ctx.authorizationService);let fail=true;
 vi.spyOn(f.ctx.authorizationService,'ensureOwnerPolicy').mockImplementation(async(record,actor)=>{if(record.recordId===f.runId&&fail){fail=false;return null}return ensure(record,actor)});
 await expect(f.save(attach.view,tuple(attach.compiled))).rejects.toThrow(/incomplete/i);
 expect(object((await f.ctx.store.get(f.runId))!.payload).localProtocolRefs).toHaveLength(2);
 view=await f.service().advance(view.state.conversationId,{taskId:task.taskId});expect(view.state.tasks[0]!.status).toBe('completed');expect(object((await f.ctx.store.get(f.runId))!.payload).localProtocolRefs).toHaveLength(2);
},30000);
it('refuses a stale run attachment and a forged review or another actor',async()=>{
 const f=await setup(),review=await f.compile();let view=await f.save(review.view,tuple(review.compiled)),task=view.state.tasks[0]!;
 await expect(f.save(view,tuple(review.compiled))).rejects.toThrow(/review/i);
 const attach=await f.service().compileReview(view.state.conversationId,{taskId:task.taskId,actionId:task.currentActionId!,expectedRevision:view.state.revision,intent:{}}),run=(await f.ctx.store.get(f.runId))!;
 await f.ctx.store.update({envelope:{...run,payload:{...object(run.payload),title:'Other device edit'}},expectedSha:token(run)!,actor:f.actor});
 await expect(f.save(attach.view,tuple(attach.compiled))).rejects.toThrow(/changed/i);expect(object((await f.ctx.store.get(f.runId))!.payload).localProtocolRefs).toHaveLength(1);
 await expect(new ProtocolTaskService(f.ctx,f.root,'USR-OTHER').get(view.state.conversationId)).rejects.toThrow();
},30000);
it('resumes a saved source receipt if the process stops before opening attachment',async()=>{
 const f=await setup(),review=await f.compile(),next=vi.spyOn(AgentTaskRuntime.prototype,'continueWithAction').mockRejectedValueOnce(new Error('Interrupted handoff'));
 await expect(f.save(review.view,tuple(review.compiled))).rejects.toThrow(/Interrupted/);
 const stopped=await f.service().get(f.taskOwner.conversationId);expect(stopped.state.tasks[0]!.actions[0]!.status).toBe('result-ready');expect(await f.ctx.store.list({kind:'protocol'})).toHaveLength(2);
 next.mockRestore();const resumed=await f.service().advance(f.taskOwner.conversationId,{taskId:f.taskOwner.taskId});expect(resumed.state.tasks[0]!.actions[1]!.adapterId).toBe('protocol-handoff');expect(await f.ctx.store.list({kind:'protocol'})).toHaveLength(2);
 expect(object((await f.ctx.store.get(f.runId))!.payload).localProtocolRefs).toHaveLength(1);
},30000);
it('recovers after attachment but before final editor selection, without another scientific write',async()=>{
 const f=await setup(),review=await f.compile(),view=await f.save(review.view,tuple(review.compiled)),task=view.state.tasks[0]!;
 const attach=await f.service().compileReview(view.state.conversationId,{taskId:task.taskId,actionId:task.currentActionId!,expectedRevision:view.state.revision,intent:{}});
 const finish=vi.spyOn(AgentTaskRuntime.prototype,'finishNativeTask').mockRejectedValueOnce(new Error('Interrupted selection'));
 await expect(f.save(attach.view,tuple(attach.compiled))).rejects.toThrow(/Interrupted/);finish.mockRestore();
 const run=(await f.ctx.store.get(f.runId))!,writes=vi.spyOn(f.ctx.store,'update');
 const resumed=await f.service().advance(view.state.conversationId,{taskId:task.taskId});expect(resumed.state.tasks[0]!.status).toBe('completed');expect(resumed.projection.route).toContain('protocol=PRT-procedure-');expect((await f.ctx.store.get(f.runId))!.payload).toEqual(run.payload);expect(writes).not.toHaveBeenCalled();
},30000);
it('rejects and recompiles only the exact linked native review',async()=>{
 const f=await setup(),first=await f.compile(),action=first.view.state.tasks[0]!.actions[0]!;
 const rejected=await f.service().reject(f.taskOwner.conversationId,{taskId:f.taskOwner.taskId,actionId:action.actionId,expectedRevision:first.view.state.revision,workingValues:{}});
 expect(await f.service().review(f.taskOwner.conversationId)).toBeNull();
 const second=await f.compile(rejected);expect(second.compiled.draftId).not.toBe(first.compiled.draftId);expect(second.compiled.canAccept).toBe(true);
 await expect(f.save(second.view,tuple(first.compiled))).rejects.toThrow(/review/i);expect(await f.ctx.store.list({kind:'protocol'})).toEqual([]);
},30000);
it('hands a reviewed local method to the original run and keeps its edited steps under the same task',async()=>{
 const f=await setup(),draft=structuredClone(f.source.view.preview!.draft);draft.steps[0]!.description='A reviewed local preparation';
 await f.source.engine.run(f.actor,f.runId,{operation:'edit',sourceId:f.source.view.source.id,sourceToken:f.source.view.sourceToken,expectedToken:f.source.view.token,draft});
 const current=await f.source.engine.get(f.actor,f.runId),root=f.opened.state.tasks[0]!;
 const compiled=await f.service().compileReview(f.taskOwner.conversationId,{taskId:root.taskId,actionId:root.currentActionId!,expectedRevision:f.opened.state.revision,intent:{workbenchToken:current.token,reviewedSourceContext:true,localMethod:{rationale:'Local preparation adapted for our lab',substitutions:[]}}});
 expect(compiled.compiled.canAccept,JSON.stringify(compiled.compiled.diagnostics)).toBe(true);
 const saved=await f.save(compiled.view,tuple(compiled.compiled)),task=saved.state.tasks[0]!,source=task.actions[0]!;
 expect(source.boundResult?.references.localProtocol).toMatchObject({recordKind:'local-protocol'});
 const attach=await f.service().compileReview(f.taskOwner.conversationId,{taskId:task.taskId,actionId:task.currentActionId!,expectedRevision:saved.state.revision,intent:{}});expect(attach.compiled.canAccept,JSON.stringify(attach.compiled.diagnostics)).toBe(true);
 const final=await f.save(attach.view,tuple(attach.compiled)),id=source.boundResult!.references.localProtocol!.recordId;expect(final.projection.route).toContain('protocol='+id);expect(final.state.tasks).toHaveLength(1);
 const view=await readRunProtocolView(f.ctx,f.actor,f.runId,id);expect((object(view.protocol.payload).steps as Array<Record<string,unknown>>)[0]).toMatchObject({description:'A reviewed local preparation'});expect(view.revisionRef?.id).toBe(source.boundResult!.references.localProtocolRevision!.recordId);
},30000);

it('stages the existing native attachment review from a bound chat request and saves only after acceptance',async()=>{
 const f=await setup(),source=await f.compile();let view=await f.save(source.view,tuple(source.compiled));
 const task=view.state.tasks[0]!,action=task.actions.find(a=>a.actionId===task.currentActionId)!,before=(await f.ctx.store.get(f.runId))!.payload;
 const reply=await new ChatTaskService(f.ctx,f.root).run(f.actor,'Attach the protocol and return to the editor','analysis',{runId:f.runId,labwares:[],eventSummary:'',availableVerbs:[],journeyThread:{...view.state.binding,messageId:'attach-through-chat',originRoute:view.projection.route},agentTaskTurn:{...f.taskOwner,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'continue'}},async()=>({success:true,notes:['Proposed a workspace — review the card.'],workstateProposal:{operation:'compose-workstate',tabs:[{surface:'run-plan',target:{recordId:f.runId},protocol:{savedReviewId:source.compiled.draftId,attach:true}}],activeTab:{index:0}} as never}),vi.fn());
 view=await f.service().get(f.taskOwner.conversationId);
 const pending=view.state.tasks[0]!.actions.find(a=>a.actionId===action.actionId)!;
 expect(pending.review).toBeTruthy();expect(view.state.activeTaskId).toBe(task.taskId);expect(view.state.tasks).toHaveLength(1);
 expect((await f.ctx.store.get(f.runId))!.payload).toEqual(before);
 expect(reply.success).toBe(true);expect(reply.workstateProposal).toBeUndefined();expect(reply.notes?.join(' ')).toMatch(/main pane/i);
 view=await f.save(view,pending.review!);expect(view.state.tasks[0]!.status).toBe('completed');
 expect((await f.ctx.store.get(f.runId))!.payload.localProtocolRefs).toHaveLength(2);
});

it.each(['run','procedure'])('rejects a chat attachment proposal that changes the bound %s',async changed=>{
 const f=await setup(),source=await f.compile(),view=await f.save(source.view,tuple(source.compiled)),task=view.state.tasks[0]!,before=(await f.ctx.store.get(f.runId))!.payload;
 const intent={operation:'compose-workstate',tabs:[{surface:'run-plan',target:{recordId:changed==='run'?'RUN-different':f.runId},protocol:changed==='procedure'?{recordId:'PRT-different',attach:true}:{savedReviewId:source.compiled.draftId,attach:true}}],activeTab:{index:0}};
 await expect(f.service().compileReview(view.state.conversationId,{taskId:task.taskId,actionId:task.currentActionId!,expectedRevision:view.state.revision,intent})).rejects.toThrow(/scope|original run/i);
 expect((await f.ctx.store.get(f.runId))!.payload).toEqual(before);
 expect((await f.service().get(view.state.conversationId)).state.tasks[0]!.actions.at(-1)!.review).toBeUndefined();
});
