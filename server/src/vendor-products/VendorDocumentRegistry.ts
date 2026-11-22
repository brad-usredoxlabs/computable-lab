import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import type { AppContext } from '../server.js';

export interface DocumentRole {
  kind: string; label: string; target: 'vendor-product' | 'material-instance';
  requires?: string[]; formats: string[]; searchTerms: string; pattern: string;
}
export interface VendorRule {
  id: string; name: string; productHosts: string[]; documentHosts: string[];
  identityPattern: string; transforms?: Record<string, 'lowercase' | 'uppercase'>;
  access: {mode: 'public'; challenge: 'report-and-fallback'; notes: string};
  references?: string[];
  links?: Array<{kind: string; url: string}>;
  lotDocuments?: {kind: string; requires: string[]; notes: string};
  api?: {
    url: string; method: 'GET' | 'POST'; headers: Record<string, string>; body: Record<string, unknown>;
    documents: Array<{kind: string; path: string; urlField: string; titleField: string; baseUrl?: string; languageField?: string; countryField?: string}>;
  };
}
export interface VendorDocumentRegistry {
  version: 1;
  defaults: {
    country: string; language: string; searchResults: number; searchCharacters: number;
    identityMetaNames: string[]; identityJsonLdFields: string[]; searchQuery: string; signedQueryPrefixes: string[];
  };
  journey: {selectionAuthorizesIntake: boolean};
  documentRoles: DocumentRole[]; vendors: VendorRule[];
}
export interface DocumentCandidate {
  url: string; title: string; documentKind: string; formats?: string[];
}
export function loadVendorDocumentRegistry(validator?: AppContext['validator']): VendorDocumentRegistry {
  const registry = parse(readFileSync(new URL('../../../config/ingestion/vendor-documents.yaml', import.meta.url), 'utf8'));
  if (validator) {
    const valid = validator.validate(registry, 'https://computable-lab.com/schema/computable-lab/vendor-document-registry.schema.yaml');
    if (!valid.valid) throw new Error(`Vendor document registry: ${JSON.stringify(valid.errors)}`);
  }
  return registry as VendorDocumentRegistry;
}
export function matchesHost(url: string, hosts: string[]): boolean {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) && hosts.some(host => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`));
  } catch { return false; }
}
/** Identity already declared by a vendor's product URL, independent of whether
 * the downloaded specifications repeat the page's navigation/catalog header. */
export function vendorProductUrlIdentity(url: string) {
  const vendor = loadVendorDocumentRegistry().vendors.find(rule => matchesHost(url, rule.productHosts));
  const id = vendor && new RegExp(vendor.identityPattern, 'iu').exec(new URL(url).pathname)?.groups?.productId;
  if (!vendor || !id) return {};
  const transform = vendor.transforms?.productId;
  return { vendor: vendor.name, catalog_number: transform === 'uppercase' ? id.toUpperCase() : transform === 'lowercase' ? id.toLowerCase() : id };
}
export function storedSourceUrl(url: string): string {
  const parsed = new URL(url), prefixes = loadVendorDocumentRegistry().defaults.signedQueryPrefixes;
  for (const key of [...parsed.searchParams.keys()]) if (prefixes.some(prefix => key.toLowerCase().startsWith(prefix.toLowerCase()))) parsed.searchParams.delete(key);
  return parsed.href;
}
