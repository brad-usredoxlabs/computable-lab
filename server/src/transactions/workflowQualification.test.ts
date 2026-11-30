import { afterEach, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { recordHarness, create, BASE } from '../contracts/recordHarness.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import { ProtocolAuthoringService } from '../protocol/ProtocolAuthoringService.js';
import { PlannedRunFromLocalProtocolService } from '../protocol/PlannedRunFromLocalProtocolService.js';
import { OperationTrace } from './trace.js';
import { recordDecision } from './recordOperation.js';
import { createGitRepoAdapter } from '../repo/GitRepoAdapter.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import type { EmbeddedGitRepoAdapter } from '../repo/EmbeddedGitRepoAdapter.js';
import type { RepositoryConfig } from '../config/types.js';
let h:Awaited<ReturnType<typeof recordHarness>>;
afterEach(async()=>{vi.unstubAllEnvs();await h?.close();});
const count=()=>Number(execFileSync('git',['--git-dir',(h.ctx.repoAdapter as EmbeddedGitRepoAdapter).bareRepoPath,'rev-list','--count','main'],{encoding:'utf8'}));
it('accepts a material preparation with linked concept, formulation, recipe and stock, then reopens without extra writes',async()=>{
  h=await recordHarness();vi.stubEnv('AI_THREADS_ROOT',join(h.root,'threads'));
  const native=new FormDraftService(h.ctx,'USR-CONTRACT');
  const draft=await native.compile({adapter:'formulation-preparation',intent:{operation:'compose-formulation-preparation',compound:{kind:'ontology',namespace:'TEST',id:'TEST:compound',label:'clofibrate'},solvent:{kind:'ontology',namespace:'TEST',id:'TEST:solvent',label:'dimethyl sulfoxide'},name:'1mM clofibrate in DMSO',concentration:{value:1,unit:'mM',basis:'molar'},preparation:{attested:true,preparedOn:'2026-11-18T14:00:00Z',volume:{value:1000,unit:'uL'}}}});
  expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
  const before=count(),trace=new OperationTrace(),tuple={draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash};
  const result=await trace.run('accept',()=>native.accept(tuple));
  expect(count()-before).toBe(1);expect(trace.metrics.accept?.publication?.calls).toBe(1);
  expect((await h.ctx.store.get(String(result.instanceRecordId)))?.payload).toMatchObject({kind:'material-instance',volume:{value:1000,unit:'uL'}});
  expect(await h.ctx.store.get(String(result.recipeId))).toBeTruthy();
  expect(await new FormDraftService(h.ctx,'USR-CONTRACT').accept(tuple)).toEqual(result);expect(count()-before).toBe(1);
},30000);
it('saves a protocol session and its link together, then pins a planned run to the local protocol revision',async()=>{
  h=await recordHarness();
  await create(h.ctx,'protocol',{kind:'protocol',recordId:'PRT-ROLLOUT',title:'PBS wash',description:'Wash with PBS.',steps:[{stepId:'wash',label:'Wash',ordinal:1,kind:'other',intent:{semanticVerb:{canonical:'prepare'}},description:'Wash with PBS.'}]});
  await create(h.ctx,'local-protocol',{kind:'local-protocol',recordId:'LPR-ROLLOUT',title:'Local PBS wash',inherits_from:{kind:'record',type:'protocol',id:'PRT-ROLLOUT'},status:'draft'});
  const before=count(),trace=new OperationTrace();
  const session=await trace.run('session',()=>new ProtocolAuthoringService(h.ctx.store).createAuthoringSession('PRT-ROLLOUT'));
  expect(count()-before).toBe(1);expect(trace.metrics.session?.publication?.calls).toBe(1);
  expect(await h.ctx.store.get(session.sessionId)).toBeTruthy();
  expect((await h.ctx.store.get('PRT-ROLLOUT'))?.payload).toMatchObject({authoring:{sessionRef:{id:session.sessionId}}});
  const plan=await trace.run('plan',()=>new PlannedRunFromLocalProtocolService(h.ctx.store).createFromLocalProtocol('LPR-ROLLOUT'));
  expect(plan.ok,JSON.stringify(plan)).toBe(true);expect(count()-before).toBe(2);expect(trace.metrics.plan?.publication?.calls).toBe(1);
  if(plan.ok) expect((await h.ctx.store.get(plan.plannedRunRef))?.payload).toMatchObject({kind:'planned-run',sourceRef:{id:'LPR-ROLLOUT',revisionRef:{kind:'record',type:'record-revision'}}});
},30000);
it.each(['embedded','remote'] as const)('keeps publication and push counts constant for 1, 5 and 20 records (%s)',async backend=>{
  h=await recordHarness();let repo=h.ctx.repoAdapter,store=h.ctx.store;
  if(backend==='remote') {
    const remote=join(h.root,'remote.git');execFileSync('git',['init','--bare','--initial-branch=main',remote],{stdio:'pipe'});
    const adapter=createGitRepoAdapter({workspacePath:join(h.root,'remote-workspace'),repoConfig:{id:'remote',git:{url:remote,branch:'main',auth:{type:'none'}},records:{directory:'records'},sync:{mode:'manual',autoCommit:true,autoPush:true}} as RepositoryConfig});
    await adapter.initialize();
    const paths=await repo.listFiles({directory:'records',recursive:true});
    const seeded=await adapter.commitFiles({files:await Promise.all(paths.map(async path=>({path,operation:'create' as const,content:(await repo.getFile(path))!.content}))),message:'Seed isolated remote qualification',push:true});
    expect(seeded.success).toBe(true);repo=adapter;store=createRecordStore(repo,h.ctx.validator,h.ctx.lintEngine);
  }
  for(const n of [1,5,20]) {
    const before=await repo.captureSnapshot!(),trace=new OperationTrace(),operation={actorId:'USR-CONTRACT',operationId:'scale/'+n,input:{n},message:'Save '+n+' studies'};
    await trace.run('save',()=>recordDecision(store,operation,async()=>{
      for(let i=0;i<n;i++) {const id=`STU-SCALE-${n}-${i}`,result=await store.create({envelope:{schemaId:BASE+'study.schema.yaml',recordId:id,payload:{kind:'study',recordId:id,title:id,shortSlug:id.toLowerCase()}}});if(!result.success)throw new Error(result.error);}
      return {n};
    }));
    expect(trace.metrics.save?.publication?.calls).toBe(1);
    expect(trace.metrics.save?.synchronization?.calls??0).toBe(backend==='remote'?1:0);
    const saved=await repo.captureSnapshot!();expect(saved.commit).not.toBe(before.commit);
    const history=await repo.getHistory({path:'records',limit:2});expect(history[1]?.sha).toBe(before.commit);
    await trace.run('retry',()=>recordDecision(store,operation,async()=>{throw new Error('Must recover cached result');}));
    expect(trace.metrics.retry?.publication).toBeUndefined();expect(trace.metrics.retry?.synchronization).toBeUndefined();
    expect(await repo.captureSnapshot!()).toEqual(saved);
  }
},60000);
