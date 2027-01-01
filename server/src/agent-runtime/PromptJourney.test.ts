import {afterEach,expect,it,vi} from 'vitest';
import {recordHarness} from '../contracts/recordHarness.js';
import {ChatTaskService} from './ChatTaskService.js';
import {PromptJourneyService} from './PromptJourney.js';
import type {PromptJourneyPlan} from './PromptJourney.js';
import {SequenceLibraryTaskService} from './SequenceLibraryTaskService.js';
import {AgentTaskRuntime} from './AgentTaskRuntime.js';
import {projectAgentTask} from './TaskProjection.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import type {AgentEvent} from '../ai/types.js';
const actor='USR-CONTRACT';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()))});
const origin={requestId:'chat-req-1',binding:{endpoint:'sequences',threadId:'pj-thread',scope:'splash'},messageId:'m-pj-1'};
const routeArgs={routeId:'sequence-library/align-collection/dna-alignment/review-regions',mode:'start' as const,entry:'sequence-library',destinations:['dna-alignment','sequence-regions'],prompt:'I want to download some sequences and then perform a sequence alignment and review conserved regions.',origin};
const tuple=(d:{draftId:string;revision:number;reviewHash:string})=>({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash});
type ScopeView={state:{activeTaskId:string|null;tasks:Array<{taskId:string;currentActionId?:string|null;actions:Array<{actionId:string}>}>;revision:number}};
const scopeOf=(from:ScopeView)=>{const task=from.state.tasks.find(item=>item.taskId===from.state.activeTaskId)!;const action=task.actions.find(item=>item.actionId===task.currentActionId)!;return {taskId:task.taskId,actionId:action.actionId,expectedRevision:from.state.revision}};
async function libraryStart(f:Awaited<ReturnType<typeof recordHarness>>){
 const root=taskRoot(f.ctx),service=new SequenceLibraryTaskService(f.ctx,root,actor);
 let view=await service.start({binding:{endpoint:'sequences' as const,scope:'pj-flow',threadId:'pj-flow-thread'},requestId:'pj-flow-start',projectIds:[]});
 const conversationId=view.state.conversationId;
 view=await service.update(conversationId,{...scopeOf(view),workingValues:{fields:{importText:'>Reference one\nACGT\n>Reference two\nACGA',label:'PJ references'}}});
 return {root,service,conversationId,taskId:view.state.activeTaskId!,view};
}
async function librarySaveCollection(f:Awaited<ReturnType<typeof recordHarness>>,session:Awaited<ReturnType<typeof libraryStart>>){
 const {service,conversationId,root}=session;
 // Re-read the current state: the journey plan may have advanced the revision.
 let view=projectAgentTask(f.ctx,await new AgentTaskRuntime(f.ctx,root,actor).get(conversationId));
 const imported=await service.compileReview(conversationId,{...scopeOf(view),intent:{operation:'import_sequences',sequences:[{label:'Reference one',residues:'ACGT',alphabet:'iupac_dna',topology:'linear'},{label:'Reference two',residues:'ACGA',alphabet:'iupac_dna',topology:'linear'}]}});
 expect(imported.compiled.canAccept,JSON.stringify(imported.compiled.diagnostics)).toBe(true);
 view=await service.save(conversationId,{...scopeOf(imported.view),review:tuple(imported.compiled)});
 const ids=view.state.tasks[0]!.actions[0]!.workingValues.fields.selection as string[];
 const draft=await service.compileReview(conversationId,{...scopeOf(view),intent:{operation:'save_collection',label:'PJ references',members:ids.map(id=>({kind:'record',type:'sequence',id}))}});
 expect(draft.compiled.canAccept,JSON.stringify(draft.compiled.diagnostics)).toBe(true);
 view=await service.save(conversationId,{...scopeOf(draft.view),review:tuple(draft.compiled)});
 const action=view.state.tasks[0]!.actions[0]!;
 return {action,view};
}
it('composes a durable three-step plan from the individually declared handoffs, including the GC route',async()=>{
 const f=await recordHarness();fixtures.push(f);
 const journeys=new PromptJourneyService(f.ctx,taskRoot(f.ctx),actor);
 const plan=await journeys.plan(routeArgs);
 expect(plan.id).toMatch(/^PJ-[a-f0-9]{24}$/);
 expect(plan.status).toBe('started');expect(plan.currentStep).toBe('step-1');expect(plan.revision).toBe(1);
 expect(plan.origin.kind).toBe('chatObjective');expect(plan.origin.routeId).toBe(routeArgs.routeId);
 expect(plan.origin.edges.map(edge=>edge.id)).toEqual(['align-collection','review-regions']);
 expect(plan.origin.edges[1]!.bindings).toEqual({alignmentHandoff:'alignmentHandoff'});
 expect(plan.origin.binding).toEqual(origin.binding);
 expect(plan.steps.map(step=>[step.id,step.component])).toEqual([['step-1','sequence-library'],['step-2','dna-alignment'],['step-3','sequence-regions']]);
 expect(plan.steps[1]!.bindings).toEqual({collectionRef:{step:'step-1',output:'collectionRevision'}});
 expect(plan.steps[2]!.bindings).toEqual({alignmentHandoff:{step:'step-2',output:'alignmentHandoff'}});
 expect(plan.steps[1]!.status).toBe('waiting');
 expect(plan.steps[1]!.needs).toEqual({output:'collectionRevision',label:'Reviewed collection with exact immutable sequence member revisions.'});
 expect(plan.steps[2]!.status).toBe('waiting');
 expect(plan.steps[2]!.needs!.output).toBe('alignmentHandoff');
 // The waiting need states the declared meaning of the continuation port.
 expect(plan.steps[2]!.needs!.label).toContain('Exact producing run, artifact and collection revisions');
 // The plan is a deterministic function of the resolved route, the prompt and
 // the message identity: replaying the same request cannot invent a new plan.
 const replay=await journeys.plan(routeArgs);
 expect(replay.id).toBe(plan.id);
 // Describe mode stays a proposal: every step expected, no current position.
 const describe=await journeys.plan({...routeArgs,mode:'describe',origin:{...origin,messageId:'m-pj-2'}});
 expect(describe.status).toBe('planned');expect(describe.currentStep).toBeUndefined();
 expect(describe.steps.every(step=>step.status==='expected')).toBe(true);
 // A route with no declared handoff between its components is refused, never
 // composed from routing code.
 await expect(journeys.plan({...routeArgs,destinations:['gc-analysis'],entry:'sequence-library'})).rejects.toThrow(/no declared handoff/);
 // The same planner composes the GC route from its own declared handoff.
 const gc=await journeys.plan({routeId:'gc-review/compare-multiple-samples',mode:'start',entry:'gc-review',destinations:['gc-analysis'],prompt:'I saved the standard. Now I want to compare multiple samples!',origin:{...origin,messageId:'m-pj-3'}});
 expect(gc.steps.map(step=>step.component)).toEqual(['gc-review','gc-analysis']);
 expect(gc.steps[1]!.bindings).toEqual({annotatedStandard:{step:'step-1',output:'annotatedStandard'}});
},60000);
it('ignores unsolicited route markers and preserves an existing plan on replay',async()=>{
 const f=await recordHarness();fixtures.push(f);
 const chat=new ChatTaskService(f.ctx,f.root);
 let conversationId='';
 const emit=(event:AgentEvent)=>{if(event.type==='agent_task')conversationId=(event.view as {state:{conversationId:string}}).state.conversationId};
 const marker={routeId:'sequence-library/align-collection',mode:'start' as const,entry:'sequence-library',destinations:['dna-alignment']};
 const run=()=>chat.run(actor,'I want to download some sequences and then perform a sequence alignment.','sequences',
  {labwares:[],availableVerbs:[],eventSummary:'Prompt journey fixture',journeyThread:{endpoint:'sequences',scope:'pj-chat',threadId:'pj-thread',messageId:'m-chat-1',originRoute:'/splash'}},
  async()=>({success:true,notes:['Sequence Library → Multiple Sequence Alignment. Retrieve or import sequences, review them and save a versioned collection. Align the saved sequence collection.'],proseDeliverable:true,promptJourney:marker}),emit);
 const result=await run();
 expect(result.success).toBe(true);expect(conversationId).not.toBe('');
 const state=await new AgentTaskRuntime(f.ctx,f.root,actor).get(conversationId);
 const task=state.tasks.find(item=>item.taskId===state.activeTaskId)!;
 expect(task.promptJourney).toBeUndefined();
 const plan=await new PromptJourneyService(f.ctx,f.root,actor).plan({...marker,prompt:task.prompt,origin:{requestId:task.requestId,binding:state.binding,messageId:'m-chat-1'}});
 await new AgentTaskRuntime(f.ctx,f.root,actor).storePromptJourney(conversationId,task.taskId,state.revision,plan,{key:'legacy-m-chat-1',payload:{plan:plan.id}});
 expect(plan.origin.routeId).toBe('sequence-library/align-collection');
 expect(plan.steps.map(step=>step.component)).toEqual(['sequence-library','dna-alignment']);
 expect(plan.status).toBe('started');expect(plan.currentStep).toBe('step-1');
 expect(plan.origin.messageId).toBe('m-chat-1');
 // Replaying the identical request returns the stored plan unchanged: one
 // receipt identity, one plan, no duplicated steps or actions.
 await run();
 const after=await new AgentTaskRuntime(f.ctx,f.root,actor).get(conversationId);
 const afterTask=after.tasks.find(item=>item.taskId===state.activeTaskId)!;
 expect(afterTask.promptJourney!.id).toBe(plan.id);
 expect(afterTask.promptJourney!.revision).toBe(plan.revision);
 expect(afterTask.actions).toHaveLength(0);
},60000);
it('advances a step only on a verified native receipt and re-checks access on every read',async()=>{
 const f=await recordHarness();fixtures.push(f);
 const session=await libraryStart(f);
 const runtime=new AgentTaskRuntime(f.ctx,session.root,actor),journeys=new PromptJourneyService(f.ctx,session.root,actor);
 const plan=await journeys.plan({...routeArgs,destinations:['dna-alignment'],origin:{...origin,messageId:'m-flow-1'}});
 const before=await runtime.get(session.conversationId);
 await runtime.storePromptJourney(session.conversationId,session.taskId,before.revision,plan,{key:'journey-m-flow-1',payload:{plan:plan.id}});
 // Before any native save, the entry step is current and the handoff step
 // states the scientist-facing need. Nothing is completed by a plan alone.
 let progressed=await journeys.progress(session.conversationId);
 expect(progressed.plan).toBeUndefined();
 const state=await runtime.get(session.conversationId);
 expect(state.tasks.find(item=>item.taskId===session.taskId)!.promptJourney!.steps[0]!.status).toBe('current');
 // The accepted collection save is a verified native receipt: the step
 // completes with its exact-revision evidence and the handoff step becomes
 // ready without any duplicate action or job.
 const flow=await librarySaveCollection(f,session);
 const collectionId=String(object(object(flow.action.workingValues.collection).revisionRef).id);
 progressed=await journeys.progress(session.conversationId);
 expect(progressed.plan).toBeDefined();
 const saved=progressed.plan!;
 expect(saved.revision).toBe(plan.revision+1);
 expect(saved.steps[0]!.status).toBe('completed');
 expect(saved.steps[0]!.receipt).toMatchObject({recordId:collectionId,output:'collectionRevision',recordKind:'record-revision'});
 expect(saved.steps[0]!.receipt!.draftId).toBeTruthy();
 // The handoff step is now the open native work: its declared input holds a
 // verified receipt, so it carries no outstanding need.
 expect(saved.steps[1]!.status).toBe('current');
 expect(saved.steps[1]!.needs).toBeUndefined();
 expect(saved.currentStep).toBe('step-2');
 // A read with no change writes nothing: the second derivation is stable.
 const stable=await journeys.progress(session.conversationId);
 expect(stable.plan).toBeUndefined();
 // Revoked access to the pinned source removes the verified position; a
 // queued or failed engine phase never satisfies a step.
 const can=f.ctx.authorizationService.canAccess.bind(f.ctx.authorizationService);
 const spy=vi.spyOn(f.ctx.authorizationService,'canAccess').mockImplementation(async(readActor:string,action:string,record:unknown,...rest:unknown[])=>object(record).recordId===collectionId?false:can(readActor as never,action as never,record as never,...rest as never[]));
 const revoked=await journeys.progress(session.conversationId);
 expect(revoked.plan).toBeDefined();
 expect(revoked.plan!.steps[0]!.status).not.toBe('completed');
 spy.mockRestore();
 const restored=await journeys.progress(session.conversationId);
 expect(restored.plan).toBeDefined();
 expect(restored.plan!.steps[0]!.status).toBe('completed');
 // A queued engine phase never satisfies a step, even while an exact-revision
 // receipt exists: the position re-checks the live native state on every read.
 const busyState=await runtime.get(session.conversationId);
 const busyAction=busyState.tasks.find(item=>item.taskId===session.taskId)!.actions.find(action=>action.actionId===flow.action.actionId)!;
 await runtime.command(session.conversationId,{commandId:'pj-busy',expectedRevision:busyState.revision,command:{type:'update-action',taskId:session.taskId,actionId:busyAction.actionId,workingValues:{...busyAction.workingValues,execution:{phase:'queued'}}}});
 const queued=await journeys.progress(session.conversationId);
 expect(queued.plan).toBeDefined();
 expect(queued.plan!.steps[0]!.status).not.toBe('completed');
},60000);
it('persists the honest blocked position of a failed or queued current step',async()=>{
 const f=await recordHarness();fixtures.push(f);
 const session=await libraryStart(f);
 const runtime=new AgentTaskRuntime(f.ctx,session.root,actor),journeys=new PromptJourneyService(f.ctx,session.root,actor);
 const plan=await journeys.plan({...routeArgs,destinations:['dna-alignment'],origin:{...origin,messageId:'m-blocked-1'}});
 const before=await runtime.get(session.conversationId);
 await runtime.storePromptJourney(session.conversationId,session.taskId,before.revision,plan,{key:'journey-m-blocked-1',payload:{plan:plan.id}});
 const setPhase=async(execution:Record<string,unknown>)=>{
  const state=await runtime.get(session.conversationId);
  const task=state.tasks.find(item=>item.taskId===session.taskId)!;
  const action=task.actions.find(candidate=>candidate.adapterId==='sequence-library')!;
  await runtime.command(session.conversationId,{commandId:'pj-phase-'+execution.phase,expectedRevision:state.revision,command:{type:'update-action',taskId:session.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution}}});
 };
 // A failed native execution on the current step positions it honestly:
 // blocked with the native error as its reason, never a completion.
 await setPhase({phase:'failed',error:'The sequence library execution reported a failure.'});
 const failed=await journeys.progress(session.conversationId);
 expect(failed.plan).toBeDefined();
 expect(failed.plan!.status).toBe('waiting');
 expect(failed.plan!.steps[0]!.status).toBe('blocked');
 expect(failed.plan!.steps[0]!.reason).toContain('The sequence library execution reported a failure.');
 expect(failed.plan!.steps[1]!.status).toBe('waiting');
 // The blocked position survives the authoritative Ajv write and is re-read
 // from the store: the reason is persisted, not swallowed by a failed write.
 const reloaded=await runtime.get(session.conversationId);
 const stored=reloaded.tasks.find(item=>item.taskId===session.taskId)!.promptJourney!;
 expect(stored.steps[0]!.status).toBe('blocked');
 expect(stored.steps[0]!.reason).toBe(failed.plan!.steps[0]!.reason);
 expect(stored.currentStep).toBe('step-1');
 // A queued phase without a native error carries the honest default reason.
 await setPhase({phase:'queued'});
 const queued=await journeys.progress(session.conversationId);
 expect(queued.plan!.steps[0]!.status).toBe('blocked');
 expect(queued.plan!.steps[0]!.reason).toContain('has not produced a verified successful result');
 const queuedStored=(await runtime.get(session.conversationId)).tasks.find(item=>item.taskId===session.taskId)!.promptJourney!;
 expect(queuedStored.steps[0]!.reason).toBe(queued.plan!.steps[0]!.reason);
},60000);
it('never marks a describe plan as underway and never fabricates a completion',async()=>{
 const f=await recordHarness();fixtures.push(f);
 const session=await libraryStart(f);await librarySaveCollection(f,session);
 const runtime=new AgentTaskRuntime(f.ctx,session.root,actor),journeys=new PromptJourneyService(f.ctx,session.root,actor);
 const plan=await journeys.plan({...routeArgs,mode:'describe',destinations:['dna-alignment'],origin:{...origin,messageId:'m-describe-1'}});
 const before=await runtime.get(session.conversationId);
 await runtime.storePromptJourney(session.conversationId,session.taskId,before.revision,plan,{key:'journey-m-describe-1',payload:{plan:plan.id}});
 // The completed native save is still positioned honestly, but a proposal is
 // never labeled as underway and never receives a completion receipt.
 const progressed=await journeys.progress(session.conversationId);
 expect(progressed.plan).toBeDefined();
 expect(progressed.plan!.status).toBe('planned');
 expect(progressed.plan!.currentStep).toBeUndefined();
 expect(progressed.plan!.steps[0]!.status).toBe('completed');
 expect(progressed.plan!.steps[0]!.receipt).toBeDefined();
 expect(progressed.plan!.steps[1]!.status).toBe('expected');
 expect(contentHash(progressed.plan!.steps[1]!.receipt??null)).toBe(contentHash(null));
},60000);