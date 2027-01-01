import { PaperLinks } from './PaperSupplements.js';
import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parse } from 'yaml';
import { z } from 'zod';
import { extractMetaContent } from '../../ingestion/adapters/vendorCatalogPage.js';
import { extractDocumentPages } from '../../ingestion/documentIntake.js';
import { readPdfLayoutPages } from '../../ingestion/pdf/TableExtractionService.js';
import { readResponseBodyLimited, validatePdfBytes } from '../../vendor-documents/pdfAcquisition.js';

export const paperPolicy = z
  .object({
    maxSupplementFiles: z.number().int().positive(),
    maxSupplementBytes: z.number().int().positive(),
    openAlexWorks: z.string().url(),
    maxPdfBytes: z.number().int().positive(),
    claimExtraction: z
      .object({
        focusedInputChars: z.number().int().positive(),
        batchInputChars: z.number().int().positive(),
        maxBatches: z.number().int().positive(),
        maxOutputTokens: z.number().int().positive(),
        findingsPerBatch: z.number().int().positive(),
      })
      .strict(),
    maxMetadataBytes: z.number().int().positive(),
    downloadTimeoutMs: z.number().int().positive(),
    maxRedirects: z.number().int().nonnegative(),
    europePmcSearch: z.string().url(),
    crossrefWorks: z.string().url(),
  })
  .strict()
  .parse(
    parse(readFileSync(new URL('../../../../config/ingestion/paper-intake.yaml', import.meta.url), 'utf8')),
  );

export interface SourceChoice {
  method: 'url' | 'doi' | 'upload';
  value: string;
}
export class PaperInputError extends Error {
  readonly status = 400;
}
export function normalizeChoice(choice: SourceChoice): SourceChoice {
  let value = choice.value.trim();
  if (choice.method === 'doi') {
    value = value.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '').toLowerCase();
    if (!/^10\.\d{4,9}\/[^\s"<>]+$/i.test(value)) throw new PaperInputError('Enter a valid DOI.');
  } else if (choice.method === 'url') {
    value = externalUrl(value).href;
  } else if (!/^[a-f0-9]{64}$/.test(value)) throw new PaperInputError('Invalid upload fingerprint.');
  return { method: choice.method, value };
}

function externalUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PaperInputError('Enter a public PDF URL.');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port)
    throw new PaperInputError('Use a public HTTP or HTTPS paper URL.');
  url.hash = '';
  return url;
}

const reserved = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  reserved.addSubnet(ip, bits, 'ipv4');
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
for (const [ip, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  reserved.addSubnet(ip, bits, 'ipv6');

interface Resource {
  bytes: Buffer;
  url: string;
  contentType: string;
}
export type PaperFetch = (url: string, maxBytes: number, accept: string) => Promise<Resource>;
/** Pin a public DNS answer on every hop, including redirects from metadata-provided URLs. */
export const fetchPaperResource: PaperFetch = async (raw, limit, accept) => {
  let url = externalUrl(raw);
  const signal = AbortSignal.timeout(paperPolicy.downloadTimeoutMs);
  for (let hop = 0; hop <= paperPolicy.maxRedirects; hop++) {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(host)
      ? [{ address: host, family: isIP(host) }]
      : await lookup(host, { all: true });
    const address =
      addresses.find((ip) => ip.family === 4 && !reserved.check(ip.address, 'ipv4')) ??
      addresses.find(
        (ip) => ip.family === 6 && global6.check(ip.address, 'ipv6') && !reserved.check(ip.address, 'ipv6'),
      );
    if (!address) throw new Error('A public paper host is required.');
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      const request = send(
        url,
        {
          signal,
          agent: false,
          family: address.family,
          lookup: (_name, _options, callback) => callback(null, address.address, address.family),
          headers: {
            Accept: accept,
            'Accept-Encoding': 'identity',
            'User-Agent': 'ComputableLab-PaperIntake/1.0',
          },
        },
        resolve,
      );
      request.on('error', reject);
      request.end();
    });
    const code = response.statusCode ?? 0;
    if ([301, 302, 303, 307, 308].includes(code) && response.headers.location) {
      response.destroy();
      url = externalUrl(new URL(response.headers.location, url).href);
      continue;
    }
    if (code < 200 || code >= 300) {
      response.destroy();
      throw new Error('The paper host returned HTTP ' + code + '.');
    }
    const body = new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>);
    return {
      bytes: await readResponseBodyLimited(body, limit),
      url: url.href,
      contentType: response.headers['content-type'] ?? '',
    };
  }
  throw new Error('The paper host redirected too many times.');
};

// Publisher URLs may contain an article identifier rather than a DOI.
// Only send the identifier to Crossref and accept exactly one matching work.
export async function publisherDoi(raw: string, fetcher: PaperFetch = fetchPaperResource) {
  try {
    const url = externalUrl(raw);
    const path = decodeURIComponent(url.pathname);
    const doi = path.match(/\/doi\/(?:abs\/|full\/)?(10\.\d{4,9}\/.+)$/i)?.[1];
    if (doi) return normalizeChoice({ method: 'doi', value: doi }).value;
    if (!/^(?:www\.)?sciencedirect\.com$/i.test(url.hostname)) return;
    const pii = path.match(/^\/science\/article\/(?:abs\/)?pii\/([A-Z0-9]{12,32})\/?$/i)?.[1]?.toUpperCase();
    if (!pii) return;
    const lookup = new URL(paperPolicy.crossrefWorks.replace(/\/$/, ''));
    lookup.search = new URLSearchParams({ filter: 'alternative-id:' + pii, rows: '2' }).toString();
    const result = await fetcher(lookup.href, paperPolicy.maxMetadataBytes, 'application/json');
    const data = JSON.parse(result.bytes.toString()).message;
    const work = data.items[0];
    if (data['total-results'] === 1 && data.items.length === 1 && work['alternative-id']?.includes(pii))
      return normalizeChoice({ method: 'doi', value: work.DOI }).value;
  } catch {
    /* Keep the original URL when identity cannot be established. */
  }
  return undefined;
}

export function landingDoi(bytes: Buffer) {
  const value = extractMetaContent(
    bytes.subarray(0, paperPolicy.maxMetadataBytes).toString(),
    'citation_doi',
  );
  if (!value) return;
  try {
    return normalizeChoice({ method: 'doi', value }).value;
  } catch {
    return undefined;
  }
}

function abstractText(value: unknown) {
  return typeof value === 'string'
    ? value
        .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')
        .trim()
    : '';
}

export type PaperCitation = {
  source: 'europepmc' | 'crossref';
  retrievedAt: string;
  title: string;
  doi?: string;
  authors: string;
  journal: string;
  year: string;
  pmid: string;
  pmcid: string;
  url: string;
  abstract: string;
  bibliography?: { source: 'crossref'; retrievedAt: string; references: { text: string; doi?: string }[] };
};

function bibliography(items: unknown, retrievedAt: string): PaperCitation['bibliography'] {
  if (!Array.isArray(items)) return;
  const references = items.flatMap((r) => {
    if (!r || typeof r !== 'object') return [];
    const doi =
      typeof r.DOI === 'string' && /^10\.\d{4,9}\/[^\s"<>]+$/i.test(r.DOI) ? r.DOI.toLowerCase() : undefined;
    const text =
      abstractText(r.unstructured) ||
      [r.author, r.year, r['article-title'], r['volume-title'], r['journal-title'], r.volume, r['first-page']]
        .filter((v) => typeof v === 'string' || typeof v === 'number')
        .join(' · ') ||
      doi;
    return text ? [{ text, ...(doi ? { doi } : {}) }] : [];
  });
  return references.length ? { source: 'crossref', retrievedAt, references } : undefined;
}

export async function acquireRemote(
  choice: SourceChoice,
  fetcher: PaperFetch,
  discovery = new PaperLinks(paperPolicy.maxSupplementFiles),
  original?: { url: string; bytes?: Buffer },
): Promise<{
  title: string | undefined;
  pdf: Resource | undefined;
  citation?: PaperCitation | undefined;
}> {
  let citation: PaperCitation | undefined;
  function inspect(resource: Resource, doi?: string) {
    const html = resource.bytes.subarray(0, paperPolicy.maxMetadataBytes).toString();
    const declared = extractMetaContent(html, 'citation_doi');
    if (doi && declared && declared.toLowerCase() !== doi) return;
    discovery.scan(html, resource.url);
    const link = extractMetaContent(html, 'citation_pdf_url');
    if (link) discovery.pdfs.add(new URL(link, resource.url).href);
    title ??= extractMetaContent(html, 'citation_title');
  }
  const tried = new Set<string>();
  let title: string | undefined;
  async function firstPdf(candidates: string[]) {
    for (const url of candidates) {
      if (tried.has(url)) continue;
      tried.add(url);
      try {
        const result = await fetcher(url, paperPolicy.maxPdfBytes, 'application/pdf');
        validatePdfBytes(result.bytes, result.contentType);
        return result;
      } catch {
        // A failed link does not establish that full text is restricted.
      }
    }
    return undefined;
  }
  if (choice.method === 'url') {
    let doi: string | undefined;
    try {
      const result = await fetcher(choice.value, paperPolicy.maxPdfBytes, 'application/pdf, text/html');
      if (/html/i.test(result.contentType)) {
        doi = landingDoi(result.bytes);
        inspect(result, doi);
      } else {
        validatePdfBytes(result.bytes, result.contentType);
        return { title, pdf: result };
      }
    } catch {
      /* Try the identifier next. */
    }
    doi ??= await publisherDoi(choice.value, fetcher);
    if (!doi) return { title, pdf: await firstPdf([...discovery.pdfs].slice(0, 3)) };
    if (doi) return acquireDoi(doi);
  }
  if (choice.method === 'doi') return acquireDoi(choice.value);
  return { title, pdf: undefined };

  async function acquireDoi(doi: string) {
    const search = new URL(paperPolicy.europePmcSearch);
    search.search = new URLSearchParams({
      query: 'DOI:"' + doi + '"',
      format: 'json',
      resultType: 'core',
    }).toString();
    const crossref = paperPolicy.crossrefWorks + encodeURIComponent(doi);
    const read = async (url: string) => {
      try {
        const response = await fetcher(url, paperPolicy.maxMetadataBytes, 'application/json');
        return JSON.parse(response.bytes.toString());
      } catch {
        return undefined;
      }
    };
    const [index, registry] = await Promise.all([read(search.href), read(crossref)]);
    const results = index?.resultList?.result;
    const hit = Array.isArray(results)
      ? results.find((r) => typeof r?.doi === 'string' && r.doi.toLowerCase() === doi)
      : undefined;
    const work =
      typeof registry?.message?.DOI === 'string' && registry.message.DOI.toLowerCase() === doi
        ? registry.message
        : undefined;
    const retrievedAt = new Date().toISOString();
    const abstract = abstractText(hit?.abstractText);
    const otherAbstract = abstractText(work?.abstract);
    const usePmc = !!hit && (!!abstract || !otherAbstract);
    const refs = bibliography(work?.reference, retrievedAt);
    title = abstractText(hit?.title) || abstractText(work?.title?.[0]) || undefined;
    if (title)
      citation = {
        source: usePmc ? 'europepmc' : 'crossref',
        retrievedAt,
        title,
        doi,
        abstract: abstract || otherAbstract,
        authors:
          abstractText(hit?.authorString) ||
          (Array.isArray(work?.author)
            ? work.author
                .map((a: { given?: string; family?: string }) =>
                  [a?.given, a?.family].filter(Boolean).join(' '),
                )
                .join(', ')
            : ''),
        journal:
          abstractText(hit?.journalTitle) ||
          abstractText(hit?.journalInfo?.journal?.title) ||
          abstractText(work?.['container-title']?.[0]),
        year: String(hit?.pubYear ?? work?.published?.['date-parts']?.[0]?.[0] ?? ''),
        pmid: String(hit?.pmid ?? ''),
        pmcid: String(hit?.pmcid ?? ''),
        url: usePmc ? (hit.pmid ? 'https://europepmc.org/article/MED/' + hit.pmid : search.href) : crossref,
        ...(refs ? { bibliography: refs } : {}),
      };
    const candidates: string[] = [];
    if (/^PMC\d+$/.test(hit?.pmcid) && hit?.isOpenAccess === 'Y')
      candidates.push('https://europepmc.org/articles/' + hit.pmcid + '?pdf=render');
    const links = hit?.fullTextUrlList?.fullTextUrl;
    if (Array.isArray(links))
      for (const link of links)
        if (String(link?.documentStyle).toLowerCase() === 'pdf' && typeof link?.url === 'string')
          candidates.push(link.url);
    const publisher: string[] = [];
    if (Array.isArray(work?.link))
      for (const link of work.link)
        if (
          typeof link?.URL === 'string' &&
          (link['content-type'] === 'application/pdf' || /\.pdf(?:[?#]|$)/i.test(link.URL))
        )
          publisher.push(link.URL);
    const related = work?.relation?.['is-supplemented-by'];
    if (Array.isArray(related))
      for (const entry of related) {
        if (typeof entry?.id !== 'string') continue;
        if (entry['id-type'] === 'uri' && /^https?:\/\//i.test(entry.id))
          discovery.add(entry.id, crossref, true);
        if (entry['id-type'] === 'doi' && /^10\.\d+\//.test(entry.id))
          discovery.add('https://doi.org/' + entry.id, crossref, true);
      }
    const doiUrl = 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/');
    const pages = new Set([doiUrl]);
    if (original) pages.add(original.url);
    if (typeof work?.resource?.primary?.URL === 'string') pages.add(work.resource.primary.URL);
    if (/^PMC\d+$/.test(hit?.pmcid)) pages.add('https://pmc.ncbi.nlm.nih.gov/articles/' + hit.pmcid + '/');
    const [indexed, ...direct] = await Promise.all([
      firstPdf([...candidates.slice(0, 4), ...publisher.slice(0, 3)]),
      ...[...pages].map(async (url) => {
        try {
          const page =
            original?.url === url && original.bytes
              ? { url, bytes: original.bytes, contentType: 'text/html' }
              : await fetcher(url, paperPolicy.maxPdfBytes, 'text/html, application/pdf;q=0.9');
          if (/html/i.test(page.contentType)) inspect(page, doi);
          else {
            validatePdfBytes(page.bytes, page.contentType);
            return page;
          }
        } catch {
          /* A blocked page does not prevent other sources from working. */
        }
        return undefined;
      }),
    ]);
    let pdf = indexed ?? direct.find(Boolean) ?? (await firstPdf([...discovery.pdfs].slice(0, 4)));
    if (!pdf) {
      const oa = await read(paperPolicy.openAlexWorks + 'https://doi.org/' + encodeURIComponent(doi));
      if (oa?.doi?.toLowerCase?.() === 'https://doi.org/' + doi && Array.isArray(oa.locations)) {
        const urls = oa.locations.flatMap((l: { pdf_url?: string; is_oa?: boolean }) =>
          l?.is_oa && typeof l.pdf_url === 'string' ? [l.pdf_url] : [],
        );
        pdf = await firstPdf(urls.slice(0, 4));
      }
    }
    return { title, pdf, citation };
  }
}

export async function extractPaper(bytes: Buffer) {
  const dir = await mkdtemp(join(tmpdir(), 'cl-paper-'));
  try {
    const file = join(dir, 'source.pdf');
    await writeFile(file, bytes);
    let layout = false;
    let extractor = 'CL document intake v1';
    let result;
    try {
      const pages = await readPdfLayoutPages(file);
      if (!pages.length) throw new Error('No PDF pages');
      const { stderr } = await promisify(execFile)('pdftotext', ['-v']);
      extractor += ' / ' + stderr.split('\n')[0] + ' -layout';
      result = await extractDocumentPages(file, {
        readPageTexts: async () => ({
          pages: pages.map((p) => ({ page: p.pageNumber, text: p.text })),
          diagnostics: [],
        }),
      });
      layout = true;
    } catch {
      result = await extractDocumentPages(file);
    }
    if (!result.pages.length)
      throw new PaperInputError('The PDF has no readable pages. Choose a complete PDF.');
    return {
      extractor,
      extractedText: result.pages.map((p) => ({ pageNumber: p.page, text: p.text })),
      pageMethods: result.pages.map((p) => ({
        page: p.page,
        method: layout && p.method === 'pdf_text' ? 'layout' : p.method,
      })),
      extractionDiagnostics: result.diagnostics.map(({ severity, code, message }) => ({
        severity,
        code,
        message,
      })),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
