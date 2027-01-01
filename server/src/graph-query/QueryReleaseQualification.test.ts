import {it,expect,vi} from 'vitest';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parse} from 'yaml';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {retrievalFixture} from '../test-support/retrievalFixture.js';
import {recordDecision} from '../transactions/recordOperation.js';
import {withReadActor} from '../security/SourceReadService.js';
import {ActionProvenanceService} from '../provenance/ActionProvenanceService.js';
import {ComposableBudget} from './ComposableBudget.js';
import {object,token} from '../revisions/RecordRevisionService.js';
import type {RecordStoreImpl} from '../store/RecordStoreImpl.js';
import type {ComposableGraphQuery} from './composableTypes.js';
it('measures small and high-fanout composed reads, planning, bounds and numeric-body isolation',async()=>{
 const h=await recordHarness();let r:Awaited<ReturnType<typeof retrievalFixture>>|undefined;
 try{
  const manifest=parse(await readFile(new URL('../../../config/agent/query-qualification.yaml',import.meta.url),'utf8'));
  expect(h.ctx.validator.validate(manifest,'https://computable-lab.com/schema/computable-lab/query/source-qualification.schema.yaml').valid).toBe(true);
  h.ctx.actionProvenance=new ActionProvenanceService(h.ctx,join(h.root,'query-release-history'));
  await recordDecision(h.ctx.store,{actorId:'USR-CONTRACT',operationId:'query-benchmark-fixtures',input:{benchmarks:manifest.benchmarks},message:'Disposable synthetic query topology'},async()=>{
   const owned=async(kind:string,payload:any)=>{const value=await create(h.ctx,kind,payload);await h.ctx.authorizationService.ensureOwnerPolicy(value,'USR-CONTRACT');return value};
   const revision=await owned('analysis-revision',{kind:'analysis-revision',id:'ANREV-QUERY-RELEASE',title:'Synthetic topology; no execution',entryScript:'not-executed.py',sdkVersion:'not-executed'});
   for(const dataset of manifest.benchmarks){
    const node=async(id:string,parents:string[])=>owned('analysis-run',{kind:'analysis-run',id,title:'Synthetic queued topology '+id,status:'queued',revisionRef:{kind:'record',type:'analysis-revision',id:revision.recordId},parameters:{peak_width_s:12},frozenInputRefs:Object.fromEntries(parents.map((parent,i)=>['parent'+i,{kind:'record',type:'analysis-run',id:parent}]))});
    const end='ANR-'+dataset.id+'-END';await node(end,[]);const branches:string[]=[];
    for(let i=0;i<dataset.branches;i++){const id='ANR-'+dataset.id+'-'+i;await node(id,[end]);branches.push(id)}await node('ANR-'+dataset.id+'-ROOT',branches);
   }
   await owned('protocol',{kind:'protocol',recordId:'PRT-QUERY-BENCHMARK',title:'Synthetic solvent protocol',description:'Exclude the solvent front.',steps:[{stepId:'observe',label:'Observe',ordinal:1,kind:'other',intent:{semanticVerb:{canonical:'count'}}}]});
   await owned('analysis-output-artifact',{kind:'analysis-output-artifact',id:'AOUT-QUERY-LARGE',title:'Synthetic numeric isolation fixture',runRef:{kind:'record',type:'analysis-run',id:'ANR-small-END'},name:'signal_plus_baseline',dataKind:'signal',inlineValue:{axis:Array.from({length:500000},(_,i)=>i/1000),values:Array(500000).fill(1),baseline:Array(500000).fill(0)}});
  });
  r=await retrievalFixture(h.ctx,h.root);await r.refresh();const artifact=(await r.metadata.query({kind:'analysis-output-artifact'}))[0]!;
  const file=vi.spyOn(h.ctx.repoAdapter,'getFile'),get=vi.spyOn(h.ctx.store,'get'),createRecord=vi.spyOn(h.ctx.store,'create'),update=vi.spyOn(h.ctx.store,'update'),remove=vi.spyOn(h.ctx.store,'delete');
  let peakBindings=0;const original=ComposableBudget.prototype.bindings,bindings=vi.spyOn(ComposableBudget.prototype,'bindings').mockImplementation(function(this:ComposableBudget,n){peakBindings=Math.max(peakBindings,n);return original.call(this,n)}),charge=vi.spyOn(ComposableBudget.prototype,'charge');
  const before=await h.ctx.repoAdapter.captureSnapshot!(),memory=process.memoryUsage(),measurements:any[]=[];
  const timed=async(work:()=>Promise<any>)=>{const start=performance.now(),value=await withReadActor({userId:'USR-CONTRACT'},work);return {ms:performance.now()-start,value}};
  for(const dataset of manifest.benchmarks){
   const q:ComposableGraphQuery={queryVersion:2,op:'match',match:{nodes:[{as:'a',kind:'analysis-run',selector:{mode:'identity',id:{kind:'literal',value:'ANR-'+dataset.id+'-ROOT'}}},{as:'b',kind:'analysis-run'},{as:'c',kind:'analysis-run'}],edges:[{from:'a',via:'refers_to',to:'b'},{from:'b',via:'refers_to',to:'c'}]},return:[{as:'integrations',expression:{kind:'aggregate',op:'countDistinct',value:{kind:'reference',node:'c',equality:'identity'}}}]};
   if(dataset.anchorBranch)q.match.nodes[1]!.selector={mode:'identity',id:{kind:'literal',value:'ANR-'+dataset.id+'-0'}};
   file.mockClear();get.mockClear();charge.mockClear();peakBindings=0;
   const cold=await timed(()=>h.ctx.graphQueryService!.queries.execute(q,{transport:'http'})),warm=await timed(()=>h.ctx.graphQueryService!.queries.execute(q,{transport:'http'}));
   for(const value of [cold.value,warm.value]){expect(value).not.toHaveProperty('error');expect(value.rows[0].values.integrations).toEqual({type:'number',value:1});expect(value.coverage.state).toBe('complete')}
   const counts=Object.fromEntries(['candidate','record','field','step'].map(kind=>[kind,charge.mock.calls.filter(([value])=>(value??'step')===kind).length]));
   measurements.push({id:dataset.id,branches:dataset.branches,anchoredBranch:Boolean(dataset.anchorBranch),coldMs:cold.ms,warmMs:warm.ms,outputBytes:Buffer.byteLength(JSON.stringify(warm.value)),peakBindings,chargesAcrossTwoReads:counts,sourceReads:file.mock.calls.length,numericBodyReads:file.mock.calls.filter(([path])=>path===artifact.path).length});
   if(dataset.anchorBranch){const broad=structuredClone(q);delete broad.match.nodes[1]!.selector;const refused=await timed(()=>h.ctx.graphQueryService!.queries.execute(broad,{transport:'http'}));expect(refused.value).toMatchObject({error:{code:'budget-exceeded',recovery:'narrow-scope'}});measurements.at(-1).unscopedRefusal={ms:refused.ms,code:refused.value.error.code};}
   expect(file.mock.calls.filter(([path])=>path===artifact.path)).toEqual([]);expect(get.mock.calls.some(([id])=>id===artifact.recordId)).toBe(false);
  }
  const planned=await timed(()=>h.ctx.graphQueryService!.planner.run({queryVersion:2,text:'Find protocols',execute:false}));expect(planned.value.status).toBe('ready');expect(planned.value.deterministic).toBe(true);
  const explosion:ComposableGraphQuery={queryVersion:2,op:'match',match:{nodes:[{as:'a',kind:'analysis-run',selector:{mode:'identity',id:{kind:'literal',value:'ANR-fanout-ROOT'}}},...['b','c','d'].map(as=>({as,kind:'analysis-run'}))],edges:['b','c','d'].map(to=>({from:'a',via:'refers_to',to}))},return:[{as:'count',expression:{kind:'aggregate',op:'countRows'}}]};
  const bounded=await timed(()=>h.ctx.graphQueryService!.queries.execute(explosion,{transport:'http'}));expect(bounded.value).toMatchObject({error:{code:'budget-exceeded',recovery:'narrow-scope'}});expect(bounded.value).not.toHaveProperty('rows');
  expect(createRecord).not.toHaveBeenCalled();expect(update).not.toHaveBeenCalled();expect(remove).not.toHaveBeenCalled();expect(await h.ctx.repoAdapter.captureSnapshot!()).toEqual(before);
  // A separate, explicit fixture edit measures real committed index catch-up;
  // it is not counted as a query write or hidden in the read-only measurement.
  const retrieval=r;(h.ctx.store as RecordStoreImpl).setWriteHook({onCommit:notification=>h.ctx.jsonLdIndex!.applyRecordTransaction(notification,record=>h.ctx.jsonLdProjector!.project(record),async batch=>{retrieval.metadata.applyCommittedBatch(batch);retrieval.service.enqueueBatch(batch);await h.ctx.graphQueryService!.projection.applyBatch(batch)}),onUpsert:()=>{},onDelete:()=>{}});
  const protocol=(await h.ctx.store.get('PRT-QUERY-BENCHMARK'))!,catchupStart=performance.now();expect((await h.ctx.store.update({envelope:{...protocol,payload:{...object(protocol.payload),description:'Changed fixture signal exclusion.'}},expectedSha:token(protocol)!,actor:'USR-CONTRACT'})).success).toBe(true);await r.service.rebuild();
  const caughtUp=await timed(()=>h.ctx.graphQueryService!.queries.execute({queryVersion:2,op:'match',match:{nodes:[{as:'p',kind:'protocol',selector:{mode:'identity',id:{kind:'literal',value:protocol.recordId}}}],edges:[]},return:[{as:'description',expression:{kind:'field',node:'p',field:'description'}}]},{transport:'http'}));expect(caughtUp.value.rows[0].values.description).toEqual({type:'text',value:'Changed fixture signal exclusion.'});const indexCatchupMs=performance.now()-catchupStart;
  expect(file.mock.calls.filter(([path])=>path===artifact.path)).toEqual([]);
  const after=process.memoryUsage(),report={fixture:'synthetic-disposable-git',numericPoints:500000,datasets:measurements,coldMs:Math.max(...measurements.map(v=>v.coldMs)),warmMs:Math.max(...measurements.map(v=>v.warmMs)),indexCatchupMs,catchupFixtureEdits:1,planningMs:planned.ms,planningMode:'offline-compiled',boundedRefusalMs:bounded.ms,rssDeltaBytes:after.rss-memory.rss,heapDeltaBytes:after.heapUsed-memory.heapUsed,signalBodyReads:0,canonicalCreates:0,canonicalUpdates:0,canonicalDeletes:0,commitsChanged:false};
  if(process.env['PROVENANCE_QUALIFICATION_OUTPUT'])await writeFile(join(process.env['PROVENANCE_QUALIFICATION_OUTPUT'],'query-performance.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log('Query release measurements',JSON.stringify(report));bindings.mockRestore();
 }finally{vi.restoreAllMocks();await r?.close();await h.close()}
},180000);
