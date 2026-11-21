import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { recordHarness } from '../contracts/recordHarness.js';
import { StorageService } from '../storage/StorageService.js';
import { acquireProductSources, discoverProductDocuments } from './ProductSources.js';
import { validateProductEvidence, suggestedProductMappings } from './ProductExtraction.js';
vi.mock('../vendor-documents/pdfAcquisition.js', () => ({ extractVendorPdfText: vi.fn(async () => ({ plainText: { text: 'Product identity. CAS 637-07-0.', pageCount: 1, diagnostics: [] }, layoutText: { pages: [{ pageNumber: 1, text: 'Product identity. CAS 637-07-0.' }], pageCount: 1 } })) }));
let h: Awaited<ReturnType<typeof recordHarness>>;
beforeAll(async () => { h = await recordHarness(); h.ctx.storageService = new StorageService([{ id: 'test-bucket', kind: 'local-mount', label: 'Test bucket', default: true, mountPath: join(h.root, 'bucket') }]); }, 30000);
afterAll(async () => h?.close()); afterEach(() => vi.unstubAllGlobals());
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
