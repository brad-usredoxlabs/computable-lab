import {stateReader} from '../cll/state.js';
import {parseCll} from '../cll/index.js';
import {readGraphCll} from '../cll/graphRead.js';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {readFile} from 'node:fs/promises';
import {parse} from 'yaml';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {compileComposable} from './ComposablePlan.js';
import {loadComposableCatalog} from './ComposableCatalog.js';
import {retrievalFixture} from '../test-support/retrievalFixture.js';
import {SourceVersions} from '../retrieval/SourceVersions.js';
import {loadPassagePolicy,pathValue} from '../retrieval/policy.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {withReadActor} from '../security/SourceReadService.js';
import {indexedBindingView} from './ComposableView.js';
import {GraphQueryEngine} from './GraphQueryEngine.js';
import {GraphEdgeIndex} from './GraphEdgeIndex.js';
import type {ComposableGraphQuery,ComposableGraphResult,BindingCell,BindingProof} from './composableTypes.js';
import type {ComposableCatalog} from './ComposableCatalog.js';
let harness:Awaited<ReturnType<typeof recordHarness>>;
beforeAll(async()=>{harness=await recordHarness();},90000);
afterAll(async()=>{await harness?.close();});
describe('composable query semantics',()=>{
 it('uses the effective default page size in cursor identity',()=>{
  const catalog=loadComposableCatalog(harness.ctx.validator),query=simple(),plain=compileComposable(query,catalog,harness.ctx.validator),explicit=compileComposable({...query,page:{size:catalog.defaults.pageSize}},catalog,harness.ctx.validator)
  expect(explicit.hash).toBe(plain.hash)
  expect(compileComposable({...query,page:{size:1}},catalog,harness.ctx.validator).hash).not.toBe(plain.hash)
 })
 it('rejects each Phase 1 semantic error using the shared validator',async()=>{
  const fixtures=parse(await readFile(new URL('../../../test-prompts/composable-graph-query-contracts.yaml',import.meta.url),'utf8'));
  const catalog=loadComposableCatalog(harness.ctx.validator);
  for(const fixture of fixtures.cases)expect(()=>compileComposable(fixture.query,catalog,harness.ctx.validator),fixture.id).not.toThrow();
  for(const query of fixtures.validQueries)expect(()=>compileComposable(query,catalog,harness.ctx.validator)).not.toThrow();
  for(const fixture of fixtures.invalidQueries)expect(()=>compileComposable(fixture.query,catalog,harness.ctx.validator),fixture.id).toThrow();
  const sourceListComparison={...fixtures.cases[0].query,where:eq({kind:'list',items:[1]},{kind:'list',items:[1]})};
  expect(()=>compileComposable(sourceListComparison,catalog,harness.ctx.validator)).toThrowError(expect.objectContaining({code:'type-mismatch'}));
  for(const fixture of fixtures.semanticInvalidQueries){
   expect(()=>compileComposable(fixture.query,catalog,harness.ctx.validator),fixture.id).toThrowError(expect.objectContaining({code:fixture.expectedError}));
  }
 });
});


const ref=(node:string,equality:'version'|'identity'='version')=>({kind:'reference' as const,node,equality});
const field=(node:string,field:string)=>({kind:'field' as const,node,field});
const literal=(value:string|number|boolean|null)=>({kind:'literal' as const,value});
const eq=(left:any,right:any)=>({op:'eq' as const,left,right});
const simple=():ComposableGraphQuery=>({queryVersion:2,op:'match',match:{nodes:[{as:'n',kind:'analysis-run'}],edges:[]},return:[{as:'n',expression:ref('n')}]});
const anchored=(id:string):ComposableGraphQuery=>{const q=simple();q.match.nodes[0]!.selector={mode:'identity',id:literal(id)};return q;};
const joined=():ComposableGraphQuery=>({queryVersion:2,op:'match',match:{nodes:[{as:'a',kind:'analysis-run',selector:{mode:'identity',id:literal('ANR-A')}},{as:'b',kind:'analysis-run'},{as:'d',kind:'analysis-run'}],edges:[{from:'a',via:'refers_to',to:'b'},{from:'b',via:'refers_to',to:'d'}]},return:[{as:'d',expression:ref('d','identity')}]});

describe('deterministic authorized binding execution',()=>{
 let h:Awaited<ReturnType<typeof recordHarness>>,r:Awaited<ReturnType<typeof retrievalFixture>>,catalog:ComposableCatalog,index:GraphEdgeIndex,engine:GraphQueryEngine;
 let partial=false,unavailableField=false,readIds:string[]=[],flip=false,openDelay=0;
 const makeEngine=(policy:ComposableCatalog=catalog,readerActor?:string)=>new GraphQueryEngine({index,store:h.ctx.store,composable:{catalog:policy,validator:h.ctx.validator,open:async(plan,budget)=>{
  if(openDelay)await new Promise(resolve=>setTimeout(resolve,openDelay));budget.check();
  const view=await h.ctx.sourceReads!.view(readerActor?{userId:readerActor}:undefined);
  const snap=await h.ctx.repoAdapter.captureSnapshot!(),gen=h.ctx.graphQueryService!.projection.freshness(view.commit).generation!;
  if(plan.query.scope)throw Object.assign(new Error('No scope adapter installed in this fixture.'),{status:404});
  if(plan.query.snapshot&&plan.query.snapshot.mode!=='current')throw Object.assign(new Error('Version view not installed.'),{status:404});
  const versions=new SourceVersions(h.ctx.repoAdapter,loadPassagePolicy(h.ctx.validator),h.ctx.validator);
  const payloads=new Map<string,Record<string,unknown>>();
  return indexedBindingView({index,view,budget,relations:new Set(['refers_to']),snapshot:{...snap,graphGeneration:gen,permissionScopeHash:contentHash({actor:view.actor.userId,ids:[...view.ids].sort()}),sourceSetHash:contentHash([...view.entries].filter(([id])=>view.ids.has(id)).map(([id,e])=>[id,e.hash]).sort())},
   coverage:()=>({complete:!partial,gaps:partial?[{code:'index-not-current',message:'The authorized projection is catching up.'}]:[]}),
   assertCurrent:async()=>{const now=await h.ctx.repoAdapter.captureSnapshot!();if(flip||now.commit!==snap.commit)throw Object.assign(new Error('Changed source generation.'),{status:503});},
   readNode:async n=>{
    readIds.push(n.id);const entry=view.entries.get(n.source?.recordId??n.id)!;
    const source=await versions.header(entry,view.commit),payload=await versions.committed(source);payloads.set(n.id,payload);
    const proof:BindingProof={id:contentHash({source,fieldPath:'$'}),source,fieldPath:'$',meaning:'recorded-reference'};
    const fields:Record<string,BindingCell>={};for(const f of policy.nodes.find(k=>k.id===n.type)?.fields??[]){const value=pathValue(payload,f.path);if(value!==undefined)fields[f.id]=f.unit?{type:'quantity',value:Number(value),unit:f.unit}:{type:f.type==='identity'?'text':f.type,value} as BindingCell;}
    if(unavailableField)fields.peakWidth={type:'null',reason:'unavailable'};
    return {id:n.id,kind:n.type,source,fields,proofs:[proof]};
   },
   readEdge:async(e,from)=>{
    const inputs=object(payloads.get(from.id)?.frozenInputRefs),pair=Object.entries(inputs).find(([,v])=>object(v).id===e.target);
    if(!pair)return null;const fieldPath='$.frozenInputRefs.'+pair[0]+'.id';
    const proof:BindingProof={id:contentHash({source:from.source,fieldPath}),source:from.source,fieldPath,relation:e.verb,meaning:'recorded-reference'};
    return {proofs:[proof]};
   }
  });
 }}});
 beforeAll(async()=>{
  h=await recordHarness();r=await retrievalFixture(h.ctx,h.root);catalog=loadComposableCatalog(h.ctx.validator);index=GraphEdgeIndex.inMemory();
  const method=await create(h.ctx,'analysis-revision',{kind:'analysis-revision',id:'ANREV-QUERY',title:'Synthetic query fixture only',entryScript:'synthetic-not-executed.py',sdkVersion:'synthetic-not-executed'});
  for(const [id,width,parents,time] of [['ANR-D',6,[], '2026-12-01T01:00:00Z'],['ANR-B',2,['ANR-D'],'2026-12-02T01:00:00Z'],['ANR-C',4,['ANR-D'],'2026-12-03T01:00:00Z'],['ANR-A',null,['ANR-B','ANR-C'],'2026-12-04T01:00:00Z']] as const){
   await create(h.ctx,'analysis-run',{kind:'analysis-run',id,title:id,revisionRef:{kind:'record',type:'analysis-revision',id:method.recordId},status:'succeeded',startedAt:time,parameters:width===null?{}:{peak_width_s:width},frozenInputRefs:Object.fromEntries(parents.map((id,i)=>['parent'+i,{kind:'record',type:'analysis-run',id}]))});
   await h.ctx.authorizationService.ensureOwnerPolicy((await h.ctx.store.get(id))!,'USR-CONTRACT');
  }
  await r.refresh();
  for(const entry of await r.metadata.query({kind:'analysis-run'})){
   index.addNode({id:entry.recordId,type:entry.kind!,label:entry.title!,source:{recordId:entry.recordId}});
   const payload=object((await h.ctx.store.get(entry.recordId))!.payload);
   for(const v of Object.values(object(payload.frozenInputRefs)))index.addEdge({source:entry.recordId,verb:'refers_to',target:String(object(v).id),provenance:{recordId:entry.recordId}});
  }
  engine=makeEngine();
 },90000);
 afterAll(async()=>{index?.close();await r?.close();await h?.close();});
 const run=async(q:ComposableGraphQuery,e=engine,signal?:AbortSignal)=>withReadActor({userId:'USR-CONTRACT'},()=>e.executeComposable(q,signal));
 const result=async(q:ComposableGraphQuery,e=engine)=>{
  const value=await run(q,e);expect(value).not.toHaveProperty('error');return value as ComposableGraphResult;
 };
 it('CLL binds inspections and authorized rows to the same snapshot',async()=>{
  const table={project:'study',units:{},tables:[{name:'analysis_run',kind:'analysis-run',fields:{title:'text' as const}}],relations:[]};
  const query='SELECT a.title FROM analysis_run AS a;';
  const current=await readGraphCll(parseCll(query),table,q=>run(q));
  const state=(snapshot:string)=>stateReader({snapshot,project:'study',asOf:'2026-01-01T00:00:00Z',
    declarations:[{name:'screening',claims:[],complete:true}],aliases:{},records:[],origins:[],observations:[],denominators:[]});
  const batch=parseCll(query+' SHOW FACTS FOR screening;');
  const mixed=await readGraphCll(batch,{...table,state:state(current.results[0]!.snapshot)},q=>run(q));
  expect(mixed.results[1]).toMatchObject({kind:'inspection',complete:true,entries:[]});
  expect(mixed.proofs).toEqual(current.proofs);
  await expect(readGraphCll(batch,{...table,state:state('other')},q=>run(q))).rejects.toMatchObject({code:'CLL_UNAVAILABLE'});
 });
 it('CLL preserves native authorized edge multiplicity and source proofs',async()=>{
  const doc=parseCll('SELECT a.title, b.title FROM analysis_run AS a JOIN analysis_run AS b VIA refers_to ORDER BY a.title, b.title;');
  const publication={project:'study',units:{},tables:[{name:'analysis_run',kind:'analysis-run',fields:{title:'text' as const}}],
    relations:[{name:'refers_to',from:'analysis_run',to:'analysis_run'}]};
  const native=await result({queryVersion:2,op:'match',match:{nodes:[{as:'a',kind:'analysis-run'},{as:'b',kind:'analysis-run'}],
    edges:[{from:'a',via:'refers_to',to:'b'}]},return:[{as:'a',expression:field('a','title')},{as:'b',expression:field('b','title')}]});
  const cll=await readGraphCll(doc,publication,q=>run(q));
  const selected=cll.results[0]!;
  if(selected.kind!=='select')throw new Error('Expected selected rows');
  expect(selected.rows.map(r=>r.values)).toEqual(native.rows.map(r=>[r.values.a,r.values.b].map(c=>c?.type==='text'?c.value:null)).sort());
  expect(selected.rows).toHaveLength(4);
  expect(cll.proofs.some(p=>p.relation==='refers_to')).toBe(true);
  await expect(readGraphCll(doc,publication,async q=>{
    const v=await result(q);
    if(q.match.edges.length)v.snapshot!.permissionScopeHash='changed';
    return v;
  })).rejects.toMatchObject({code:'CLL_UNAVAILABLE'});
 });
 it('joins via actual SQLite edges with exact disposable committed source proofs and no writes',async()=>{
  const before=await h.ctx.repoAdapter.captureSnapshot!();readIds=[];
  const value=await result(joined());expect(value.rows).toHaveLength(2);expect(value.rows.map(r=>r.values.d)).toEqual([expect.objectContaining({type:'reference',value:expect.objectContaining({id:'ANR-D'})}),expect.objectContaining({type:'reference',value:expect.objectContaining({id:'ANR-D'})})]);
  expect(value.rows[0]!.key).not.toBe(value.rows[1]!.key);expect(readIds).toHaveLength(4);
  expect(value.proofs.every(p=>p.source.kind==='record-commit'&&p.source.commit===before.commit)).toBe(true);
  expect(await h.ctx.repoAdapter.captureSnapshot!()).toEqual(before);
 });
 it('uses an indexed identity anchor without unrelated record reads',async()=>{
  readIds=[];const value=await result(anchored('ANR-C'));expect(value.rows).toHaveLength(1);expect(readIds).toEqual(['ANR-C']);
 });
 it('plans from a selective incoming anchor and applies scalar filters before further expansion',async()=>{
  const q=joined();delete q.match.nodes[0]!.selector;q.match.nodes[2]!.selector={mode:'identity',id:literal('ANR-D')};
  q.match.where=eq(field('b','title'),literal('ANR-B'));q.return=[{as:'a',expression:ref('a')}];
  const value=await result(q);expect(value.rows).toHaveLength(1);expect((value.rows[0]!.values.a as any).value.id).toBe('ANR-A');
 });
 it('retains bags, merges distinct witnesses, aggregates before pagination and counts identities deliberately',async()=>{
  const q=joined();q.distinct=true;const distinct=await result(q);expect(distinct.rows).toHaveLength(1);expect(distinct.rows[0]!.proofIds.length).toBeGreaterThan(3);
  delete q.distinct;q.return=[{as:'rows',expression:{kind:'aggregate',op:'countRows'}},{as:'unique',expression:{kind:'aggregate',op:'countDistinct',value:ref('d','identity')}}];q.page={size:1};const total=await result(q);
  expect(total.rows[0]!.values).toEqual({rows:{type:'number',value:2},unique:{type:'number',value:1}});
 });
 it('preserves optional rows with local filters and honest nulls',async()=>{
  const q=simple();q.optional=[{nodes:[{as:'child',kind:'analysis-run'}],edges:[{from:'n',via:'refers_to',to:'child'}],where:eq(field('child','title'),literal('ANR-D'))}];q.return.push({as:'child',expression:ref('child')});
  const value=await result(q);expect(value.rows).toHaveLength(4);expect(value.rows.filter(r=>r.values.child?.type==='null')).toHaveLength(2);
  q.where={op:'isNull',value:ref('child')};expect((await result(q)).rows).toHaveLength(2);
 });
 it('supports correlated existence, negation, membership and three-valued null tests',async()=>{
  const q=simple();q.where={op:'notExists',match:{nodes:[{as:'child',kind:'analysis-run'}],edges:[{from:'n',via:'refers_to',to:'child'}]}};
  expect((await result(q)).rows.map(r=>(r.values.n as any).value.id)).toEqual(['ANR-D']);
  q.where={op:'not',arg:eq(field('n','peakWidth'),{kind:'param',name:'width'})};q.parameters={width:{type:'quantity',value:2,unit:'s'}};expect((await result(q)).rows).toHaveLength(2);
  q.where={op:'in',left:field('n','title'),right:{kind:'list',items:['ANR-B','ANR-C']}};expect((await result(q)).rows).toHaveLength(2);
  q.where={op:'notIn',left:field('n','title'),right:{kind:'list',items:['ANR-B',null]}};expect((await result(q)).rows).toHaveLength(0);
 });
 it('implements numeric units, every aggregate, missing populations, and empty-input semantics',async()=>{
  const q=simple();q.where={op:'isNotNull',value:field('n','peakWidth')};q.return=['sum','mean','median','min','max','stddev'].map(op=>({as:op,expression:{kind:'aggregate',op:op as any,value:field('n','peakWidth')}}));
  const value=await result(q);expect(value.rows[0]!.values).toEqual({sum:{type:'quantity',unit:'s',value:12},mean:{type:'quantity',unit:'s',value:4},median:{type:'quantity',unit:'s',value:4},min:{type:'quantity',unit:'s',value:2},max:{type:'quantity',unit:'s',value:6},stddev:{type:'quantity',unit:'s',value:2}});
  delete q.where;expect((await result(q)).rows[0]!.values.mean).toEqual({type:'null',reason:'unavailable'});
  q.where=eq(field('n','title'),literal('no-such-run'));q.return=[{as:'count',expression:{kind:'aggregate',op:'countRows'}},{as:'mean',expression:{kind:'aggregate',op:'mean',value:field('n','peakWidth')}}];
  expect((await result(q)).rows[0]!.values).toEqual({count:{type:'number',value:0},mean:{type:'null',reason:'not-recorded'}});
 });
 it('counts null populations explicitly and keeps single-value deviation undefined',async()=>{
  const q=simple();q.return=[{as:'bindings',expression:{kind:'aggregate',op:'countRows'}},{as:'values',expression:{kind:'aggregate',op:'countDistinct',value:field('n','peakWidth')}}];
  expect((await result(q)).rows[0]!.values).toEqual({bindings:{type:'number',value:4},values:{type:'number',value:3}});
  const single=anchored('ANR-B');single.return=[{as:'deviation',expression:{kind:'aggregate',op:'stddev',value:field('n','peakWidth')}}];
  expect((await result(single)).rows[0]!.values.deviation).toEqual({type:'null',reason:'not-recorded'});
 });
 it('groups nulls together, orders numerically and honors null placement',async()=>{
  const q=simple();q.return=[{as:'width',expression:field('n','peakWidth')},{as:'count',expression:{kind:'aggregate',op:'countRows'}}];q.groupBy=[field('n','peakWidth')];q.orderBy=[{column:'width',direction:'desc',nulls:'first'}];
  const value=await result(q);expect(value.rows.map(r=>r.values.width)).toEqual([{type:'null',reason:'not-recorded'},{type:'quantity',value:6,unit:'s'},{type:'quantity',value:4,unit:'s'},{type:'quantity',value:2,unit:'s'}]);
 });
 it('uses actual datetime instants and half-open intervals',async()=>{
  const q=simple();q.parameters={start:{type:'datetime',value:'2026-12-02T02:00:00+01:00'},end:{type:'datetime',value:'2026-12-04T01:00:00Z'}};q.where={op:'and',args:[{op:'gte',left:field('n','startedAt'),right:{kind:'param',name:'start'}},{op:'lt',left:field('n','startedAt'),right:{kind:'param',name:'end'}}]};
  expect((await result(q)).rows).toHaveLength(2);
  q.where=eq(field('n','startedAt'),{kind:'param',name:'start'});expect((await result(q)).rows).toHaveLength(1);
 });
 it('traverses bounded simple paths and includes explicit zero-hop identity',async()=>{
  const q=anchored('ANR-A');q.match.nodes.push({as:'end',kind:'analysis-run'});q.match.edges.push({from:'n',via:'refers_to',to:'end',length:{min:0,max:3,mode:'simple'}});q.return=[{as:'end',expression:ref('end','identity')}];
  const value=await result(q);expect(value.rows).toHaveLength(5);q.distinct=true;expect((await result(q)).rows).toHaveLength(4);
 });
 it('prunes unreadable intermediates before loading, joining, explaining or counting',async()=>{
  readIds=[];const q=joined();q.explain=true;
  const value=await withReadActor({userId:'USR-CONTRACT',allowedRecordIds:['ANR-A','ANR-C','ANR-D']},()=>engine.executeComposable(q));
  expect(value).not.toHaveProperty('error');expect((value as ComposableGraphResult).rows).toHaveLength(1);expect(readIds).not.toContain('ANR-B');
  expect(JSON.stringify(value)).not.toContain('ANR-B');
  expect(await withReadActor({userId:'USR-OTHER'},()=>makeEngine(catalog,'USR-CONTRACT').executeComposable(simple()))).toHaveProperty('error.code','unauthenticated');
  expect(await engine.executeComposable(simple())).toHaveProperty('error.code','unauthenticated');
  q.return=[{as:'total',expression:{kind:'aggregate',op:'countRows'}}];
  const total=await withReadActor({userId:'USR-CONTRACT',allowedRecordIds:['ANR-A','ANR-D']},()=>engine.executeComposable(q));
  expect((total as ComposableGraphResult).rows[0]!.values.total).toEqual({type:'number',value:0});
 });
 it('terminates a recorded cycle without repeating a node in a simple path',async()=>{
  const saved=await result(anchored('ANR-D')),source=(saved.rows[0]!.values.n as Extract<BindingCell,{type:'reference'}>).value.source;
  const before=(await h.ctx.store.get('ANR-D'))!;const payload={...object(before.payload),frozenInputRefs:{cycle:{kind:'record',type:'analysis-run',id:'ANR-A'}}};
  expect((await h.ctx.store.update({envelope:{...before,payload},actor:'USR-CONTRACT'})).success).toBe(true);await r.refresh();
  index.addEdge({source:'ANR-D',verb:'refers_to',target:'ANR-A',provenance:{recordId:'ANR-D'}});
  try{
   const q=anchored('ANR-A');q.match.nodes.push({as:'end',kind:'analysis-run'});q.match.edges.push({from:'n',via:'refers_to',to:'end',length:{min:0,max:3,mode:'simple'}});q.return=[{as:'end',expression:ref('end')}];
   expect((await result(q)).rows).toHaveLength(5);
   const exact=anchored('ANR-D');exact.parameters={source:{type:'source',value:source}};exact.match.nodes[0]!.selector={mode:'exact',source:{kind:'param',name:'source'}};
   const missing=await result(exact);expect(missing.rows).toEqual([]);expect(missing.coverage.state).toBe('partial');
  }finally{
   const current=(await h.ctx.store.get('ANR-D'))!;expect((await h.ctx.store.update({envelope:{...current,payload:before.payload},actor:'USR-CONTRACT'})).success).toBe(true);await r.refresh();
   index.deleteSource('ANR-D');index.addNode({id:'ANR-D',type:'analysis-run',label:'ANR-D',source:{recordId:'ANR-D'}});
  }
 });
 it('cannot establish negative existence or complete aggregates from incomplete coverage',async()=>{
  partial=true;try{
   const q=simple();q.where={op:'notExists',match:{nodes:[{as:'child',kind:'analysis-run'}],edges:[{from:'n',via:'refers_to',to:'child'}]}};const absent=await result(q);expect(absent.rows).toHaveLength(0);expect(absent.coverage.count.kind).toBe('lower-bound');
   delete q.where;q.return=[{as:'total',expression:{kind:'aggregate',op:'countRows'}}];const aggregate=await result(q);expect(aggregate.rows[0]!.values.total).toEqual({type:'null',reason:'unavailable'});
   const positive=simple();positive.where={op:'exists',match:{nodes:[{as:'child',kind:'analysis-run'}],edges:[{from:'n',via:'refers_to',to:'child'}]}};
   expect((await result(positive)).rows).toHaveLength(3);
  }finally{partial=false;}
 });
 it('treats an unavailable scalar as a gap before asserting counts',async()=>{
  unavailableField=true;try{const q=simple();q.where={op:'isNotNull',value:field('n','peakWidth')};const value=await result(q);expect(value.coverage.state).toBe('partial');expect(value.rows).toEqual([]);}finally{unavailableField=false;}
 });
 it('paginates stably and rejects tampering, changed parameters, actor and generations',async()=>{
  const q=simple();q.page={size:2};q.orderBy=[{column:'n',direction:'asc',nulls:'last'}];const one=await result(q);expect(one.nextCursor).toBeTruthy();q.page.cursor=one.nextCursor!;const two=await result(q);expect(two.rows).toHaveLength(2);expect(new Set([...one.rows,...two.rows].map(r=>r.key)).size).toBe(4);
  const token=q.page.cursor;q.page.cursor=token+'x';expect(await run(q)).toHaveProperty('error.code','invalid-query');q.page.cursor=token;q.parameters={unused:{type:'text',value:'changed'}};expect(await run(q)).toHaveProperty('error.code','invalid-query');delete q.parameters;
  expect(await withReadActor({userId:'USR-OTHER'},()=>engine.executeComposable(q))).toHaveProperty('error.code','invalid-query');
  flip=true;try{expect(await run(q)).toHaveProperty('error.code','source-unavailable');}finally{flip=false;}
 });
 it('enforces cancellation, input, candidate, field, intermediate and result budgets',async()=>{
  const controller=new AbortController();controller.abort();expect(await run(simple(),engine,controller.signal)).toHaveProperty('error.code','cancelled');
  for(const [key,value,query] of [['maxQueryBytes',10,simple()],['maxCandidates',1,simple()],['maxFieldReads',1,simple()],['maxIntermediateBindings',1,simple()],['maxRecordReads',1,simple()],['maxResultBytes',10,simple()],['maxSteps',1,joined()],['maxProofsPerRow',1,joined()],['maxProofs',1,joined()]] as const){const policy=structuredClone(catalog);policy.limits[key]=value;expect(await run(query,makeEngine(policy)),key).toHaveProperty('error.code','budget-exceeded');}
 });
 it('cancels a pending read and returns a bounded timeout without continuing matching',async()=>{
  const policy=structuredClone(catalog);policy.limits.timeoutMs=5;openDelay=30;readIds=[];
  try{expect(await run(simple(),makeEngine(policy))).toHaveProperty('error.code','budget-exceeded');await new Promise(resolve=>setTimeout(resolve,40));expect(readIds).toEqual([]);}finally{openDelay=0;}
  const controller=new AbortController();openDelay=30;
  try{const pending=run(simple(),engine,controller.signal);controller.abort();expect(await pending).toHaveProperty('error.code','cancelled');await new Promise(resolve=>setTimeout(resolve,40));expect(readIds).toEqual([]);}finally{openDelay=0;}
 });
 it('uses identity parameters and exact sources without substituting another version',async()=>{
  const q=simple();q.parameters={id:{type:'identity',value:'ANR-B'}};q.where=eq(ref('n','identity'),{kind:'param',name:'id'});
  const value=await result(q);expect(value.rows).toHaveLength(1);const source=(value.rows[0]!.values.n as Extract<BindingCell,{type:'reference'}>).value.source;
  delete q.where;q.parameters={source:{type:'source',value:source}};q.match.nodes[0]!.selector={mode:'exact',source:{kind:'param',name:'source'}};
  expect((await result(q)).rows).toHaveLength(1);
  q.snapshot={mode:'action-bound',actionId:'ACT-NOT-AVAILABLE'};expect(await run(q)).toHaveProperty('error.code','source-unavailable');
 });
 it('reports uninstalled text composition and unavailable passages without inventing an empty search',async()=>{
  const q=anchored('ANR-B');q.return.push({as:'passages',expression:{kind:'passages',node:'n'}});
  const value=await result(q);expect(value.rows[0]!.values.passages).toEqual({type:'null',reason:'unavailable'});expect(value.coverage.state).toBe('partial');
  q.seeds=[{node:'n',query:literal('solvent exclusion')}];expect(await run(q)).toHaveProperty('error.code','source-unavailable');
 });
 it('keeps v1 dispatch unchanged and refuses an engine without a qualified reader',async()=>{
  const old=new GraphQueryEngine({index,store:h.ctx.store});expect(await old.executeComposable(simple())).toHaveProperty('error.code','version-not-admitted');await expect(old.execute(simple() as any)).rejects.toThrow('invalid_query');
  expect((await old.execute({op:'find',type:'analysis-run'})).objects).toHaveLength(4);
 });
});
