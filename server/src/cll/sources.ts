import type { AppConfig } from '../config/types.js';
import { searchKeys } from '../integrations/searchKeys.js';
import { exaSearch, resolveExaConfig } from '../integrations/exa.js';
import { searchEuropePmc } from '../knowledge/paper/EuropePmc.js';
import type { ChatRead } from './chatRead.js';

type Hit = {
  title: string;
  doi?: string;
  pmid?: string;
  url?: string;
  local?: { id: string; version: string };
  providers: string[];
};
type Provider = { name: string; search?: () => Promise<Hit[]> };
type Json = Record<string, unknown>;
const object = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown) => (Array.isArray(v) ? v.map(object) : []);

class RateLimited extends Error {}

async function get(endpoint: string, params: Record<string, string>, headers: Record<string, string> = {}) {
  const response = await fetch(endpoint + '?' + new URLSearchParams(params), {
    signal: AbortSignal.timeout(10000),
    headers,
    redirect: 'error',
  });
  if (response.status === 429) throw new RateLimited();
  if (!response.ok) throw Error();
  return object(await response.json());
}

function hit(title: unknown, link?: unknown, identifier?: unknown, pubmed?: unknown): Hit {
  const h: Hit = { title: text(title).slice(0, 600), providers: [] };
  let id = text(identifier);
  try {
    const url = new URL(text(link));
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password && url.href.length <= 2048) {
      url.hash = '';
      h.url = url.href;
      if (!id && /^(dx\.)?doi\.org$/i.test(url.hostname)) id = decodeURIComponent(url.pathname.slice(1));
      if (url.hostname === 'pubmed.ncbi.nlm.nih.gov') pubmed = url.pathname.split('/')[1];
    }
  } catch {
    /* A paper can be identified without a link. */
  }
  id = id.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '');
  if (/^10\.\d{4,9}\/\S+$/i.test(id) && id.length <= 2048) h.doi = id.toLowerCase();
  const pmid = text(pubmed)
    .replace(/^(?:https?:\/\/pubmed.ncbi.nlm.nih.gov\/|pmid:\s*)/i, '')
    .replace(/\/$/, '');
  if (/^\d{1,12}$/.test(pmid)) h.pmid = pmid;
  return h;
}

// Interleave providers before truncating. Merge identifiers even from later pages of the combined list.
export function combine(groups: Hit[][]) {
  const rows: Hit[] = [];
  const normalize = (title: string) =>
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  for (let i = 0; i < Math.max(0, ...groups.map((g) => g.length)); i++)
    for (const group of groups) {
      const h = group[i];
      if (!h?.title || !(h.doi || h.pmid || h.url || h.local)) continue;
      const title = normalize(h.title);
      const matches = rows.filter(
        (r) => (h.doi && h.doi === r.doi) || (h.pmid && h.pmid === r.pmid) || (h.url && h.url === r.url),
      );
      if (!matches.length && title.length >= 24) {
        const possible = rows.filter(
          (r) =>
            normalize(r.title) === title &&
            !(h.doi && r.doi && h.doi !== r.doi) &&
            !(h.pmid && r.pmid && h.pmid !== r.pmid) &&
            !(h.local && r.local),
        );
        if (possible.length === 1) matches.push(possible[0]!);
      }
      const first = matches[0];
      if (!first) {
        rows.push(h);
        continue;
      }
      for (const other of [...matches.slice(1), h]) {
        Object.assign(first, {
          ...other,
          ...first,
          providers: [...new Set([...first.providers, ...other.providers])],
        });
        if (other !== h) rows.splice(rows.indexOf(other), 1);
      }
    }
  return rows;
}

export async function searchSources(
  q: string,
  via: string,
  limit: number,
  config: AppConfig | undefined,
  local: () => Promise<ChatRead>,
): Promise<ChatRead> {
  const { serpapi: scholar, openalex: alex, semanticScholar: semantic } = searchKeys(config?.integrations);
  const exa = resolveExaConfig(config);
  const n = String(Math.min(limit, via === 'all' ? 8 : 25));
  const providers: Record<string, Provider> = {
    library: {
      name: 'Library',
      search: async () =>
        (await local()).rows.map((row) => {
          const r = object(row);
          return {
            ...hit(r.title, r.identifier, r.identifier, r.identifier),
            local: { id: text(r.id), version: text(r.version) },
          };
        }),
    },
    scholar: {
      name: 'Google Scholar',
      ...(scholar && {
        search: async () => {
          const data = await get('https://serpapi.com/search.json', {
            engine: 'google_scholar',
            q,
            num: String(Math.min(20, +n)),
            api_key: scholar,
          });
          if (data.error && !Array.isArray(data.organic_results)) throw Error();
          return list(data.organic_results).map((r) => hit(r.title, r.link));
        },
      }),
    },
    europepmc: {
      name: 'Europe PMC',
      search: async () =>
        (await searchEuropePmc(q, +n, AbortSignal.timeout(10000))).results.map((r) =>
          hit(r.title, r.pmid || r.pmcid || r.doi ? r.url : '', r.doi, r.pmid),
        ),
    },
    openalex: {
      name: 'OpenAlex',
      search: async () => {
        const data = await get('https://api.openalex.org/works', {
          search: q,
          'per-page': n,
          ...(alex && { api_key: alex }),
        });
        return list(data.results).map((r) =>
          hit(r.title, object(r.primary_location).landing_page_url || r.id, r.doi, object(r.ids).pmid),
        );
      },
    },
    semantic: {
      name: 'Semantic Scholar',
      search: async () => {
        const data = await get(
          'https://api.semanticscholar.org/graph/v1/paper/search',
          { query: q, limit: n, fields: 'title,url,externalIds' },
          semantic ? { 'x-api-key': semantic } : {},
        );
        return list(data.data).map((r) =>
          hit(r.title, r.url, object(r.externalIds).DOI, object(r.externalIds).PubMed),
        );
      },
    },
    crossref: {
      name: 'Crossref',
      search: async () => {
        const data = await get('https://api.crossref.org/works', {
          'query.bibliographic': q,
          rows: n,
          select: 'title,DOI,URL',
        });
        return list(object(data.message).items).map((r) =>
          hit(Array.isArray(r.title) ? r.title[0] : '', r.URL, r.DOI),
        );
      },
    },
    exa: {
      name: 'Exa',
      ...(exa && {
        search: async () => {
          const data = await exaSearch(
            { ...exa, timeoutMs: Math.min(10000, exa.timeoutMs) },
            { query: q, numResults: +n, contentMode: 'highlights', maxCharacters: 500 },
          );
          return list(object(data).results).map((r) => hit(r.title || r.url, r.url));
        },
      }),
    },
  };
  if (via !== 'all' && !Object.hasOwn(providers, via))
    return { rows: [], error: 'Use VIA ' + Object.keys(providers).join(', ') + ' or all.' };
  const selected = Object.entries(providers).filter(([id]) => via === 'all' || via === id);
  const reports = await Promise.all(
    selected.map(async ([, p]) => {
      if (!p.search) return { name: p.name, state: 'unconfigured', hits: [] };
      try {
        const hits = await p.search();
        for (const row of hits) row.providers = [p.name];
        return { name: p.name, state: 'ok', hits };
      } catch (error) {
        return { name: p.name, state: error instanceof RateLimited ? 'rate_limited' : 'unavailable', hits: [] };
      }
    }),
  );
  const rows = combine(reports.map((r) => r.hits));
  return {
    rows: rows.slice(0, limit),
    partial: rows.length > limit || reports.some((r) => r.state === 'unavailable' || r.state === 'rate_limited'),
    hint: {
      providers: reports.map(({ name, state }) => ({ name, state })),
      ...(via === 'all' || via === 'scholar'
        ? { scholarUrl: 'https://scholar.google.com/scholar?' + new URLSearchParams({ q }) }
        : {}),
    },
  };
}
