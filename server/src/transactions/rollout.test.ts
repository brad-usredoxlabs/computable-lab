import { afterEach, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { recordHarness, BASE } from '../contracts/recordHarness.js';
import { createEmbeddedGitRepoAdapter } from '../repo/EmbeddedGitRepoAdapter.js';
import { createLocalRepoAdapter } from '../repo/LocalRepoAdapter.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import { recordDecision, prepareRecordDecision } from './recordOperation.js';
import { publicationMode } from './rollout.js';
import { loadConfig } from '../config/loader.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
let h: Awaited<ReturnType<typeof recordHarness>>;
afterEach(async () => { vi.unstubAllEnvs(); await h?.close(); });
const operation = {actorId:'USR-CONTRACT',operationId:'rollout/canary',input:{v:1},message:'Save two reviewed studies'};
async function reopen(mode: 'enabled'|'read-only') {
  const repo = createEmbeddedGitRepoAdapter({repoId:'main',dataDir:join(h.root,'repository'),publicationMode:mode});
  await repo.initialize();
  return {repo,store:createRecordStore(repo,h.ctx.validator,h.ctx.lintEngine)};
}
async function save(store: ReturnType<typeof createRecordStore>) {
  return recordDecision(store,operation,async()=>{
    for(const id of ['STU-ROLLOUT-A','STU-ROLLOUT-B']) {
      const result=await store.create({envelope:{schemaId:BASE+'study.schema.yaml',recordId:id,payload:{kind:'study',recordId:id,title:id,shortSlug:id.toLowerCase()}}});
      if(!result.success)throw new Error(result.error);
    }
    return {ids:['STU-ROLLOUT-A','STU-ROLLOUT-B']};
  });
}
it('defaults to atomic publication, attributes every file to the actor, and observes roots once',async()=>{
  h=await recordHarness();const {repo,store}=await reopen('enabled'),before=await repo.captureSnapshot();
  expect(await save(store)).toEqual({ids:['STU-ROLLOUT-A','STU-ROLLOUT-B']});
  const saved=await repo.captureSnapshot();expect(saved.commit).not.toBe(before.commit);
  const git=(...args:string[])=>execFileSync('git',['--git-dir',repo.bareRepoPath,...args],{encoding:'utf8'}).trim();
  expect(git('rev-list','--count',`${before.commit}..${saved.commit}`)).toBe('1');
  expect(git('show','-s','--format=%an',saved.commit)).toBe('USR-CONTRACT');
  const files=git('diff-tree','--no-commit-id','--name-only','-r',saved.commit).split('\n');
  expect(files.filter(path=>path.endsWith('.yaml')).length).toBe(4);
  for(const path of files) expect(git('log','--follow','-1','--format=%H','main','--',path)).toBe(saved.commit);
  await save(store);expect((await repo.captureSnapshot()).commit).toBe(saved.commit);
  expect(store.transactionStatus()).toMatchObject({publicationMode:'enabled',capabilities:{atomicPublication:true},process:{attempts:2,committed:1,replayed:1,refused:0}});
});
it('blocks new decisions and long preparation before callbacks, while recovering accepted results in read-only mode',async()=>{
  h=await recordHarness();const accepted=await save(h.ctx.store),{repo,store}=await reopen('read-only'),before=await repo.captureSnapshot();
  expect(await save(store)).toEqual(accepted);
  const work=vi.fn(async()=>({saved:true}));
  await expect(recordDecision(store,{...operation,operationId:'rollout/new'},work)).rejects.toThrow(/read-only/);
  await expect(prepareRecordDecision(store,{...operation,operationId:'rollout/prepared'},work)).rejects.toThrow(/read-only/);
  expect(work).not.toHaveBeenCalled();expect(await repo.captureSnapshot()).toEqual(before);
  expect(store.transactionStatus()).toMatchObject({publicationMode:'read-only',process:{committed:0,replayed:1,refused:1}});
  const enabled=await reopen('enabled');expect(await save(enabled.store)).toEqual(accepted);
  expect(await enabled.repo.captureSnapshot()).toEqual(before);
});
it('blocks standalone, raw-file and direct publisher bypasses without weakening capabilities',async()=>{
  h=await recordHarness();let plan:any;
  const original=h.ctx.repoAdapter.publish!.bind(h.ctx.repoAdapter);
  h.ctx.repoAdapter.publish=async(p,c)=>{plan=p;return original(p,c);};
  await save(h.ctx.store);const {repo,store}=await reopen('read-only'),before=await repo.captureSnapshot();
  expect(await store.create({actor:'USR-CONTRACT',envelope:{schemaId:BASE+'study.schema.yaml',recordId:'STU-NO',payload:{kind:'study',recordId:'STU-NO',title:'No',shortSlug:'no'}}})).toMatchObject({success:false,error:expect.stringContaining('read-only')});
  expect(await repo.commitFiles({files:[{operation:'create',path:'artifacts/no.json',content:'{}'}],message:'No bypass'})).toMatchObject({success:false,error:expect.stringContaining('read-only')});
  const request=await store.transactionRequest!({...operation,operationId:'rollout/direct'});
  const {createTransactionReceiptWrite,transactionId}=await import('./contract.js');
  const writes=[{operation:'create' as const,category:'repository-file' as const,path:'artifacts/no.json',content:'{}',expected:{state:'absent' as const}}];
  expect(await repo.publish({...plan,request,transactionId:transactionId(request),baseCommit:before.commit,reads:[],writes:[...writes,createTransactionReceiptWrite(request,before.commit,writes,new Date().toISOString())]})).toMatchObject({status:'not-committed',error:{code:'forbidden'}});
  expect(await repo.captureSnapshot()).toEqual(before);
  expect(repo.transactionCapabilities().atomicPublication).toBe(true);
});
it('recovers a native accepted draft after reopening read-only',async()=>{
  h=await recordHarness();vi.stubEnv('AI_THREADS_ROOT',join(h.root,'threads'));
  const service=new FormDraftService(h.ctx,'USR-CONTRACT');
  const draft=await service.compile({adapter:'sequence-authoring',intent:{operation:'create_oligo',sequence:{label:'Rollback probe',residues:'AACGTATGGCATG',alphabet:'dna',topology:'linear'},modifications:[]}});
  expect(draft.canAccept).toBe(true);const tuple={draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash},accepted=await service.accept(tuple);
  const {repo,store}=await reopen('read-only'),before=await repo.captureSnapshot();
  expect(await new FormDraftService({...h.ctx,repoAdapter:repo,store},'USR-CONTRACT').accept(tuple)).toEqual(accepted);
  expect(await repo.captureSnapshot()).toEqual(before);
});
it('never advertises Local filesystem writes as atomic and enforces its read-only admission',async()=>{
  h=await recordHarness();const local=createLocalRepoAdapter({basePath:join(h.root,'local'),publicationMode:'read-only'});
  expect(local.transactionCapabilities()).toMatchObject({atomicPublication:false,durableReceipts:false});
  expect(await local.createFile({path:'no',content:'no',message:'No'})).toMatchObject({success:false,error:expect.stringContaining('read-only')});
  expect(await local.getFile('no')).toBeNull();
});
it('defaults enabled and rejects unknown rollback modes even with optional validation disabled',async()=>{
  h=await recordHarness();const path=join(h.root,'config.yaml');
  expect(publicationMode(undefined)).toBe('enabled');
  for(const value of ['disabled','legacy',null,{publicationMode:'disabled'},{publicationMode:'read-only',fallback:'serial'}]) expect(()=>publicationMode(value)).toThrow();
  await writeFile(path,'transactions:\n  publicationMode: read-only\n');
  expect((await loadConfig({configPath:path,validate:false})).transactions?.publicationMode).toBe('read-only');
  await writeFile(path,'transactions:\n  publicationMode: legacy\n');
  await expect(loadConfig({configPath:path,validate:false})).rejects.toThrow();
});
it('fails startup on malformed admission without falling back to a writable repository',async()=>{
  h=await recordHarness();const path=join(h.root,'invalid-config.yaml'),before=await h.ctx.repoAdapter.captureSnapshot!();
  await writeFile(path,'transactions:\n  publicationMode: legacy\n');vi.stubEnv('CONFIG_PATH',path);
  const {initializeApp}=await import('../server.js');
  await expect(initializeApp(h.root)).rejects.toThrow('Refusing to start with invalid application configuration');
  vi.stubEnv('CONFIG_PATH',path+'.missing');
  await expect(initializeApp(h.root)).rejects.toThrow('Refusing to start with invalid application configuration');
  expect(await h.ctx.repoAdapter.captureSnapshot!()).toEqual(before);
});
it('refuses to create a fresh authoritative reference in read-only mode',async()=>{
  h=await recordHarness();const fresh=createEmbeddedGitRepoAdapter({repoId:'empty',dataDir:join(h.root,'empty'),publicationMode:'read-only'});
  await expect(fresh.initialize()).rejects.toThrow(/read-only/);
});
