import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { recordHarness } from '../contracts/recordHarness.js';
import { discoverVendorDocuments } from './ProductDocumentDiscovery.js';
import { loadVendorDocumentRegistry } from './VendorDocumentRegistry.js';
import { exaSearch, resolveExaConfig } from '../integrations/exa.js';
vi.mock('../integrations/exa.js', () => ({ exaSearch: vi.fn(), resolveExaConfig: vi.fn() }));
let h: Awaited<ReturnType<typeof recordHarness>>;
beforeAll(async () => { h = await recordHarness(); }, 30000);
afterAll(async () => h?.close());
beforeEach(() => { vi.mocked(resolveExaConfig).mockReturnValue(null); vi.mocked(exaSearch).mockReset(); });
afterEach(() => vi.unstubAllGlobals());
it('validates the vendor registry and assigns lot certificates to material instances', () => {
  const registry = loadVendorDocumentRegistry(h.ctx.validator);
  expect(registry.documentRoles.find(role => role.kind === 'certificate_of_analysis')).toMatchObject({target:'material-instance',requires:['lot_number']});
  expect(registry.vendors.find(vendor => vendor.id === 'abcam')?.api?.url).toBe('https://proxy-gateway.abcam.com/product');
});
it('requires an actual lot number for a certificate attached to a material instance',()=>{
  const instance={kind:'material-instance',id:'MINST-coa-fixture',name:'Purchased bottle',vendor_product_ref:{kind:'record',id:'VPR-fixture',type:'vendor-product'},documents:[{id:'VPDF-coa',document_kind:'certificate_of_analysis',file_ref:{file_name:'coa.pdf',media_type:'application/pdf'},provenance:{source_type:'url',added_at:'2026-11-19T20:00:00Z'}}]};
  const schema='https://computable-lab.com/schema/computable-lab/material-instance.schema.yaml';
  expect(h.ctx.validator.validate(instance,schema).valid).toBe(false);
  expect(h.ctx.validator.validate({...instance,lot:{lot_number:'LOT-123'}},schema).valid).toBe(true);
});
it('uses the declared public API to discover Abcam PDFs in the correct language without asking for a lot', async () => {
  const fetcher=vi.fn(async(_url:string,init?:RequestInit) => {
    expect(init?.body).toContain('ab141331');expect(init?.body).not.toContain('certificates');
    return new Response(JSON.stringify({data:{document:{datasheet:{name:'Product datasheet',url:'datasheets/ab141331.pdf'},sds:[{displayName:'Spanish SDS',url:'https://doc.abcam.com/ab141331-es.pdf',languageCode:'es',countryCode:'us'},{displayName:'English SDS',url:'https://doc.abcam.com/ab141331-en.pdf?X-Amz-Signature=temporary',languageCode:'en',countryCode:'us'}]}}}),{headers:{'content-type':'application/json'}});
  });vi.stubGlobal('fetch',fetcher);
  const result=await discoverVendorDocuments(h.ctx,{url:'https://www.abcam.com/en-us/products/clofibrate-ab141331',title:'Clofibrate'},'<meta name="product-id" content="AB141331">',[]);
  expect(result.documents).toEqual(expect.arrayContaining([expect.objectContaining({documentKind:'product_sheet',url:'https://doc.abcam.com/datasheets/ab141331.pdf'}),expect.objectContaining({documentKind:'safety_data_sheet',url:expect.stringContaining('ab141331-en.pdf')})]));
  expect(result.documents.some(doc => doc.url.includes('-es.pdf'))).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('searches official sources for missing documents and rejects different catalog numbers and unrelated hosts',async()=>{
  vi.mocked(resolveExaConfig).mockReturnValue({apiKey:'fixture',baseUrl:'https://search.test',defaultSearchType:'auto',defaultContentMode:'text',defaultMaxCharacters:1400,timeoutMs:1000});
  vi.mocked(exaSearch).mockResolvedValue({results:[{title:'TEST-123 product datasheet',url:'https://docs.vendor.example/TEST-123-datasheet.pdf',text:'Product datasheet TEST-123'},{title:'TEST-1234 product datasheet',url:'https://vendor.example/TEST-1234.pdf',text:'Product datasheet TEST-1234'},{title:'TEST-123 product datasheet',url:'https://unrelated.example/TEST-123.pdf'}]});
  const result=await discoverVendorDocuments(h.ctx,{url:'https://vendor.example/product',title:'Selected product'},'<script type="application/ld+json">{"@type":"Product","sku":"TEST-123"}</script>',[]);
  expect(exaSearch).toHaveBeenCalled();
  expect(vi.mocked(exaSearch).mock.calls.every(([,request])=>request.query.includes('TEST-123')&&!request.query.includes('CoA'))).toBe(true);
  expect(result.documents).toEqual([expect.objectContaining({url:'https://docs.vendor.example/TEST-123-datasheet.pdf',documentKind:'product_sheet'})]);
});
