import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordHarness, create, BASE } from '../contracts/recordHarness.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import {createRecordProvider} from '../resolve/providers/records.js';

let h: Awaited<ReturnType<typeof recordHarness>>;
const actor = 'USR-CONTRACT';
const sourceId = 'VPDF-PRODUCT-TEST';
const facts = [
  ['material_name', 'Clofibrate'], ['product_name', 'Clofibrate'], ['vendor', 'Test vendor'],
  ['catalog_number', 'ABC-123'], ['cas_number', '637-07-0'], ['molecular_weight', 242.7],
].map(([field, value], i) => ({ id: `fact-${i}`, field, value, ...(field === 'molecular_weight' ? { unit: 'g/mol' } : {}), evidence: { sourceId, page: 1, quote: `${value}` } }));
const mappings = facts.map(fact => ({ factId: fact.id, field: fact.field, value: fact.value }));
const intent = (id: string, extra = {}) => ({ operation: 'ingest-vendor-product', extractionId: id, mappings, ontologyLinks: [], ...extra });
beforeAll(async () => {
  h = await recordHarness();
  await create(h.ctx, 'user', { kind: 'user', recordId: 'USR-OTHER', username: 'other', displayName: 'Other user', email: 'other@example.test', status: 'active' });
  await create(h.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: sourceId, title: 'Product sheet', state: 'extracted', source: { engine: 'upload', url: 'https://vendor.example/product.pdf', ingestedAt: '2026-11-19T12:00:00Z' }, extractedText: [{ pageNumber: 1, text: facts.map(f => f.value).join('\n') }] });
}, 30000);
afterAll(async () => h?.close());
async function extraction(id: string, extractedFacts = facts, documentId = sourceId) {
  await create(h.ctx, 'workflow/extraction-draft', { kind: 'extraction-draft', recordId: id, source_artifact: { kind: 'file', id: documentId }, status: 'pending_review', candidates: [{ target_kind: 'vendor-product', confidence: 1, draft: { actor, productUrl: `https://vendor.example/${id}`, title: 'A search result title is not a material', sources: [{ id: documentId, sha256: null }], candidate: { facts: extractedFacts, warnings: [] } } }] });
}
const compile = (id: string, extra = {}) => new FormDraftService(h.ctx, actor).compile({ adapter: 'vendor-product-ingestion', intent: intent(id, extra) });
describe('reviewed vendor product intake uses staged compiler writes', () => {
  it('creates no materials before acceptance and preserves reviewed chemistry, source and role links', async () => {
    await extraction('XDR-vendor-review');
    const before = await h.ctx.store.list({ kind: 'vendor-product' });
    const draft = await compile('XDR-vendor-review', { ontologyLinks: [{ role: 'chemical', ref: { kind: 'ontology', id: 'CHEBI:3750', namespace: 'CHEBI', label: 'clofibrate' } }] });
    expect(draft.canAccept, JSON.stringify(draft.diagnostics)).toBe(true);
    expect(await h.ctx.store.list({ kind: 'vendor-product' })).toEqual(before);
    expect(await h.ctx.store.get(String(draft.result.materialId))).toBeNull();
    expect(await createRecordProvider(h.ctx.store)('Clofibrate',50)).toEqual([]);
    expect(((await h.ctx.store.get('XDR-vendor-review'))!.payload as any).status).toBe('pending_review');
    const result = await new FormDraftService(h.ctx, actor).accept({ draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash });
    const product = (await h.ctx.store.get(String(result.productId)))!.payload as any;
    expect(product).toMatchObject({ catalog_number: 'ABC-123', molecular_weight: { value: 242.7, unit: 'g/mol' }, chemical_properties: { cas_number: '637-07-0' }, ontology_links: [{ role: 'chemical' }] });
    expect(product.documents).toHaveLength(1);
    expect(product.field_evidence).toEqual(expect.arrayContaining([expect.objectContaining({field:'chemical_properties.cas_number',source_ref:{kind:'record',id:sourceId,type:'vendor-pdf'},source_value:'637-07-0',recorded_value:'637-07-0',relationship:'supports',page:1,quote:'637-07-0'})]));
    const concept = (await h.ctx.store.get(String(result.materialId)))!.payload as any;
    const promoted=(await h.ctx.store.get('XDR-vendor-review'))!.payload as any;
    expect(promoted.status).toBe('promoted');
    expect(promoted.candidates[0].status).toBe('promoted');
    expect(concept.name).toBe('Clofibrate');
    expect(concept.name).not.toContain('search result');
    expect(concept.chemical_properties.cas_number).toBe('637-07-0');
    const repeated = await new FormDraftService(h.ctx, actor).accept({ draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash });
    expect(repeated.productId).toBe(result.productId);
    expect(await h.ctx.store.list({ kind: 'vendor-product' })).toHaveLength(before.length + 1);
  });
  it('recompiles native edits and omitted mappings without another extraction', async () => {
    await extraction('XDR-vendor-edits');
    const edited = mappings.map(f => f.field === 'cas_number' ? { ...f, field: null } : f.field === 'catalog_number' ? { ...f, value: 'ABC-123-LONG' } : f);
    const draft = await compile('XDR-vendor-edits', { mappings: edited });
    expect(draft.canAccept, JSON.stringify(draft.diagnostics)).toBe(true);
    const product = draft.writes.find(w => (w.payload as any).kind === 'vendor-product')!.payload as any;
    expect(product.catalog_number).toBe('ABC-123-LONG');
    expect(product.field_evidence.find((entry:any)=>entry.field==='catalog_number')).toMatchObject({source_value:'ABC-123',recorded_value:'ABC-123-LONG',relationship:'reviewed_edit'});
    expect(product.chemical_properties?.cas_number).toBeUndefined();
  });
  it('accepts only the chosen purity and its evidence after resolving competing source values',async()=>{
    const documentId='VPDF-GRADE-CHOICES';
    const gradeFacts=['97%','98%'].map((value,index)=>({id:`grade-${index}`,field:'grade',value,evidence:{sourceId:documentId,page:1,quote:`Purity: ${value}`}}));
    const extractedFacts=[...facts.map(fact=>({...fact,evidence:{...fact.evidence,sourceId:documentId}})),...gradeFacts];
    await create(h.ctx,'vendor-pdf',{kind:'vendor-pdf',recordId:documentId,title:'Purity fixture',state:'extracted',source:{engine:'upload',url:'https://vendor.example/purity-fixture',ingestedAt:'2026-11-19T12:00:00Z'},extractedText:[{pageNumber:1,text:extractedFacts.map(fact=>fact.evidence.quote).join('\n')}]});
    await extraction('XDR-grade-choices',extractedFacts,documentId);
    const alternatives=[...mappings,...gradeFacts.map(fact=>({factId:fact.id,field:fact.field,value:fact.value}))];
    const before=await h.ctx.store.list({kind:'vendor-product'});
    const blocked=await compile('XDR-grade-choices',{mappings:alternatives});
    expect(blocked.canAccept).toBe(false);expect(blocked.writes).toEqual([]);
    const draft=await compile('XDR-grade-choices',{mappings:alternatives.map(row=>row.factId==='grade-0'?{...row,field:null}:row)});
    expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
    expect(await h.ctx.store.list({kind:'vendor-product'})).toEqual(before);
    const result=await new FormDraftService(h.ctx,actor).accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
    const product=(await h.ctx.store.get(String(result.productId)))!.payload as any;
    expect(product.grade).toBe('98%');
    expect(product.field_evidence.filter((entry:any)=>entry.field==='grade')).toEqual([expect.objectContaining({source_value:'98%',recorded_value:'98%',quote:'Purity: 98%',relationship:'supports'})]);
    const stored=(await h.ctx.store.get('XDR-grade-choices'))!.payload as any;
    expect(stored.candidates[0].draft.candidate.facts.filter((fact:any)=>fact.field==='grade')).toHaveLength(2);
  });
  it('blocks ontology references attached under the wrong biological role', async () => {
    await extraction('XDR-vendor-roles');
    const draft = await compile('XDR-vendor-roles', { ontologyLinks: [{ role: 'species', ref: { kind: 'ontology', id: 'UBERON:0002107', namespace: 'UBERON', label: 'liver' } }] });
    expect(draft.canAccept).toBe(false);
    expect(draft.writes).toEqual([]);
  });
  it('keeps organism/tissue origins out of identity classes and accepts one primary identity',async()=>{
    await extraction('XDR-primary-identity');
    const links=[{role:'identity',ref:{kind:'ontology',id:'CLO:0000001',namespace:'CLO',label:'Cell line fixture'}},{role:'species',ref:{kind:'ontology',id:'NCBITaxon:9606',namespace:'NCBITaxon',label:'Homo sapiens'}},{role:'tissue',ref:{kind:'ontology',id:'UBERON:0002107',namespace:'UBERON',label:'liver'}}];
    const draft=await compile('XDR-primary-identity',{mappings:mappings.map(row=>row.field==='material_name'?{...row,value:'New cell line fixture'}:row),ontologyLinks:links});
    expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
    const material=draft.writes.find(write=>(write.payload as any).kind==='material')!.payload as any;
    expect(material.class).toEqual([links[0]!.ref]);expect(material.ontology_links).toEqual(links);
  });
  it('blocks two primary identity links rather than silently picking one',async()=>{
    await extraction('XDR-two-primary');
    const draft=await compile('XDR-two-primary',{ontologyLinks:[{role:'identity',ref:{kind:'ontology',id:'CHEBI:3750',namespace:'CHEBI',label:'clofibrate'}},{role:'identity',ref:{kind:'ontology',id:'NCIT:C616',namespace:'NCIT',label:'Clofibrate'}}]});
    expect(draft.canAccept).toBe(false);expect(draft.writes).toEqual([]);
  });
  it('refuses to attach a lot certificate to the catalog product',async()=>{
    await extraction('XDR-vendor-coa');
    const original=(await h.ctx.store.get('XDR-vendor-coa'))!,payload=original.payload as any;
    payload.candidates[0].draft.sources[0].documentKind='certificate_of_analysis';
    expect((await h.ctx.store.update({envelope:{...original,payload}})).success).toBe(true);
    const draft=await compile('XDR-vendor-coa');
    expect(draft.canAccept).toBe(false);expect(draft.writes).toEqual([]);
  });
  it('refuses another actor extraction without creating product records', async () => {
    await extraction('XDR-vendor-actor');
    const draft = await new FormDraftService(h.ctx, 'USR-OTHER').compile({ adapter: 'vendor-product-ingestion', intent: intent('XDR-vendor-actor') });
    expect(draft.canAccept).toBe(false);
  });
  it('keeps two reviewed catalogue items on one supplier page separate and reuses the chosen item on retry',async()=>{
    const kit='VPDF-SHARED-CATALOG',url='https://vendor.example/shared-catalogue';
    await create(h.ctx,'vendor-pdf',{kind:'vendor-pdf',recordId:kit,title:'Two catalogue items',state:'extracted',source:{engine:'upload',url,ingestedAt:'2026-11-21T00:00:00Z'},extractedText:[{pageNumber:1,text:facts.map(f=>f.value).join('\n')+'\nABC-124'}]});
    const service=new FormDraftService(h.ctx,actor),tuple=(d:any)=>({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash});
    async function prepare(id:string,catalog:string){
      const candidate=facts.map(f=>({...f,...(f.field==='catalog_number'?{value:catalog}:{}),evidence:{...f.evidence,sourceId:kit,quote:String(f.field==='catalog_number'?catalog:f.value)}}));
      await extraction(id,candidate,kit);
      const record=(await h.ctx.store.get(id))!,payload=structuredClone(record.payload) as any;payload.candidates[0].draft.productUrl=url;
      await h.ctx.store.update({envelope:{...record,payload}});
      return compile(id,{mappings:candidate.map(f=>({factId:f.id,field:f.field,value:f.value}))});
    }
    const first=await prepare('XDR-shared-first','ABC-123');expect(first.canAccept,JSON.stringify(first.diagnostics)).toBe(true);
    const a=await service.accept(tuple(first)),before=(await h.ctx.store.get(String(a.productId)))!.payload;
    const second=await prepare('XDR-shared-second','ABC-124');expect(second.canAccept,JSON.stringify(second.diagnostics)).toBe(true);
    const b=await service.accept(tuple(second));expect(b.productId).not.toBe(a.productId);
    expect((await h.ctx.store.get(String(a.productId)))!.payload).toEqual(before);
    expect((await h.ctx.store.get(String(b.productId)))!.payload.catalog_number).toBe('ABC-124');
    const retry=await prepare('XDR-shared-retry','ABC-123');expect(retry.canAccept,JSON.stringify(retry.diagnostics)).toBe(true);
    expect((await service.accept(tuple(retry))).productId).toBe(a.productId);
  });
  it('preserves existing SDS links, ontology roles and unmapped chemistry when a product is re-ingested', async () => {
    await extraction('XDR-vendor-preserve');
    const original=(await h.ctx.store.get('XDR-vendor-preserve'))!;
    const firstPayload=original.payload as any;
    firstPayload.candidates[0].draft.sources[0].documentKind='safety_data_sheet';
    expect((await h.ctx.store.update({envelope:{...original,payload:firstPayload}})).success).toBe(true);
    const first=await compile('XDR-vendor-preserve',{ontologyLinks:[{role:'chemical',ref:{kind:'ontology',id:'CHEBI:3750',namespace:'CHEBI',label:'clofibrate'}}]});
    expect(first.canAccept,JSON.stringify(first.diagnostics)).toBe(true);
    const service=new FormDraftService(h.ctx,actor);
    const saved=await service.accept({draftId:first.draftId,revision:first.revision,reviewHash:first.reviewHash});
    await extraction('XDR-vendor-refresh');
    const refresh=(await h.ctx.store.get('XDR-vendor-refresh'))!,refreshPayload=refresh.payload as any;
    refreshPayload.candidates[0].draft.productUrl=firstPayload.candidates[0].draft.productUrl;
    expect((await h.ctx.store.update({envelope:{...refresh,payload:refreshPayload}})).success).toBe(true);
    const second=await compile('XDR-vendor-refresh',{mappings:mappings.map(row=>row.field==='cas_number'?{...row,field:null}:row)});
    expect(second.canAccept,JSON.stringify(second.diagnostics)).toBe(true);
    const result=await service.accept({draftId:second.draftId,revision:second.revision,reviewHash:second.reviewHash});
    expect(result.productId).toBe(saved.productId);
    const product=(await h.ctx.store.get(String(result.productId)))!.payload as any;
    expect(product.documents.some((document:any)=>document.document_kind==='safety_data_sheet')).toBe(true);
    expect(product.ontology_links).toHaveLength(1);
    expect(product.chemical_properties.cas_number).toBe('637-07-0');
  });
});
