import {beforeAll,afterAll,it,expect,vi} from 'vitest';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {retrievalFixture} from '../test-support/retrievalFixture.js';
import {ActionProvenanceService} from '../provenance/ActionProvenanceService.js';
import {withReadActor} from '../security/SourceReadService.js';
import {queryAdmission,validateQueryRolloutOverride} from './QueryAdmission.js';
import {currentAction} from '../provenance/ActionContext.js';
import {nativeSourceTools} from '../retrieval/SourceTools.js';
import type {ComposableGraphQuery} from './composableTypes.js';
const scope={transport:'http' as const},q:ComposableGraphQuery={queryVersion:2,op:'match',match:{nodes:[{as:'p',kind:'protocol'}],edges:[]},return:[{as:'protocol',expression:{kind:'reference',node:'p',equality:'version'}}]};
const owner=<T>(work:()=>Promise<T>)=>withReadActor({userId:'USR-CONTRACT'},work);
let h:Awaited<ReturnType<typeof recordHarness>>,r:Awaited<ReturnType<typeof retrievalFixture>>;
beforeAll(async()=>{h=await recordHarness();h.ctx.actionProvenance=new ActionProvenanceService(h.ctx,join(h.root,'query-admission'));const p=await create(h.ctx,'protocol',{kind:'protocol',recordId:'PRT-ADMISSION',title:'Solvent source',description:'Exclude solvent front.',steps:[{stepId:'inspect',label:'Inspect',ordinal:1,kind:'other',intent:{semanticVerb:{canonical:'count'}}}]});await h.ctx.authorizationService.ensureOwnerPolicy(p,'USR-CONTRACT');r=await retrievalFixture(h.ctx,h.root);await r.refresh()},90000);
afterAll(async()=>{await r?.close();await h?.close()});
it('validates installed feature/stage/operator overrides without caller authority',()=>{
 expect(()=>validateQueryRolloutOverride({stage:'invented'})).toThrow();expect(()=>validateQueryRolloutOverride({operators:['invented']})).toThrow();expect(()=>validateQueryRolloutOverride({actor:'USR-OTHER'})).toThrow();expect(()=>validateQueryRolloutOverride({stage:'gc-read-only',operators:['match','reference']})).not.toThrow();
 expect(queryAdmission({graphQueries:{readerEnabled:false}} as any)).toMatchObject({allowed:false,captureAffected:false});expect(queryAdmission({graphQueries:{featureVersion:'uninstalled'}} as any).allowed).toBe(false);
});
it('stages GC before knowledge and limits operators through the same HTTP/MCP/native gateway',async()=>{
 const previous=h.ctx.appConfig,engine=vi.spyOn(h.ctx.graphQueryService!.engine,'executeComposable');
 try{
  h.ctx.appConfig={...previous,graphQueries:{stage:'gc-read-only'}} as any;const caps=await owner(async()=>h.ctx.graphQueryService!.queries.capabilities({},scope));expect(caps).toMatchObject({admission:{featureVersion:'graph-queries-v2',stage:'gc-read-only',captureAffected:false}});
  const knowledge:ComposableGraphQuery={...q,match:{nodes:[{as:'p',kind:'context'}],edges:[]}};expect(await owner(()=>h.ctx.graphQueryService!.queries.execute(knowledge,scope))).toMatchObject({error:{code:'version-not-admitted'}});expect(engine).not.toHaveBeenCalled();
  expect(nativeSourceTools(h.ctx,'USR-CONTRACT',['lab.query'],async()=>{},{transport:'native',component:'protocol-workbench',componentVersion:'1.1.0'})?.definitions??[]).toEqual([]);
  h.ctx.appConfig={...previous,graphQueries:{stage:'workflow-read-only',operators:['match','reference']}} as any;
  const aggregate:ComposableGraphQuery={...q,return:[{as:'count',expression:{kind:'aggregate',op:'countRows'}}]};expect(await owner(()=>h.ctx.graphQueryService!.queries.execute(aggregate,scope))).toMatchObject({error:{code:'version-not-admitted'}});expect(engine).not.toHaveBeenCalled();
  expect(await owner(()=>h.ctx.graphQueryService!.queries.execute(q,scope))).not.toHaveProperty('error');
 }finally{h.ctx.appConfig=previous;engine.mockRestore()}
});
it('rolls back v2 without disabling v1, source reopening or request capture',async()=>{
 const previous=h.ctx.appConfig;
 try{
  const found=await owner(()=>r.service.search({query:'"solvent front"'})),citation=found.hits[0]!.citation,before=await h.ctx.repoAdapter.captureSnapshot!();
  h.ctx.appConfig={...previous,graphQueries:{stage:'disabled'}} as any;expect(await owner(()=>h.ctx.graphQueryService!.queries.execute(q,scope))).toMatchObject({error:{code:'version-not-admitted'}});
  expect(await owner(()=>h.ctx.graphQueryService!.engine.execute({op:'find',type:'protocol'}))).toHaveProperty('objects');expect((await owner(()=>r.service.readSource({locator:citation.locator}))).excerpt).toBe(citation.excerpt);
  let action='';await owner(()=>h.ctx.actionProvenance!.withRequest('USR-CONTRACT',{key:'rollback-request',origin:{kind:'chat',endpoint:'event-editor',threadId:'admission',messageId:'rollback'},text:'Retain during query rollback.'},async()=>{action=currentAction()!.actionId}));expect((await owner(()=>h.ctx.actionProvenance!.history('USR-CONTRACT',{target:{kind:'action',id:action}}))).actions[0]!.requests[0]!.content!.value).toBe('Retain during query rollback.');expect(await h.ctx.repoAdapter.captureSnapshot!()).toEqual(before);
 }finally{h.ctx.appConfig=previous}
});
it('withholds a completed read if its operators are disabled while private capture runs',async()=>{
 const previous=h.ctx.appConfig,record=h.ctx.actionProvenance!.recordQuery.bind(h.ctx.actionProvenance);const changed=vi.spyOn(h.ctx.actionProvenance!,'recordQuery').mockImplementation(async(...args)=>{await record(...args);h.ctx.appConfig={...previous,graphQueries:{operators:['match']}} as any});
 try{expect(await owner(()=>h.ctx.graphQueryService!.queries.execute(q,scope))).toMatchObject({error:{code:'version-not-admitted'}})}finally{changed.mockRestore();h.ctx.appConfig=previous}
});
it('preserves private invalid-query outcomes when admission adds an earlier compile check',async()=>{
 let action='';const invalid={...q,where:{op:'eq',left:{kind:'field',node:'p',field:'title'},right:{kind:'param',name:'missing'}}};
 await owner(()=>h.ctx.actionProvenance!.withRequest('USR-CONTRACT',{key:'invalid-query-capture',origin:{kind:'chat',endpoint:'event-editor',threadId:'admission',messageId:'invalid'},text:'Find my protocol.'},async()=>{
  action=currentAction()!.actionId;expect(await h.ctx.graphQueryService!.queries.execute(invalid,scope)).toMatchObject({error:{code:'unbound-parameter'}});
 }));
 const history=await owner(()=>h.ctx.actionProvenance!.history('USR-CONTRACT',{target:{kind:'action',id:action}}));expect(history.actions[0]!.queries).toHaveLength(1);expect(history.actions[0]!.queries![0]!.outcome).toMatchObject({state:'error',error:{code:'unbound-parameter'}});
});
