import type { AppContext } from '../server.js';
import { exaSearch, resolveExaConfig } from '../integrations/exa.js';
import { object } from '../revisions/RecordRevisionService.js';
import { productIntakePolicy } from './policy.js';
import { loadVendorDocumentRegistry, matchesHost, type DocumentCandidate, type VendorDocumentRegistry, type VendorRule } from './VendorDocumentRegistry.js';

const getPath = (root: unknown, path: string): unknown => path.split('.').reduce((value, key) => object(value)[key], root);
function template(value: string, variables: Record<string, string>, escape: (value: string) => string = value => value): string {
  return value.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/gu, (_, key: string) => {
    if (!(key in variables)) throw new Error(`Document discovery requires ${key}`);
    return escape(variables[key]!);
  });
}
function bodyTemplate(value: unknown, variables: Record<string, string>): unknown {
  if (typeof value === 'string') return template(value, variables, text => JSON.stringify(text).slice(1, -1));
  if (Array.isArray(value)) return value.map(item => bodyTemplate(item, variables));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, bodyTemplate(item, variables)]));
  return value;
}
function productIdentity(input: {url: string}, html: string, registry: VendorDocumentRegistry, vendor?: VendorRule) {
  const values: Record<string, string> = { country: registry.defaults.country, language: registry.defaults.language, vendor: vendor?.name ?? new URL(input.url).hostname };
  const groups = vendor ? new RegExp(vendor.identityPattern, 'iu').exec(input.url)?.groups : undefined;
  if (groups) Object.assign(values, groups);
  for (const tag of html.matchAll(/<meta\b[^>]*>/giu)) {
    const attributes = Object.fromEntries([...tag[0].matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/gu)].map(match => [match[1]!.toLowerCase(), match[2]!]));
    if (!values.productId && registry.defaults.identityMetaNames.includes(attributes.name ?? '') && attributes.content) values.productId = attributes.content;
  }
  function readProduct(value: unknown): void {
    if (Array.isArray(value)) { value.forEach(readProduct); return; }
    const row = object(value), types = Array.isArray(row['@type']) ? row['@type'] : [row['@type']];
    if (types.includes('Product') && !values.productId) {
      for (const key of registry.defaults.identityJsonLdFields) if (typeof row[key] === 'string' || typeof row[key] === 'number') { values.productId = String(row[key]); break; }
    }
    if (row['@graph']) readProduct(row['@graph']);
  }
  for (const script of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/giu)) {
    try { readProduct(JSON.parse(script[1]!)); } catch { /* Other page data remains usable. */ }
  }
  for (const [key, transform] of Object.entries(vendor?.transforms ?? {})) if (values[key]) values[key] = transform === 'lowercase' ? values[key]!.toLowerCase() : values[key]!.toUpperCase();
  return values;
}
function matchesIdentity(text: string, id: string) {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'iu').test(text);
}
export async function discoverVendorDocuments(ctx: AppContext, input: {url: string; title: string}, html: string, existing: DocumentCandidate[], options: {searchOnly?: boolean; skipSearch?: boolean} = {}) {
  const registry = loadVendorDocumentRegistry(ctx.validator), config = productIntakePolicy().source;
  const vendor = registry.vendors.find(rule => matchesHost(input.url, rule.productHosts));
  const variables = productIdentity(input, html, registry, vendor), warnings: string[] = [];
  const roles = registry.documentRoles.filter(role => role.target === 'vendor-product');
  const hosts = vendor?.documentHosts ?? [new URL(input.url).hostname.replace(/^www\./u, '')];
  const documents: DocumentCandidate[] = [];
  function add(document: DocumentCandidate) {
    if (roles.some(role => role.kind === document.documentKind) && matchesHost(document.url, hosts)) documents.push(document);
  }
  if (!options.searchOnly && variables.productId && vendor?.api) {
    try {
      const api = vendor.api;
      const response = await fetch(api.url, {method: api.method, headers: api.headers, ...(api.method === 'POST' ? {body: JSON.stringify(bodyTemplate(api.body, variables))} : {}), signal: AbortSignal.timeout(config.timeoutMs)});
      if (!response.ok) throw new Error(`document API returned HTTP ${response.status}`);
      const json: unknown = await response.json();
      if (Array.isArray(object(json).errors) && (object(json).errors as unknown[]).length) throw new Error('document API reported an error');
      for (const mapping of api.documents) {
        const role = roles.find(role => role.kind === mapping.kind);
        if (!role) continue;
        const rows = getPath(json, mapping.path);
        for (const row of (Array.isArray(rows) ? rows : [rows]).map(object)) {
          if (mapping.languageField && String(row[mapping.languageField] ?? '').toLowerCase() !== variables.language?.toLowerCase()) continue;
          if (mapping.countryField && String(row[mapping.countryField] ?? '').toLowerCase() !== variables.country?.toLowerCase()) continue;
          if (typeof row[mapping.urlField] !== 'string') continue;
          const url = new URL(String(row[mapping.urlField]), mapping.baseUrl ?? api.url).href;
          add({url, title: String(row[mapping.titleField] ?? mapping.kind), documentKind: mapping.kind, formats: role.formats});
        }
      }
    } catch (error) { warnings.push(`${vendor.name}: ${error instanceof Error ? error.message : 'Document discovery failed'}`); }
  }
  for (const link of options.searchOnly ? [] : vendor?.links ?? []) {
    try { add({url: template(link.url, variables, encodeURIComponent), title: roles.find(role => role.kind === link.kind)?.label ?? link.kind, documentKind: link.kind}); }
    catch { /* Missing identifiers do not cause guessed document requests. */ }
  }
  const search = resolveExaConfig(ctx.appConfig);
  const covered = new Set([...existing, ...documents].map(doc => doc.documentKind));
  const missing = roles.filter(role => !covered.has(role.kind));
  if (!options.skipSearch && search && variables.productId) {
    const results = await Promise.allSettled(missing.map(async role => {
      const query = template(registry.defaults.searchQuery, {...variables, terms: role.searchTerms});
      const response = object(await exaSearch(search, {query, numResults: registry.defaults.searchResults, includeDomains: hosts, contentMode: 'text', maxCharacters: registry.defaults.searchCharacters}));
      const found: DocumentCandidate[] = [];
      for (const raw of Array.isArray(response.results) ? response.results : []) {
        const row = object(raw);
        if (typeof row.url !== 'string' || !matchesHost(row.url, hosts)) continue;
        const text = `${row.url} ${row.title ?? ''} ${row.text ?? ''}`;
        if (!matchesIdentity(text, variables.productId!)) continue;
        const classified = registry.documentRoles.find(candidate => new RegExp(candidate.pattern, 'iu').test(`${row.url} ${row.title ?? ''}`));
        if (classified?.kind !== role.kind) continue;
        found.push({url: row.url, title: String(row.title ?? role.label), documentKind: role.kind, formats: role.formats});
      }
      return found;
    }));
    for (const result of results) if (result.status === 'fulfilled') result.value.forEach(add); else warnings.push('Web search could not discover one of the missing product documents.');
  } else if (!options.skipSearch && missing.length) warnings.push(search ? 'No reliable catalog identifier was available for additional document search.' : 'Web search is unavailable; linked and registered vendor documents were still checked.');
  return {documents: [...new Map(documents.map(doc => [doc.url, doc])).values()], warnings};
}
