import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { recordHarness, create } from '../contracts/recordHarness.js';
import { AiThreadStore } from '../ai-threads/AiThreadStore.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import { token } from '../revisions/RecordRevisionService.js';
import { AgentTaskRuntime } from './AgentTaskRuntime.js';
import type { RuntimeCommand, ConversationBinding } from './types.js';

const actor = 'USR-CONTRACT';
const binding: ConversationBinding = { endpoint: 'event-editor', scope: 'RUN-TASK', threadId: 'thread-task' };
const roots: Array<Awaited<ReturnType<typeof recordHarness>>> = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(h => h.close())); });
async function setup() {
  const h = await recordHarness(); roots.push(h);
  const root = join(h.root, 'var', 'ai-threads');
  const make = (user = actor) => new AgentTaskRuntime(h.ctx, root, user);
  const runtime = make(), state = await runtime.attach({ binding });
  const conversationId = state.conversationId;
  async function send(command: RuntimeCommand, instance = runtime, commandId = randomUUID()) {
    const latest = await instance.get(conversationId);
    return instance.command(conversationId, { commandId, expectedRevision: latest.revision, command });
  }
  const start = async () => (await send({ type: 'start-task', requestId: 'request-1', prompt: 'Add reagent, then incubate.', context: { runId: 'RUN-TASK', selectedWells: ['E4', 'F5'] }, intent: { actions: [{ action: 'add_material' }, { action: 'incubate' }] } })).state.activeTaskId!;
  const ask = (taskId: string, actionId = 'tool-call-1') => send({ type: 'request-action', taskId, actionId, capabilityId: 'journey.material-library-search', surfaceId: 'find', input: { query: 'reagent' } });
  return { ...h, root, make, runtime, conversationId, send, start, ask };
}

describe('durable conversation task runtime', () => {
  it('attaches once without copying the transcript or coupling identity to a page', async () => {
    const f = await setup();
    const threads = new AiThreadStore({ rootDir: f.root });
    await threads.append(actor, binding.endpoint, { message: { role: 'user', content: 'Original dialogue' } }, binding.scope, binding.threadId);
    const before = await threads.getThread(actor, binding.endpoint, binding.scope, binding.threadId);
    const taskId = await f.start(); await f.ask(taskId);
    const edited = { package: '5 g', ontologyLinks: [{ role: 'identity', id: 'TEST:1' }] };
    await f.send({ type: 'update-action', taskId, actionId: 'tool-call-1', workingValues: edited });
    const restored = await f.make().attach({ binding });
    expect(restored.conversationId).toBe(f.conversationId);
    expect(restored.tasks[0]).toMatchObject({ taskId, prompt: 'Add reagent, then incubate.', context: { selectedWells: ['E4', 'F5'] }, intent: { actions: [{ action: 'add_material' }, { action: 'incubate' }] }, actions: [{ workingValues: edited }] });
    expect(restored).not.toHaveProperty('messages');
    expect(await threads.getThread(actor, binding.endpoint, binding.scope, binding.threadId)).toEqual(before);
    expect((await f.runtime.attach({ binding: { ...binding, threadId: 'other-thread' } })).conversationId).not.toBe(f.conversationId);
  });

  it('durably records a result separately from consumption and leaves scientific records unchanged', async () => {
    const f = await setup(), taskId = await f.start(); await f.ask(taskId);
    const record = await create(f.ctx, 'material', { kind: 'material', id: 'MAT-TASK', name: 'Task fixture', domain: 'chemical' });
    const before = await f.ctx.store.list({});
    const result = { kind: 'selection' as const, records: [{ recordId: record.recordId, revision: token(record)! }] };
    const recorded = await f.send({ type: 'record-result', taskId, actionId: 'tool-call-1', result });
    expect(recorded.state.tasks[0]?.status).toBe('ready');
    const reopened = f.make();
    expect((await reopened.get(f.conversationId)).tasks[0]?.actions[0]?.result).toEqual(result);
    const consumed = await f.send({ type: 'consume-result', taskId, actionId: 'tool-call-1' }, reopened, 'consume-once');
    expect(consumed.state.tasks[0]).toMatchObject({ status: 'active', actions: [{ status: 'consumed', result }] });
    expect(consumed.state.tasks[0]?.currentActionId).toBeUndefined();
    await expect(f.send({ type: 'consume-result', taskId, actionId: 'tool-call-1' })).rejects.toMatchObject({ status: 409 });
    await f.send({ type: 'complete-task', taskId });
    expect((await f.make().get(f.conversationId)).activeTaskId).toBeNull();
    expect(await f.ctx.store.list({})).toEqual(before);
  });

  it('reuses command receipts across restart, rejects changed keys and prevents stale-device writes', async () => {
    const f = await setup();
    const command = { type: 'start-task' as const, requestId: 'request-1', prompt: 'Original', context: {} };
    const request = { commandId: 'first-command', expectedRevision: 0, command };
    const first = await f.runtime.command(f.conversationId, request);
    const replay = await f.make().command(f.conversationId, request);
    expect(replay).toEqual({ state: first.state, replayed: true });
    await f.ask(first.state.activeTaskId!);
    const current = await f.runtime.get(f.conversationId);
    expect(await f.make().command(f.conversationId, request)).toEqual({ state: current, replayed: true });
    await expect(f.runtime.command(f.conversationId, { ...request, command: { ...command, prompt: 'Different' } })).rejects.toMatchObject({ status: 409 });
    await expect(f.runtime.command(f.conversationId, { ...request, commandId: 'stale-phone' })).rejects.toMatchObject({ status: 409 });
    expect((await f.runtime.get(f.conversationId)).tasks).toHaveLength(1);
  });

  it('serializes competing commands from separate instances and repeated identical submissions', async () => {
    const f = await setup(), taskId = await f.start();
    const revision = (await f.runtime.get(f.conversationId)).revision;
    const command = { type: 'set-intent' as const, taskId, intent: { changed: true } };
    const requests = [f.runtime, f.make()].map((runtime, index) => runtime.command(f.conversationId, { commandId: 'race-' + index, expectedRevision: revision, command }));
    const results = await Promise.allSettled(requests);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toEqual([expect.objectContaining({ reason: expect.objectContaining({ status: 409 }) })]);
    const next = (await f.runtime.get(f.conversationId)).revision;
    const identical = { commandId: 'identical', expectedRevision: next, command };
    const duplicated = await Promise.all([f.runtime.command(f.conversationId, identical), f.make().command(f.conversationId, identical)]);
    expect(duplicated.map(result => result.replayed).sort()).toEqual([false, true]);
    expect(duplicated[0]?.state.revision).toBe(next + 1);
  });

  it('rejects unknown declarations, wrong tasks/actions and stale or unavailable selections', async () => {
    const f = await setup(), taskId = await f.start();
    for (const changed of [{ capabilityId: 'invented-capability' }, { surfaceId: 'invented-surface' }])
      await expect(f.send({ type: 'request-action', taskId, actionId: 'tool-call-1', capabilityId: 'journey.material-library-search', surfaceId: 'find', input: {}, ...changed })).rejects.toMatchObject({ status: 422 });
    await f.ask(taskId);
    await expect(f.ask(taskId, 'another-action')).rejects.toMatchObject({ status: 409 });
    for (const [wrongTask, wrongAction] of [[taskId, 'another-action'], ['another-task', 'tool-call-1']])
      await expect(f.send({ type: 'record-result', taskId: wrongTask!, actionId: wrongAction!, result: { kind: 'failed', message: 'Unavailable' } })).rejects.toMatchObject({ status: 409 });
    const record = await create(f.ctx, 'material', { kind: 'material', id: 'MAT-TASK', name: 'Task fixture', domain: 'chemical' });
    for (const entry of [{ recordId: 'MAT-ABSENT', revision: 'missing' }, { recordId: record.recordId, revision: 'stale' }])
      await expect(f.send({ type: 'record-result', taskId, actionId: 'tool-call-1', result: { kind: 'selection', records: [entry] } })).rejects.toMatchObject({ status: 409 });
    expect((await f.runtime.get(f.conversationId)).tasks[0]?.status).toBe('waiting');
  });

  it('verifies the linked native review and only records its server-stored accepted result', async () => {
    const f = await setup(), taskId = await f.start(); await f.ask(taskId);
    await create(f.ctx, 'protocol', { kind: 'protocol', recordId: 'PRT-TASK', title: 'Task protocol', steps: [{ stepId: 'one', label: 'One', ordinal: 1, kind: 'other', description: 'Count the fixture.', intent: { semanticVerb: { canonical: 'count' } } }] });
    await create(f.ctx, 'planned-run', { kind: 'planned-run', recordId: 'PLR-TASK', title: 'Task run', sourceType: 'protocol', sourceRef: { kind: 'record', type: 'protocol', id: 'PRT-TASK' }, state: 'ready' });
    const service = new FormDraftService(f.ctx, actor);
    const draft = await service.compile({ adapter: 'workstate', intent: { operation: 'compose-workstate', tabs: [{ surface: 'run-plan', target: { recordId: 'PLR-TASK' } }] } });
    expect(draft.canAccept, JSON.stringify(draft.diagnostics)).toBe(true);
    const review = { draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash };
    await expect(f.send({ type: 'record-result', taskId, actionId: 'tool-call-1', result: { kind: 'accepted-draft', review } })).rejects.toMatchObject({ status: 409 });
    await expect(f.send({ type: 'update-action', taskId, actionId: 'tool-call-1', workingValues: {}, review: { ...review, reviewHash: '0'.repeat(64) } })).rejects.toMatchObject({ status: 409 });
    await f.send({ type: 'update-action', taskId, actionId: 'tool-call-1', workingValues: {}, review });
    const command = { type: 'record-result' as const, taskId, actionId: 'tool-call-1', result: { kind: 'accepted-draft' as const, review } };
    await expect(f.send(command)).rejects.toMatchObject({ status: 409 });
    const accepted = await service.accept(review);
    const before = await f.ctx.store.list({});
    await expect(f.send({ ...command, result: { ...command.result, review: { ...review, revision: review.revision + 1 } } })).rejects.toMatchObject({ status: 409 });
    const recorded = await f.send(command);
    expect(accepted.transaction).toMatchObject({status:'committed'});
    expect(recorded.state.tasks[0]?.actions[0]?.resolvedResult).toEqual(draft.result);
    await f.send({ type: 'cancel-task', taskId, reason: 'Stop this task after saving the reviewed result' });
    expect((await f.ctx.store.get(draft.draftId))!.payload.status).toBe('accepted');
    expect(await f.ctx.store.list({})).toEqual(before);
  });

  it('rejects a private selection and a native review owned by another actor', async () => {
    const f = await setup(), taskId = await f.start(); await f.ask(taskId);
    await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-OTHER', username: 'other', displayName: 'Other', email: 'other@example.test', status: 'active' });
    const record = await create(f.ctx, 'material', { kind: 'material', id: 'MAT-PRIVATE', name: 'Private fixture', domain: 'chemical' });
    await f.ctx.authorizationService.ensureOwnerPolicy(record, 'USR-OTHER');
    await expect(f.send({ type: 'record-result', taskId, actionId: 'tool-call-1', result: { kind: 'selection', records: [{ recordId: record.recordId, revision: token(record)! }] } })).rejects.toMatchObject({ status: 403 });
    const service = new FormDraftService(f.ctx, 'USR-OTHER');
    const draft = await service.compile({ adapter: 'workstate', intent: { operation: 'compose-workstate', tabs: [] } });
    const review = { draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash };
    await expect(f.send({ type: 'update-action', taskId, actionId: 'tool-call-1', workingValues: {}, review })).rejects.toMatchObject({ status: 403 });
  });

  it.each(['failed', 'cancelled'] as const)('keeps a %s result available to the agent and retains cancelled task history', async kind => {
    const f = await setup(), taskId = await f.start(); await f.ask(taskId);
    await f.send({ type: 'record-result', taskId, actionId: 'tool-call-1', result: kind === 'failed' ? { kind, message: 'Network unavailable' } : { kind, reason: 'Scientist cancelled search' } });
    expect((await f.make().get(f.conversationId)).tasks[0]).toMatchObject({ status: 'ready', actions: [{ result: { kind } }] });
    await f.send({ type: 'cancel-task', taskId, reason: 'Work deferred' });
    const next = await f.send({ type: 'start-task', requestId: 'request-2', prompt: 'New request', context: {} });
    expect(next.state.tasks).toHaveLength(2);
    expect(next.state.tasks[0]).toMatchObject({ status: 'cancelled', reason: 'Work deferred' });
  });

  it('isolates actors, refuses traversal and surfaces corrupt state without replacing it', async () => {
    const f = await setup(); await f.start();
    await expect(f.make('USR-OTHER').get(f.conversationId)).rejects.toMatchObject({ status: 404 });
    await expect(f.runtime.get('../outside')).rejects.toMatchObject({ status: 400 });
    await expect(f.runtime.attach({ binding: { ...binding, threadId: '..' } })).rejects.toMatchObject({ status: 400 });
    const path = join(f.root, '_tasks', actor, f.conversationId + '.json');
    const invalid = '{interrupted file'; await writeFile(path, invalid);
    await expect(f.make().get(f.conversationId)).rejects.toMatchObject({ status: 503 });
    await expect(f.make().attach({ binding })).rejects.toMatchObject({ status: 503 });
    expect(await readFile(path, 'utf8')).toBe(invalid);
  });
});

it('persists a reviewed plan across reloads and rejects stale edits or out-of-order execution',async()=>{
  const {runtime,conversationId:id,make}=await setup()
  const prompt='/plan Review documents'
  const turn={requestId:'request-one',messageId:'one',phase:'compiling' as const,requestHash:'hash',sources:[],prompt}
  const start=await runtime.beginChat(id,{requestId:turn.requestId,prompt,context:{conversationProjectId:'STU-TEST'},turn})
  const taskId=start.activeTaskId!
  const saved=await runtime.finishChat(id,taskId,{deliveryId:'one-reply',prompt,result:{success:true,planTitles:['Read','Summarize']}})
  const cmd={taskId,expectedRevision:saved.revision}
  const paused=await runtime.updatePlan(id,{...cmd,command:'pause'})
  await expect(runtime.updatePlan(id,{...cmd,command:'cancel'})).rejects.toThrow('changed')
  expect((await make().get(id)).tasks[0]?.agentPlan?.status).toBe('paused')
  const resumed=await make().updatePlan(id,{taskId,expectedRevision:paused.revision,command:'resume'})
  const ref={taskId,conversationId:id,expectedRevision:resumed.revision,purpose:'revise' as const}
  const phase={...turn,purpose:'revise' as const,mode:'preview' as const,requestId:'request-two',messageId:'two',prompt:'Run phase 1 of my plan.\nRead'}
  await expect(runtime.beginBoundTurn(id,ref,{...phase,prompt:'Run phase 2 of my plan.\nSummarize'})).rejects.toThrow('no longer ready')
  const started=await runtime.beginBoundTurn(id,ref,phase)
  expect(started.tasks[0]?.agentPlan?.steps[0]?.status).toBe('running')
  const result=await runtime.finishBoundTurn(id,taskId,'two',{deliveryId:'two-reply',prompt:phase.prompt,result:{success:true,notes:['Read the document.']}})
  expect(result.tasks[0]?.agentPlan?.steps[0]?.status).toBe('review')
  const checked=await runtime.updatePlan(id,{taskId,expectedRevision:result.revision,command:'confirm'})
  await runtime.updatePlan(id,{taskId,expectedRevision:checked.revision,command:'edit',titles:['Review summary']})
  expect((await make().get(id)).tasks[0]?.agentPlan?.steps).toEqual([
    {title:'Read',status:'completed',messageId:'two'},{title:'Review summary',status:'pending'}
  ])
})

it('recovers an abandoned phase only after the inference lock is released',async()=>{
  const {runtime,conversationId:id,root}=await setup()
  const {withFileLock}=await import('../repo/withFileLock.js')
  const {contentHash}=await import('../revisions/RecordRevisionService.js')
  const prompt='/plan Review'
  const turn={requestId:'request-one',messageId:'one',phase:'compiling' as const,requestHash:'hash',sources:[],prompt}
  const start=await runtime.beginChat(id,{requestId:turn.requestId,prompt,context:{conversationProjectId:'STU-TEST'},turn})
  const taskId=start.activeTaskId!
  const saved=await runtime.finishChat(id,taskId,{deliveryId:'one-reply',prompt,result:{success:true,planTitles:['Review']}})
  const phase={...turn,purpose:'revise' as const,mode:'preview' as const,requestId:'request-two',messageId:'two',prompt:'Run phase 1 of my plan.\nReview'}
  const running=await runtime.beginBoundTurn(id,{taskId,conversationId:id,expectedRevision:saved.revision,purpose:'revise'},phase)
  const recover=()=>runtime.updatePlan(id,{taskId,expectedRevision:running.revision,command:'recover'})
  await withFileLock(join(root,'_tasks',actor,id+'.'+taskId+'.'+contentHash('two').slice(0,16)+'.run.lock'),async()=>{
    await expect(recover()).rejects.toThrow('still running')
  })
  const recovered=await recover()
  expect(recovered.tasks[0]?.agentPlan?.steps[0]?.status).toBe('failed')
  expect(recovered.tasks[0]?.turns?.at(-1)?.phase).toBe('failed')
})
