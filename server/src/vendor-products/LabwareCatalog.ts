import { exaSearch, resolveExaConfig } from '../integrations/exa.js';
import type { AppConfig } from '../config/types.js';
import type { VendorSearchResultItem } from '../api/handlers/VendorSearchHandlers.js';

const domains = {
  corning: ['ecatalog.corning.com'],
  fisher: ['fishersci.com'],
  thomas: ['thomassci.com', 'thomasscientific.com'],
  vwr: ['vwr.com', 'avantorsciences.com'],
};
type Supplier = keyof typeof domains;
export function indexedSupplier(id: string): id is Supplier {
  return Object.hasOwn(domains, id);
}

interface Listing {
  url?: string;
  title?: string;
  text?: string;
}

// Search documents are discovery leads. Only the supplier's product path,
// catalog parameter or explicitly labelled SKU identifies a selectable row.
export function catalogListings(vendor: Supplier, query: string, hits: Listing[], limit: number) {
  const rows = new Map<string, VendorSearchResultItem>();
  const requested = /\b(\d+)\s*[- ]?\s*wells?\b/i.exec(query)?.[1];
  for (const hit of hits) {
    if (!hit?.url || !hit.title) continue;
    let url: URL;
    try {
      url = new URL(hit.url);
    } catch {
      continue;
    }
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !domains[vendor].some((host) => url.hostname === host || url.hostname.endsWith('.' + host))
    )
      continue;
    const title = hit.title
      .replace(/<[^>]*>/g, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();
    const path = url.pathname;
    const add = (sku?: string, name = title, productUrl = url.origin + path) => {
      if (
        !sku ||
        !name ||
        !/^([A-Za-z0-9][A-Za-z0-9._-]{1,49})$/.test(sku) ||
        !/[0-9]/.test(sku) ||
        rows.size >= limit
      )
        return;
      const key = sku.toUpperCase();
      if (rows.has(key)) return;
      const count = /\b(\d+)\s*[- ]?\s*wells?\b/i.exec(name)?.[1];
      if (requested && count !== requested) return;
      if (
        /\btreated\b/i.test(query) &&
        !/\bnon[- ]?treated\b/i.test(query) &&
        /\b(?:un|non)[- ]?treated\b/i.test(name)
      )
        return;
      rows.set(key, { vendor, name, catalogNumber: sku, productUrl });
    };
    if (vendor === 'corning') {
      const sku = /\/p\/([\w.-]+)\/?$/i.exec(path)?.[1];
      if (sku) add(sku, title.startsWith(sku + ' | ') ? title.split(' | ')[1] : title);
    } else if (vendor === 'fisher') {
      add(/^\/shop\/products\/[^/]+\/([\w.-]+)\/?$/i.exec(path)?.[1], title.split(' | ')[0]);
    } else if (vendor === 'vwr') {
      // The path ID on a VWR family page is not an order number.
      if (path !== '/store/catalog/product.jsp') continue;
      const sku = url.searchParams.get('catalog_number');
      if (sku)
        add(sku, title.split(' | ')[0], url.origin + path + '?catalog_number=' + encodeURIComponent(sku));
    } else if (/^\/p\/[^/]+\/?$/i.test(path)) {
      const variants = (hit.text ?? '').split(/\bThomas No\.\s*:\s*/i).slice(1);
      for (const variant of variants) {
        const sku = /^([\w.-]+)\b/.exec(variant)?.[1];
        const description = /\bDescription\s*:\s*([^|\n]+)/i.exec(variant)?.[1]?.trim();
        add(sku, description ? description + ' — ' + title : title);
      }
    }
  }
  return [...rows.values()];
}

// Scope the short-lived cache to one app configuration, and share concurrent
// lookups when the same search is restored during a journey.
export function createCatalogLookup() {
  let owner: AppConfig | undefined;
  const cache = new Map<string, { expires: number; result: Promise<VendorSearchResultItem[]> }>();
  return async (app: AppConfig | undefined, vendor: Supplier, q: string, limit: number) => {
    const config = resolveExaConfig(app);
    if (!config) throw new Error('Supplier catalog index unavailable');
    if (app !== owner) {
      cache.clear();
      owner = app;
    }
    const key = JSON.stringify([vendor, q.toLowerCase(), limit]);
    const prior = cache.get(key);
    if (prior && prior.expires > Date.now()) return prior.result;
    const result = exaSearch(config, {
      query: q + ' catalog number',
      includeDomains: domains[vendor],
      searchType: 'auto',
      numResults: Math.min(20, limit + 4),
      contentMode: 'text',
      maxCharacters: vendor === 'thomas' ? 6000 : 500,
    }).then((response) => {
      const hits = (response as { results?: Listing[] })?.results;
      if (!Array.isArray(hits)) throw new Error('Supplier catalog index unavailable');
      return catalogListings(vendor, q, hits, limit);
    });
    if (cache.size >= 128) cache.delete(cache.keys().next().value!);
    cache.set(key, { expires: Date.now() + 300_000, result });
    try {
      return await result;
    } catch (error) {
      if (cache.get(key)?.result === result) cache.delete(key);
      throw error;
    }
  };
}
