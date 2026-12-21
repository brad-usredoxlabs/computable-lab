import {expect} from 'vitest';
import {create, type recordHarness} from '../contracts/recordHarness.js';
import {FormDraftService} from '../drafts/FormDraftService.js';

const actor='USR-CONTRACT';
export async function vendorReview(h: Pick<Awaited<ReturnType<typeof recordHarness>>, 'ctx'>,materialOnly=false) {
  const sourceId = 'VPDF-TASK';
  const facts = (materialOnly?[['material_name','Reagent']]:[['material_name','Reagent'],['product_name','Reagent'],['vendor','Fixture vendor'],['catalog_number','FIX-1']]).map(([field,value],i)=>({id:'F'+i,field,value,evidence:{sourceId,page:1,quote:value}}));
  await create(h.ctx,'vendor-pdf',{kind:'vendor-pdf',recordId:sourceId,title:'Fixture product sheet',state:'extracted',source:{engine:'upload',url:'https://vendor.example/reagent.pdf',ingestedAt:'2026-11-19T12:00:00Z'},extractedText:[{pageNumber:1,text:facts.map(f=>f.value).join('\n')}]});
  await create(h.ctx,'workflow/extraction-draft',{kind:'extraction-draft',recordId:'XDR-TASK',status:'pending_review',source_artifact:{kind:'file',id:sourceId},candidates:[{target_kind:'vendor-product',confidence:1,draft:{actor,productUrl:'https://vendor.example/reagent',title:'Reagent',sources:[{id:sourceId,sha256:null}],candidate:{facts,warnings:[]}}}]});
  const draft=await new FormDraftService(h.ctx,actor).compile({adapter:'vendor-product-ingestion',intent:{operation:'ingest-vendor-product',extractionId:'XDR-TASK',mappings:facts.map(f=>({factId:f.id,field:f.field,value:f.value})),ontologyLinks:[]}});
  expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
  return {draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash};
}
