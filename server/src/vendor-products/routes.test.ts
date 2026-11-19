import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { recordHarness, create } from '../contracts/recordHarness.js';
import { StorageService } from '../storage/StorageService.js';
import { registerVendorProductIntakeRoutes } from './routes.js';
import { registerDraftRoutes } from '../drafts/draftRoutes.js';
import type { AppConfig } from '../config/types.js';
const ai = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../ai/InferenceClient.js', () => ({ createInferenceClient: () => ({
  async *completeStream(request: {messages: Array<{content: string}>}) {
    ai.calls++;
    const input = JSON.parse(request.messages[1]!.content), source = input.sources[0];
    const values = [['material_name','Clofibrate'],['product_name','Clofibrate'],['vendor','Fixture Vendor'],['catalog_number','TEST-123'],['cas_number','637-07-0'],['molecular_weight',242.7]];
    const facts = values.map(([field,value], index) => ({id:`fact-${index}`,field,value,...(field==='molecular_weight'?{unit:'g/mol'}:{}),evidence:{sourceId:source.id,page:1,quote:source.pages[0].text}}));
    yield {id:'product-extraction',choices:[{index:0,delta:{content:JSON.stringify({facts,warnings:[]})},finish_reason:'stop'}]};
  },
}) }));
let h: Awaited<ReturnType<typeof recordHarness>>, app: ReturnType<typeof Fastify>;
const actor = 'USR-CONTRACT';
beforeAll(async () => {
  h=await recordHarness();
  h.ctx.storageService=new StorageService([{id:'lab-bucket',label:'Lab bucket',kind:'local-mount',default:true,mountPath:join(h.root,'bucket')}]);
  h.ctx.appConfig={ai:{inference:{baseUrl:'http://model.test',model:'fixture'}}} as AppConfig;
  h.ctx.localIdentityService={resolveRequestUser:async(request:{headers:Record<string,string>})=>({userId:request.headers['x-user-id']??actor})} as never;
  await create(h.ctx,'user',{kind:'user',recordId:'USR-OTHER',username:'other',displayName:'Other',email:'other@example.test',status:'active'});
  const html='<h1>Clofibrate</h1><p>Fixture Vendor; TEST-123; CAS 637-07-0; Molecular weight 242.70 g/mol.</p><a href="/specification">Specification sheet</a><a href="/sds">Safety data sheet</a>';
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>new Response(String(url).endsWith('/sds')?'<h1>Safety data sheet</h1><p>Clofibrate</p>':html,{headers:{'content-type':'text/html'}})));
  app=Fastify();await app.register(async api=>{registerVendorProductIntakeRoutes(api,h.ctx);registerDraftRoutes(api,h.ctx)},{prefix:'/api'});
},30000);
afterAll(async()=>{await app?.close();await h?.close();vi.unstubAllGlobals()});
const post=(url:string,payload:unknown)=>app.inject({method:'POST',url,payload,headers:{'x-user-id':actor}});
describe('real vendor intake HTTP, draft compiler and lab storage',()=>{
 it('extracts an actual uploaded vendor PDF and serves byte-identical originals from lab storage',async()=>{
  const bytes=await readFile(new URL('../../../resources/vendor_pdfs/mp10471.pdf',import.meta.url));
  const before=await h.ctx.store.list({kind:'vendor-product'});
  const response=await post('/api/vendor-product-intake',{url:'https://vendor.example/pdf-round-trip',title:'PDF storage integration',documentKind:'safety_data_sheet',upload:{fileName:'vendor-fixture.pdf',contentBase64:bytes.toString('base64')}});
  expect(response.statusCode,response.payload).toBe(200);
  const source=response.json().sources.find((item:any)=>item.mediaType==='application/pdf');
  expect(source.documentKind).toBe('safety_data_sheet');
  expect(source.pages.length).toBeGreaterThan(0);
  expect(source.pages[0].text.length).toBeGreaterThan(100);
  expect(source.pages[0].pageNumber).toBe(1);
  const dataRef=(await h.ctx.store.get(source.dataRefId))!.payload as any;
  expect(dataRef.storageDeviceId).toBe('lab-bucket');
  const content=await app.inject({method:'GET',url:`/api/vendor-product-intake/sources/${source.id}/content`,headers:{'x-user-id':actor}});
  expect(content.statusCode).toBe(200);expect(content.headers['content-type']).toBe('application/pdf');
  expect(content.rawPayload).toEqual(bytes);
  expect(await h.ctx.store.list({kind:'vendor-product'})).toEqual(before);
 },30000);
 it('refuses unsupported upload formats instead of labeling arbitrary binary files as HTML',async()=>{
  const response=await post('/api/vendor-product-intake',{url:'https://vendor.example/bad-upload',title:'Invalid upload',upload:{fileName:'binary.zip',contentBase64:Buffer.from('PK\u0003\u0004binary').toString('base64')}});
  expect(response.statusCode).toBe(422);
  expect(response.json().message).toContain('Unsupported document format');
 });
 it('extracts documents into a review, commits only after accept, and serves stored originals from product links',async()=>{
  const extracted=await post('/api/vendor-product-intake',{url:'https://vendor.example/product',title:'A long vendor result title'});
  expect(extracted.statusCode,extracted.payload).toBe(200);
  const review=extracted.json();expect(review.sources.some((source:any)=>source.documentKind==='safety_data_sheet')).toBe(true);
  expect(review.compiled.canAccept,JSON.stringify(review.compiled.diagnostics)).toBe(true);
  expect(await h.ctx.store.list({kind:'vendor-product'})).toEqual([]);
  const compiled=await post('/api/drafts/compile',{adapter:'vendor-product-ingestion',intent:{operation:'ingest-vendor-product',extractionId:review.extractionId,mappings:review.candidate.facts.map((fact:any)=>({factId:fact.id,field:fact.field,value:fact.value})),ontologyLinks:[]}});
  expect(compiled.statusCode,compiled.payload).toBe(200);const draft=compiled.json();expect(draft.canAccept,compiled.payload).toBe(true);
  const before=ai.calls;
  const accepted=await post('/api/drafts/accept',{draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
  expect(accepted.statusCode,accepted.payload).toBe(200);expect(ai.calls).toBe(before);
  const product=(await h.ctx.store.get(accepted.json().productId))!.payload as any;
  expect(product.field_evidence.find((entry:any)=>entry.field==='chemical_properties.cas_number')).toMatchObject({data_ref:{type:'data-reference'},source_sha256:expect.stringMatching(/^[a-f0-9]{64}$/),relationship:'supports'});
  const sds=product.documents.find((doc:any)=>doc.document_kind==='safety_data_sheet');expect(sds.data_ref.type).toBe('data-reference');
  const content=await app.inject({method:'GET',url:sds.download_url,headers:{'x-user-id':actor}});
  expect(content.statusCode,content.payload).toBe(200);expect(content.headers['content-type']).toContain('text/html');
  expect(content.headers['content-disposition']).toContain('attachment');expect(content.payload).toContain('Safety data sheet');
  expect((await app.inject({method:'GET',url:sds.download_url,headers:{'x-user-id':'USR-OTHER'}})).statusCode).toBe(404);
 });
 it('restores multiple saved roles on re-ingestion and saves an explicitly removed link',async()=>{
  const links=[{role:'species',ref:{kind:'ontology',id:'NCBITaxon:9606',namespace:'NCBITaxon',label:'Homo sapiens'}},{role:'tissue',ref:{kind:'ontology',id:'UBERON:0002107',namespace:'UBERON',label:'liver'}}];
  const identity={role:'identity',ref:{kind:'ontology',id:'CHEBI:3750',namespace:'CHEBI',label:'clofibrate'}};
  links.push(identity);
  const original=(await post('/api/vendor-product-intake',{url:'https://vendor.example/ontology-product',title:'Ontology persistence fixture'})).json();
  expect(original.compiled.canAccept).toBe(true);
  const created=await post('/api/drafts/accept',{draftId:original.compiled.draftId,revision:original.compiled.revision,reviewHash:original.compiled.reviewHash});
  expect(created.statusCode,created.payload).toBe(200);
  const saved=(await h.ctx.store.get(created.json().productId))!;
  expect((await h.ctx.store.update({envelope:{...saved,payload:{...(saved.payload as any),ontology_links:links}}})).success).toBe(true);
  const extracted=await post('/api/vendor-product-intake',{url:'https://vendor.example/ontology-product',title:'Saved product'});
  expect(extracted.statusCode,extracted.payload).toBe(200);
  const review=extracted.json();expect(review.ontologyLinks).toEqual(links);
  const compiled=(await post('/api/drafts/compile',{adapter:'vendor-product-ingestion',draftId:review.compiled.draftId,revision:review.compiled.revision,intent:{operation:'ingest-vendor-product',extractionId:review.extractionId,mappings:review.suggestedMappings,ontologyLinks:[identity,links[1]]}})).json();
  expect(compiled.canAccept,JSON.stringify(compiled.diagnostics)).toBe(true);
  const accepted=await post('/api/drafts/accept',{draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash});
  expect(accepted.statusCode,accepted.payload).toBe(200);
  expect(((await h.ctx.store.get(saved.recordId))!.payload as any).ontology_links).toEqual([identity,links[1]]);
 });
 it('refuses to recompile old ontology selections over a concurrent product edit',async()=>{
  const input={url:'https://vendor.example/ontology-concurrency',title:'Concurrent ontology change'};
  const original=(await post('/api/vendor-product-intake',input)).json();
  const created=await post('/api/drafts/accept',{draftId:original.compiled.draftId,revision:original.compiled.revision,reviewHash:original.compiled.reviewHash});
  expect(created.statusCode,created.payload).toBe(200);
  const review=(await post('/api/vendor-product-intake',input)).json();
  const product=(await h.ctx.store.get(created.json().productId))!;
  expect((await h.ctx.store.update({envelope:{...product,payload:{...(product.payload as any),ontology_links:[{role:'species',ref:{kind:'ontology',id:'NCBITaxon:9606',namespace:'NCBITaxon',label:'Homo sapiens'}}]}}})).success).toBe(true);
  const compiled=(await post('/api/drafts/compile',{adapter:'vendor-product-ingestion',intent:{operation:'ingest-vendor-product',extractionId:review.extractionId,mappings:review.suggestedMappings,ontologyLinks:[]}})).json();
  expect(compiled.canAccept).toBe(false);expect(compiled.writes).toEqual([]);
 });
 it('refuses a source changed after compilation without committing a new product',async()=>{
  const review=(await post('/api/vendor-product-intake',{url:'https://vendor.example/stale',title:'Stale source validation'})).json();
  const draft=(await post('/api/drafts/compile',{adapter:'vendor-product-ingestion',intent:{operation:'ingest-vendor-product',extractionId:review.extractionId,mappings:review.candidate.facts.map((fact:any)=>({factId:fact.id,field:fact.field,value:fact.value})),ontologyLinks:[]}})).json();
  expect(draft.canAccept).toBe(true);
  const before=await h.ctx.store.list({kind:'vendor-product'}), source=(await h.ctx.store.get(review.sources[0].id))!;
  const payload=source.payload as any;const updated=await h.ctx.store.update({envelope:{...source,payload:{...payload,title:'Changed since review'}}});expect(updated.success).toBe(true);
  const response=await post('/api/drafts/accept',{draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
  expect(response.statusCode).toBe(409);expect(await h.ctx.store.list({kind:'vendor-product'})).toEqual(before);
 });
 it('refuses a stored-file pointer changed after compilation',async()=>{
  const review=(await post('/api/vendor-product-intake',{url:'https://vendor.example/file-pointer-drift',title:'File pointer dependency'})).json();
  expect(review.compiled.canAccept).toBe(true);
  const reference=(await h.ctx.store.get(review.sources[0].dataRefId))!;
  expect((await h.ctx.store.update({envelope:{...reference,payload:{...(reference.payload as any),path:'changed-source.html'}}})).success).toBe(true);
  const before=await h.ctx.store.list({kind:'vendor-product'});
  const response=await post('/api/drafts/accept',{draftId:review.compiled.draftId,revision:review.compiled.revision,reviewHash:review.compiled.reviewHash});
  expect(response.statusCode).toBe(409);expect(await h.ctx.store.list({kind:'vendor-product'})).toEqual(before);
 });
});
