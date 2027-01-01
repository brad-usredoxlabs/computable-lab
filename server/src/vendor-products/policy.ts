import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { loadVendorDocumentRegistry, type DocumentRole } from './VendorDocumentRegistry.js';

export interface ProductIntakePolicy {
  identity: {fields: string[]};
  source: { maxBytes: number; timeoutMs: number; maxDocuments: number; maxTextCharacters: number; uploadMediaTypes: Record<string, string>; pdfLinkPattern: string; preferredDocumentPattern: string; userAgent: string; documentRoles: DocumentRole[];
    pasted: {title: string; fileName: string; documentKind: string};
    exaContents: {enabled: boolean; maxAgeHours: number; title: string; fileName: string};
  };
  journey: {selectionAuthorizesIntake: boolean};
  materialDefaults: { domain: string; status: string };
  review: {acceptedStatus: string; allowPartialMaterial?: boolean};
  fields: Record<string, { label: string; target: 'material' | 'product'; path: string; productPath?: string; type: 'string' | 'number'; required?: boolean; unit?: string; domain?: string; sourceUnitScales?: Record<string, number> }>;
  ontologyRoles: Array<{ id: string; label: string; ontologies: string[]; prefixes: string[]; relationship?: 'identity' | 'origin' | 'classification' | 'association'; classifiesMaterial?: boolean; classOrder?: number; productOnly?: boolean }>;
}
export function productIdentity(product: Record<string,unknown>,policy:ProductIntakePolicy=productIntakePolicy()) {
  return policy.identity.fields.map(field=>String(product[field]??'').normalize('NFKC').trim().toLowerCase());
}
export function productIntakePolicy(): ProductIntakePolicy {
  const config = parse(readFileSync(new URL('../../../config/ingestion/vendor-product.yaml', import.meta.url), 'utf8'));
  const registry = loadVendorDocumentRegistry();
  return {...config, source: {...config.source, documentRoles: registry.documentRoles}, journey: registry.journey} as ProductIntakePolicy;
}
