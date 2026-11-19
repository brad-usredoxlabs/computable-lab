import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

export interface ProductIntakePolicy {
  source: { maxBytes: number; timeoutMs: number; maxDocuments: number; maxTextCharacters: number; uploadMediaTypes: Record<string, string>; pdfLinkPattern: string; preferredDocumentPattern: string; userAgent: string; documentRoles: Array<{kind: string; pattern: string}> };
  materialDefaults: { domain: string; status: string };
  fields: Record<string, { label: string; target: 'material' | 'product'; path: string; type: 'string' | 'number'; required?: boolean; unit?: string; domain?: string; sourceUnitScales?: Record<string, number> }>;
  ontologyRoles: Array<{ id: string; label: string; ontologies: string[]; prefixes: string[]; productOnly?: boolean }>;
}
export function productIntakePolicy(): ProductIntakePolicy {
  return parse(readFileSync(new URL('../../../config/ingestion/vendor-product.yaml', import.meta.url), 'utf8')) as ProductIntakePolicy;
}
