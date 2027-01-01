import {afterEach, describe, expect, it, vi} from 'vitest';
import {mkdir,readFile, readdir, stat, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parse} from 'yaml';
import {execFileSync} from 'node:child_process';
import {recordHarness, create, BASE} from '../contracts/recordHarness.js';
import {recordDecision} from '../transactions/recordOperation.js';
import {object} from '../revisions/RecordRevisionService.js';
import {ActionProvenanceService} from './ActionProvenanceService.js';
import {currentAction, markActionOutcomeUnknown} from './ActionContext.js';
import {ChatTaskService} from '../agent-runtime/ChatTaskService.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {FormDraftService} from '../drafts/FormDraftService.js';

let h: Awaited<ReturnType<typeof recordHarness>>;
afterEach(async () => {vi.restoreAllMocks(); await h?.close();});
const actor = 'USR-CONTRACT';
async function setup(canonical = false) {
  h = await recordHarness();
  const policy = parse(await readFile(new URL('../../../config/agent/provenance-retrieval.yaml', import.meta.url), 'utf8'));
  if (canonical) {
    policy.admission.captureEnabled = true; policy.admission.mode = 'qualified';
    for (const gate of Object.keys(policy.admission.gates)) policy.admission.gates[gate] = 'verified';
    policy.admission.evidenceRefs = [{kind:'record',type:'qualification',id:'QUAL-fixture',revisionRef:{kind:'record',type:'record-revision',id:'REV-TEST'},contentHash:'a'.repeat(64)}];
  }
  const root = join(h.root, 'var', 'ai-threads');
  const make = () => new ActionProvenanceService(h.ctx, root, policy);
  const service = make(); h.ctx.actionProvenance = service;
  return {service, make, root, policy};
}
const chat = (messageId = 'message-1', text = 'Exclude 4.22 to 6.85 minutes.') => ({
  key: messageId, origin: {kind:'chat' as const,endpoint:'event-editor',threadId:'thread-1',messageId}, text,
});
const count = () => Number(execFileSync('git',['--git-dir',(h.ctx.repoAdapter as any).bareRepoPath,'rev-list','--count','main'],{encoding:'utf8'}));
async function save(id = 'STU-PROVENANCE') {
  const result = await h.ctx.store.create({envelope:{recordId:id,schemaId:BASE+'study.schema.yaml',payload:{kind:'study',recordId:id,title:'Synthetic provenance',shortSlug:'synthetic-provenance'}}});
  if (!result.success) throw new Error(result.error);
  return {recordId:id};
}

describe('durable action capture', () => {
  it('captures exact wording before dispatch, survives a new service and keeps canonical admission off', async () => {
    const {service,make} = await setup(), before = count(); let requestId = '';
    await service.withRequest(actor, chat(), async () => {
      requestId = currentAction()!.requestIds[0]!;
      expect((await make().readRequest(actor,requestId)).content?.value).toBe(chat().text);
      await recordDecision(h.ctx.store,{actorId:actor,operationId:'test/journal-save',input:{},message:'Save study'},()=>save());
    });
    expect((await make().readRequest(actor,requestId)).content?.value).toBe(chat().text);
    expect(await h.ctx.store.list({kind:'action-request'})).toEqual([]);
    expect(count()).toBe(before+1);
    expect((await service.pending(actor)).length).toBeGreaterThan(0);
  });
  it('redacts credentials before disk capture and denies changed input, path traversal and actor substitution', async () => {
    const {service,root} = await setup(); let id = '';
    await service.withRequest(actor,chat('secret','Authorization: Bearer synthetic-token\npassword=synthetic-password'),async()=>{id=currentAction()!.requestIds[0]!;});
    const request = await service.readRequest(actor,id);
    expect(request.content?.mode).toBe('redacted'); expect(request.content?.value).not.toContain('synthetic-token');
    const directory = join(root,'_tasks',actor,'provenance','requests');
    const file = join(directory,(await readdir(directory))[0]!);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await readFile(file,'utf8')).not.toContain('synthetic-password');
    await expect(service.withRequest(actor,chat('secret','Different instruction'),async()=>{})).rejects.toThrow(/different input/i);
    await expect(service.withRequest('../other',chat(),async()=>{})).rejects.toThrow(/actor/i);
    await service.withRequest(actor,chat('actor'),async()=>{
      await expect(recordDecision(h.ctx.store,{actorId:'USR-OTHER',input:{},message:'Spoof'},()=>save())).rejects.toThrow(/actor/i);
    });
  });
  it('refuses dispatch if durable capture fails or a journal entry was altered', async () => {
    const {service,root} = await setup(); const execute = vi.fn();
    await writeFile(join(root,'_tasks',actor,'provenance','requests','obstruction'),'x').catch(()=>{});
    await service.withRequest(actor,chat(),async()=>{});
    const directory=join(root,'_tasks',actor,'provenance','requests'),file=join(directory,(await readdir(directory))[0]!);
    const stored=JSON.parse(await readFile(file,'utf8')); stored.value.content.value='Altered'; await writeFile(file,JSON.stringify(stored));
    await expect(service.withRequest(actor,chat(),execute)).rejects.toThrow(/integrity/i); expect(execute).not.toHaveBeenCalled();
  });
  it('never dispatches when the private journal cannot be written',async()=>{
    const {service,root}=await setup(),execute=vi.fn();
    await mkdir(join(root,'_tasks',actor),{recursive:true});await writeFile(join(root,'_tasks',actor,'provenance'),'obstructed');
    await expect(service.withRequest(actor,chat(),execute)).rejects.toThrow();expect(execute).not.toHaveBeenCalled();
  });
  it('uses the actual chat boundary and recovers after clearing the thread without inference',async()=>{
    const {service,make,root}=await setup();
    await create(h.ctx,'run',{kind:'run',recordId:'RUN-PROVENANCE',title:'Synthetic task',status:'planned'});
    const context={runId:'RUN-PROVENANCE',journeyThread:{endpoint:'event-editor' as const,scope:'RUN-PROVENANCE',threadId:'actual-chat',messageId:'actual-message',originRoute:'/runs/RUN-PROVENANCE'}};
    const execute=vi.fn(async()=>{
      expect((await service.pending(actor)).some(item=>item.request.content?.value==='Original actual chat request')).toBe(true);
      return {success:true,notes:['Synthetic response']};
    });
    const tasks=()=>new ChatTaskService(h.ctx,root);
    await tasks().run(actor,'Original actual chat request','run-workspace',context,execute,()=>{});
    await new AiThreadStore({rootDir:root}).clear(actor,'event-editor','RUN-PROVENANCE','actual-chat');
    h.ctx.actionProvenance=make();const replay=vi.fn();
    await tasks().run(actor,'Original actual chat request','run-workspace',context,replay,()=>{});
    expect(execute).toHaveBeenCalledTimes(1);expect(replay).not.toHaveBeenCalled();
    expect((await service.pending(actor)).some(item=>item.request.content?.value==='Original actual chat request')).toBe(true);
  },30000);
  it('retains an explicitly uncertain native outcome without recording failure or success',async()=>{
    const {service}=await setup();
    await expect(service.withRequest(actor,chat(),async()=>{throw markActionOutcomeUnknown(new Error('Native attempt is still running.'),'native/attempt');})).rejects.toThrow('still running');
    const events=(await service.pending(actor)).flatMap(item=>item.events);
    expect(events.some(event=>event.action==='provenance_outcome_unknown')).toBe(true);
    expect(events.some(event=>['provenance_failed','provenance_succeeded','provenance_user_confirmed'].includes(event.action))).toBe(false);
  });
  it('links corrections and direct controls without fabricating a prompt and retains a rejected operation', async () => {
    const {service} = await setup(); let original = '';
    await service.withRequest(actor,chat(),async()=>{original=currentAction()!.requestIds[0]!;await service.bindCurrent('task/test');});
    let corrected = '';
    await service.withRequest(actor,{...chat('message-2','Use 4.25 instead.'),binding:'task/test',relation:'supersedes'},async()=>{corrected=currentAction()!.requestIds[0]!;});
    expect((await service.readRequest(actor,corrected)).relations[0]).toMatchObject({relation:'supersedes',requestRef:{id:original}});
    await expect(service.withOperation(actor,{component:'test',operation:'change-setting',key:'direct',values:{width:12},binding:'task/test'},async()=>{throw new Error('Synthetic refused change');})).rejects.toThrow('Synthetic refused change');
    const pending=await service.pending(actor),direct=pending.find(item=>item.request.origin.kind==='direct-ui')!;
    expect(direct.request.content).toBeUndefined(); expect(direct.request.intent?.values).toEqual({width:12});
    expect(direct.events.some(event=>event.action==='provenance_failed')).toBe(true);
    expect(direct.events.some(event=>event.action==='provenance_succeeded'||event.action==='provenance_user_confirmed')).toBe(false);
  });
  it('redacts quoted and structured credentials before persisting direct intent',async()=>{
    const {service}=await setup();
    await service.withOperation(actor,{component:'test',operation:'structured',key:'structured',values:{headers:{Authorization:'Bearer synthetic-secret'},password:'synthetic-password',nested:{APIKey:'synthetic-key'},note:'{"password":"synthetic-quoted"}'}},async()=>{});
    const raw=JSON.stringify((await service.pending(actor)).map(item=>item.request));
    for(const value of ['synthetic-secret','synthetic-password','synthetic-key','synthetic-quoted'])expect(raw).not.toContain(value);
    expect(raw).toContain('REDACTED');
  });
});

describe('transactional request publication (isolated qualified policy)', () => {
  it('uses the trusted action actor for a shared save with no explicit actor override',async()=>{
    const {service}=await setup(true);
    await service.withRequest(actor,chat(),()=>recordDecision(h.ctx.store,{operationId:'test/context-actor',input:{},message:'Use trusted action actor'},async()=>{
      expect(h.ctx.store.activeTransaction()?.actorId).toBe(actor);return save();
    }));
    expect(await h.ctx.store.get('STU-PROVENANCE')).toBeTruthy();
  },30000);
  it('joins request, audit, ACL and native output in one commit and replays without repeating work', async () => {
    const {service,make}=await setup(true),before=count(); let calls=0;
    const run=()=>service.withRequest(actor,chat(),()=>recordDecision(h.ctx.store,{actorId:actor,operationId:'test/one-commit',input:{},message:'One logical save'},async()=>{calls++;return save();}));
    await run(); expect(count()).toBe(before+1); await run(); expect(calls).toBe(1); expect(count()).toBe(before+1);
    const requests=await h.ctx.store.list({kind:'action-request'}); expect(requests).toHaveLength(1);
    const events=await h.ctx.store.list({kind:'audit-event'}); expect(events.some(event=>object(event.payload).action==='provenance_succeeded')).toBe(true);
    expect(events.some(event=>object(event.payload).action==='provenance_user_confirmed')).toBe(false);
    expect(await make().flush(actor)).toMatchObject({published:0});
    const acl=await h.ctx.authorizationService.findPolicyForRecord(requests[0]!.recordId);
    expect(object(acl?.payload)).toMatchObject({visibility:'private',ownerUserId:actor,grants:[]});
  },30000);
  it('rolls back native writes with provenance and later materializes failures in a bounded batch', async () => {
    const {service}=await setup(true),before=count();
    await expect(service.withRequest(actor,chat(),()=>recordDecision(h.ctx.store,{actorId:actor,operationId:'test/abort',input:{},message:'Abort'},async()=>{await save();throw new Error('Interrupted save');}))).rejects.toThrow('Interrupted save');
    expect(count()).toBe(before); expect(await h.ctx.store.get('STU-PROVENANCE')).toBeNull();
    expect(await service.flush(actor)).toMatchObject({published:1}); expect(count()).toBe(before+1);
    const events=await h.ctx.store.list({kind:'audit-event'}); expect(events.some(event=>object(event.payload).action==='provenance_failed')).toBe(true);
    expect(events.some(event=>object(event.payload).action==='provenance_succeeded')).toBe(false);
    await service.flush(actor); expect(count()).toBe(before+1);
  },30000);
  it('preserves privacy by refusing canonical publication under an incompatible ownership default', async () => {
    const {service}=await setup(true),before=count();
    vi.spyOn(h.ctx.authorizationService,'ensureOwnerPolicy').mockResolvedValue({recordId:'ACL-forbidden',schemaId:BASE+'access-policy.schema.yaml',payload:{visibility:'public',ownerUserId:actor,grants:[]}});
    await expect(service.withRequest(actor,chat(),()=>recordDecision(h.ctx.store,{actorId:actor,input:{},message:'Private only'},()=>save()))).rejects.toThrow(/private/i);
    expect(count()).toBe(before); expect(await h.ctx.store.get('STU-PROVENANCE')).toBeNull();
  },30000);
  it('recovers a committed save after journal acknowledgement fails without repeating the native callback',async()=>{
    const {service,make}=await setup(true),original=service.journal.write.bind(service.journal);let fail=true,calls=0;
    vi.spyOn(service.journal,'write').mockImplementation(async(actor,group,id,value,definition)=>{
      if(fail&&group==='actions'&&Object.values(object(value).transactions as Record<string,any>??{}).some(plan=>plan.state==='committed')){fail=false;throw new Error('Lost journal acknowledgement');}
      return original(actor,group,id,value,definition);
    });
    const run=(owner:ActionProvenanceService)=>owner.withRequest(actor,chat(),()=>recordDecision(h.ctx.store,{actorId:actor,operationId:'test/lost-ack',input:{},message:'Interrupted acknowledgement'},async()=>{calls++;return save();}));
    await expect(run(service)).rejects.toMatchObject({transaction:{status:'committed'}});
    expect(await h.ctx.store.get('STU-PROVENANCE')).toBeTruthy();
    const restarted=make();await run(restarted);await restarted.flush(actor);expect(calls).toBe(1);
    const events=await h.ctx.store.list({kind:'audit-event'});
    expect(events.filter(event=>object(event.payload).action==='provenance_succeeded')).toHaveLength(1);
    expect(events.some(event=>object(event.payload).action==='provenance_failed')).toBe(false);
  },30000);
  it('materializes failed requests in bounded batches rather than one commit per record',async()=>{
    const {service,policy,root}=await setup(true);policy.budgets.maxJournalBatchEntries=2;
    const bounded=new ActionProvenanceService(h.ctx,root,policy),before=count();
    for(const id of ['batch-a','batch-b'])await expect(bounded.withRequest(actor,chat(id),async()=>{throw new Error('Cancelled preparation');})).rejects.toThrow('Cancelled preparation');
    expect(await bounded.flush(actor)).toMatchObject({published:1});expect(count()).toBe(before+1);
    expect(await bounded.flush(actor)).toMatchObject({published:1});expect(count()).toBe(before+2);
    expect(await service.flush(actor)).toMatchObject({published:0});
    expect(await h.ctx.store.list({kind:'action-request'})).toHaveLength(2);
  },30000);
  it('recovers actual native draft acceptance after a lost provenance acknowledgement',async()=>{
    const {service,make}=await setup(true),native=new FormDraftService(h.ctx,actor);
    const draft=await native.compile({adapter:'sequence-authoring',intent:{operation:'create_oligo',sequence:{label:'Source retention',residues:'AACGTATGGCATG',alphabet:'dna',topology:'linear'},modifications:[]}});
    const review={draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash},original=service.journal.write.bind(service.journal);let fail=true;
    vi.spyOn(service.journal,'write').mockImplementation(async(actor,group,id,value,definition)=>{
      if(fail&&group==='actions'&&Object.values(object(value).transactions as Record<string,any>??{}).some(plan=>plan.state==='committed')){fail=false;throw new Error('Native acceptance acknowledgement lost');}
      return original(actor,group,id,value,definition);
    });
    await expect(native.accept(review)).rejects.toMatchObject({transaction:{status:'committed'}});
    h.ctx.actionProvenance=make();const accepted=await native.accept(review);
    expect(accepted).toMatchObject({recordId:draft.result.recordId,transaction:{status:'committed'}});
    const saved=object((await h.ctx.store.get(draft.draftId))!.payload);
    expect(saved.status).toBe('accepted');expect(object(saved.actionProvenance).requestRefs).toBeDefined();
    for(const output of draft.writes)expect(await h.ctx.store.get(output.recordId)).toBeTruthy();
    expect((await h.ctx.store.list({kind:'sequence'})).length).toBe(1);
  },30000);
  it('drains a retained journal after restart through the bounded recovery worker',async()=>{
    const {service,policy,root}=await setup(true);
    await expect(service.withRequest(actor,chat(),async()=>{throw new Error('Stopped before native persistence');})).rejects.toThrow('Stopped before native persistence');
    policy.journal.recoveryIntervalMs=1;policy.journal.maxRecoveryActors=1;
    const restarted=new ActionProvenanceService(h.ctx,root,policy),stop=restarted.startRecovery();
    try {await vi.waitFor(async()=>expect(await h.ctx.store.list({kind:'action-request'})).toHaveLength(1),{timeout:10000});}finally{await stop();}
    expect((await h.ctx.store.list({kind:'audit-event'})).some(event=>object(event.payload).action==='provenance_failed')).toBe(true);
  },30000);
});
