import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { recordHarness, create } from '../contracts/recordHarness.js';
import { StorageService } from '../storage/StorageService.js';
import { registerVendorProductIntakeRoutes } from './routes.js';
import { registerDraftRoutes } from '../drafts/draftRoutes.js';
import type { AppConfig } from '../config/types.js';
const ai = vi.hoisted(() => ({ calls: 0, inputs: [] as any[] }));
vi.mock('../ai/InferenceClient.js', () => ({ createInferenceClient: () => ({
  async *completeStream(request: {messages: Array<{content: string}>}) {
    ai.calls++;
    const input = JSON.parse(request.messages[1]!.content), source = input.sources[0];
    ai.inputs.push(input);
    if (input.productPage.endsWith('/methanol')) {
      const selected=input.sources.find((row:any)=>row.retrievalMethod==='search-result');
      const header=selected.pages[0].text.includes('M-42')?[['product_name','Methanol for synthesis',selected],['vendor','Any Supplier',selected],['catalog_number','M-42',selected],['package_size','500 mL',selected],['package_size','1 L',selected]]:[['product_name','Methanol',source]];
      const facts=[['material_name','Methanol',source],...header,['cas_number','67-56-1',source],['molecular_weight',32.04,source]].map(([field,value,evidence]:any[],index)=>({id:`fact-${index}`,field,value,...(field==='molecular_weight'?{unit:'g/mol'}:{}),evidence:{sourceId:evidence.id,page:1,quote:evidence.pages[0].text}}));
      yield {id:'metadata-extraction',choices:[{index:0,delta:{content:JSON.stringify({facts,warnings:[]})},finish_reason:'stop'}]};return;
    }
    const values = input.productPage.endsWith('/sigma/b7273')
      ? [['material_name','Bezafibrate'],['product_name','Bezafibrate'],['cas_number','41859-67-0'],['molecular_weight',361.82]]
      : [['material_name','Clofibrate'],['product_name','Clofibrate'],['vendor','Fixture Vendor'],['catalog_number','TEST-123'],['cas_number','637-07-0'],['molecular_weight',242.7]];
    const facts = values.map(([field,value], index) => ({id:`fact-${index}`,field,value,...(field==='molecular_weight'?{unit:'g/mol'}:{}),evidence:{sourceId:source.id,page:1,quote:source.pages[0].text}}));
    yield {id:'product-extraction',choices:[{index:0,delta:{content:JSON.stringify({facts,warnings:[]})},finish_reason:'stop'}]};
  },
}) }));
let h: Awaited<ReturnType<typeof recordHarness>>, app: ReturnType<typeof Fastify>;
const actor = 'USR-CONTRACT';
// Capturing a source advances the repository HEAD even if no product changed.
// Compare the full product records including their per-record content hashes.
async function productSnapshot(){
  const records=await h.ctx.store.list({kind:'vendor-product'});
  return records.map(({meta,...record})=>{
    const {gitCommit:_head,...stable}=meta??{};
    return {...record,meta:stable};
  });
}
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
 it('extracts pasted specifications through the real review pipeline without a vendor download or product save',async()=>{
  const text='Clofibrate\nFixture Vendor\nTEST-123\nCAS 637-07-0\nMolecular weight 242.70 g/mol.';
  const before=await productSnapshot(),calls=vi.mocked(fetch).mock.calls.length;
  const response=await post('/api/vendor-product-intake',{url:'https://vendor.example/pasted',title:'Pasted fixture',pastedSource:{text}});
  const labware=await post('/api/vendor-product-intake',{url:'https://vendor.example/fixture',title:'Labware fixture',pastedSource:{text},labwareDraft:true});
  expect(labware.statusCode,labware.payload).toBe(200);
  expect(labware.json()).toMatchObject({requiresReview:true,extractionId:expect.stringMatching(/^XDR-/)});
  expect(labware.json().compiled).toBeUndefined();
  expect(response.statusCode,response.payload).toBe(200);
  expect(vi.mocked(fetch).mock.calls).toHaveLength(calls);
  const result=response.json();expect(result.compiled.canAccept,JSON.stringify(result.compiled.diagnostics)).toBe(true);
  expect(result.candidate.facts).toContainEqual(expect.objectContaining({field:'cas_number',value:'637-07-0'}));
  expect(result.sources[0].engine).toBe('paste');expect(result.sources[0].pages[0].text).toBe(text);
  const stored=await app.inject({method:'GET',url:`/api/vendor-product-intake/sources/${result.sources[0].id}/content`,headers:{'x-user-id':actor}});
  expect(stored.statusCode).toBe(200);expect(stored.payload).toBe(text);expect(stored.headers['content-type']).toContain('text/plain');
  expect(await productSnapshot()).toEqual(before);
 });
 it('rejects blank pasted text and ambiguous mixed source inputs at the schema boundary',async()=>{
  for(const patch of [{pastedSource:{text:' \n '}},{pastedSource:{text:'CAS 67-68-5'},documentUrl:'https://vendor.example/spec.pdf'},{pastedSource:{text:'CAS 67-68-5'},upload:{fileName:'source.txt',contentBase64:'dGV4dA=='}}]){
   const response=await post('/api/vendor-product-intake',{url:'https://vendor.example/pasted',title:'Invalid pasted fixture',...patch});
   expect(response.statusCode,response.payload).toBe(400);
  }
 });
 it('extracts an actual uploaded vendor PDF and serves byte-identical originals from lab storage',async()=>{
  const bytes=await readFile(new URL('../../../resources/vendor_pdfs/mp10471.pdf',import.meta.url));
  const before=await productSnapshot();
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
  expect(await productSnapshot()).toEqual(before);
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
  expect(await productSnapshot()).toEqual([]);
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
  const before=await productSnapshot(), source=(await h.ctx.store.get(review.sources[0].id))!;
  const payload=source.payload as any;const updated=await h.ctx.store.update({envelope:{...source,payload:{...payload,title:'Changed since review'}}});expect(updated.success).toBe(true);
  const response=await post('/api/drafts/accept',{draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
  expect(response.statusCode).toBe(409);expect(await productSnapshot()).toEqual(before);
 });
 it('refuses a stored-file pointer changed after compilation',async()=>{
  const review=(await post('/api/vendor-product-intake',{url:'https://vendor.example/file-pointer-drift',title:'File pointer dependency'})).json();
  expect(review.compiled.canAccept).toBe(true);
  const reference=(await h.ctx.store.get(review.sources[0].dataRefId))!;
  expect((await h.ctx.store.update({envelope:{...reference,payload:{...(reference.payload as any),path:'changed-source.html'}}})).success).toBe(true);
  const before=await productSnapshot();
  const response=await post('/api/drafts/accept',{draftId:review.compiled.draftId,revision:review.compiled.revision,reviewHash:review.compiled.reviewHash});
  expect(response.statusCode).toBe(409);expect(await productSnapshot()).toEqual(before);
 });
 it('retains saved catalog details when specifications omit the product header',async()=>{
  const body={url:'https://www.sigmaaldrich.com/US/en/product/sigma/b7273',title:'Bezafibrate',pastedSource:{text:'Bezafibrate; CAS 41859-67-0; Molecular weight 361.82 g/mol.'}};
  const first=await post('/api/vendor-product-intake',body);
  expect(first.statusCode,first.payload).toBe(200);
  const original=first.json();
  expect(original.suggestedMappings).toEqual(expect.arrayContaining([
   {factId:'manual:vendor',field:'vendor',value:'Sigma-Aldrich'},
   {factId:'manual:catalog_number',field:'catalog_number',value:'B7273'},
  ]));
  expect(original.requiresReview).toBe(true);
  expect(original.suggestedMappings.some((row:any)=>row.field==='package_size')).toBe(false);
  const mappings=[...original.suggestedMappings.filter((row:any)=>row.field!=='vendor'),{factId:'manual:vendor',field:'vendor',value:'Sigma'},{factId:'manual:package_size',field:'package_size',value:'100 mg'}];
  const compiled=await post('/api/drafts/compile',{adapter:'vendor-product-ingestion',intent:{operation:'ingest-vendor-product',extractionId:original.extractionId,mappings,ontologyLinks:[]}});
  const draft=compiled.json();expect(draft.canAccept,compiled.payload).toBe(true);
  const accepted=await post('/api/drafts/accept',{draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
  expect(accepted.statusCode,accepted.payload).toBe(200);
  const before=await productSnapshot();
  const retry=await post('/api/vendor-product-intake',{...body,priorExtractionId:original.extractionId});
  expect(retry.statusCode,retry.payload).toBe(200);
  const result=retry.json();
  expect(result.compiled.canAccept,JSON.stringify(result.compiled.diagnostics)).toBe(true);
  expect(result.compiled.result.updatedProduct).toBe(true);
  expect(result.requiresReview).toBe(true);
  expect(result.suggestedMappings).toEqual(expect.arrayContaining([
   {factId:'manual:vendor',field:'vendor',value:'Sigma'},
   {factId:'manual:catalog_number',field:'catalog_number',value:'B7273'},
   {factId:'manual:package_size',field:'package_size',value:'100 mg'},
  ]));
  expect(result.candidate.facts.map((fact:any)=>fact.field)).not.toContain('vendor');
  expect(result.candidate.facts).toContainEqual(expect.objectContaining({field:'cas_number',value:'41859-67-0'}));
  expect(await productSnapshot()).toEqual(before);
 });
 it('carries selected metadata for an unregistered vendor and keeps package options separate from a selected bottle',async()=>{
  const body={url:'https://new-supplier.example/methanol',title:'Methanol for synthesis | Any Supplier',snippet:'Catalog M-42. Available sizes: 500 mL and 1 L.',pastedSource:{text:'Methanol. CAS 67-56-1. Molecular weight 32.04 g/mol.'}};
  const before=await productSnapshot();
  const response=await post('/api/vendor-product-intake',body);expect(response.statusCode,response.payload).toBe(200);
  const result=response.json();expect(result.compiled.canAccept,JSON.stringify(result.compiled.diagnostics)).toBe(true);expect(result.requiresReview).toBe(true);
  expect(result.suggestedMappings).toEqual(expect.arrayContaining([expect.objectContaining({field:'vendor',value:'Any Supplier'}),expect.objectContaining({field:'catalog_number',value:'M-42'}),expect.objectContaining({field:'package_size',value:'500 mL'}),expect.objectContaining({field:'package_size',value:'1 L'})]));
  const selected=result.sources.find((source:any)=>source.retrievalMethod==='search-result');
  expect(selected.pages[0].text).toBe(body.title+'\n\n'+body.snippet);
  const stored=await app.inject({method:'GET',url:`/api/vendor-product-intake/sources/${selected.id}/content`,headers:{'x-user-id':actor}});expect(stored.payload).toBe(selected.pages[0].text);
  expect(await productSnapshot()).toEqual(before);
  const accepted=await post('/api/drafts/accept',{draftId:result.compiled.draftId,revision:result.compiled.revision,reviewHash:result.compiled.reviewHash});expect(accepted.statusCode,accepted.payload).toBe(200);
  const product=(await h.ctx.store.get(accepted.json().productId))!.payload as any;
  expect(product.package_size).toBeUndefined();expect(product.provenance.packageSizeOptions).toEqual(['500 mL','1 L']);
  expect(product.field_evidence.filter((row:any)=>row.field==='provenance.packageSizeOptions')).toHaveLength(2);
  expect(product.field_evidence.find((row:any)=>row.field==='vendor').source_ref.id).toBe(selected.id);
  const retry=await post('/api/vendor-product-intake',{...body,priorExtractionId:result.extractionId});expect(retry.statusCode,retry.payload).toBe(200);
  expect(retry.json().compiled.result.updatedProduct).toBe(true);expect(retry.json().suggestedMappings.filter((row:any)=>row.field==='package_size')).toHaveLength(2);
  const refreshed=await post('/api/vendor-product-intake',{url:body.url,title:'Methanol',pastedSource:body.pastedSource});expect(refreshed.statusCode,refreshed.payload).toBe(200);
  expect(refreshed.json().compiled.canAccept,JSON.stringify(refreshed.json().compiled.diagnostics)).toBe(true);
  expect(refreshed.json().suggestedMappings.filter((row:any)=>row.field==='package_size').map((row:any)=>row.value)).toEqual(['500 mL','1 L']);
 });

});

it('lists distinct catalog products without starting an extraction',async()=>{
  vi.mocked(fetch).mockResolvedValueOnce(new Response(
    '{"title":"Example &trade;","titleUrl":"/order/catalog/product/A123"},{"title":"Other","titleUrl":"https://elsewhere.example/"}',
    {headers:{'content-type':'text/html'}}))
  const response=await app.inject({method:'GET',url:'/api/vendor-product-intake/catalog/us-en-1234'})
  expect(response.json().choices).toEqual([{catalog:'A123',title:'Example ™',url:'https://www.thermofisher.com/order/catalog/product/A123'}])
})
it('queues one background review, isolates it by actor and never accepts the draft',async()=>{
  const before=await productSnapshot()
  const start=()=>app.inject({method:'POST',url:'/api/vendor-product-intake',headers:{prefer:'respond-async'},payload:{url:'https://vendor.example/background',title:'Fixture'}})
  const queued=await start()
  expect(queued.statusCode).toBe(202)
  const url='/api/vendor-product-intake/jobs/'+queued.json().jobId
  expect((await start()).json()).toEqual(queued.json())
  expect((await app.inject({method:'GET',url,headers:{'x-user-id':'USR-OTHER'}})).statusCode).toBe(404)
  await vi.waitFor(async()=>{
    const response=(await app.inject({method:'GET',url})).json()
    expect(response).toMatchObject({status:'ready',result:{compiled:{draftId:expect.any(String),canAccept:expect.any(Boolean),diagnostics:expect.any(Array)}}})
  },{timeout:20000,interval:100})
  expect(await productSnapshot()).toEqual(before)
})
