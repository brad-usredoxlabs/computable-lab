import { createHash } from 'node:crypto';
import type { AppContext } from '../server.js';
import type { RecordEnvelope } from '../store/types.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { localMaterialIdForLabel } from '../materials/termId.js';
import { productIntakePolicy, productIdentity } from './policy.js';
import { validateProductEvidence, suggestedProductMappings } from './ProductExtraction.js';
import { sourceView } from './ProductSources.js';
import { BASE, INTAKE_SCHEMA, type ProductReview, type StoredProductExtraction } from './types.js';

function setPath(target: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split('.'); let current = target;
  for (const part of parts.slice(0, -1)) current = (current[part] ??= {}) as Record<string, unknown>;
  current[parts.at(-1)!] = value;
}
function atPath(target: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => object(value)[key], target);
}
export async function stageVendorProduct(ctx: AppContext, actor: string, raw: Record<string, unknown>) {
  const clean = { ...raw }; delete clean.requestId;
  const valid = ctx.validator.validate(clean, INTAKE_SCHEMA + '#/$defs/review');
  if (!valid.valid) throw new Error(`Product review: ${JSON.stringify(valid.errors)}`);
  const review = clean as unknown as ProductReview;
  const extraction = await ctx.store.get(review.extractionId);
  if (!extraction || object(extraction.payload).kind !== 'extraction-draft') throw new Error('Product extraction is unavailable');
  if (ctx.authorizationService && !await ctx.authorizationService.canAccess(actor, 'read', extraction)) throw new Error('Product extraction is unavailable');
  const payload = extraction.payload as { candidates: Array<{ target_kind: string; draft: StoredProductExtraction }> };
  const stored = payload.candidates.find(candidate => candidate.target_kind === 'vendor-product')?.draft;
  if (!stored || stored.actor !== actor) throw new Error('Product extraction belongs to another actor');
  const policy = productIntakePolicy();
  const material: Record<string, unknown> = { kind: 'material', ...policy.materialDefaults };
  const product: Record<string, unknown> = { kind: 'vendor-product', product_url: stored.productUrl };
  const mapped = new Set<string>();
  const facts = new Map(stored.candidate.facts.map(fact => [fact.id, fact]));
  const missingProductFields = Object.entries(policy.fields).filter(([key, field]) => field.target === 'product' && field.required && new Set(review.mappings.filter(row => row.field === key && row.value !== '').map(row => row.value)).size !== 1).map(([, field]) => field.label);
  const materialOnly = policy.review.allowPartialMaterial !== false && missingProductFields.length > 0;
  const packageSizeOptions = [...new Set(review.mappings.filter(row => row.field === 'package_size' && row.value !== '').map(row => String(row.value)))];
  for (const mapping of review.mappings) {
    if (mapping.field === null || mapping.value === '') continue;
    if (!facts.has(mapping.factId) && mapping.factId !== `manual:${mapping.field}` && !mapping.factId.startsWith(`manual:${mapping.field}:`)) throw new Error('A mapping refers to a different extraction');
    const field = policy.fields[mapping.field];
    if (!field || typeof mapping.value !== field.type || (typeof mapping.value === 'number' && (!Number.isFinite(mapping.value) || mapping.value <= 0))) throw new Error(`Invalid reviewed value for ${mapping.field}`);
    if (mapped.has(mapping.field) && mapping.field !== 'package_size' && !(materialOnly && field.target === 'product')) throw new Error(`Choose one value for ${mapping.field}; conflicting source alternatives need review`);
    mapped.add(mapping.field);
    // Availability is distinct from a chosen package or a received bottle.
    if (mapping.field === 'package_size' && packageSizeOptions.length > 1) continue;
    const value = field.unit ? { value: mapping.value, unit: field.unit } : mapping.value;
    setPath(field.target === 'material' ? material : product, field.path, value);
    if (field.productPath) setPath(product, field.productPath, value);
    if (field.domain) material.domain = field.domain;
  }
  for (const [key, field] of Object.entries(policy.fields)) if (field.required && !mapped.has(key) && !(materialOnly && field.target === 'product')) throw new Error(`Review the missing ${field.label}`);
  // A display label can reuse the substance name; it is not claimed as an
  // extracted commercial name and receives no fabricated product-name citation.
  if (!materialOnly && !product.name) product.name = material.name;
  for (const link of review.ontologyLinks) {
    const role = policy.ontologyRoles.find(role => role.id === link.role);
    if (!role || !role.prefixes.includes(link.ref.namespace) || !link.ref.id.startsWith(`${link.ref.namespace}:`)) throw new Error(`Ontology link does not match the ${link.role} role`);
  }
  const sources: Array<{envelope:RecordEnvelope;payload:Record<string,unknown>;file:Record<string,unknown>;kind:string}> = [];
  for (const expected of stored.sources) {
    const role = policy.source.documentRoles.find(role => role.kind === expected.documentKind);
    if (role && role.target !== 'vendor-product') throw new Error(`${role.label} belongs to its material instance and actual lot.`);
    const source = await ctx.store.get(expected.id);
    if (!source || (ctx.authorizationService && !await ctx.authorizationService.canAccess(actor, 'read', source))) throw new Error('A product document is unavailable');
    const sourcePayload = object(source.payload), file = object(sourcePayload.file);
    if ((file.sha256 ?? null) !== expected.sha256) throw new Error('A product source changed. Extract and review it again.');
    const dataId = object(sourcePayload.dataReferenceRef).id;
    if (typeof dataId === 'string') {
      const reference = await ctx.store.get(dataId);
      if (!reference || (ctx.authorizationService && !await ctx.authorizationService.canAccess(actor, 'read', reference))) throw new Error('A stored source file is unavailable');
      const pointer = object(reference.payload);
      if (pointer.kind !== 'data-reference' || pointer.contentHash !== file.sha256 || pointer.path !== file.stored_path) throw new Error('A stored source file changed. Extract and review it again.');
    }
    sources.push({ envelope: source, payload: sourcePayload, file, kind: expected.documentKind ?? 'product_sheet' });
  }
  const candidateValidation = ctx.validator.validate(stored.candidate, INTAKE_SCHEMA);
  if (!candidateValidation.valid) throw new Error('The stored extraction is invalid; extract the source again.');
  const evidenceErrors = validateProductEvidence(stored.candidate, sources.map(source => sourceView(source.envelope.recordId, source.payload, source.kind)));
  if (evidenceErrors.length) throw new Error(`The stored evidence changed: ${evidenceErrors.join('; ')}`);
  const materialId = localMaterialIdForLabel(String(material.name));
  const existingMaterial = await ctx.store.get(materialId);
  const conceptLinks = review.ontologyLinks.filter(link=>!policy.ontologyRoles.find(role=>role.id===link.role)?.productOnly);
  const conceptClasses = conceptLinks.map(link=>({link,role:policy.ontologyRoles.find(role=>role.id===link.role)!})).filter(row=>row.role.classifiesMaterial).sort((a,b)=>(a.role.classOrder??0)-(b.role.classOrder??0)).map(row=>row.link.ref);
  const mergeOntology = (target:Record<string,unknown>) => {
    const prior = (Array.isArray(target.ontology_links)?target.ontology_links:[]) as ProductReview['ontologyLinks'];
    const identities = new Set([...prior,...conceptLinks].filter(link=>policy.ontologyRoles.find(role=>role.id===link.role)?.relationship==='identity').map(link=>link.ref.id));
    if (identities.size>1) throw new Error('The saved material has a different primary ontology identity. Review that identity before replacing it.');
    target.ontology_links = [...new Map([...prior,...conceptLinks].map(link=>[`${link.role}:${link.ref.id}`,link])).values()];
    const classes = (Array.isArray(target.class)?target.class:[]) as Array<{kind:string;id:string}>;
    target.class = [...new Map([...classes,...conceptClasses].map(ref=>[`${ref.kind}:${ref.id}`,ref])).values()];
  };
  if (!existingMaterial) {
    material.id = materialId;
    mergeOntology(material);
  }
  const suggested = new Map(suggestedProductMappings(stored.candidate, policy).map(mapping => [mapping.factId, mapping.value]));
  const citation = (mapping: ProductReview['mappings'][number]) => {
    const fact = facts.get(mapping.factId);
    if (!fact) return undefined;
    const source = sources.find(source => source.envelope.recordId === fact.evidence.sourceId)!;
    return {source_ref:{kind:'record',id:source.envelope.recordId,type:'vendor-pdf'},
      ...(source.payload.dataReferenceRef ? {data_ref:source.payload.dataReferenceRef} : {}),
      extraction_ref:{kind:'record',id:review.extractionId,type:'extraction-draft'},
      ...(typeof source.file.sha256 === 'string' ? {source_sha256:source.file.sha256} : {}),
      page:fact.evidence.page,quote:fact.evidence.quote,source_value:fact.value,
      ...(fact.unit ? {source_unit:fact.unit} : {}),recorded_value:mapping.value,
      ...(policy.fields[mapping.field!]?.unit ? {recorded_unit:policy.fields[mapping.field!]!.unit} : {}),
      relationship:mapping.field===fact.field&&mapping.value===suggested.get(fact.id)?'supports':'reviewed_edit'};
  };
  if (materialOnly) {
    // A substance identity is useful without identifying a purchasable item.
    // The extraction retains every product-only fact and its original source.
    const recovered = existingMaterial ? structuredClone(object(existingMaterial.payload)) : material;
    const evidence = [...(Array.isArray(recovered.field_evidence) ? recovered.field_evidence : [])];
    const mayEnrich = !existingMaterial || !ctx.authorizationService || await ctx.authorizationService.canAccess(actor, 'write', existingMaterial);
    if (mayEnrich) {
      if (conceptLinks.length) mergeOntology(recovered);
      for (const mapping of review.mappings) {
        const field = mapping.field && policy.fields[mapping.field];
        if (!field || field.target !== 'material' || mapping.value === '') continue;
        const before = atPath(recovered, field.path), value = atPath(material, field.path);
        if (before === undefined || before === null || before === '') setPath(recovered, field.path, value);
        if (JSON.stringify(atPath(recovered, field.path)) !== JSON.stringify(value)) continue;
        const support = citation(mapping);
        if (support) evidence.push({...support, field:field.path});
      }
      recovered.field_evidence = [...new Map(evidence.map(entry => [contentHash(entry),entry])).values()];
      recovered.provenance ??= {source:'import',sourceLabel:stored.title,createdBy:actor,note:`Recovered material facts from ${stored.productUrl}; full catalog details and source evidence are retained in ${review.extractionId}.`};
      const saved = existingMaterial
        ? await ctx.store.update({envelope:{...existingMaterial,payload:recovered}})
        : await ctx.store.create({envelope:{recordId:materialId,schemaId:BASE+'material.schema.yaml',payload:recovered}});
      if (!saved.success) throw new Error(`Material staging failed: ${JSON.stringify(saved)}`);
    }
    const promoted = await ctx.store.update({envelope:{...extraction,payload:{...object(extraction.payload),status:policy.review.acceptedStatus,
      candidates:payload.candidates.map(candidate=>candidate.target_kind==='vendor-product'?{...candidate,status:policy.review.acceptedStatus,draft:{...candidate.draft,suggestedMappings:review.mappings,ontologyLinks:review.ontologyLinks,materialId}}:candidate)}}});
    if (!promoted.success) throw new Error(`Extraction promotion staging failed: ${JSON.stringify(promoted)}`);
    return {materialId,label:recovered.name,intakeKind:'material',missingProductFields,reusedMaterial:!!existingMaterial,material:recovered};
  }
  const identity=productIdentity(product,policy),sameItem=(value:Record<string,unknown>)=>value.product_url===stored.productUrl&&JSON.stringify(productIdentity(value,policy))===JSON.stringify(identity);
  const legacyId=`VPR-${createHash('sha256').update(stored.productUrl).digest('hex').slice(0,16).toUpperCase()}`;
  const legacy=await ctx.store.get(legacyId),selected=stored.existingProductId?await ctx.store.get(stored.existingProductId):null;
  const matching=selected&&sameItem(object(selected.payload))?selected:legacy&&sameItem(object(legacy.payload))?legacy:null;
  // Explicit deterministic reads preserve draft dependency pins. Store scans
  // are forbidden inside native compilation.
  const productId=matching?.recordId??(!legacy?legacyId:`VPR-${createHash('sha256').update(JSON.stringify({url:stored.productUrl,identity})).digest('hex').slice(0,16).toUpperCase()}`);
  const existingProduct=matching??await ctx.store.get(productId);
  if (existingProduct && !sameItem(object(existingProduct.payload))) throw new Error('The saved product identity changed. Extract and review again.');
  const baseline=stored.existingProductId?await ctx.store.get(stored.existingProductId):existingProduct;
  if (stored.existingProductHash && (!baseline || contentHash(baseline.payload) !== stored.existingProductHash)) throw new Error('The saved product changed since extraction. Reload its source before editing.');
  Object.assign(product, { id: productId, material_ref: { kind: 'record', id: materialId, type: 'material', label: material.name },
    ontology_links: review.ontologyLinks,
    documents: sources.map(source => ({ id: source.envelope.recordId, title: source.payload.title, document_kind: source.kind,
      source_ref: { kind: 'record', id: source.envelope.recordId, type: 'vendor-pdf' },
      ...(source.payload.dataReferenceRef ? { data_ref: source.payload.dataReferenceRef } : {}),
      file_ref: Object.keys(source.file).length ? source.file : { file_name: String(source.payload.title), media_type: 'text/plain' },
      download_url: `/api/vendor-product-intake/sources/${encodeURIComponent(source.envelope.recordId)}/content`,
      provenance: { source_type: object(source.payload.source).engine === 'upload' ? 'upload' : 'url', added_at: object(source.payload.source).ingestedAt },
    })),
    provenance: { extractionId: review.extractionId, reviewedMappings: review.mappings, evidence: stored.candidate.facts,
      ...(packageSizeOptions.length > 1 ? {packageSizeOptions} : {}) },
  });
  const productEvidence: Record<string, unknown>[] = [], materialEvidence: Record<string, unknown>[] = [];
  const productFieldsWritten = new Set<string>();
  for (const mapping of review.mappings) {
    if (!mapping.field || mapping.value === '') continue;
    const field = policy.fields[mapping.field]!;
    const productPath = mapping.field === 'package_size' && packageSizeOptions.length > 1 ? 'provenance.packageSizeOptions' : field.target === 'product' ? field.path : field.productPath;
    if (productPath) productFieldsWritten.add(productPath);
    const support = citation(mapping);
    if (!support) continue; // Manual values never acquire invented source support.
    if (productPath) productEvidence.push({...support,field:productPath});
    if (field.target === 'material' && !existingMaterial) materialEvidence.push({...support,field:field.path});
  }
  product.field_evidence = productEvidence;
  if (!existingMaterial) {
    material.field_evidence = materialEvidence;
    const created = await ctx.store.create({envelope:{recordId:materialId,schemaId:BASE+'material.schema.yaml',payload:material}});
    if (!created.success) throw new Error(`Material staging failed: ${JSON.stringify(created)}`);
  } else if (conceptLinks.length && (!ctx.authorizationService || await ctx.authorizationService.canAccess(actor,'write',existingMaterial))) {
    const recovered = structuredClone(object(existingMaterial.payload));
    mergeOntology(recovered);
    if (contentHash(recovered)!==contentHash(existingMaterial.payload)) {
      const updated=await ctx.store.update({envelope:{...existingMaterial,payload:recovered}});
      if (!updated.success) throw new Error(`Material ontology staging failed: ${JSON.stringify(updated)}`);
    }
  }
  const envelope = { recordId: productId, schemaId: BASE + 'vendor-product.schema.yaml', payload: product };
  // Updates preserve unrelated existing product data; both writes are staged.
  const prior = object(existingProduct?.payload);
  const documents = [...new Map([...(Array.isArray(prior.documents) ? prior.documents : []), ...(product.documents as Array<Record<string, unknown>>)]
    .map(document => [`${document.id}:${document.document_kind}`, document])).values()];
  const ontologyLinks = [...new Map([...(Array.isArray(prior.ontology_links) ? prior.ontology_links : []), ...review.ontologyLinks]
    .map(link => [`${link.role}:${link.ref.id}`, link])).values()];
  if (existingProduct) {
    product.documents = documents;
    // New extractions carry the full editable baseline, so removals are explicit.
    // Older drafts without that baseline retain their additive behavior.
    product.ontology_links = stored.ontologyLinks ? review.ontologyLinks : ontologyLinks;
    product.chemical_properties = { ...object(prior.chemical_properties), ...object(product.chemical_properties) };
    product.field_evidence = [...(Array.isArray(prior.field_evidence) ? prior.field_evidence : []).filter(entry => !productFieldsWritten.has(String(entry.field))), ...productEvidence];
  }
  const saved = existingProduct
    ? await ctx.store.update({ envelope: { ...existingProduct, payload: { ...prior, ...product } } })
    : await ctx.store.create({ envelope });
  if (!saved.success) throw new Error(`Product staging failed: ${JSON.stringify(saved)}`);
  const promoted=await ctx.store.update({envelope:{...extraction,payload:{...object(extraction.payload),status:policy.review.acceptedStatus,
    candidates:payload.candidates.map(candidate=>candidate.target_kind==='vendor-product'?{...candidate,status:policy.review.acceptedStatus,draft:{...candidate.draft,suggestedMappings:review.mappings,ontologyLinks:review.ontologyLinks}}:candidate)}}});
  if(!promoted.success)throw new Error(`Extraction promotion staging failed: ${JSON.stringify(promoted)}`);
  return { materialId, productId, label: product.name, intakeKind:'product', material, product, reusedMaterial: !!existingMaterial, updatedProduct: !!existingProduct };
}
