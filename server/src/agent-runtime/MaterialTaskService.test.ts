import {vendorReview} from './vendorReviewFixture.js';
import {expectControllerJourney} from '../contracts/journeyAdoptionHarness.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { recordHarness, create } from '../contracts/recordHarness.js';
import { CreationJourneyCheckpoint } from '../ai-threads/CreationJourneyCheckpoint.js';
import { AiThreadStore } from '../ai-threads/AiThreadStore.js';
import { AgentTaskRuntime } from './AgentTaskRuntime.js';
import { MaterialTaskService } from './MaterialTaskService.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import { nounCreateJourneyForCandidate } from '../compiler/journey/journeyDeclarationDoors.js';
import { deriveContextCacheKey } from '../ai/systemPrompt.js';
import { clearHeldShorthandIntent, holdShorthandIntent, peekHeldShorthandIntent, parseShorthandForChat, factRequestId, foldAnswersIntoShorthand, compileShorthandDeterministically, composeLabwareHintLookupWithDeck, shorthandResultFromCompile } from '../ai/shorthandChat.js';
import type { AgentResult, EditorContext, AgentClarificationAnswer } from '../ai/types.js';
import { object } from '../revisions/RecordRevisionService.js';

const actor = 'USR-CONTRACT', roots: Array<Awaited<ReturnType<typeof recordHarness>>> = [], keys: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); keys.splice(0).forEach(clearHeldShorthandIntent); await Promise.all(roots.splice(0).map(h => h.close())); });
async function setup(reason = 'unknown-noun', unresolvedCarrier=false) {
  const h = await recordHarness(); roots.push(h);
  const root = join(h.root, 'var', 'ai-threads');
  await create(h.ctx, 'event-graph', { kind: 'event-graph', id: 'EVG-TASK', name: 'Original graph', events: [], labwares: [] });
  await create(h.ctx, 'run', { kind: 'run', recordId: 'RUN-TASK', title: 'Original run', status: 'planned', methodEventGraphId: 'EVG-TASK', createdBy: actor });
  if(!unresolvedCarrier)await create(h.ctx, 'material', { kind: 'material', id: 'MAT-CARRIER', name: 'Task solvent fixture', domain: 'chemical' });
  const context: EditorContext = { runId: 'RUN-TASK', eventGraphId: 'EVG-TASK', labwares: [{ labwareId: 'plate1', name: 'plate1', labwareType: 'plate_96' }], eventSummary: '', vocabPackId: 'general', availableVerbs: [], selectedWells: { labwareId: 'plate1', wells: ['E4','F5'] }, journeyThread: { endpoint: 'event-editor', threadId: 'material-task-thread', scope: 'RUN-TASK', messageId: 'original-request', originRoute: '/runs/RUN-TASK' } };
  const yaml = 'intentId: compound-task\nactions:\n  - action: add_material\n    labware: plate1\n    volumeUl: 1\n    targetWells: [E4, F5]\n    composition:\n      - material: reagent\n        role: solute\n        concentration: {value: 1, unit: mM}\n      - material: Task solvent fixture\n        role: solvent\n  - action: incubate\n    labware: plate1\n    duration: PT7M\n    temperatureC: 29\n';
  const fact = { label: 'reagent', reason, actionLocation: { actionIndex: 0, action: 'add_material' as const, argument: 'composition' }, journey: nounCreateJourneyForCandidate('reagent', reason)! };
  const key = deriveContextCacheKey('run-workspace', context); keys.push(key);
  const other={...fact,label:'Task solvent fixture',reason:'unknown-noun',journey:nounCreateJourneyForCandidate('Task solvent fixture','unknown-noun')!};
  holdShorthandIntent(key, { yaml, doc: parseShorthandForChat(yaml), clarifications: [fact,...(unresolvedCarrier?[other]:[])] });
  const request = { id: factRequestId(fact), kind: 'material' as const, prompt: 'Clarify reagent', origin: 'harness' as const, menuProvider: '/m' as const, options: [], journey: fact.journey, ...(reason === 'unknown-noun' ? { absence: { mention: 'reagent', reason: 'Missing' } } : {}) };
  const result: AgentResult = { success: true, events: [], notes: [], toolCalls: [], clarificationRequests: [request,...(unresolvedCarrier?[{...request,id:factRequestId(other),journey:other.journey,absence:{mention:other.label,reason:'Missing'}}]:[])] };
  const checkpoints = new CreationJourneyCheckpoint(root, h.ctx.store);
  await checkpoints.capture(actor, 'Add 1 uL of 1 mM reagent in Task solvent fixture; then incubate.', 'run-workspace', context, result);
  const checkpoint = result.clarificationRequests![0]!.pendingCheckpoint!;
  const compile = vi.fn(async (prompt: string, restored: EditorContext, answers: AgentClarificationAnswer[]) => {
    expect(prompt).toBe('Add 1 uL of 1 mM reagent in Task solvent fixture; then incubate.');
    expect(restored.selectedWells).toEqual(context.selectedWells);
    const folded = foldAnswersIntoShorthand(peekHeldShorthandIntent(key)!, answers)!;
    const answeredSlots = await Promise.all(folded.bindings.map(async binding => {
      const record = (await h.ctx.store.get(binding.ref.replace(/^local:/, '')))!;
      return { label: binding.label, recordId: record.recordId, recordLabel: String(record.payload.name) };
    }));
    const compiled = await compileShorthandDeterministically(folded.doc, { store: h.ctx.store, answeredSlots, searchLabwareByHint: composeLabwareHintLookupWithDeck(restored.labwares, undefined) });
    if(!unresolvedCarrier)expect(compiled?.outcome, JSON.stringify(compiled)).toBe('complete');
    return shorthandResultFromCompile(compiled!, folded.yaml, 'Original instruction continued', restored.labwares);
  });
  const make = () => new MaterialTaskService(h.ctx, root, actor, compile);
  const start = () => make().start({ checkpoint, requestId: request.id, doorId: 'add-from-vendor-or-ontology' });
  const graph = await h.ctx.store.get('EVG-TASK');
  return { ...h, root, key, context, checkpoint, compile, make, start, graph };
}


// A separate material commit changes HEAD for every read. Compare all
// graph fields including the record's own content and revision hashes.
async function expectUnchangedGraph(f:Awaited<ReturnType<typeof setup>>){
  const current=await f.ctx.store.get('EVG-TASK')
  expect(current).toEqual({...f.graph,meta:{...f.graph!.meta,gitCommit:current?.meta?.gitCommit}})
}

describe('conversation-owned material acquisition', () => {
  it('saves partial material intake and resumes the original request without requiring a product output',async()=>{
    const f=await setup(),opened=await f.start(),task=opened.state.tasks[0]!,action=task.actions[0]!,review=await vendorReview(f,true);
    await f.make().update(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,workingValues:{},review});
    expect((await f.make().review(opened.state.conversationId))!.compiled.result).toMatchObject({intakeKind:'material'});
    const continued=await f.make().save(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,review});
    await expectControllerJourney(f.ctx,f.root,actor,continued,'material-acquisition');
    const saved=continued.state.tasks[0]!.actions[0]!;
    expect(saved.status).toBe('consumed');expect(saved.boundResult?.references.material).toBeDefined();expect(saved.boundResult?.references.product).toBeUndefined();
    expect(saved.continuation?.result).toMatchObject({success:true});
    expect(await f.ctx.store.list({kind:'vendor-product'})).toHaveLength(0);await expectUnchangedGraph(f);
  });
  it('returns a refused pre-write save to editable review and continues after a real recheck',async()=>{
    const f=await setup(),opened=await f.start(),task=opened.state.tasks[0]!,action=task.actions[0]!,review=await vendorReview(f);
    await f.make().update(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,workingValues:{},review});
    const source=(await f.ctx.store.get('VPDF-TASK'))!;
    await f.ctx.store.update({envelope:{...source,payload:{...object(source.payload),title:'Changed after review'}}});
    await expect(f.make().save(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,review})).rejects.toThrow(/changed/i);
    const blocked=await f.make().get(opened.state.conversationId);
    expect(blocked.state.tasks[0]!.actions[0]!.status).toBe('pending');
    expect((await f.make().review(opened.state.conversationId))!.compiled.canAccept).toBe(false);
    expect(await f.ctx.store.list({kind:'vendor-product'})).toHaveLength(0);
    const native=(await f.ctx.store.get(review.draftId))!;
    const rechecked=await new FormDraftService(f.ctx,actor).compile({...object(native.payload.input),draftId:review.draftId,revision:review.revision});
    expect(rechecked.canAccept,JSON.stringify(rechecked.diagnostics)).toBe(true);
    const reference={draftId:rechecked.draftId,revision:rechecked.revision,reviewHash:rechecked.reviewHash};
    await f.make().update(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,workingValues:{},review:reference});
    const continued=await f.make().save(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,review:reference});
    expect(continued.state.tasks[0]!.actions[0]!.status).toBe('consumed');
    await expectUnchangedGraph(f);
  });
  it('resolves two missing ingredients in separate interactions while retaining the first answer across restart',async()=>{
    const f=await setup('unknown-noun',true),opened=await f.start(),task=opened.state.tasks[0]!,action=task.actions[0]!;
    await create(f.ctx,'material',{kind:'material',id:'MAT-FIRST',name:'Reagent',domain:'chemical'});
    const first=await f.make().select(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,recordId:'MAT-FIRST'});
    const result=first.state.tasks[0]!.actions[0]!.continuation!.result as AgentResult;
    const next=result.clarificationRequests!.find(request=>request.journey)!;
    const second=await f.make().start({checkpoint:f.checkpoint,requestId:next.id,doorId:'add-from-vendor-or-ontology'});
    const secondAction=second.state.tasks[0]!.actions.at(-1)!;
    expect(secondAction.input.query).toBe('Task solvent fixture');
    await create(f.ctx,'material',{kind:'material',id:'MAT-SECOND',name:'Task solvent fixture',domain:'chemical'});
    clearHeldShorthandIntent(f.key);
    const finished=await f.make().select(opened.state.conversationId,{taskId:task.taskId,actionId:secondAction.actionId,recordId:'MAT-SECOND'});
    const final=finished.state.tasks[0]!.actions.at(-1)!.continuation!.result as AgentResult;
    expect(final.events.filter(event=>event.event_type==='add_material')).toHaveLength(2);
    const composition=object(final.events.find(event=>event.event_type==='add_material')!.details).composition_snapshot as unknown[];
    expect(composition.map(entry=>object(object(entry).component_ref).id)).toEqual(['MAT-FIRST','MAT-SECOND']);
    await expectUnchangedGraph(f);
  });
  it('keeps an unfinished paste across restart and refuses a late download review until the pasted source is extracted',async()=>{
    const f=await setup(),opened=await f.start(),task=opened.state.tasks[0]!,action=task.actions[0]!,review=await vendorReview(f);
    const pastedSource={text:'CAS 67-68-5',url:'https://vendor.example/specifications'};
    await f.make().update(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pastedSource,paused:true}});
    await f.make().linkReview(opened.state.conversationId,task.taskId,action.actionId,review,{vendorCandidate:{url:'https://vendor.example/reagent'}});
    const pending=(await f.make().get(opened.state.conversationId)).state.tasks[0]!.actions[0]!;
    expect(pending.workingValues.pastedSource).toEqual(pastedSource);expect(pending.review).toBeUndefined();
    await f.make().linkReview(opened.state.conversationId,task.taskId,action.actionId,review,{pastedSource:null,paused:true,vendorCandidate:{url:'https://vendor.example/reagent'}});
    const ready=(await f.make().get(opened.state.conversationId)).state.tasks[0]!.actions[0]!;
    expect(ready.workingValues.pastedSource).toBeNull();expect(ready.review).toMatchObject({draftId:review.draftId});
    expect(await f.ctx.store.list({kind:'vendor-product'})).toHaveLength(0);
  });
  it('reuses a review when two browser requests overlap extraction and restores edited mappings without accepting',async()=>{
    const f=await setup(),opened=await f.start(),task=opened.state.tasks[0]!,action=task.actions[0]!,review=await vendorReview(f);
    const work=vi.fn(async()=>{await f.make().linkReview(opened.state.conversationId,task.taskId,action.actionId,review,{vendorCandidate:{url:'https://vendor.example/reagent'},mappings:[{factId:'F0',field:'material_name',value:'Edited reagent'}]});return f.make().review(opened.state.conversationId)});
    await Promise.all([f.make().acquire(opened.state.conversationId,task.taskId,action.actionId,true,work),f.make().acquire(opened.state.conversationId,task.taskId,action.actionId,true,work)]);
    expect(work).toHaveBeenCalledTimes(1);
    const restored=await f.make().review(opened.state.conversationId);
    expect(restored!.suggestedMappings).toEqual([{factId:'F0',field:'material_name',value:'Edited reagent'}]);
    expect(await f.ctx.store.list({kind:'vendor-product'})).toHaveLength(0);
  });
  it('recognizes a saved event graph after an interrupted final acknowledgement and does not offer the old preview again',async()=>{
    const f=await setup(),opened=await f.start(),task=opened.state.tasks[0]!,action=task.actions[0]!;
    await create(f.ctx,'material',{kind:'material',id:'MAT-SELECTED',name:'Reagent',domain:'chemical'});
    const continued=await f.make().select(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,recordId:'MAT-SELECTED'});
    const result=continued.state.tasks[0]!.actions[0]!.continuation!.result as AgentResult;
    const saved=await f.ctx.store.update({envelope:{...f.graph!,payload:{...object(f.graph!.payload),events:result.events}}});
    expect(saved.success,JSON.stringify(saved)).toBe(true);
    expect((await f.make().get(opened.state.conversationId)).state.activeTaskId).toBeNull();
    expect(f.compile).toHaveBeenCalledTimes(1);
  });
  it.each(['unknown-noun','ambiguous-noun'])('parks %s before projection and continues the actual compound request after a reviewed save',async reason=>{
    const f=await setup(reason);
    expect(f.checkpoint).toBeDefined();
    const opened=await f.start(), task=opened.state.tasks[0]!, action=task.actions[0]!;
    expect(action.status).toBe('pending');
    expect(opened.projection.route).toContain('/ingestion/materials?');
    expect(opened.projection.route).not.toContain('pendingCheckpoint');
    const review=await vendorReview(f);
    await f.make().update(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,workingValues:{vendorCandidate:{url:'https://vendor.example/reagent',title:'Reagent'}},review});
    clearHeldShorthandIntent(f.key);
    const finished=await f.make().save(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,review});
    expect(finished.projection.route).toContain('/runs/RUN-TASK');
    const continuation=finished.state.tasks[0]!.actions[0]!.continuation!;
    expect(finished.state.tasks[0]!.actions[0]!.boundResult).toMatchObject({type:'MaterialReference',stage:'saved',references:{material:{recordKind:'material'},product:{recordKind:'vendor-product'}}});
    const result=continuation.result as AgentResult;
    expect(result.events.filter(event=>event.event_type==='add_material').map(event=>object(event.details).well)).toEqual(['E4','F5']);
    expect(result.events.some(event=>event.event_type==='incubate')).toBe(true);
    await expectUnchangedGraph(f);
    const again=await f.make().advance(opened.state.conversationId,{taskId:task.taskId});
    expect(again.state).toEqual(finished.state);
    expect(f.compile).toHaveBeenCalledTimes(1);
    const transcript=await new AiThreadStore({rootDir:f.root}).getThread(actor,'event-editor','RUN-TASK','material-task-thread');
    expect(transcript.messages.filter(message=>message.metadata?.agentTaskDelivery)).toHaveLength(1);
  });
  it('recovers a native save completed before the browser or task result received its receipt',async()=>{
    const f=await setup(),opened=await f.start(), task=opened.state.tasks[0]!,action=task.actions[0]!,review=await vendorReview(f);
    await f.make().update(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,workingValues:{packageSize:'5 g',ontologyLinks:[]},review});
    const runtime=new AgentTaskRuntime(f.ctx,f.root,actor);
    const state=await runtime.get(opened.state.conversationId);
    await runtime.command(state.conversationId,{commandId:'begin-save-before-crash',expectedRevision:state.revision,command:{type:'begin-save',taskId:task.taskId,actionId:action.actionId}});
    const accepted=await new FormDraftService(f.ctx,actor).accept(review);
    const products=await f.ctx.store.list({kind:'vendor-product'});
    clearHeldShorthandIntent(f.key);
    const restored=await f.make().advance(state.conversationId,{taskId:task.taskId});
    // The transaction receipt accompanies accept. The resumed action holds
    // the compiler result, without the HTTP transaction envelope.
    const {transaction,...result}=accepted
    expect(transaction).toMatchObject({status:'committed',receipt:{commit:expect.any(String)}})
    expect(restored.state.tasks[0]!.actions[0]).toMatchObject({status:'consumed',workingValues:{packageSize:'5 g'},resolvedResult:result});
    expect(await f.ctx.store.list({kind:'vendor-product'})).toEqual(products);
    await expectUnchangedGraph(f);
  });
  it('blocks continuation when a selected result changed before the server could compile it',async()=>{
    const f=await setup(),opened=await f.start(),task=opened.state.tasks[0]!,action=task.actions[0]!;
    const selected=await create(f.ctx,'material',{kind:'material',id:'MAT-CHANGED-RESULT',name:'Reagent',domain:'chemical'}),runtime=new AgentTaskRuntime(f.ctx,f.root,actor);
    await runtime.command(opened.state.conversationId,{commandId:'selected-before-disconnect',expectedRevision:opened.state.revision,command:{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'selection',records:[{recordId:selected.recordId,revision:selected.meta!.contentSha!}]}}});
    await f.ctx.store.update({envelope:{...selected,payload:{...object(selected.payload),name:'Replaced after selection'}}});
    await expect(f.make().advance(opened.state.conversationId,{taskId:task.taskId})).rejects.toThrow(/changed/);expect(f.compile).not.toHaveBeenCalled();await expectUnchangedGraph(f);
  });
  it('rejects a product without a material identity before remembering any alias',async()=>{
    const f=await setup(),opened=await f.start(),task=opened.state.tasks[0]!,action=task.actions[0]!;
    const definition=await create(f.ctx,'labware-definition',{kind:'labware-definition',id:'LWD-WRONG-LAYER',display_name:'Fixture labware',unanchored_reason:'Test fixture'});
    const product=await create(f.ctx,'vendor-product',{kind:'vendor-product',id:'VPR-WRONG-LAYER',name:'Unrelated product',vendor:'Fixture supplier',catalog_number:'WRONG',labware_definition_ref:{kind:'record',id:definition.recordId,type:'labware-definition'}});
    await expect(f.make().select(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,recordId:product.recordId})).rejects.toThrow(/material/);
    expect(await f.ctx.store.get(product.recordId)).toEqual(product);expect(f.compile).not.toHaveBeenCalled();
  });
  it('recovers compilation persisted before result consumption without recompiling or duplicating the dialogue',async()=>{
    const f=await setup(),opened=await f.start(),task=opened.state.tasks[0]!,action=task.actions[0]!;
    await create(f.ctx,'material',{kind:'material',id:'MAT-SELECTED',name:'Reagent',domain:'chemical'});
    const real=AgentTaskRuntime.prototype.command;
    const interrupt=vi.spyOn(AgentTaskRuntime.prototype,'command').mockImplementation(async function(id,raw){
      if((raw as any).command.type==='consume-result')throw new Error('Simulated restart before consumption');
      return real.call(this,id,raw);
    });
    await expect(f.make().select(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,recordId:'MAT-SELECTED'})).rejects.toThrow('Simulated restart');
    interrupt.mockRestore(); clearHeldShorthandIntent(f.key);
    await f.make().advance(opened.state.conversationId,{taskId:task.taskId});
    expect(f.compile).toHaveBeenCalledTimes(1);
    const transcript=await new AiThreadStore({rootDir:f.root}).getThread(actor,'event-editor','RUN-TASK','material-task-thread');
    expect(transcript.messages.filter(message=>message.metadata?.agentTaskDelivery)).toHaveLength(1);
  });
  it('rejects unbound doors, wrong tasks, invalid selections and stale origins without navigating or applying events',async()=>{
    const f=await setup();
    await expect(f.make().start({requestId:'missing-bookmark',doorId:'add-from-vendor-or-ontology'})).rejects.toMatchObject({status:400});
    const opened=await f.start(),task=opened.state.tasks[0]!,action=task.actions[0]!;
    await expect(f.make().select(opened.state.conversationId,{taskId:'wrong-task',actionId:action.actionId,recordId:'MAT-CARRIER'})).rejects.toMatchObject({status:409});
    await expect(f.make().select(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,recordId:'EVG-TASK'})).rejects.toMatchObject({status:422});
    await f.ctx.store.update({envelope:{...f.graph!,payload:{...f.graph!.payload,name:'Changed while away'}}});
    await expect(f.make().select(opened.state.conversationId,{taskId:task.taskId,actionId:action.actionId,recordId:'MAT-CARRIER'})).rejects.toThrow(/changed|restor/i);
    expect(f.compile).not.toHaveBeenCalled();
  });
});

it.runIf(process.env.CHAT_BASELINE_BROWSER==='1').each(['existing','reviewed'] as const)(
  'shares pinned material evidence between Chromium and a terminal client (%s)',async source=>{
    const {chromium}=await import('playwright');
    const {default:Fastify}=await import('fastify');
    const {registerMaterialTaskRoutes}=await import('../api/routes/material-tasks.js');
    const f=await setup(),opened=await f.start(),task=opened.state.tasks[0]!;
    const id=opened.state.conversationId,scope={taskId:task.taskId,actionId:task.actions[0]!.actionId};
    const app=Fastify(),browser=await chromium.launch({headless:true});
    try{
      const identity={resolveRequestUser:async(req:{headers:Record<string,unknown>})=>({userId:req.headers['x-cl-session']==='fixture'?actor:null})};
      registerMaterialTaskRoutes(app,{...f.ctx,localIdentityService:identity as typeof f.ctx.localIdentityService},f.root,()=>f.compile);
      const origin=await app.listen({host:'127.0.0.1',port:0}),headers={'x-cl-session':'fixture','content-type':'application/json'};
      const url=origin+'/agent/material-tasks/'+id,operation=origin+'/agent/interactions/'+id;
      const page=await browser.newPage({extraHTTPHeaders:headers});
      await page.goto(url);
      expect((await fetch(url)).status).toBe(401);
      if(source==='existing'){
        await create(f.ctx,'material',{kind:'material',id:'MAT-EXISTING',name:'Reagent',domain:'chemical'});
        const response=await page.evaluate(async ({operation,scope})=>{
          const r=await fetch(operation+'/select',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...scope,recordId:'MAT-EXISTING'})});
          return {ok:r.ok,body:await r.text()};
        },{operation,scope});
        expect(response.ok,response.body.slice(0,300)).toBe(true);
      }else{
        const review=await vendorReview(f,true);
        await f.make().update(id,{...scope,workingValues:{},review});
        const save=(reviewHash:string)=>fetch(operation+'/save',{method:'POST',headers,body:JSON.stringify({...scope,review:{...review,reviewHash}})});
        expect((await save('forged')).ok).toBe(false);
        const saved=await save(review.reviewHash);
        expect(saved.ok,(await saved.text()).slice(0,300)).toBe(true);
      }
      const terminal=(await (await fetch(url,{headers})).json()).state.tasks[0].actions[0];
      const web=await page.evaluate(async url=>(await (await fetch(url)).json()).state.tasks[0].actions[0],url);
      expect(web.status).toBe('consumed');
      expect(web.boundResult.references.material).toBeDefined();
      expect(web.boundResult).toEqual(terminal.boundResult);
      expect(web.continuation.result).toEqual(terminal.continuation.result);
      expect(f.compile).toHaveBeenCalledTimes(1);
      await expectUnchangedGraph(f);
    }finally{await browser.close();await app.close()}
  },60000);
