import { prepareRecordDecision } from '../transactions/recordOperation.js';
import { randomUUID } from 'node:crypto';
import type { AppContext } from '../server.js';
import type { InferenceClient } from '../ai/types.js';
import type { InferenceConfig } from '../config/types.js';
import { completionText } from '../ai/completionText.js';
import { extractJsonObject } from '../extract/OpenAICompatibleExtractor.js';
import { loadExtractionPrompt } from '../extract/prompts/loader.js';
import { schemaContext } from '../extract/prompts/schemaContext.js';
import { resolveThinkingLevel } from '../ai/thinkingLevels.js';
import { productIntakePolicy, productIdentity, type ProductIntakePolicy } from './policy.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { BASE, INTAKE_SCHEMA, type ProductCandidate, type ProductSource, type StoredProductExtraction, type ProductReview, type ProductFact } from './types.js';
import { retainProductMappings } from './ProductMappings.js';
import { vendorProductUrlIdentity } from './VendorDocumentRegistry.js';

// Supplier HTML uses the mathematical minus and inconsistent degree spacing.
// Normalize typography while retaining the sign, number and unit for evidence.
const normalized = (text: string) => text.normalize('NFKC').replace(/−/gu, '-').replace(/\s*°\s*/gu, '°').replace(/\s+/gu, ' ').trim();
export function suggestedProductMappings(candidate: ProductCandidate, policy: ProductIntakePolicy = productIntakePolicy()) {
  return candidate.facts.map(fact => ({ factId: fact.id, field: fact.field,
    value: typeof fact.value === 'number' && fact.unit ? fact.value * (policy.fields[fact.field]?.sourceUnitScales?.[fact.unit] ?? 1) : fact.value,
  }));
}
export function validateProductEvidence(candidate: ProductCandidate, sources: ProductSource[], policy=productIntakePolicy()): string[] {
  const errors: string[] = [], ids = new Set<string>();
  for (const fact of candidate.facts) {
    if (ids.has(fact.id)) errors.push(`Duplicate fact id: ${fact.id}`);
    ids.add(fact.id);
    if (sources.find(source => source.id === fact.evidence.sourceId)?.retrievalMethod === 'search-result' && !['product_name', 'vendor', 'catalog_number', 'package_size'].includes(fact.field)) errors.push(`${fact.id}: search metadata supports catalog details, not scientific properties`);
    const page = sources.find(source => source.id === fact.evidence.sourceId)?.pages.find(page => page.pageNumber === fact.evidence.page);
    if (!page || !normalized(page.text).includes(normalized(fact.evidence.quote))) errors.push(`${fact.id}: quotation is not on the cited source page`);
    const value = normalized(String(fact.value));
    const supported = typeof fact.value === 'number'
      ? [...fact.evidence.quote.matchAll(/[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?/gu)].some(match => Number(match[0]) === fact.value)
      : normalized(fact.evidence.quote).toLowerCase().includes(value.toLowerCase());
    if (!supported) errors.push(`${fact.id}: value is not supported by the quotation`);
    const field = policy.fields[fact.field];
    if (!field || typeof fact.value !== field.type || (field.unit && (fact.unit === undefined || !(fact.unit in (field.sourceUnitScales ?? { [field.unit]: 1 }))))) errors.push(`${fact.id}: field value or unit does not match its declared mapping`);
    if (field?.sourceUnitScales && fact.unit) {
      const explicit = Object.keys(field.sourceUnitScales).sort((a,b)=>b.length-a.length).find(unit => {
        const escaped=unit.replace(/[.*+?^${}()|[\]\\]/gu,'\\$&');
        return new RegExp(`(?<![\\p{L}])${escaped}(?![\\p{L}])`,'u').test(fact.evidence.quote);
      });
      if (explicit && explicit !== fact.unit) errors.push(`${fact.id}: preserve the source unit ${explicit}; do not convert it during extraction`);
    }
  }
  return errors;
}
// Never persist unsupported values as facts. Ambiguous IDs cannot safely
// identify either fact, so exclude every occurrence of a duplicate.
export function supportedProductFacts(candidate:ProductCandidate,sources:ProductSource[]){
  const ids=new Set<string>(),duplicates=new Set<string>();
  for(const fact of candidate.facts){
    if(ids.has(fact.id))duplicates.add(fact.id);
    ids.add(fact.id);
  }
  const omitted=new Set<string>(),policy=productIntakePolicy();
  const facts=candidate.facts.filter(fact=>{
    if(!duplicates.has(fact.id)&&!validateProductEvidence({facts:[fact],warnings:[]},sources,policy).length)return true;
    omitted.add(fact.field);
    return false;
  });
  if(omitted.size){
    candidate.facts=facts;
    candidate.warnings.push('Review required. Omitted fields with unverified evidence or duplicate IDs — '+[...omitted].join(', ')+'. Check the original documents before saving.');
  }
  return omitted.size>0;
}
export async function extractProductCandidate(ctx: AppContext, actor: string, input: { url: string; title: string }, sources: ProductSource[], ai: { client: InferenceClient; inference: InferenceConfig }, previousReview?: { mappings: ProductReview['mappings']; facts: ProductFact[] }):Promise<{extractionId:string;candidate:ProductCandidate;sources:ProductSource[];policy:ProductIntakePolicy;ontologyLinks:ProductReview['ontologyLinks'];suggestedMappings:ProductReview['mappings'];requiresReview?:boolean}> {
  if(ctx.store.transactionRequest&&!ctx.store.activeTransaction?.()&&!ctx.store.preparingRecords?.())return prepareRecordDecision(ctx.store,{input:{actor,input,sources,previousReview},message:'extractProductCandidate',actorId:actor},()=>extractProductCandidate(ctx,actor,input,sources,ai,previousReview));

  const prompt = loadExtractionPrompt('vendor-product'), policy = productIntakePolicy();
  const thinking = resolveThinkingLevel(ai.inference.thinkingLevels, undefined, ai.inference.defaultThinkingLevel);
  if (!thinking.ok) throw new Error(thinking.error);
  // Reserve selected headers before applying the document text budget.
  let remaining = policy.source.maxTextCharacters - sources.filter(source => source.retrievalMethod === 'search-result').reduce((total, source) => total + source.pages.reduce((size, page) => size + page.text.length, 0), 0);
  const supplied = sources.map(source => ({ ...source, pages: source.pages.map(page => {
    if (source.retrievalMethod === 'search-result') return page;
    const text = page.text.slice(0, Math.max(0, remaining)); remaining -= text.length;
    return { ...page, text };
  }) }));
  const request = {
    // Match protocol extraction on compatible servers unless the lab explicitly
    // configured a thinking profile for this model.
    ...(ai.inference.provider==='openai-compatible'&&!thinking.resolved.level&&ai.inference.enableThinking===undefined?{enableThinking:false}:{}),
    ...thinking.resolved.params, model: ai.inference.model,
    response_format: { type: 'json_object' as const },
    ...(ai.inference.maxTokens !== undefined ? { max_tokens: ai.inference.maxTokens } : {}),
    messages: [
      { role: 'system' as const, content: `${prompt.body}\n\nSchema:\n${JSON.stringify(schemaContext(ctx.schemaRegistry, prompt.metadata.schema_refs ?? []))}` },
      { role: 'user' as const, content: JSON.stringify({ productPage: input.url, sources: supplied }) },
    ] as Array<import('../ai/types.js').ChatMessage>,
  };
  let failure = 'No extraction returned';
  for (let attempt = 0; attempt < (prompt.metadata.max_attempts ?? 1); attempt++) {
    const response = await completionText(ai.client, request, ai.inference, `Product extraction · attempt ${attempt+1}`);
    if (response.finishReason === 'length') throw new Error('Product extraction was truncated. Increase the configured AI output budget and retry.');
    try {
      const json = extractJsonObject(response.content);
      if (!json) throw new Error('Product extraction did not return complete JSON');
      const candidate = JSON.parse(json) as ProductCandidate;
      const valid = ctx.validator.validate(candidate, INTAKE_SCHEMA);
      if (!valid.valid) throw new Error(`Product candidate schema: ${JSON.stringify(valid.errors)}`);
      const omitted = supportedProductFacts(candidate,supplied);
      const errors = validateProductEvidence(candidate, supplied);
      if (errors.length) throw new Error(errors.join('; '));
      if (remaining <= 0) candidate.warnings.push('The extraction input reached its text limit. Review source coverage against the stored originals.');
      const recordId = `XDR-${randomUUID()}`;
      const matchingProducts = (await ctx.store.list({kind:'vendor-product'})).filter(record => (record.payload as Record<string,unknown>).product_url === input.url);
      const savedProduct = matchingProducts.length === 1 ? matchingProducts[0] : undefined;
      if (savedProduct && ctx.authorizationService && !await ctx.authorizationService.canAccess(actor, 'read', savedProduct)) throw new Error('The saved product is unavailable');
      const extractedMappings = suggestedProductMappings(candidate, policy);
      const selectedCatalogs = extractedMappings.filter(row => row.field === 'catalog_number' && row.value !== '').map(row => row.value);
      const savedCatalog = object(savedProduct?.payload).catalog_number;
      const sameCatalog = !selectedCatalogs.length || selectedCatalogs.every(catalog => catalog === savedCatalog);
      const identity = { ...vendorProductUrlIdentity(input.url), ...Object.fromEntries(['vendor','catalog_number','package_size'].flatMap(field => {
        if (field === 'package_size' && !sameCatalog) return [];
        const value = object(savedProduct?.payload)[field];
        return typeof value === 'string' && value.trim() ? [[field, value]] : [];
      })) };
      const defaults = Object.entries(identity).filter(([field]) => !extractedMappings.some(row => row.field === field && row.value !== ''))
        .map(([field, value]) => ({ factId: `manual:${field}`, field, value }));
      const savedOptions = object(object(savedProduct?.payload).provenance).packageSizeOptions;
      const availableOptions = sameCatalog && Array.isArray(savedOptions) ? savedOptions.filter((value): value is string => typeof value === 'string' && value.trim() !== '') : [];
      const withOptions = retainProductMappings([...extractedMappings, ...defaults], availableOptions.map((value, index) => ({factId:`saved-package-${index}`,field:'package_size',value})));
      const suggestedMappings = retainProductMappings(withOptions, previousReview?.mappings ?? [], previousReview?.facts);
      const hasSearchEvidence = candidate.facts.some(fact => sources.find(source => source.id === fact.evidence.sourceId)?.retrievalMethod === 'search-result');
      const packageSizes = new Set(suggestedMappings.filter(row => row.field === 'package_size' && row.value !== '').map(row => row.value));
      const requiresReview = omitted || hasSearchEvidence || packageSizes.size > 1 || defaults.length > 0 || JSON.stringify(suggestedMappings) !== JSON.stringify(extractedMappings);
      const declared=Object.fromEntries(policy.identity.fields.map(field=>{
        const values=[...new Set(suggestedMappings.filter(mapping=>mapping.field===field&&mapping.value!=='').map(mapping=>String(mapping.value)))];
        return [field,values.length===1?values[0]:undefined];
      }));
      const existingItems=Object.values(declared).every(value=>value!==undefined)?matchingProducts.filter(record=>JSON.stringify(productIdentity(object(record.payload),policy))===JSON.stringify(productIdentity(declared,policy))):[];
      if(existingItems.length>1)throw new Error('Several saved products use this catalogue identity. Resolve the duplicates before re-ingesting.');
      const existingProduct = existingItems[0];
      if (existingProduct && ctx.authorizationService && !await ctx.authorizationService.canAccess(actor, 'read', existingProduct)) throw new Error('The saved product is unavailable');
      const savedLinks = object(existingProduct?.payload).ontology_links;
      const ontologyLinks = (Array.isArray(savedLinks) ? savedLinks : []) as ProductReview['ontologyLinks'];
      const draft: StoredProductExtraction = { actor, productUrl: input.url, title: input.title, ...(requiresReview ? { requiresReview } : {}),
        ...(existingProduct ? {existingProductId:existingProduct.recordId,existingProductHash:contentHash(existingProduct.payload)} : {}),
        ...(existingProduct?{ontologyLinks}:{}),
        sources: sources.map(source => ({ id: source.id, sha256: source.sha256, documentKind: source.documentKind })), candidate, suggestedMappings };
      const envelope = { recordId, schemaId: BASE + 'workflow/extraction-draft.schema.yaml', payload: {
        kind: 'extraction-draft', recordId, source_artifact: { kind: 'file', id: sources[0]!.id }, status: 'pending_review',
        candidates: [{ target_kind: 'vendor-product', confidence: 1, draft }],
      } };
      const saved = await ctx.store.create({ envelope });
      if (!saved.success) throw new Error(saved.error ?? 'Could not save product extraction review');
      if (ctx.authorizationService) await ctx.authorizationService.ensureOwnerPolicy(envelope, actor);
      return { extractionId: recordId, candidate, sources, policy, ontologyLinks, suggestedMappings, ...(requiresReview ? { requiresReview } : {}) };
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      response.diagnostic?.(failure);
      request.messages.push({ role: 'assistant', content: response.content }, { role: 'user', content: `Correct the complete extraction using only the supplied source pages. Exact evidence and missing facts matter.\n${failure}` });
    }
  }
  throw new Error(`Product extraction could not be grounded: ${failure}`);
}
