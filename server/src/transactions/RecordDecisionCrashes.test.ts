import { afterEach, expect, it } from 'vitest';
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { recordHarness } from '../contracts/recordHarness.js';
import { recordDecision } from './recordOperation.js';
import { createEmbeddedGitRepoAdapter } from '../repo/EmbeddedGitRepoAdapter.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import type { EmbeddedGitRepoAdapter } from '../repo/EmbeddedGitRepoAdapter.js';
let h:Awaited<ReturnType<typeof recordHarness>>;
const jobs:Array<{kill:()=>void;closed:Promise<void>}>=[];
afterEach(async()=>{for(const job of jobs.splice(0)){job.kill();await job.closed.catch(()=>{});}await h?.close();});
const count=()=>Number(execFileSync('git',['--git-dir',(h.ctx.repoAdapter as EmbeddedGitRepoAdapter).bareRepoPath,'rev-list','--count','main'],{encoding:'utf8'}));
function worker(name:string,operationId:string,stop:string) {
  const result=join(h.root,name+'.result.json');
  const child=spawn(process.execPath,[resolve('node_modules/vitest/vitest.mjs'),'run','src/transactions/RecordDecisionProcess.test.ts','--pool=forks','--poolOptions.forks.singleFork'],{cwd:process.cwd(),detached:true,env:{...process.env,CL_RECORD_DECISION_PROCESS:JSON.stringify({root:h.root,name,operationId,stop,result})},stdio:['pipe','pipe','pipe']});
  let output='',done=false,readyResolve!:()=>void,readyReject!:(error:Error)=>void;
  const ready=new Promise<void>((res,rej)=>{readyResolve=res;readyReject=rej;});
  child.stdout.on('data',chunk=>{output+=chunk.toString();if(output.includes('RECORD_DECISION_READY'))readyResolve();});
  child.stderr.on('data',chunk=>{output+=chunk.toString();});
  const kill=()=>{if(!done)try{process.kill(-child.pid!,'SIGKILL');}catch{}};
  const closed=new Promise<void>((res,rej)=>{
    child.on('error',rej);
    child.on('close',(code,signal)=>{done=true;if(code===0||signal==='SIGKILL')res();else rej(new Error(output));readyReject(new Error('Worker closed: '+output));});
  });
  const timer=setTimeout(()=>{kill();readyReject(new Error('Worker timeout: '+output));},45000);
  void closed.finally(()=>clearTimeout(timer)).catch(()=>{});
  const job={ready,closed,kill,release:()=>writeFileSync(result+'.release','publish'),result:async()=>JSON.parse(await readFile(result,'utf8'))};
  jobs.push(job);return job;
}
it.each(['before-ref','after-ref'])('recovers a multi-record decision after process death at %s',async stop=>{
  h=await recordHarness();const before=count(),operationId='process/crash/'+stop,job=worker('crashed',operationId,stop);
  await job.ready;
  for(const id of ['STU-PROCESS-A','STU-PROCESS-B']) expect(Boolean(await h.ctx.store.get(id))).toBe(stop==='after-ref');
  job.kill();await job.closed;
  const repo=createEmbeddedGitRepoAdapter({repoId:'main',dataDir:join(h.root,'repository'),publicationMode:stop==='after-ref'?'read-only':'enabled'});
  await repo.initialize();const store=createRecordStore(repo,h.ctx.validator,h.ctx.lintEngine);
  const operation={actorId:'USR-CONTRACT',operationId,input:{v:1},message:'Cross-process reviewed decision'};
  if(stop==='after-ref') {
    expect(await recordDecision(store,operation,async()=>{throw new Error('Must recover without repeating scientific work');})).toMatchObject({ids:['STU-PROCESS-A','STU-PROCESS-B'],winner:'crashed'});
  } else {
    expect(count()).toBe(before);const retry=worker('retry',operationId,'prepared');await retry.ready;retry.release();await retry.closed;expect(await retry.result()).toMatchObject({ok:true});
  }
  expect(count()).toBe(before+1);
  for(const id of ['STU-PROCESS-A','STU-PROCESS-B']) {
    expect(await store.get(id)).toBeTruthy();
    expect((await store.list({kind:'access-policy'})).some(record=>(record.payload as any).resourceRef?.id===id)).toBe(true);
  }
},60000);
it.each([true,false])('coordinates two full service processes (same identity: %s)',async same=>{
  h=await recordHarness();const before=count(),a=worker('one','process/one','prepared'),b=worker('two',same?'process/one':'process/two','prepared');
  await Promise.all([a.ready,b.ready]);a.release();b.release();await Promise.all([a.closed,b.closed]);
  const results=await Promise.all([a.result(),b.result()]);
  if(same){expect(results.every(result=>result.ok)).toBe(true);expect(results[0].value).toEqual(results[1].value);}
  else{expect(results.filter(result=>result.ok)).toHaveLength(1);expect(results.find(result=>!result.ok).error).toMatch(/changed|conflict/i);}
  expect(count()).toBe(before+1);expect(await h.ctx.store.list({kind:'study'})).toHaveLength(2);
},60000);
