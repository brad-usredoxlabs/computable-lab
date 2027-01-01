import {expect,it} from 'vitest';
import Fastify from 'fastify';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {retrievalFixture} from '../test-support/retrievalFixture.js';
import {LocalIdentityService} from '../security/LocalIdentityService.js';
import {registerSourceRetrievalRoutes} from '../api/routes/source-retrieval.js';
import {ActionProvenanceService} from '../provenance/ActionProvenanceService.js';
import {RecordRevisionService,contentHash,token} from '../revisions/RecordRevisionService.js';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {ToolRegistry} from '../ai/ToolRegistry.js';
import {registerRecordTools} from '../mcp/tools/recordTools.js';

it('browser routes share source authorization and exact version readers, with no publication or fallback',async()=>{
 const f=await recordHarness(),r=await retrievalFixture(f.ctx,f.root),app=Fastify();
 try{
  f.ctx.localIdentityService=new LocalIdentityService(f.ctx.store);
  f.ctx.actionProvenance=new ActionProvenanceService(f.ctx,join(f.root,'journal'));
  await create(f.ctx,'user',{kind:'user',recordId:'USR-OTHER',username:'history-other',displayName:'Other reader',email:'other@example.test',status:'active'});
  const doc=await create(f.ctx,'controlled-document',{kind:'controlled-document',id:'DOC-BROWSER',title:'Browser source',state:'draft',lifecycleId:'document-controlled-signing',body:'<p id="solvent">Exclude the solvent front.</p>'});
  await f.ctx.authorizationService.ensureOwnerPolicy(doc,'USR-CONTRACT');
  const revision=await new RecordRevisionService(f.ctx.store).capture(doc,'USR-CONTRACT','derivation');
  await f.ctx.authorizationService.ensureOwnerPolicy(revision,'USR-CONTRACT');
  await r.refresh();registerSourceRetrievalRoutes(app,f.ctx);
  const before=await f.ctx.repoAdapter.captureSnapshot!();
  const call=(url:string,payload:unknown,user='USR-CONTRACT')=>app.inject({method:'POST',url,payload,headers:{'x-user-id':user}});
  const found=await call('/sources/search',{query:'solvent'});expect(found.statusCode,found.body).toBe(200);expect(found.headers['cache-control']).toBe('no-store');
  const citation=found.json().hits[0].citation;
  const opened=await call('/sources/read',{locator:citation.locator});expect(opened.json().excerpt).toContain('Exclude the solvent front.');
  const pin={kind:'record',type:'controlled-document',id:doc.recordId,revisionRef:{kind:'record',type:'record-revision',id:revision.recordId},contentHash:contentHash(doc.payload)};
  const resolved=await call('/sources/resolve',{pin});expect(resolved.statusCode,resolved.body).toBe(200);expect(resolved.json().locator.ref).toEqual(pin);
  const denied=await call('/sources/read',{locator:citation.locator},'USR-OTHER');expect(denied.statusCode).toBe(404);expect(denied.body).not.toContain('solvent');
  const bad=await call('/sources/resolve',{pin:{...pin,contentHash:'0'.repeat(64)}});expect(bad.statusCode).toBe(404);expect(bad.body).not.toContain('solvent');
  expect((await call('/sources/search',{query:'solvent',actor:'USR-OTHER'})).statusCode).toBe(400);
  expect((await call('/sources/working-history',{target:{kind:'record',id:doc.recordId}})).json()).toMatchObject({actions:[],completeness:'partial'});
  expect(await f.ctx.repoAdapter.captureSnapshot!()).toEqual(before);
  const current=(await f.ctx.store.get(doc.recordId))!;
  expect((await f.ctx.store.update({envelope:{...current,payload:{...current.payload as object,body:'<p>New head text.</p>'}},expectedSha:token(current)!})).success).toBe(true);
  await r.refresh();const edited=await f.ctx.repoAdapter.captureSnapshot!();
  const historical=await call('/sources/read',{locator:citation.locator});expect(historical.statusCode,historical.body).toBe(200);expect(historical.json()).toMatchObject({excerpt:opened.json().excerpt,sourceState:'historical'});
  expect(await f.ctx.repoAdapter.captureSnapshot!()).toEqual(edited);
 }finally{await app.close();await r.close();await f.close();}
});
it('actor-bound MCP writes retain actual API intent and join native transaction capture',async()=>{
 const f=await recordHarness(),server=new McpServer({name:'provenance-write-test',version:'1'}),registry=new ToolRegistry();
 try{
  f.ctx.actionProvenance=new ActionProvenanceService(f.ctx,join(f.root,'journal'));
  registerRecordTools(server,f.ctx,registry);
  const result=await registry.get('record_create')!.handler({schemaId:'https://computable-lab.com/schema/computable-lab/study.schema.yaml',payload:{kind:'study',recordId:'STU-MCP-HISTORY',title:'MCP history',shortSlug:'mcp-history'}},{userId:'USR-CONTRACT'});
  expect(result.isError).not.toBe(true);
  const history=await f.ctx.actionProvenance.history('USR-CONTRACT',{target:{kind:'record',id:'STU-MCP-HISTORY'}});
  expect(history.actions[0]?.requests[0]?.origin).toMatchObject({kind:'api',component:'mcp',entryPoint:'record_create'});
  expect(history.actions[0]?.requests[0]?.content).toBeUndefined();
  const pending=await f.ctx.actionProvenance.pending('USR-CONTRACT');expect(pending.flatMap(x=>x.events).some(e=>e.action==='provenance_succeeded')).toBe(true);
 }finally{await server.close();await f.close();}
});
