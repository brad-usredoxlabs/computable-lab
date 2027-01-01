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
    maxPdfBytes: z.number().int().positive(),
    claimExtraction: z.object({
      focusedInputChars:z.number().int().positive(),
      batchInputChars:z.number().int().positive(),
      maxBatches:z.number().int().positive(),
      maxOutputTokens:z.number().int().positive(),
      findingsPerBatch:z.number().int().positive(),
    }).strict(),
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

export async function acquireRemote(choice: SourceChoice, fetcher: PaperFetch) {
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
        /* Continue to the next full-text location. */
      }
    }
    return undefined;
  }

  if (choice.method === 'url') return { title, pdf: await firstPdf([choice.value]) };
  if (choice.method === 'doi') {
    const search = new URL(paperPolicy.europePmcSearch);
    search.search = new URLSearchParams({
      query: 'DOI:"' + choice.value + '"',
      format: 'json',
      resultType: 'core',
    }).toString();
    try {
      const metadata = await fetcher(search.href, paperPolicy.maxMetadataBytes, 'application/json');
      const hit = JSON.parse(metadata.bytes.toString()).resultList?.result?.find(
        (r: { doi?: string }) => r.doi?.toLowerCase() === choice.value,
      );
      if (hit) {
        title = hit.title;
        const candidates: string[] = [];
        for (const link of hit.fullTextUrlList?.fullTextUrl ?? []) {
          if (link.documentStyle?.toLowerCase() === 'pdf' && typeof link.url === 'string')
            candidates.push(link.url);
        }
        if (/^PMC\d+$/.test(hit.pmcid) && hit.isOpenAccess === 'Y') {
          candidates.unshift('https://europepmc.org/articles/' + hit.pmcid + '?pdf=render');
        }
        const pdf = await firstPdf(candidates.slice(0, 4));
        if (pdf) return { title, pdf };
      }
    } catch {
      /* Continue to the publisher metadata. */
    }
    try {
      const metadata = await fetcher(
        paperPolicy.crossrefWorks + encodeURIComponent(choice.value),
        paperPolicy.maxMetadataBytes,
        'application/json',
      );
      const work = JSON.parse(metadata.bytes.toString()).message;
      if (work.DOI?.toLowerCase() === choice.value) {
        title ??= work.title?.[0];
        const candidates: string[] = [];
        for (const link of work.link ?? []) {
          if (link['content-type'] === 'application/pdf' && typeof link.URL === 'string')
            candidates.push(link.URL);
        }
        const pdf = await firstPdf(candidates.slice(0, 3));
        if (pdf) return { title, pdf };
      }
    } catch {
      /* Try DOI content negotiation. */
    }
    const doiPath = choice.value.split('/').map(encodeURIComponent).join('/');
    // Many publishers return an article landing page for a DOI, even with PDF negotiation.
    // Follow only its declared citation PDF, through the same bounded public-host downloader.
    const doiUrl = 'https://doi.org/' + doiPath;
    try {
      const landing = await fetcher(doiUrl, paperPolicy.maxPdfBytes, 'application/pdf, text/html;q=0.8');
      if (!landing.contentType.toLowerCase().includes('html')) {
        validatePdfBytes(landing.bytes, landing.contentType);
        return { title, pdf: landing };
      }
      const html = landing.bytes.subarray(0, paperPolicy.maxMetadataBytes).toString();
      const declaredDoi = extractMetaContent(html, 'citation_doi');
      const link = extractMetaContent(html, 'citation_pdf_url');
      if (link && (!declaredDoi || declaredDoi.toLowerCase() === choice.value)) {
        title ??= extractMetaContent(html, 'citation_title');
        const pdf = await firstPdf([new URL(link, landing.url).href]);
        if (pdf) return { title, pdf };
      }
    } catch {
      /* The source selection remains available for upload or retry. */
    }
  }
  return { title, pdf: undefined };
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
