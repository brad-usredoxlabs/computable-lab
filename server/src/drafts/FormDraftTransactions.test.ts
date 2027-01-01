import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { recordHarness, create, BASE } from '../contracts/recordHarness.js';
import { object, contentHash, token, RecordRevisionService } from '../revisions/RecordRevisionService.js';
import { canonicalFileFingerprint } from '../test-support/transactionFixtures.js';
import { FormDraftService, replayAcceptedDraftSettlements } from './FormDraftService.js';
import { draftAdapters } from './adapters.js';
import { OperationTrace } from '../transactions/trace.js';
import type { EmbeddedGitRepoAdapter } from '../repo/EmbeddedGitRepoAdapter.js';
import * as nativeTasks from './NativeDraftTask.js';
import * as taskEntry from '../agent-runtime/WorkspaceTaskEntry.js';
import * as taskProjection from '../agent-runtime/TaskProjection.js';
import { createRecordHandlers } from '../api/handlers/RecordHandlers.js';
import { AuditEventService } from '../governance/AuditEventService.js';
import { LifecycleEngine } from '../lifecycle/LifecycleEngine.js';
import { loadLifecyclesFromDir } from '../lifecycle/LifecycleLoader.js';
import { fileURLToPath } from 'node:url';

const actor='USR-CONTRACT';
const tuple=(draft:{draftId:string;revision:number;reviewHash:string})=>({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
const input={adapter:'sequence-authoring',intent:{operation:'create_oligo',sequence:{label:'Transactional probe',residues:'AACGTATGGCATG',alphabet:'dna',topology:'linear'},modifications:[]}};
describe('phase-four native acceptance and ordinary authoring (real Git)',()=>{
  let h:Awaited<ReturnType<typeof recordHarness>>,service:FormDraftService,repo:EmbeddedGitRepoAdapter;
  const count=()=>Number(execFileSync('git',['--git-dir',repo.bareRepoPath,'rev-list','--count','main'],{encoding:'utf8'}));
  beforeEach(async()=>{h=await recordHarness();repo=h.ctx.repoAdapter as EmbeddedGitRepoAdapter;service=new FormDraftService(h.ctx,actor);vi.stubEnv('AI_THREADS_ROOT',join(h.root,'var','ai-threads'));},30000);
  afterEach(async()=>{vi.restoreAllMocks();vi.unstubAllEnvs();await h.close();});

  it('publishes every reviewed record, policy and accepted draft in one commit; replay publishes nothing',async()=>{
    const draft=await service.compile(input),before=count(),trace=new OperationTrace();
    expect(draft.canAccept).toBe(true);
    const result=await trace.run('save',()=>service.accept(tuple(draft)));
    expect(count()-before).toBe(1);expect(trace.metrics.save?.publication?.calls).toBe(1);expect(trace.metrics.save?.synchronization).toBeUndefined();
    const receipt=(result.transaction as any).receipt;
    expect(receipt.document.writes.some((write:any)=>write.path.includes(draft.draftId))).toBe(true);
    expect(object((await h.ctx.store.get(draft.draftId))?.payload)).toMatchObject({status:'accepted',acceptance:{request:{actorId:actor,operationId:`native-accept/${draft.draftId}/${draft.revision}`}}});
    for(const write of draft.writes){expect((await h.ctx.store.get(write.recordId))?.meta?.gitCommit).toBe(receipt.commit);expect((await h.ctx.store.list({kind:'access-policy'})).some(policy=>object(object(policy.payload).resourceRef).id===write.recordId)).toBe(true);}
    expect(JSON.stringify(receipt.document)).not.toContain(receipt.commit);
    expect(await new FormDraftService(h.ctx,actor).accept(tuple(draft))).toEqual(result);expect(count()-before).toBe(1);
  });

  it('rolls back the complete plan, including policies, when a later write fails',async()=>{
    const draft=await service.compile(input),before=count(),fingerprint=await canonicalFileFingerprint(repo),createRecord=h.ctx.store.create.bind(h.ctx.store);
    vi.spyOn(h.ctx.store,'create').mockImplementation(options=>object(options.envelope.payload).kind==='oligo-spec'?Promise.resolve({success:false,error:'Injected storage failure'}):createRecord(options));
    await expect(service.accept(tuple(draft))).rejects.toMatchObject({status:503,transaction:{status:'not-committed'}});
    expect(count()).toBe(before);expect(await canonicalFileFingerprint(repo)).toBe(fingerprint);expect(object((await h.ctx.store.get(draft.draftId))?.payload).status).toBe('review');
    vi.restoreAllMocks();await service.accept(tuple(draft));expect(count()).toBe(before+1);
  });

  it('keeps accept-time hook writes inside the rollback boundary',async()=>{
    const draft=await service.compile(input),before=count(),adapter=draftAdapters['sequence-authoring']!,original=adapter.onAccept;
    adapter.onAccept=async(writes,_at,store)=>{await store.create({envelope:{recordId:'STU-HOOK',schemaId:BASE+'study.schema.yaml',payload:{kind:'study',recordId:'STU-HOOK',title:'Hook output',shortSlug:'hook-output'}}});throw new Error('Injected hook failure');};
    try{await expect(service.accept(tuple(draft))).rejects.toThrow(/hook failure/);}finally{if(original)adapter.onAccept=original;else delete adapter.onAccept;}
    expect(count()).toBe(before);expect(await h.ctx.store.get('STU-HOOK')).toBeNull();expect(object((await h.ctx.store.get(draft.draftId))?.payload).status).toBe('review');
  });

  it('recovers a lost publication acknowledgement without rerunning the accepted action',async()=>{
    const draft=await service.compile(input),before=count(),publish=repo.publish.bind(repo);
    vi.spyOn(repo,'publish').mockImplementationOnce(async(plan,checks)=>{const result=await publish(plan,checks);if(result.status!=='committed')return result;return {status:'outcome-unknown',identity:result.receipt.document.identity,diagnostic:'Lost acknowledgement',recovery:'lookup-receipt'};});
    await expect(service.accept(tuple(draft))).rejects.toMatchObject({status:503,transaction:{status:'outcome-unknown'}});
    expect(count()).toBe(before+1);expect(object((await h.ctx.store.get(draft.draftId))?.payload).status).toBe('accepted');
    const stage=vi.spyOn(draftAdapters['sequence-authoring']!,'stage');
    const recovered=await new FormDraftService(h.ctx,actor).accept(tuple(draft));expect(recovered.transaction).toMatchObject({status:'committed'});expect(stage).not.toHaveBeenCalled();expect(count()).toBe(before+1);
  });

  it('rejects a changed accepted draft rather than returning a new result under the old receipt',async()=>{
    const draft=await service.compile(input);await service.accept(tuple(draft));
    const env=(await h.ctx.store.get(draft.draftId))!,payload=object(env.payload),compiled=object(payload.compiled);
    expect((await h.ctx.store.update({envelope:{...env,payload:{...payload,compiled:{...compiled,result:{recordId:'STU-FORGED'}}}},expectedSha:token(env)!,actor})).success).toBe(true);
    const before=count();await expect(service.accept(tuple(draft))).rejects.toMatchObject({status:409});expect(count()).toBe(before);
  });

  it('recovers a legacy partial create without rewriting an already saved record',async()=>{
    const draft=await service.compile(input),first=draft.writes[0]!;
    expect((await h.ctx.store.create({envelope:first,actor})).success).toBe(true);
    const partial=(await h.ctx.store.get(first.recordId))!,env=(await h.ctx.store.get(draft.draftId))!;
    expect((await h.ctx.store.update({envelope:{...env,payload:{...object(env.payload),status:'incomplete'}},expectedSha:token(env)!,actor})).success).toBe(true);
    const before=count(),result=await service.accept(tuple(draft));
    expect(count()).toBe(before+1);expect(token((await h.ctx.store.get(first.recordId))!)).toBe(token(partial));
    expect((result.transaction as any).receipt.document.writes.some((write:any)=>write.path===partial.meta?.path)).toBe(false);
    expect(object((await h.ctx.store.get(draft.draftId))?.payload).status).toBe('accepted');
  });

  it('recovers legacy partial updates using retained before-images and verified ancestor pins',async()=>{
    const source=await create(h.ctx,'study',{kind:'study',recordId:'STU-LEGACY',title:'Before',shortSlug:'legacy'});await h.ctx.authorizationService.ensureOwnerPolicy(source,actor);
    await create(h.ctx,'study',{kind:'study',recordId:'STU-UNRELATED',title:'Other source',shortSlug:'other-source'});
    const historical=(await repo.captureSnapshot()).commit,adapter=draftAdapters['run-execution']!,original=adapter.stage;
    // Exercise the shared declared update-capable rail with deterministic schema-valid outputs.
    adapter.stage=async(ctx,user,_intent,target,now)=>{
      const before=(await ctx.store.get(target!))!,revisions=new RecordRevisionService(ctx.store,now);
      await revisions.capture(before,user,'edit');
      const write={recordId:before.recordId,schemaId:before.schemaId,payload:{...object(before.payload),title:'After'}};
      const saved=await ctx.store.update({envelope:write,expectedSha:token(before)!});if(!saved.success)throw new Error(saved.error);
      await revisions.capture((await ctx.store.get(before.recordId))!,user,'edit');return {recordId:before.recordId,summary:'Update reviewed source'};
    };
    try{
      const draft=await service.compile({adapter:'run-execution',intent:{operation:'pause-execution'},target:{recordId:source.recordId}});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
      const old=structuredClone(draft),beforeRevision=old.writes.find(write=>object(write.payload).kind==='record-revision'&&object(write.payload).sourceToken===token(source))!;
      object(beforeRevision.payload).gitCommit=historical;
      for(const baseline of old.updates??[])baseline.meta={...baseline.meta,gitCommit:historical};
      old.reviewHash=contentHash({intent:old.normalizedIntent?.payload,projection:old.projection,writes:old.writes,reads:old.reads,policy:old.policy,result:old.result,diagnostics:old.diagnostics,...(old.updates?{updates:old.updates}:{})});
      expect((await h.ctx.store.create({envelope:beforeRevision,actor})).success).toBe(true);
      const revisionToken=token((await h.ctx.store.get(beforeRevision.recordId))!);
      const write=old.writes.find(record=>record.recordId===source.recordId)!;
      expect((await h.ctx.store.update({envelope:write,expectedSha:token(source)!,actor})).success).toBe(true);
      const afterToken=token((await h.ctx.store.get(source.recordId))!),env=(await h.ctx.store.get(draft.draftId))!;
      await h.ctx.store.update({envelope:{...env,payload:{...object(env.payload),status:'incomplete',compiled:old}},expectedSha:token(env)!,actor});
      const before=count();await service.accept(tuple(old));expect(count()).toBe(before+1);
      expect(token((await h.ctx.store.get(source.recordId))!)).toBe(afterToken);expect(token((await h.ctx.store.get(beforeRevision.recordId))!)).toBe(revisionToken);
    }finally{adapter.stage=original;}
  });

  it('leaves a committed acceptance saved when controller settlement fails, then catches up after restart',async()=>{
    const draft=await service.compile(input),env=(await h.ctx.store.get(draft.draftId))!;
    // Failure injection is at the metadata seam; scientific storage and its receipt remain real.
    await h.ctx.store.update({envelope:{...env,payload:{...object(env.payload),input:{...object(object(env.payload).input),taskOwner:{conversationId:'CNV-FIXTURE',taskId:'TASK-FIXTURE'}}}},expectedSha:token(env)!,actor});
    vi.spyOn(taskEntry,'acceptedWorkspaceTask').mockResolvedValue(undefined);
    const settle=vi.spyOn(nativeTasks,'settleNativeDraftTask').mockRejectedValueOnce(new Error('Controller unavailable')).mockResolvedValue({fixture:true} as any);
    vi.spyOn(taskProjection,'readAgentTask').mockResolvedValue({fixture:true} as any);
    const before=count(),saved=await service.accept(tuple(draft));
    expect(saved).toMatchObject({transaction:{status:'committed'},settlement:{status:'pending'}});expect(count()).toBe(before+1);
    expect(await replayAcceptedDraftSettlements(h.ctx)).toEqual({complete:1,pending:0});expect(settle).toHaveBeenCalledTimes(2);
    await replayAcceptedDraftSettlements(h.ctx);expect(settle).toHaveBeenCalledTimes(2);expect(count()).toBe(before+1);
  });

  it('refuses a new multi-record acceptance on the filesystem backend without starting any write',async()=>{
    const weak=await recordHarness(undefined,'local');try{const native=new FormDraftService(weak.ctx,actor),draft=await native.compile(input),before=await canonicalFileFingerprint(weak.ctx.repoAdapter);
      await expect(native.accept(tuple(draft))).rejects.toThrow(/transactional Git/);expect(await canonicalFileFingerprint(weak.ctx.repoAdapter)).toBe(before);expect(object((await weak.ctx.store.get(draft.draftId))?.payload).status).toBe('review');
    }finally{await weak.close();}
  });

  it('pins unchanged source versions across unrelated draft commits and verifies historical pins by content',async()=>{
    const source=await create(h.ctx,'study',{kind:'study',recordId:'STU-PIN',title:'Pinned source',shortSlug:'pinned-source'}),pin=await h.ctx.store.getVerifiedCommit!(source.recordId,token(source));
    await service.compile(input);expect(await h.ctx.store.getVerifiedCommit!(source.recordId,token(source))).toBe(pin);
    const changed=await h.ctx.store.update({envelope:{...source,payload:{...object(source.payload),title:'Changed source'}},expectedSha:token(source)!,actor});expect(changed.success).toBe(true);
    expect(await h.ctx.store.getVerifiedCommit!(source.recordId,token(source),pin)).toBe(pin);expect(await h.ctx.store.getVerifiedCommit!(source.recordId,token(source),changed.commit!.sha)).toBeUndefined();
    const revision=await new RecordRevisionService(h.ctx.store).capture((await h.ctx.store.get(source.recordId))!,actor,'edit');expect(object(revision.payload).gitCommit).toBe(changed.commit!.sha);
  });

  it('groups ordinary create, lifecycle/revision edit and cascade delete without a Git index rebuild',async()=>{
    const engine=new LifecycleEngine();loadLifecyclesFromDir(fileURLToPath(new URL('../../../schema/core/lifecycles',import.meta.url)),engine);
    const rebuild=vi.fn(),handlers=createRecordHandlers(h.ctx.store,{rebuild} as any,undefined,undefined,engine,undefined,{identityService:{resolveRequestUser:async()=>({userId:actor,isSystem:false})} as any,authorizationService:h.ctx.authorizationService,auditService:new AuditEventService(h.ctx.store),getRevisionOnEditKinds:()=>['study'],getRevisionAfterEditKinds:()=>['study']});
    const reply:any={status:()=>reply,code:()=>reply,send:(value:unknown)=>value};
    const before=count(),created:any=await handlers.createRecord({body:{schemaId:BASE+'study.schema.yaml',recordId:'STU-HTTP',payload:{kind:'study',recordId:'STU-HTTP',title:'HTTP source',shortSlug:'http-source'}},headers:{}} as any,reply);
    expect(created.success,JSON.stringify(created)).toBe(true);expect(count()).toBe(before+1);expect(created.transaction).toMatchObject({status:'committed'});
    const source=(await h.ctx.store.get('STU-HTTP'))!,editBefore=count();
    const edited:any=await handlers.updateRecord({params:{id:source.recordId},body:{payload:{...object(source.payload),title:'Reviewed HTTP edit'},expectedSha:token(source)},headers:{}} as any,reply);
    expect(edited.success,JSON.stringify(edited)).toBe(true);expect(count()).toBe(editBefore+1);
    const snapshots=(await h.ctx.store.list({kind:'record-revision'})).filter(record=>object(record.payload).sourceRecordId===source.recordId);
    expect(snapshots).toHaveLength(2);
    expect(object(snapshots.find(record=>object(record.payload).sourceToken===token(source))!.payload).gitCommit).toBe(source.meta?.gitCommit);
    expect(object(snapshots.find(record=>object(record.payload).sourceToken!==token(source))!.payload).gitCommit).toBeUndefined();
    expect((await h.ctx.store.list({kind:'audit-event'})).some(record=>object(record.payload).action==='record_revised')).toBe(true);expect(rebuild).not.toHaveBeenCalled();
    const deletable=await create(h.ctx,'study',{kind:'study',recordId:'STU-DELETE-HTTP',title:'Delete fixture',shortSlug:'delete-fixture'});await h.ctx.authorizationService.ensureOwnerPolicy(deletable,actor);
    const deleteBefore=count(),deleted:any=await handlers.deleteRecord({params:{id:deletable.recordId},query:{},headers:{}} as any,reply);
    expect(deleted.success,JSON.stringify(deleted)).toBe(true);expect(count()).toBe(deleteBefore+1);expect(await h.ctx.store.get(deletable.recordId)).toBeNull();expect(rebuild).not.toHaveBeenCalled();
  });

  it('commits a declared lifecycle transition and its audit together',async()=>{
    const engine=new LifecycleEngine();loadLifecyclesFromDir(fileURLToPath(new URL('../../../schema/core/lifecycles',import.meta.url)),engine);
    const protocol=await create(h.ctx,'protocol',{kind:'protocol',recordId:'PRT-LIFECYCLE',title:'Controlled fixture',lifecycleId:'document-control',state:'draft',createdBy:actor,steps:[{stepId:'one',ordinal:1,label:'Count',kind:'other',description:'Count the fixture.',intent:{semanticVerb:{canonical:'count'}}}]});
    await h.ctx.authorizationService.ensureOwnerPolicy(protocol,actor);
    const handlers=createRecordHandlers(h.ctx.store,undefined,undefined,undefined,engine,undefined,{identityService:{resolveRequestUser:async()=>({userId:actor,isSystem:false})} as any,authorizationService:h.ctx.authorizationService,auditService:new AuditEventService(h.ctx.store)});
    const reply:any={status:()=>reply,code:()=>reply,send:(value:unknown)=>value},before=count();
    const result:any=await handlers.updateRecord({params:{id:protocol.recordId},body:{payload:{...object(protocol.payload),state:'in_review'},expectedSha:token(protocol)},headers:{}} as any,reply);
    expect(result.success,JSON.stringify(result)).toBe(true);expect(count()).toBe(before+1);
    const audit=(await h.ctx.store.list({kind:'audit-event'})).find(record=>object(record.payload).action==='lifecycle_transition')!;
    expect(audit.payload).toMatchObject({actor,data:{from:'draft',to:'in_review'}});expect(audit.meta?.gitCommit).toBe(result.transaction.receipt.commit);
  });

  it('groups draft-copy and graph acceptance with their associated revisions and policies',async()=>{
    const protocol=await create(h.ctx,'protocol',{kind:'protocol',recordId:'PRT-HTTP',title:'HTTP protocol',state:'draft',createdBy:actor,steps:[{stepId:'one',ordinal:1,label:'Count',kind:'other',description:'Count the fixture.',intent:{semanticVerb:{canonical:'count'}}}]});
    await h.ctx.authorizationService.ensureOwnerPolicy(protocol,actor);
    const handlers=createRecordHandlers(h.ctx.store,undefined,undefined,undefined,undefined,undefined,{identityService:{resolveRequestUser:async()=>({userId:actor,isSystem:false})} as any,authorizationService:h.ctx.authorizationService});
    const reply:any={statusCode:200,status:(code:number)=>{reply.statusCode=code;return reply},code:(code:number)=>{reply.statusCode=code;return reply},send:(value:unknown)=>value};
    const before=count(),copy:any=await handlers.draftCopy({params:{id:protocol.recordId},body:{recordId:'PRT-COPY-HTTP',expectedSha:token(protocol)},headers:{}} as any,reply);
    expect(copy.success,JSON.stringify(copy)).toBe(true);expect(count()).toBe(before+1);expect(copy.record.payload.derivedFromRevisionRef.id).toBeTruthy();
    expect((await h.ctx.store.list({kind:'access-policy'})).some(record=>object(object(record.payload).resourceRef).id==='PRT-COPY-HTTP')).toBe(true);
    const graph=await create(h.ctx,'event-graph',{kind:'event-graph',id:'EVG-HTTP',labwares:[],events:[{eventId:'one',event_type:'other',details:{description:'Count'}}],protocolSource:{recordId:protocol.recordId,sourceToken:token(protocol),contentHash:contentHash(protocol.payload)}});
    await h.ctx.authorizationService.ensureOwnerPolicy(graph,actor);
    const acceptBefore=count(),accepted:any=await handlers.acceptGraph({params:{id:graph.recordId},body:{expectedSha:token(graph)},headers:{}} as any,reply);
    expect(accepted.success,JSON.stringify(accepted)).toBe(true);expect(count()).toBe(acceptBefore+1);expect(accepted.record.payload.protocolRevisionRef.id).toBe(accepted.revision.recordId);
    expect((await h.ctx.store.get(accepted.revision.recordId))?.meta?.gitCommit).toBe(accepted.transaction.receipt.commit);
  });

  it('rolls back an ordinary edit when its required revision cannot be saved',async()=>{
    const source=await create(h.ctx,'study',{kind:'study',recordId:'STU-HTTP-FAIL',title:'Original',shortSlug:'original'});
    const handlers=createRecordHandlers(h.ctx.store,undefined,undefined,undefined,undefined,undefined,{identityService:{resolveRequestUser:async()=>({userId:actor,isSystem:false})} as any,authorizationService:h.ctx.authorizationService,auditService:new AuditEventService(h.ctx.store),getRevisionOnEditKinds:()=>['study']});
    const original=h.ctx.store.create.bind(h.ctx.store);vi.spyOn(h.ctx.store,'create').mockImplementation(options=>object(options.envelope.payload).kind==='record-revision'?Promise.resolve({success:false,error:'Snapshot unavailable'}):original(options));
    const before=count(),reply:any={status:()=>reply,code:()=>reply,send:(value:unknown)=>value};
    const result:any=await handlers.updateRecord({params:{id:source.recordId},body:{payload:{...object(source.payload),title:'Must roll back'},expectedSha:token(source)},headers:{}} as any,reply);
    expect(result.success).not.toBe(true);expect(count()).toBe(before);expect(object((await h.ctx.store.get(source.recordId))?.payload).title).toBe('Original');
  });
});
