import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { recordHarness } from '../contracts/recordHarness.js';
import { StorageService } from '../storage/StorageService.js';
import type { AppConfig } from '../config/types.js';
import { acquireProductSources, captureProductSelection, discoverProductDocuments } from './ProductSources.js';
import { supportedProductFacts, validateProductEvidence, suggestedProductMappings } from './ProductExtraction.js';
vi.mock('../vendor-documents/pdfAcquisition.js', () => ({ extractVendorPdfText: vi.fn(async () => ({ plainText: { text: 'Product identity. CAS 637-07-0.', pageCount: 1, diagnostics: [] }, layoutText: { pages: [{ pageNumber: 1, text: 'Product identity. CAS 637-07-0.' }], pageCount: 1 } })) }));
let h: Awaited<ReturnType<typeof recordHarness>>;
beforeAll(async () => { h = await recordHarness(); h.ctx.storageService = new StorageService([{ id: 'test-bucket', kind: 'local-mount', label: 'Test bucket', default: true, mountPath: join(h.root, 'bucket') }]); }, 30000);
afterAll(async () => h?.close()); afterEach(() => vi.unstubAllGlobals());
it('keeps selected metadata for any vendor as its own verbatim, downloadable source',async()=>{
 const input={url:'https://any-supplier.example/M42',title:'Methanol | Any supplier',snippet:'Catalog M42. Package sizes 500 mL and 1 L.'};
 const source=await captureProductSelection(h.ctx,'USR-CONTRACT',input);
 expect(source.retrievalMethod).toBe('search-result');expect(source.pages).toEqual([{pageNumber:1,text:input.title+'\n\n'+input.snippet}]);
 expect((await h.ctx.store.get(source.id))!.payload).toMatchObject({source:{url:input.url,retrievalMethod:'search-result'}});
 const repeated=await captureProductSelection(h.ctx,'USR-CONTRACT',input);expect(repeated.id).toBe(source.id);
 expect(validateProductEvidence({facts:[{id:'cas',field:'cas_number',value:'67-56-1',evidence:{sourceId:source.id,page:1,quote:'67-56-1'}}],warnings:[]},[source])).toContain('cas: search metadata supports catalog details, not scientific properties');
});
it('uses Exa full page text when the vendor blocks direct access, preserving its retrieval provenance',async()=>{
 const original=h.ctx.appConfig;
 h.ctx.appConfig={...original,integrations:{...original?.integrations,exa:{enabled:true,apiKey:'fixture-key'}}} as AppConfig;
 const url='https://vendor.example/blocked-exa',text='DMSO\nCAS 67-68-5\nMolecular Weight (g/mol) 78.13';
 const fetch=vi.fn(async(target:string,options?:RequestInit)=>String(target).endsWith('/contents')?new Response(JSON.stringify({results:[{url,text}]}),{headers:{'content-type':'application/json'}}):new Response('Access denied',{status:403}));
 vi.stubGlobal('fetch',fetch);
 try{
  const result=await acquireProductSources(h.ctx,'USR-CONTRACT',{url,title:'DMSO'});
  const source=result.sources.find(source=>source.retrievalMethod==='exa-contents')!;
  expect(source).toBeDefined();expect(source.mediaType).toBe('text/plain');expect(source.pages).toEqual([{pageNumber:1,text}]);
  expect((await h.ctx.store.get(source.id))!.payload).toMatchObject({source:{engine:'exa',retrievalMethod:'exa-contents',url}});
  const request=fetch.mock.calls.find(([target])=>String(target).endsWith('/contents'))!;
  expect(JSON.parse(String(request[1]?.body))).toMatchObject({urls:[url],text:{maxCharacters:65000},maxAgeHours:24});
 }finally{if(original)h.ctx.appConfig=original;else delete h.ctx.appConfig}
});
it('preserves a pasted vendor table verbatim with its user-supplied provenance and never downloads the blocked page',async()=>{
 const fetch=vi.fn().mockRejectedValue(new Error('Download blocked'));vi.stubGlobal('fetch',fetch);
 const text='CAS 67-68-5\nMolecular Formula C2H6OS\nMolecular Weight (g/mol) 78.13\nInChI Key IAZDPXIOMUYVGZ-UHFFFAOYSA-N\nChEBI CHEBI:28262\nSMILES CS(C)=O';
 const result=await acquireProductSources(h.ctx,'USR-CONTRACT',{url:'https://vendor.example/blocked',title:'DMSO',pastedSource:{text,url:'https://vendor.example/specifications'}});
 expect(fetch).not.toHaveBeenCalled();expect(result.sources).toHaveLength(1);
 const source=result.sources[0]!,record=(await h.ctx.store.get(source.id))!.payload as any;
 expect(source.mediaType).toBe('text/plain');expect(source.documentKind).toBe('specification_sheet');
 expect(source.pages).toEqual([{pageNumber:1,text}]);
 expect(record.source).toMatchObject({engine:'paste',providedBy:'USR-CONTRACT',url:'https://vendor.example/specifications',mediaKind:'text'});
 const ref=(await h.ctx.store.get(source.dataRefId!))!.payload as any;
 const stream=await h.ctx.storageService.getProvider(ref.storageDeviceId).read(ref.path);
 const chunks:Buffer[]=[];for await(const chunk of stream as AsyncIterable<Buffer>)chunks.push(Buffer.from(chunk));
 expect(Buffer.concat(chunks)).toEqual(Buffer.from(text));
 expect(await h.ctx.store.list({kind:'vendor-product'})).toEqual([]);
 expect(await h.ctx.store.list({kind:'material'})).toEqual([]);
 const other=await acquireProductSources(h.ctx,'USR-CONTRACT',{url:'https://vendor.example/other',title:'DMSO',pastedSource:{text}});
 expect(other.sources[0]!.id).not.toBe(source.id);
 expect(other.sources[0]!.url).toBe('https://vendor.example/other');
});
it('discovers HTML specification/COA pages and downloadable PDF datasheets/SDS by document role', () => {
  const out = discoverProductDocuments('<a href="/specification/abc">Specification</a><a href="/coa/abc">Certificate of Analysis</a><a href="/datasheet.pdf">Product datasheet</a><a href="/sds.pdf">SDS</a>', 'https://vendor.example/product');
  expect(out.map(x => x.documentKind).sort()).toEqual(['certificate_of_analysis', 'product_sheet', 'safety_data_sheet', 'specification_sheet']);
});
it('does not treat general technical-resource navigation as a product datasheet', () => {
  expect(discoverProductDocuments('<a href="/technical-resources/protocols">General protocols</a>','https://vendor.example/product')).toEqual([]);
});
it('stores original PDF and HTML bytes on the configured device with data-reference links, without creating products', async () => {
  const html = '<h1>Product identity</h1><a href="/sds.pdf">SDS</a><a href="/specification">Specification</a>';
  const bytes = Buffer.from('%PDF-1.4\nsource SDS bytes');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => String(url).endsWith('.pdf')
    ? new Response(bytes, { headers: { 'content-type': 'application/pdf' } })
    : new Response(String(url).endsWith('/specification') ? '<h1>Specifications</h1><p>CAS 637-07-0</p>' : html, { headers: { 'content-type': 'text/html' } })));
  const out = await acquireProductSources(h.ctx, 'USR-CONTRACT', { url: 'https://vendor.example/product', title: 'Product' });
  expect(out.sources.some(s => s.documentKind === 'safety_data_sheet')).toBe(true);
  expect(out.sources.some(s => s.documentKind === 'specification_sheet' && s.mediaType === 'text/html')).toBe(true);
  const sds = out.sources.find(s => s.documentKind === 'safety_data_sheet')!;
  const reference = (await h.ctx.store.get(sds.dataRefId!))!.payload as any;
  expect(reference.storageDeviceId).toBe('test-bucket');
  const stream = await h.ctx.storageService.getProvider('test-bucket').read(reference.path);
  const stored: Buffer[] = []; for await (const part of stream as AsyncIterable<Buffer>) stored.push(Buffer.from(part));
  expect(Buffer.concat(stored)).toEqual(bytes);
  expect(await h.ctx.store.list({ kind: 'vendor-product' })).toEqual([]);
  expect(await h.ctx.store.list({ kind: 'material' })).toEqual([]);
});
it('rejects invented facts and nonexistent evidence pages before a draft is shown', () => {
  const errors = validateProductEvidence({ facts: [{ id: 'bad', field: 'cas_number', value: 'invented', evidence: { sourceId: 'source', page: 2, quote: 'CAS absent' } }], warnings: [] }, [{ id: 'source', title: 'Original', documentKind: 'product_sheet', mediaType: 'text/html', sha256: null, pages: [{ pageNumber: 1, text: 'Product name only' }] }]);
  expect(errors).toHaveLength(2);
});

it('restores a cached source transcription from the unchanged original document',async()=>{
 const html='<h1>Cached fixture</h1>\r<p>Material 1 g</p>\n <p>Source evidence</p>';
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(html,{headers:{'content-type':'text/html'}})));
 const first=await acquireProductSources(h.ctx,'USR-CONTRACT',{url:'https://vendor.example/cached-source',title:'Cached fixture'});
 const source=first.sources[0]!,record=(await h.ctx.store.get(source.id))!;
 await h.ctx.store.update({envelope:{...record,payload:{...(record.payload as any),extractedText:[{pageNumber:1,text:'Damaged stored transcription'}]}}});
 const next=await acquireProductSources(h.ctx,'USR-CONTRACT',{url:'https://vendor.example/cached-source',title:'Cached fixture'});
 expect(next.sources[0]!.pages).toEqual(source.pages);
 expect(next.sources[0]!.sha256).toBe(source.sha256);
 const saved=(await h.ctx.store.get(source.id))!.payload as any;
 expect(saved.extractedText).toEqual(source.pages);
});
it('does not accept a molecular weight merely because its digits occur inside a different number', () => {
  const source = { id:'source',title:'Source',documentKind:'product_sheet',mediaType:'text/html',sha256:null,pages:[{pageNumber:1,text:'Molecular weight 1242.70 g/mol.'}] };
  expect(validateProductEvidence({facts:[{id:'wrong-mass',field:'molecular_weight',value:242.7,unit:'g/mol',evidence:{sourceId:'source',page:1,quote:'Molecular weight 1242.70 g/mol.'}}],warnings:[]},[source])).not.toEqual([]);
});
it('requires the source molecular-weight unit to survive extraction', () => {
  const source={id:'source',title:'Source',documentKind:'product_sheet',mediaType:'text/html',sha256:null,pages:[{pageNumber:1,text:'Molecular weight 0.2427 kDa.'}]};
  const fact={id:'mass',field:'molecular_weight',value:0.2427,evidence:{sourceId:'source',page:1,quote:'Molecular weight 0.2427 kDa.'}};
  expect(validateProductEvidence({facts:[{...fact,unit:'g/mol'}],warnings:[]},[source])).not.toEqual([]);
  expect(validateProductEvidence({facts:[{...fact,unit:'kDa'}],warnings:[]},[source])).toEqual([]);
  expect(suggestedProductMappings({facts:[{...fact,unit:'kDa'}],warnings:[]})).toEqual([{factId:'mass',field:'molecular_weight',value:242.7}]);
});

it('recognizes a Unicode minus in a cited storage temperature without accepting a changed sign',()=>{
 const source={id:'source',title:'Supplier page',documentKind:'product_sheet',mediaType:'text/html',sha256:null,pages:[{pageNumber:1,text:'storage temp. −20°C'}]};
 const fact={id:'storage',field:'storage',value:'-20°C',evidence:{sourceId:'source',page:1,quote:'storage temp. −20°C'}};
 expect(validateProductEvidence({facts:[fact],warnings:[]},[source])).toEqual([]);
 expect(validateProductEvidence({facts:[{...fact,value:'−20 °C'}],warnings:[]},[source])).toEqual([]);
 expect(validateProductEvidence({facts:[{...fact,value:'+20°C'}],warnings:[]},[source])).not.toEqual([]);
});

it('explains missing storage before contacting the vendor',async()=>{
  const fetch=vi.fn();
  vi.stubGlobal('fetch',fetch);
  await expect(acquireProductSources({...h.ctx,storageService:new StorageService([])},'USR-CONTRACT',
    {url:'https://vendor.example/item',title:'Example'})).rejects.toThrow(/Storage Devices.*No vendor download/);
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps cited facts and excludes unsupported values from the draft',()=>{
 const evidence={sourceId:'source',page:1,quote:'Item 100'}
 const candidate={warnings:[],facts:[
   {id:'first',field:'product_name',value:'Item 100',evidence},
   {id:'second',field:'vendor',value:'Invented',evidence}
 ]}
 const sources=[{id:'source',title:'Label',documentKind:'product_sheet',mediaType:'text/plain',sha256:null,pages:[{pageNumber:1,text:evidence.quote}]}]
 expect(supportedProductFacts(candidate,sources)).toBe(true)
 expect(candidate.facts.map(f=>f.id)).toEqual(['first'])
 expect(candidate.warnings[0]).toContain('vendor')
 expect(validateProductEvidence(candidate,sources)).toEqual([])
})
