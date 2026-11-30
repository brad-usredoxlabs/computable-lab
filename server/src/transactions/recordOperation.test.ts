import {describe,it,expect,afterEach} from 'vitest';
import {execFileSync} from 'node:child_process';
import {recordHarness,BASE} from '../contracts/recordHarness.js';
import {recordDecision,retryRecordDecision,recordRepository,assertExternalWork,prepareRecordDecision,assertDispatchReady,recordChunks} from './recordOperation.js';
import {object} from '../revisions/RecordRevisionService.js';
import {IndexManager} from '../index/IndexManager.js';
import type {EmbeddedGitRepoAdapter} from '../repo/EmbeddedGitRepoAdapter.js';
let h:Awaited<ReturnType<typeof recordHarness>>;
afterEach(async()=>{await h?.close();});
const saved=async(id:string)=>{
 const result=await h.ctx.store.create({envelope:{recordId:id,schemaId:BASE+'study.schema.yaml',payload:{kind:'study',recordId:id,title:id,shortSlug:id.toLowerCase()}}});
 if(!result.success)throw new Error(result.error);
 return id;
};
const count=()=>Number(execFileSync('git',['--git-dir',(h.ctx.repoAdapter as EmbeddedGitRepoAdapter).bareRepoPath,'rev-list','--count','main'],{encoding:'utf8'}));
describe('application record decisions',()=>{
 it('publishes associated records and raw artifacts once, then restores the result without rerunning',async()=>{
  h=await recordHarness();const before=count();let calls=0;
  const request={actorId:'USR-CONTRACT',operationId:'test/publish',input:{title:'Both'},message:'Publish both'};
  const run=()=>recordDecision(h.ctx.store,request,async()=>{calls++;await saved('STU-ONE');await saved('STU-TWO');const r=await recordRepository(h.ctx).createFile({path:'artifacts/result.json',content:'{"ok":true}',message:'Result'});expect(r.success).toBe(true);return {recordIds:['STU-ONE','STU-TWO']};});
  expect(await run()).toEqual({recordIds:['STU-ONE','STU-TWO']});expect(count()).toBe(before+1);
  expect(await run()).toEqual({recordIds:['STU-ONE','STU-TWO']});expect(calls).toBe(1);expect(count()).toBe(before+1);
  expect((await h.ctx.repoAdapter.getFile('artifacts/result.json'))?.content).toBe('{"ok":true}');
 });
 it('aborts raw files and all records together; raw YAML cannot bypass validation',async()=>{
  h=await recordHarness();const before=count();
  await expect(recordDecision(h.ctx.store,{input:{},message:'Abort'},async()=>{await saved('STU-ABORT');await recordRepository(h.ctx).createFile({path:'artifacts/abort.json',content:'{}',message:'Abort'});throw new Error('Interrupted');})).rejects.toThrow('Interrupted');
  expect(count()).toBe(before);expect(await h.ctx.store.get('STU-ABORT')).toBeNull();expect(await h.ctx.repoAdapter.getFile('artifacts/abort.json')).toBeNull();
  await expect(recordDecision(h.ctx.store,{input:{},message:'Bypass'},()=>recordRepository(h.ctx).createFile({path:'records/study/bypass.yaml',content:'bad',message:'Bypass'}))).rejects.toThrow(/record store/);expect(count()).toBe(before);
 });
 it('joins a caller actor and prohibits external execution before the unit commits',async()=>{
  h=await recordHarness();const before=count();
  await recordDecision(h.ctx.store,{actorId:'USR-CONTRACT',input:{},message:'Outer'},async()=>{
   await recordDecision(h.ctx.store,{input:{},message:'Inner'},()=>saved('STU-NESTED'));
   expect(h.ctx.store.activeTransaction?.()?.actorId).toBe('USR-CONTRACT');
   expect(()=>assertExternalWork(h.ctx.store,'Run engine')).toThrow(/queued milestone/);
  });expect(count()).toBe(before+1);expect(object((await h.ctx.store.get('STU-NESTED'))?.payload).title).toBe('STU-NESTED');
 });
 it('rebuilds derived Git indexes without an extra publication',async()=>{
  h=await recordHarness();await saved('STU-INDEX');const before=count(),index=new IndexManager(h.ctx.repoAdapter);
  await index.rebuild();expect(await index.getByRecordId('STU-INDEX')).toBeTruthy();expect(count()).toBe(before);
  expect(await h.ctx.repoAdapter.getFile('records/_index/records.jsonl')).toBeNull();
 });
 it('prepares through the root store without publication, then saves once and replays without repeating preparation',async()=>{
  h=await recordHarness();const before=count();let prepares=0;
  const operation={actorId:'USR-CONTRACT',operationId:'test/prepared',input:{source:'fixed'},message:'Prepared output'};
  const run=()=>prepareRecordDecision(h.ctx.store,operation,async()=>{
   prepares++;expect(h.ctx.store.activeTransaction?.()).toBeUndefined();expect(h.ctx.store.preparingRecords?.()).toBe(true);
   await saved('STU-PREPARED');expect(count()).toBe(before);
   expect(()=>assertDispatchReady(h.ctx.store,'Device run')).toThrow(/queued milestone/);
   return {recordId:'STU-PREPARED'};
  });
  expect(await run()).toEqual({recordId:'STU-PREPARED'});expect(count()).toBe(before+1);
  expect(await run()).toEqual({recordId:'STU-PREPARED'});expect(prepares).toBe(1);expect(count()).toBe(before+1);
 });
 it('rejects changed preparation sources and leaves another writer untouched',async()=>{
  h=await recordHarness();let release!:()=>void,entered!:()=>void;
  const ready=new Promise<void>(r=>{entered=r;}),wait=new Promise<void>(r=>{release=r;});
  const pending=prepareRecordDecision(h.ctx.store,{input:{},message:'Stale preparation'},async()=>{await saved('STU-STALE-PREP');entered();await wait;return {recordId:'STU-STALE-PREP'};});
  await ready;await saved('STU-OTHER-WRITER');const before=count();release();
  await expect(pending).rejects.toThrow(/changed during preparation/);expect(await h.ctx.store.get('STU-STALE-PREP')).toBeNull();expect(await h.ctx.store.get('STU-OTHER-WRITER')).toBeTruthy();expect(count()).toBe(before);
 });
 it('keeps committed import chunks and resumes without rewriting them',async()=>{
  h=await recordHarness();const before=count(),items=['STU-CHUNK-A','STU-CHUNK-B','STU-CHUNK-C'];let fail=true,calls=0;
  const run=()=>recordChunks(h.ctx.store,{operationId:'test/chunks/v1',input:{},message:'Import chunks'},items,async chunk=>{calls++;for(const id of chunk){await saved(id);if(id==='STU-CHUNK-C'&&fail)throw new Error('Interrupted chunk');}return [...chunk];},2);
  await expect(run()).rejects.toMatchObject({completedChunks:1});expect(count()).toBe(before+1);expect(await h.ctx.store.get('STU-CHUNK-C')).toBeNull();
  fail=false;expect(await run()).toEqual([['STU-CHUNK-A','STU-CHUNK-B'],['STU-CHUNK-C']]);expect(count()).toBe(before+2);expect(calls).toBe(3);
 });

 it('aborts the parent even when its caller catches a nested application failure',async()=>{
  h=await recordHarness();const before=count();
  await expect(recordDecision(h.ctx.store,{input:{},message:'Outer failure'},async()=>{
   await saved('STU-OUTER-ABORT');
   try{await recordDecision(h.ctx.store,{input:{},message:'Inner failure'},async()=>{throw new Error('Nested refusal');});}catch{}
   return {saved:true};
  })).rejects.toThrow(/Nested refusal/);
  expect(count()).toBe(before);expect(await h.ctx.store.get('STU-OUTER-ABORT')).toBeNull();
 });
 it('returns the committed winner result to concurrent identical requests',async()=>{
  h=await recordHarness();const before=count();let entered=0,release!:()=>void;
  const both=new Promise<void>(r=>{release=r;}),operation={operationId:'concurrent/result',input:{fixed:true},message:'Concurrent decision'};
  const run=(nonce:string)=>recordDecision(h.ctx.store,operation,async()=>{
   await saved('STU-CONCURRENT-RESULT');if(++entered===2)release();await both;return {nonce};
  });
  const [first,second]=await Promise.all([run('first'),run('second')]);expect(first).toEqual(second);expect(count()).toBe(before+1);
 });

 it('retains a typed compiler refusal while rolling back its staged output',async()=>{
  h=await recordHarness();const before=count();
  const value=await recordDecision(h.ctx.store,{input:{},message:'Refused compiler pass'},async()=>{await saved('STU-REFUSED-PASS');return {ok:false,diagnostics:['Missing source']};});
  expect(value).toEqual({ok:false,diagnostics:['Missing source']});expect(count()).toBe(before);expect(await h.ctx.store.get('STU-REFUSED-PASS')).toBeNull();
 });

 it('refuses partial preparation when a caller catches a nested service failure',async()=>{
  h=await recordHarness();const before=count();
  await expect(prepareRecordDecision(h.ctx.store,{input:{},message:'Outer preparation'},async scoped=>{
   await saved('STU-PREP-NESTED');
   try{await recordDecision(scoped,{input:{},message:'Nested preparation'},async()=>{throw new Error('Preparation failed');});}catch{}
   return {saved:true};
  })).rejects.toThrow('Preparation failed');
  expect(count()).toBe(before);expect(await h.ctx.store.get('STU-PREP-NESTED')).toBeNull();
 });

});


describe('background checkpoint conflicts',()=>{
 it('retries an unrelated rolled-back head conflict and recovers its committed receipt',async()=>{
  h=await recordHarness();const before=count();let calls=0,entered!:()=>void,release!:()=>void;
  const ready=new Promise<void>(resolve=>{entered=resolve}),wait=new Promise<void>(resolve=>{release=resolve});
  const operation={operationId:'checkpoint/retry',input:{source:'unchanged'},message:'Background checkpoint'};
  const checkpoint=()=>retryRecordDecision(h.ctx.store,operation,async()=>{
   calls++;await saved('STU-CHECKPOINT');if(calls===1){entered();await wait}return {recordId:'STU-CHECKPOINT'};
  });
  const pending=checkpoint();await ready;await saved('STU-UNRELATED');release();
  expect(await pending).toEqual({recordId:'STU-CHECKPOINT'});expect(calls).toBe(2);expect(count()).toBe(before+2);
  expect(await checkpoint()).toEqual({recordId:'STU-CHECKPOINT'});expect(calls).toBe(2);expect(count()).toBe(before+2);
 });
 it('reruns source checks and refuses a changed logical input instead of adopting stale output',async()=>{
  h=await recordHarness();let changed=false,calls=0,entered!:()=>void,release!:()=>void;
  const ready=new Promise<void>(resolve=>{entered=resolve}),wait=new Promise<void>(resolve=>{release=resolve});
  const pending=retryRecordDecision(h.ctx.store,{input:{source:'pinned'},message:'Source checked checkpoint'},async()=>{
   calls++;if(changed)throw new Error('Pinned source changed');await saved('STU-STALE-CHECKPOINT');entered();await wait;return {saved:true};
  });
  await ready;changed=true;await saved('STU-CHANGED-SOURCE');const before=count();release();
  await expect(pending).rejects.toThrow('Pinned source changed');expect(calls).toBe(2);expect(count()).toBe(before);expect(await h.ctx.store.get('STU-STALE-CHECKPOINT')).toBeNull();
 });
});
