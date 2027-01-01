import { parse, type DefaultTreeAdapterMap } from 'parse5';
import type { PaperFetch } from './PaperAcquisition.js';
import { validatePdfBytes } from '../../vendor-documents/pdfAcquisition.js';

export type Supplement = {
  url: string;
  name: string;
  source: string;
  saved?: { method?: 'browser-print'; deviceId: string; sha256: string; size: number; retrievedAt: string };
};

const marker =
  /supplement|supporting[-_ ]?(?:information|material|data)|additional[-_ ]?file|(?:^|[\/._-])(?:supp|suppl|esm|mmc|moesm)\d*(?:[\/._-]|$)/i;
const file =
  /\.(pdf|docx?|xlsx?|pptx?|csv|tsv|txt|rtf|zip|gz|tar|rar|bz2|7z|ods|xml|json|fasta|fa|fastq|tiff?|png|jpe?g|gif|mp4|avi|mov|webm|r|sav|dta)$/i;
export function durableUrl(raw: string) {
  const url = new URL(raw);
  if ([...url.searchParams.keys()].some((key) => /^(x-amz-|x-goog-|signature$|token$|sig$)/i.test(key)))
    url.search = '';
  return url.href;
}
export class PaperLinks {
  readonly temporary = new Map<string, string>();
  readonly files = new Map<string, Supplement>();
  readonly pdfs = new Set<string>();
  constructor(private max: number) {}
  add(raw: string, source: string, explicit = false, label = '') {
    if (!raw || raw.startsWith('#') || raw.length > 4096) return;
    try {
      const url = new URL(raw, source);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return;
      url.hash = '';
      const path = decodeURIComponent(url.pathname);
      if (!explicit && !marker.test(path + ' ' + label)) return;
      if (!explicit && !file.test(path) && !/download|attachment|suppfile/i.test(path)) return;
      const key = durableUrl(url.href);
      if (this.files.size >= this.max || this.files.has(key)) return;
      if (key !== url.href) this.temporary.set(key, url.href);
      const name = (path.split('/').pop() || 'supplement').replace(/[^a-zA-Z0-9_. -]/g, '_').slice(-180);
      this.files.set(key, { url: key, name, source: durableUrl(source) });
    } catch {
      /* Ignore malformed links. */
    }
  }
  scan(html: string, source: string) {
    const nodes: DefaultTreeAdapterMap['node'][] = [parse(html)];
    while (nodes.length) {
      const node = nodes.pop()!;
      if ('childNodes' in node) for (const child of node.childNodes) nodes.push(child);
      if (!('tagName' in node) || !['a', 'meta', 'link'].includes(node.tagName)) continue;
      const a = Object.fromEntries(node.attrs.map((x) => [x.name, x.value]));
      if (node.tagName === 'meta') {
        if (/^citation_(supplement(?:al|ary)?(?:_material)?|supporting_information)_url$/i.test(a.name ?? ''))
          this.add(a.content ?? '', source, true);
        continue;
      }
      const href = a.href;
      if (!href) continue;
      const children: DefaultTreeAdapterMap['node'][] = [...node.childNodes];
      const text = [];
      while (children.length) {
        const child = children.pop()!;
        if ('value' in child) text.unshift(child.value);
        if ('childNodes' in child) for (const sub of child.childNodes) children.push(sub);
      }
      const label = [a.title, a['aria-label'], a.rel, ...text].join(' ').trim().replace(/\s+/g, ' ');
      if (
        !marker.test(label + ' ' + href) &&
        /^(?:\s*)(?:download (?:full[- ]text )?pdf|full text \(pdf\)|view pdf|pdf)\s*$/i.test(label.trim())
      ) {
        try {
          this.pdfs.add(new URL(href, source).href);
        } catch {}
      }
      this.add(href, source, a.rel === 'supplement', label + ' ' + (a.class ?? ''));
    }
  }
}

export async function collectSupplements(
  links: PaperLinks,
  prior: Supplement[],
  fetcher: PaperFetch,
  retain: (bytes: Buffer) => Promise<{ deviceId: string; sha256: string }>,
  policy: { maxSupplementFiles: number; maxSupplementBytes: number; maxPdfBytes: number },
) {
  // Files picked together can share the same article URL.
  const files = [...prior];
  for (const [url, item] of links.files)
    if (!files.some((s) => s.url === url) && files.length < policy.maxSupplementFiles) files.push(item);
  let remaining = policy.maxSupplementBytes - prior.reduce((n, s) => n + (s.saved?.size ?? 0), 0);
  const pending = files.filter((item) => !item.saved);
  const until = Date.now() + 40000;
  async function worker() {
    while (remaining > 0 && Date.now() < until) {
      const item = pending.shift();
      if (!item) return;
      try {
        const { bytes, contentType } = await fetcher(
          links.temporary.get(item.url) ?? item.url,
          Math.min(remaining, policy.maxPdfBytes),
          '*/*',
        );
        if (
          !bytes.length ||
          bytes.length > remaining ||
          /html|javascript/i.test(contentType) ||
          /^\s*(?:<!doctype html|<html|<script|<head|<body)/i.test(bytes.subarray(0, 512).toString())
        )
          continue;
        if (/\.pdf$/i.test(item.name)) validatePdfBytes(bytes, contentType);
        if (/\.(?:zip|xlsx|docx|pptx)$/i.test(item.name) && bytes.subarray(0, 2).toString() !== 'PK')
          continue;
        remaining -= bytes.length;
        item.saved = { ...(await retain(bytes)), size: bytes.length, retrievedAt: new Date().toISOString() };
      } catch {
        /* Keep the source URL for retry without blocking the paper. */
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  return files;
}
