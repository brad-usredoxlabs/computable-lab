import {createCatalogLookup, indexedSupplier} from '../../vendor-products/LabwareCatalog.js';
import { contextualDiscovery, discovery } from '../../ingestion/SourceDiscovery.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError } from '../types.js';
import type { AppConfig } from '../../config/types.js';
import { parseConcentration, type Concentration } from '../../materials/concentration.js';
import type { ProtocolIdeDocumentResult } from '../../vendor-documents/protocolIdeVendors.js';
import { isCuratedVendor } from '../../vendor-documents/protocolIdeVendors.js';
import {
  protocolIdeDocumentsToFoundryPdfCandidates,
  shapeDocumentResult,
} from '../../vendor-documents/service.js';
import type { FoundryPdfCollectionCandidate } from '../../foundry/FoundryPdfCollector.js';
import type { ProtocolCandidateSummary, SourcePdfSummary } from '../../ai/types.js';
import { exaSearch, exaGetContents, resolveExaConfig } from '../../integrations/exa.js';
import { getCuratedVendorRegistry } from '../../registry/CuratedVendorRegistry.js';
import {
  downloadVendorPdf,
  extractVendorPdfText,
  vendorPdfArtifactRoot,
} from '../../vendor-documents/pdfAcquisition.js';
import { documentFormatFor } from '../../extract/decodeAttachment.js';
import { extractVendorProtocolCandidateFromInput } from '../../ingestion/vendor-protocol/VendorProtocolCandidateService.js';
import type { RecordStore } from '../../store/types.js';
import type { AcquisitionResult } from '../../ingestion/ProtocolSourceWorkbench.js';
import { createEnvelope } from '../../types/RecordEnvelope.js';
import type {
  ExtractedCandidateItem,
  ProtocolCandidate,
  ProtocolStepCandidate,
  VendorProtocolProvenance,
} from '../../ingestion/vendor-protocol/types.js';

export type VendorName = 'thermo' | 'sigma' | 'fisher' | 'vwr' | 'cayman' | 'thomas';

type CatalogVendor = VendorName | 'corning';
export interface VendorSearchResultItem {
  vendor: CatalogVendor;
  name: string;
  catalogNumber: string;
  productUrl?: string;
  description?: string;
  grade?: string;
  formulation?: string;
  declaredConcentration?: Concentration;
  compositionSourceText?: string;
}

export interface VendorSearchResponse {
  items: VendorSearchResultItem[];
  vendors: Array<{
    vendor: CatalogVendor;
    success: boolean;
    error?: string;
  }>;
}

export interface ProtocolIdeDocumentSearchResponse {
  items: ProtocolIdeDocumentResult[];
  foundryCandidates: FoundryPdfCollectionCandidate[];
  vendors: Array<{
    vendor: VendorName;
    success: boolean;
    error?: string;
  }>;
}


export type LibraryResult = { url: string; title: string; vendor?: string; query: string };

export interface GraphLemurPdfSearchItem {
  libraryKey?: string;
  id: string;
  title: string;
  url: string;
  vendor?: string;
  snippet?: string;
  score?: number;
  publishedDate?: string;
  source: 'exa';
  documentType: 'protocol' | 'application_note' | 'white_paper' | 'manual' | 'other';
  sourcePdf: SourcePdfSummary;
  sourceProtocolCandidate: ProtocolCandidateSummary;
}

export interface GraphLemurPdfSearchResponse {
  discovery?: { searchQuery: string; purpose: string; planned: boolean; ranked: boolean }
  items: GraphLemurPdfSearchItem[];
  configured: boolean;
  query: string;
  vendors: Array<{
    vendor: VendorName;
    success: boolean;
    error?: string;
  }>;
}

export interface GraphLemurPdfIngestResponse {
  sourcePdf: SourcePdfSummary;
  sourceProtocolCandidate: ProtocolCandidateSummary;
  extraction: {
    requestedUrl: string;
    resolvedPdfUrl: string;
    resolution: 'direct' | 'landing_page';
    artifactPath: string;
    candidatePath?: string;
    pageCount: number;
    sectionCount: number;
    tableCount: number;
    diagnostics: Array<{
      code: string;
      severity: 'info' | 'warning' | 'error';
      message: string;
    }>;
  };
  /**
   * Recorded artifact id when the request supplied a `studyId` AND a
   * RecordStore is configured. Absent for legacy callers (the chat dock
   * before the workspace migration) — they treat `sourcePdf` as transient
   * draft state. The `extractedTextPageCount` mirrors the persisted
   * `extractedText[].length` for UI display before re-fetching the record.
   */
  recordedArtifact?: {
    recordId: string;
    /** Present only when the request carried a `studyId`. */
    studyId?: string;
    extractedTextPageCount: number;
  };
  /**
   * W2-8-FIX2 D2 (response honesty): set when the durable vendor-pdf record
   * create FAILED (e.g. schema validation) even though the artifact bytes were
   * written. The upload is content-addressed, so a retry after the data fix
   * re-uses the same id; the caller must not read a missing `recordedArtifact`
   * as success without checking this field.
   */
  recordWriteError?: string;
}

export interface VendorSearchHandlerOptions {
  /**
   * Static config snapshot. Prefer `getAppConfig` so the handlers see live
   * config (e.g. an Exa key pasted into Settings after boot) — a captured
   * snapshot goes stale because PATCH /api/config reassigns the config object.
   */
  appConfig?: AppConfig;
  /** Live config accessor; called per-request so settings changes take effect immediately. */
  getAppConfig?: () => AppConfig | undefined;
  workspaceRoot?: string;
  /**
   * Optional RecordStore. When supplied, GraphLemur PDF ingests with a
   * `studyId` in the request body will additionally persist a kind=artifact
   * record under records/studies/<studyId>/artifacts/, picking up the
   * downloaded PDF as a content-addressed file ref and the layout-extracted
   * per-page text. Without a store, ingest preserves its legacy behavior:
   * download + return metadata, no durable artifact.
   */
  store?: RecordStore;
}

type VendorStatus = VendorSearchResponse['vendors'][number];

const VENDOR_TIMEOUT_MS = 8_000;
const BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';
const DECLARED_CONCENTRATION_PATTERN = /(\d+(?:\.\d+)?)\s*(µM|uM|mM|nM|pM|fM|M|mg\s*\/\s*mL|ug\s*\/\s*mL|ng\s*\/\s*mL|g\s*\/\s*L|U\s*\/\s*mL|U\s*\/\s*uL|cells\s*\/\s*mL|cells\s*\/\s*uL|%\s*v\s*\/\s*v|%\s*w\s*\/\s*v)\b/i;

const VALID_VENDOR_IDS: readonly VendorName[] = ['thermo', 'sigma', 'fisher', 'vwr', 'cayman', 'thomas'];

export { VALID_VENDOR_IDS };

export function parseVendorIds(raw: string): VendorName[] {
  return Array.from(new Set(
    raw
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry): entry is VendorName => VALID_VENDOR_IDS.includes(entry as VendorName))
  ));
}

function canonicalConcentrationUnit(unit: string): string {
  const trimmed = unit.replace(/\s+/g, '').replace('µ', 'u');
  switch (trimmed.toLowerCase()) {
    case 'm':
      return 'M';
    case 'mm':
      return 'mM';
    case 'um':
      return 'uM';
    case 'nm':
      return 'nM';
    case 'pm':
      return 'pM';
    case 'fm':
      return 'fM';
    case 'mg/ml':
      return 'mg/mL';
    case 'ug/ml':
      return 'ug/mL';
    case 'ng/ml':
      return 'ng/mL';
    case 'g/l':
      return 'g/L';
    case 'u/ml':
      return 'U/mL';
    case 'u/ul':
      return 'U/uL';
    case 'cells/ml':
      return 'cells/mL';
    case 'cells/ul':
      return 'cells/uL';
    case '%v/v':
      return '% v/v';
    case '%w/v':
      return '% w/v';
    default:
      return unit.trim();
  }
}

export function parseDeclaredConcentrationText(...parts: Array<string | undefined>): { concentration: Concentration; sourceText: string } | null {
  for (const part of parts) {
    const sourceText = String(part || '').trim();
    if (!sourceText) continue;
    const match = sourceText.match(DECLARED_CONCENTRATION_PATTERN);
    if (!match) continue;
    const value = Number(match[1]);
    const unit = canonicalConcentrationUnit(match[2] || '');
    const concentration = parseConcentration({ value, unit });
    if (!concentration) continue;
    return { concentration, sourceText };
  }
  return null;
}

function withDeclaredConcentration(item: VendorSearchResultItem): VendorSearchResultItem {
  const declared = parseDeclaredConcentrationText(item.formulation, item.description, item.name);
  if (!declared) return item;
  return {
    ...item,
    declaredConcentration: declared.concentration,
    compositionSourceText: declared.sourceText,
  };
}

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]+>/g, ' ')
    .replace(/&trade;/gi, '™')
    .replace(/&reg;/gi, '®')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = VENDOR_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'user-agent': BROWSER_UA,
        'accept-language': 'en-US,en;q=0.9',
        ...(init.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

// Thermo's typeahead only suggests popular terms. Use the product cards
// from the catalog results page for multi-word labware searches.
async function searchThermoLabware(query: string, limit: number): Promise<VendorSearchResultItem[]> {
  const params = new URLSearchParams({
    countryCode: 'us', language: 'en', query, filter: '', resultPage: '1', resultsPerPage: '60',
    pricingType: 'specialOffer', enableStrictSearch: 'false', enableCommonAttributes: 'true',
  });
  const response = await fetchWithTimeout(`https://www.thermofisher.com/api/search/keyword/catalog?${params}`);
  if (!response.ok) throw new Error(`Thermo catalog returned HTTP ${response.status}`);
  const data = await response.json() as { catalogResults?: Array<Record<string, unknown>> };
  if (!Array.isArray(data.catalogResults)) throw new Error('Thermo catalog results unavailable');
  const wells = /\b(\d+)\s*[- ]?\s*wells?\b/i.exec(query)?.[1];
  const treated = /\btreated\b/i.test(query) && !/\bnon[- ]?treated\b/i.test(query);
  const seen = new Set<string>();
  const items: VendorSearchResultItem[] = [];
  for (const card of data.catalogResults) {
    const path = String(card?.titleUrl ?? '');
    const catalogNumber = /^\/order\/catalog\/product\/(?:[a-z]{2}\/[a-z]{2}\/)?([\w.-]+)\/?(?:[?#].*)?$/i.exec(path)?.[1];
    const name = stripHtml(String(card?.title ?? ''));
    if (!catalogNumber || !name || seen.has(catalogNumber)) continue;
    const specs = String(card.specKeyValues ?? '');
    const count = /\bdim(?:NoofWells|WellCount)=(\d+)\b/i.exec(specs)?.[1]
      ?? /\b(\d+)\s*[- ]?\s*w(?:ells?)?\b/i.exec(name)?.[1];
    if (wells && count !== wells) continue;
    const surface = /\bdimSurfaceTreatment=([^,\]]+)/i.exec(specs)?.[1] ?? '';
    if (treated && /\b(?:un|non)[- ]?treated\b/i.test(name + ' ' + surface)) continue;
    if (/\bflat[- ]?bottom\b/i.test(query) && /\bdimWellShape=(?!flat)[^,\]]+/i.test(specs)) continue;
    seen.add(catalogNumber);
    items.push({
      vendor:'thermo', name, catalogNumber,
      productUrl:'https://www.thermofisher.com/order/catalog/product/' + catalogNumber,
      ...(surface ? {description:stripHtml(surface)} : {}),
    });

  }
  // Exact catalog IDs can be redirected to a product instead of a result list.
  if (!items.length && /^[\w.-]+$/.test(query)) {
    return (await searchThermo(query, limit)).filter(item=>item.catalogNumber.toLowerCase()===query.toLowerCase());
  }
  // Keep supplier ordering within each tier. An unspecified surface is
  // a possible match only, never an assertion about treatment.
  if (treated) {
    const mentionsTreatment = (item: VendorSearchResultItem) =>
      Number(/\b(?:treated|TC surface|cell[- ]culture)\b/i.test(item.name + ' ' + (item.description ?? '')));
    items.sort((a,b)=>mentionsTreatment(b)-mentionsTreatment(a));
  }
  return items.slice(0,limit);
}

async function searchThermo(query: string, limit: number): Promise<VendorSearchResultItem[]> {
  const params = new URLSearchParams({ query });
  const url = `https://www.thermofisher.com/search/service/typeaheadSuggestions?${params.toString()}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`Thermo returned HTTP ${res.status}`);
  const json = (await res.json()) as {
    products?: Array<{
      title?: string;
      suggestion?: string;
      catalogNumber?: string;
      formattedCatalogNumber?: string;
      hijackUrl?: string;
    }>;
  };
  const seen = new Set<string>();
  const items: VendorSearchResultItem[] = [];
  for (const product of json.products ?? []) {
    const catalogNumber = String(product.formattedCatalogNumber || product.catalogNumber || '').trim();
    const name = String(product.title || product.suggestion || '').trim();
    if (!catalogNumber || !name) continue;
    const dedupeKey = `${catalogNumber}::${name}`.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const productUrl = product.hijackUrl && product.hijackUrl.trim()
      ? (product.hijackUrl.startsWith('http') ? product.hijackUrl : `https://www.thermofisher.com${product.hijackUrl}`)
      : `https://www.thermofisher.com/search/results?query=${encodeURIComponent(catalogNumber)}`;
    items.push(withDeclaredConcentration({
      vendor: 'thermo',
      name,
      catalogNumber,
      productUrl,
    }));
    if (items.length >= limit) break;
  }
  return items;
}

async function searchSigma(query: string, limit: number): Promise<VendorSearchResultItem[]> {
  const encoded = encodeURIComponent(query);
  const url = `https://www.sigmaaldrich.com/US/en/search/${encoded}?focus=products&page=1&perpage=${Math.max(1, Math.min(limit, 24))}&sort=relevance&term=${encoded}&type=product`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`Sigma returned HTTP ${res.status}`);
  const html = await res.text();
  const items: VendorSearchResultItem[] = [];
  const seen = new Set<string>();

  const anchorPattern = /<a[^>]+href="([^"]*\/US\/en\/product\/[^"#?]+)"[^>]*>(.*?)<\/a>/gis;
  for (const match of html.matchAll(anchorPattern)) {
    const href = match[1] ? String(match[1]) : '';
    const rawLabel = match[2] ? String(match[2]) : '';
    const name = stripHtml(rawLabel);
    if (!href || !name) continue;
    const productUrl = href.startsWith('http') ? href : `https://www.sigmaaldrich.com${href}`;
    const pathParts = href.split('/').filter(Boolean);
    const catalogNumber = (pathParts[pathParts.length - 1] || '').toUpperCase();
    if (!catalogNumber) continue;
    const dedupeKey = `${catalogNumber}::${name}`.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    items.push(withDeclaredConcentration({
      vendor: 'sigma',
      name,
      catalogNumber,
      productUrl,
    }));
    if (items.length >= limit) break;
  }

  return items;
}

async function searchFisher(query: string, limit: number): Promise<VendorSearchResultItem[]> {
  const encoded = encodeURIComponent(query);
  const url = `https://www.fishersci.com/shop/products?q=${encoded}&page=1&pageSize=${Math.max(1, Math.min(limit, 24))}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`Fisher returned HTTP ${res.status}`);
  const html = await res.text();
  const items: VendorSearchResultItem[] = [];
  const seen = new Set<string>();

  const anchorPattern = /<a[^>]+href="([^"]*\/shop\/products\/[^"#?]+)"[^>]*>(.*?)<\/a>/gis;
  for (const match of html.matchAll(anchorPattern)) {
    const href = match[1] ? String(match[1]) : '';
    const rawLabel = match[2] ? String(match[2]) : '';
    const name = stripHtml(rawLabel);
    if (!href || !name) continue;
    const productUrl = href.startsWith('http') ? href : `https://www.fishersci.com${href}`;
    const pathParts = href.split('/').filter(Boolean);
    const catalogNumber = (pathParts[pathParts.length - 1] || '').toUpperCase();
    if (!catalogNumber) continue;
    const dedupeKey = `${catalogNumber}::${name}`.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    items.push(withDeclaredConcentration({
      vendor: 'fisher',
      name,
      catalogNumber,
      productUrl,
    }));
    if (items.length >= limit) break;
  }

  return items;
}

async function searchVwr(query: string, limit: number): Promise<VendorSearchResultItem[]> {
  const encoded = encodeURIComponent(query);
  const url = `https://www.vwr.com/search?q=${encoded}&page=1&pageSize=${Math.max(1, Math.min(limit, 24))}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`VWR returned HTTP ${res.status}`);
  const html = await res.text();
  const items: VendorSearchResultItem[] = [];
  const seen = new Set<string>();

  const anchorPattern = /<a[^>]+href="([^"]*\/product\/[^"#?]+)"[^>]*>(.*?)<\/a>/gis;
  for (const match of html.matchAll(anchorPattern)) {
    const href = match[1] ? String(match[1]) : '';
    const rawLabel = match[2] ? String(match[2]) : '';
    const name = stripHtml(rawLabel);
    if (!href || !name) continue;
    const productUrl = href.startsWith('http') ? href : `https://www.vwr.com${href}`;
    const pathParts = href.split('/').filter(Boolean);
    const catalogNumber = (pathParts[pathParts.length - 1] || '').toUpperCase();
    if (!catalogNumber) continue;
    const dedupeKey = `${catalogNumber}::${name}`.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    items.push(withDeclaredConcentration({
      vendor: 'vwr',
      name,
      catalogNumber,
      productUrl,
    }));
    if (items.length >= limit) break;
  }

  return items;
}

async function searchCayman(query: string, limit: number): Promise<VendorSearchResultItem[]> {
  const encoded = encodeURIComponent(query);
  const url = `https://caymanchem.com/search?search=${encoded}&page=1&pageSize=${Math.max(1, Math.min(limit, 24))}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`Cayman Chemical returned HTTP ${res.status}`);
  const html = await res.text();
  const items: VendorSearchResultItem[] = [];
  const seen = new Set<string>();

  const anchorPattern = /<a[^>]+href="([^"]*\/product\/[^"#?]+)"[^>]*>(.*?)<\/a>/gis;
  for (const match of html.matchAll(anchorPattern)) {
    const href = match[1] ? String(match[1]) : '';
    const rawLabel = match[2] ? String(match[2]) : '';
    const name = stripHtml(rawLabel);
    if (!href || !name) continue;
    const productUrl = href.startsWith('http') ? href : `https://caymanchem.com${href}`;
    const pathParts = href.split('/').filter(Boolean);
    const catalogNumber = (pathParts[pathParts.length - 1] || '').toUpperCase();
    if (!catalogNumber) continue;
    const dedupeKey = `${catalogNumber}::${name}`.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    items.push(withDeclaredConcentration({
      vendor: 'cayman',
      name,
      catalogNumber,
      productUrl,
    }));
    if (items.length >= limit) break;
  }

  return items;
}

async function searchThomas(query: string, limit: number): Promise<VendorSearchResultItem[]> {
  const encoded = encodeURIComponent(query);
  const url = `https://www.thomasscientific.com/search?search=${encoded}&page=1&pageSize=${Math.max(1, Math.min(limit, 24))}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`Thomas Scientific returned HTTP ${res.status}`);
  const html = await res.text();
  const items: VendorSearchResultItem[] = [];
  const seen = new Set<string>();

  const anchorPattern = /<a[^>]+href="([^"]*\/product\/[^"#?]+)"[^>]*>(.*?)<\/a>/gis;
  for (const match of html.matchAll(anchorPattern)) {
    const href = match[1] ? String(match[1]) : '';
    const rawLabel = match[2] ? String(match[2]) : '';
    const name = stripHtml(rawLabel);
    if (!href || !name) continue;
    const productUrl = href.startsWith('http') ? href : `https://www.thomasscientific.com${href}`;
    const pathParts = href.split('/').filter(Boolean);
    const catalogNumber = (pathParts[pathParts.length - 1] || '').toUpperCase();
    if (!catalogNumber) continue;
    const dedupeKey = `${catalogNumber}::${name}`.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    items.push(withDeclaredConcentration({
      vendor: 'thomas',
      name,
      catalogNumber,
      productUrl,
    }));
    if (items.length >= limit) break;
  }

  return items;
}

const VENDOR_SEARCH_MAP: Record<VendorName, (query: string, limit: number) => Promise<VendorSearchResultItem[]>> = {
  thermo: searchThermo,
  sigma: searchSigma,
  fisher: searchFisher,
  vwr: searchVwr,
  cayman: searchCayman,
  thomas: searchThomas,
};


const GRAPH_LEMUR_VENDOR_DOMAINS: Record<VendorName, string[]> = {
  thermo: ['thermofisher.com'],
  sigma: ['sigmaaldrich.com'],
  fisher: ['fishersci.com', 'fisherscientific.com'],
  vwr: ['vwr.com'],
  cayman: ['caymanchem.com'],
  thomas: ['thomassci.com', 'thomasscientific.com'],
};

type ExaResultLike = {
  id?: unknown;
  title?: unknown;
  url?: unknown;
  score?: unknown;
  publishedDate?: unknown;
  text?: unknown;
  summary?: unknown;
  highlights?: unknown;
};

function exaResults(response: unknown): ExaResultLike[] {
  if (!response || typeof response !== 'object') return [];
  const results = (response as { results?: unknown }).results;
  return Array.isArray(results) ? results.filter((item): item is ExaResultLike => Boolean(item && typeof item === 'object')) : [];
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function highlightText(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      if (entry && typeof entry === 'object') {
        return stringValue((entry as { text?: unknown }).text)
          ?? stringValue((entry as { highlight?: unknown }).highlight);
      }
      return undefined;
    })
    .filter((entry): entry is string => Boolean(entry))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim() || undefined;
}

function looksLikePdfUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return /\.pdf$/i.test(parsed.pathname);
  } catch {
    return /\.pdf(?:$|[?#])/i.test(value);
  }
}

function inferVendorFromUrl(url: string): VendorName | undefined {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = url.toLowerCase();
  }
  for (const [vendor, domains] of Object.entries(GRAPH_LEMUR_VENDOR_DOMAINS) as Array<[VendorName, string[]]>) {
    if (domains.some((domain) => host.includes(domain))) return vendor;
  }
  return undefined;
}

function inferGraphLemurDocumentType(title: string, text?: string): GraphLemurPdfSearchItem['documentType'] {
  const combined = `${title} ${text ?? ''}`.toLowerCase();
  if (/application note|app note|application_note/.test(combined)) return 'application_note';
  if (/white paper|whitepaper|white_paper/.test(combined)) return 'white_paper';
  if (/manual|guide|instructions?/.test(combined)) return 'manual';
  if (/protocol|assay|workflow|procedure|extraction/.test(combined)) return 'protocol';
  return 'other';
}

function excerpt(value: string | undefined, max = 900): string | undefined {
  const normalized = value?.replace(/\s+/g, ' ').trim();
  if (!normalized) return undefined;
  return normalized.slice(0, max);
}

function candidateStepsFromText(text: string | undefined): NonNullable<ProtocolCandidateSummary['steps']> {
  const normalized = text?.replace(/\r/g, '').trim();
  if (!normalized) return [];
  const lines = normalized
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 24 && line.length <= 800);
  const numbered = lines.filter((line) => /^(?:step\s*)?\d+[.)\s:-]/i.test(line)).slice(0, 12);
  const selected = numbered.length > 0 ? numbered : lines.slice(0, 6);
  if (selected.length === 0) return [{ text: excerpt(normalized, 900) ?? normalized.slice(0, 900), confidence: 0.35 }];
  return selected.map((line, index) => ({
    stepNumber: index + 1,
    text: line,
    evidence: [{ snippet: line }],
    confidence: numbered.length > 0 ? 0.55 : 0.35,
    uncertainty: numbered.length > 0 ? 'inferred' : 'ambiguous',
  }));
}

function graphLemurQuery(q: string): string {
  return `${q} vendor protocol PDF application note assay workflow procedure`;
}

const GRAPH_LEMUR_LANDING_PAGE_MAX_BYTES = 2 * 1024 * 1024;

type GraphLemurPdfResolution = {
  requestedUrl: string;
  pdfUrl: string;
  resolution: 'direct' | 'landing_page';
};

type GraphLemurPdfLinkCandidate = {
  url: string;
  label: string;
  score: number;
};

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)));
}

function htmlText(value: string): string {
  return decodeHtmlEntities(value)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hostName(value: string): string | undefined {
  try {
    return new URL(value).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return undefined;
  }
}

async function responseTextLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return (await response.text()).slice(0, maxBytes);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) throw new Error(`landing page exceeded max bytes (${maxBytes})`);
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
}

function scorePdfLink(url: string, label: string, baseUrl: string): number {
  const combined = `${url} ${label}`.toLowerCase();
  let score = 0;
  if (looksLikePdfUrl(url)) score += 100;
  if (/\.pdf(?:$|[?#])|pdf\b/.test(combined)) score += 35;
  if (/protocol|procedure|workflow|assay|extraction|isolation|purification/.test(combined)) score += 30;
  if (/application\s*note|app\s*note|manual|guide|instructions?|ifu|product\s*insert|user\s*guide/.test(combined)) score += 20;
  if (/sds|safety\s*data|certificate|certificat|coa|cofa|terms|privacy|warranty/.test(combined)) score -= 35;
  if (hostName(url) === hostName(baseUrl)) score += 10;
  return score;
}

function extractPdfLinkCandidates(html: string, baseUrl: string): GraphLemurPdfLinkCandidate[] {
  const candidates = new Map<string, GraphLemurPdfLinkCandidate>();
  const addCandidate = (rawHref: string, rawLabel = '') => {
    const href = decodeHtmlEntities(rawHref).trim();
    if (!href || href.startsWith('#') || /^javascript:/i.test(href) || /^mailto:/i.test(href)) return;
    let url: string;
    try {
      const parsed = new URL(href, baseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
      url = parsed.href;
    } catch {
      return;
    }
    const label = htmlText(rawLabel);
    const score = scorePdfLink(url, label, baseUrl);
    if (score < 70) return;
    const key = url.toLowerCase();
    const existing = candidates.get(key);
    if (!existing || score > existing.score) candidates.set(key, { url, label, score });
  };

  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = match[1] ?? '';
    const label = match[2] ?? '';
    const href = attrs.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    if (href) addCandidate(href[1] ?? href[2] ?? href[3] ?? '', label);
  }
  for (const match of html.matchAll(/\bhref\s*=\s*(?:"([^"]+\.pdf(?:[^"]*)?)"|'([^']+\.pdf(?:[^']*)?)'|([^\s>]+\.pdf[^\s>]*))/gi)) {
    addCandidate(match[1] ?? match[2] ?? match[3] ?? '');
  }

  return Array.from(candidates.values()).sort((a, b) => b.score - a.score);
}

async function resolveGraphLemurPdfUrl(url: string): Promise<GraphLemurPdfResolution> {
  if (looksLikePdfUrl(url)) return { requestedUrl: url, pdfUrl: url, resolution: 'direct' };
  const response = await fetchWithTimeout(url, {
    headers: {
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
    },
  });
  if (!response.ok) throw new Error(`landing page fetch failed: HTTP ${response.status}`);
  const html = await responseTextLimited(response, GRAPH_LEMUR_LANDING_PAGE_MAX_BYTES);
  const candidates = extractPdfLinkCandidates(html, response.url || url);
  const selected = candidates[0];
  if (!selected) throw new Error('No protocol-like PDF link found on landing page');
  return {
    requestedUrl: url,
    pdfUrl: selected.url,
    resolution: 'landing_page',
  };
}

function includeDomainsForVendors(vendors: VendorName[]): string[] | undefined {
  if (vendors.length === 0) return undefined;
  const registry = getCuratedVendorRegistry();
  const domains = vendors.flatMap((vendor) => {
    const configured = registry.get(vendor);
    if (configured?.landing_url) {
      try {
        return [new URL(configured.landing_url).hostname.replace(/^www\./, '')];
      } catch {
        return GRAPH_LEMUR_VENDOR_DOMAINS[vendor];
      }
    }
    return GRAPH_LEMUR_VENDOR_DOMAINS[vendor];
  });
  return Array.from(new Set(domains));
}

function shapeGraphLemurPdfResult(result: ExaResultLike, index: number): GraphLemurPdfSearchItem | null {
  const url = stringValue(result.url);
  if (!url) return null;
  const title = stringValue(result.title) ?? url;
  const text = stringValue(result.text);
  const summary = stringValue(result.summary);
  const highlights = highlightText(result.highlights);
  const snippet = excerpt(highlights ?? summary ?? text, 700);
  const pdfLike = looksLikePdfUrl(url) || /\bpdf\b/i.test(`${title} ${snippet ?? ''}`);
  const protocolLike = /protocol|application note|app note|assay|workflow|procedure|manual|extraction/i.test(`${title} ${snippet ?? ''}`);
  if (!pdfLike && !protocolLike) return null;
  const vendor = inferVendorFromUrl(url);
  const documentType = inferGraphLemurDocumentType(title, snippet ?? text);
  const sourcePdf: SourcePdfSummary = {
    url,
    title,
    ...(vendor ? { vendor } : {}),
  };
  const sourceProtocolCandidate: ProtocolCandidateSummary = {
    kind: 'vendor-protocol-candidate',
    title,
    ...(snippet ? { scope: snippet } : {}),
    source: {
      documentId: `exa-${index + 1}`,
      ...(vendor ? { vendor } : {}),
      title,
      url,
    },
    materials: [],
    labware: [],
    equipment: [],
    steps: candidateStepsFromText(text ?? snippet),
    diagnostics: [{
      code: text ? 'EXA_TEXT_SNIPPET' : 'EXA_SEARCH_SNIPPET_ONLY',
      severity: 'info',
      message: text
        ? 'Protocol candidate was seeded from Exa text content. Full PDF extraction is still required before promotion.'
        : 'Protocol candidate was seeded from Exa search metadata. Full PDF extraction is still required before promotion.',
      ...(snippet ? { evidence: [{ snippet }] } : {}),
    }],
  };
  return {
    id: stringValue(result.id) ?? `exa-${index + 1}`,
    title,
    url,
    ...(vendor ? { vendor } : {}),
    ...(snippet ? { snippet } : {}),
    ...(numberValue(result.score) !== undefined ? { score: numberValue(result.score)! } : {}),
    ...(stringValue(result.publishedDate) ? { publishedDate: stringValue(result.publishedDate)! } : {}),
    source: 'exa',
    documentType,
    sourcePdf,
    sourceProtocolCandidate,
  };
}


type ProtocolCandidateEvidenceSummary = NonNullable<NonNullable<ProtocolCandidateSummary['steps']>[number]['evidence']>;

function evidenceFromProvenance(provenance?: VendorProtocolProvenance, snippet?: string): ProtocolCandidateEvidenceSummary {
  const evidence: ProtocolCandidateEvidenceSummary = [];
  if (!provenance && !snippet) return evidence;
  evidence.push({
    ...(provenance ? {
      pageNumber: provenance.pageStart,
      ...(provenance.sectionId ? { sectionId: provenance.sectionId } : {}),
    } : {}),
    ...(snippet ? { snippet: excerpt(snippet, 500) ?? snippet.slice(0, 500) } : {}),
  });
  return evidence;
}

function summarizeCandidateItem(item: ExtractedCandidateItem): NonNullable<ProtocolCandidateSummary['materials']>[number] {
  const evidence = evidenceFromProvenance(item.provenance, item.sourceText);
  return {
    label: item.label,
    ...(item.role ? { role: item.role } : {}),
    ...(item.quantity ? { notes: [item.quantity] } : {}),
    ...(evidence && evidence.length > 0 ? { evidence } : {}),
    confidence: item.confidence,
  };
}

function summarizeCandidateStep(step: ProtocolStepCandidate): NonNullable<ProtocolCandidateSummary['steps']>[number] {
  const evidence = evidenceFromProvenance(step.provenance, step.sourceText);
  return {
    stepNumber: step.stepNumber,
    text: step.sourceText,
    ...(step.materials.length > 0 ? { materials: step.materials } : {}),
    ...(step.labware.length > 0 ? { labware: step.labware } : {}),
    ...(step.equipment.length > 0 ? { equipment: step.equipment } : {}),
    ...(step.notes.length > 0 ? { notes: step.notes } : {}),
    ...(evidence && evidence.length > 0 ? { evidence } : {}),
    confidence: step.confidence,
    ...(step.uncertainty ? { uncertainty: step.uncertainty } : {}),
  };
}

function summarizeProtocolCandidate(candidate: ProtocolCandidate, options: {
  url?: string;
  sha256?: string;
  vendor?: string;
  title?: string;
} = {}): ProtocolCandidateSummary {
  return {
    kind: 'vendor-protocol-candidate',
    title: candidate.title,
    ...(candidate.scope ? { scope: candidate.scope } : {}),
    source: {
      documentId: candidate.source.documentId,
      ...(options.vendor ?? candidate.source.vendor ? { vendor: options.vendor ?? candidate.source.vendor } : {}),
      ...(options.title ?? candidate.source.title ? { title: options.title ?? candidate.source.title } : {}),
      ...(options.url ? { url: options.url } : {}),
      ...(options.sha256 ? { sha256: options.sha256 } : {}),
    },
    materials: candidate.materials.slice(0, 40).map(summarizeCandidateItem),
    labware: candidate.labware.slice(0, 40).map(summarizeCandidateItem),
    equipment: candidate.equipment.slice(0, 40).map(summarizeCandidateItem),
    steps: candidate.steps.slice(0, 80).map(summarizeCandidateStep),
    diagnostics: candidate.diagnostics.map((diagnostic) => ({
      code: diagnostic.code,
      severity: diagnostic.severity,
      message: diagnostic.message,
    })),
  };
}

export function createVendorSearchHandlers(options: VendorSearchHandlerOptions = {}) {
  // Resolve config live on each call so a key added in Settings after boot is
  // picked up without a server restart. Falls back to the static snapshot.
  const lookupCatalog = createCatalogLookup();
  const getAppConfig = options.getAppConfig ?? (() => options.appConfig);
  const workspaceRoot = options.workspaceRoot;
  const store = options.store;
  // Opaque handles keep the queue restricted to actual public search results.
  // Once selected, the complete source metadata travels with the durable job.
  const hits = new Map<string, { expires: number; source: LibraryResult }>();
  return {
    libraryResult(key: string) {
      const hit = hits.get(key);
      return hit && hit.expires > Date.now() ? hit.source : undefined;
    },
    async fetchLibraryResult(source: LibraryResult, stagingRoot: string, maxBytes: number) {
      const download = (url: string) => downloadVendorPdf({
        url, workspaceRoot: stagingRoot, outputName: 'source.pdf', maxBytes,
      });
      let result;
      try {
        result = await download(source.url).catch(async error => {
          if (looksLikePdfUrl(source.url)) throw error;
          return download((await resolveGraphLemurPdfUrl(source.url)).pdfUrl);
        });
      } catch (error) {
        const config = resolveExaConfig(getAppConfig());
        if (!config) throw error;
        const response = await exaGetContents(config, {
          urls: [source.url], contentMode: 'text', maxCharacters: 12000,
        });
        const text = stringValue(exaResults(response)[0]?.text);
        if (!text) throw error;
        return { data: Buffer.from(text), fileName: 'source.txt', textOnly: true };
      }
      return { data: await readFile(join(stagingRoot, result.relativePath)), fileName: 'source.pdf', textOnly: false };
    },
    /** Source acquisition without protocol-candidate extraction. Uses the
     * same download, format decoding and durable document writer as intake. */
    async acquireGraphLemurPdfSource(
      request: FastifyRequest<{ Body: { url: string; title?: string; vendor?: string; query?: string } }>,
      reply: FastifyReply,
    ): Promise<AcquisitionResult | ApiError> {
      if (!workspaceRoot) return { error: 'WORKSPACE_NOT_CONFIGURED', message: 'Document storage is unavailable' };
      const { url, title } = request.body;
      let download;
      try {
        download = await downloadVendorPdf({ url, workspaceRoot, ...(title ? { title, outputName: title } : {}) }).catch(async directError => {
          if (looksLikePdfUrl(url)) throw directError;
          const resolved = await resolveGraphLemurPdfUrl(url);
          return downloadVendorPdf({ url: resolved.pdfUrl, workspaceRoot, ...(title ? { title, outputName: title } : {}) });
        });
      } catch {
        return { requiresUpload: true, message: 'Automatic download could not read this source. Open it in your browser, download the document, then upload it here.' };
      }
      const bytes = await readFile(join(workspaceRoot, download.relativePath));
      const body = { ...request.body, fileName: basename(download.relativePath), contentBase64: bytes.toString('base64') };
      const uploaded = Object.assign(Object.create(request), { body });
      return this.ingestGraphLemurPdfUpload(uploaded, reply, 'exa');
    },
    async searchVendors(
      request: FastifyRequest<{
        Querystring: {
          q?: string;
          category?: string;
          vendors?: string;
          limit?: string;
        };
      }>,
      reply: FastifyReply,
    ): Promise<VendorSearchResponse | ApiError> {
      const q = (request.query.q || '').trim();
      if (q.length < 2) {
        reply.status(400);
        return {
          error: 'BAD_REQUEST',
          message: 'Query parameter "q" must be at least 2 characters.',
        };
      }

      const requestedVendors = parseVendorIds(request.query.vendors || '');
      const labware = request.query.category === 'labware';
      const requested = new Set<CatalogVendor>(requestedVendors);
      if (labware && request.query.vendors?.toLowerCase().split(',').some(id=>id.trim()==='corning')) requested.add('corning');
      const vendors: CatalogVendor[] = requested.size ? [...requested] : [...VALID_VENDOR_IDS];
      if (labware && !requested.size) vendors.push('corning');
      const limit = Math.min(Math.max(Number(request.query.limit) || 10, 1), labware ? 60 : 25);

      const results: Array<VendorStatus & { items: VendorSearchResultItem[] }> = await Promise.all(vendors.map(async (vendor) => {
        try {
          let items: VendorSearchResultItem[];
          if (labware && vendor === 'thermo') items = await searchThermoLabware(q,limit);
          else if (vendor === 'corning' || (labware && indexedSupplier(vendor))) {
            items = await lookupCatalog(getAppConfig(),vendor,q,limit);
          } else items = await VENDOR_SEARCH_MAP[vendor](q,limit);
          return {
            vendor,
            success: true as const,
            items,
          };
        } catch (err) {
          return {
            vendor,
            success: false as const,
            items: [] as VendorSearchResultItem[],
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }));

      const items = results.flatMap((entry) => entry.items).slice(0, limit * vendors.length);
      const vendorStatuses: VendorSearchResponse['vendors'] = results.map((entry) => ({
        vendor: entry.vendor,
        success: entry.success,
        ...(entry.error ? { error: entry.error } : {}),
      }));

      return {
        items,
        vendors: vendorStatuses,
      };
    },

    async planDocumentSearch(request: FastifyRequest, reply: FastifyReply) {
      try {
        const result = await contextualDiscovery(getAppConfig(), request.body);
        if (result) return result;
      } catch { /* Avoid logging private search context. */ }
      reply.status(503);
      return { error:'LOCAL_SEARCH_UNAVAILABLE', message:'Local AI could not complete this step. Retry or use quick search with public terms.' };
    },

    async searchGraphLemurPdfs(
      request: FastifyRequest<{
        Querystring: {
          reviewed?: string;
          purpose?: string;
          q?: string;
          vendors?: string;
          limit?: string;
        };
      }>,
      reply: FastifyReply,
    ): Promise<GraphLemurPdfSearchResponse | ApiError> {
      const q = (request.query.q || '').trim();
      if (q.length < 2) {
        reply.status(400);
        return {
          error: 'BAD_REQUEST',
          message: 'Query parameter "q" must be at least 2 characters.',
        };
      }

      const resolvedConfig = resolveExaConfig(getAppConfig());
      if (!resolvedConfig) {
        reply.status(503);
        return {
          error: 'EXA_NOT_CONFIGURED',
          message: 'Exa is not configured. Configure integrations.exa.apiKey before searching vendor PDFs.',
        };
      }

      const requestedVendors = parseVendorIds(request.query.vendors || '');
      const vendors: VendorName[] = requestedVendors.length > 0 ? Array.from(new Set(requestedVendors)) : [];
      const limit = Math.min(Math.max(Number(request.query.limit) || 8, 1), 20);
      const includeDomains = includeDomainsForVendors(vendors);

      try {
        const reviewed = request.query.reviewed === '1';
        const plan = !reviewed && request.query.purpose && q.length <= 500
          ? await discovery(getAppConfig(), q, request.query.purpose) : undefined;
        const response = await exaSearch(resolvedConfig, {
          query: reviewed ? q : plan?.searchQuery ?? graphLemurQuery(q),
          searchType: 'auto',
          numResults: Math.min(limit * 2, 25),
          ...(includeDomains?.length ? { includeDomains } : {}),
          contentMode: 'text',
          maxCharacters: 6000,
          highlightQuery: q,
        });
        const seen = new Set<string>();
        const items = exaResults(response)
          .map((entry, index) => shapeGraphLemurPdfResult(entry, index))
          .filter((entry): entry is GraphLemurPdfSearchItem => Boolean(entry))
          .filter((entry) => {
            let parsed: URL;
            try { parsed = new URL(entry.url); } catch { return false; }
            if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) return false;
            parsed.hash = '';
            const key = parsed.href;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          })
          .slice(0, limit);
        const ranked = plan ? await plan.rank(items) : { items };
        return {
          configured: true,
          query: q,
          ...ranked,
          items: ranked.items.map(item => {
            const libraryKey = randomUUID();
            if (hits.size >= 2048) hits.delete(hits.keys().next().value!);
            hits.set(libraryKey, { expires: Date.now() + 3600000, source: {
              url: item.url, title: item.title || item.url, ...(item.vendor ? { vendor: item.vendor } : {}),
              query: reviewed ? q : plan?.searchQuery ?? graphLemurQuery(q),
            } });
            return { ...item, libraryKey };
          }),
          vendors: vendors.map((vendor) => ({ vendor, success: true })),
        };
      } catch (err) {
        reply.status(502);
        return {
          error: 'EXA_SEARCH_FAILED',
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },


    async ingestGraphLemurPdf(
      request: FastifyRequest<{
        Body: {
          sourceOnly?: boolean;
          url?: string;
          title?: string;
          vendor?: string;
          /**
           * When present, persist the ingest as an `artifact` record under
           * records/studies/<studyId>/artifacts/. Validated to match the
           * STU-... pattern so we don't write to an arbitrary path. When
           * absent, legacy behavior: transient sourcePdf metadata only.
           */
          studyId?: string;
          query?: string;
        };
      }>,
      reply: FastifyReply,
    ): Promise<GraphLemurPdfIngestResponse | ApiError> {
      const body = request.body ?? {};
      const url = stringValue(body.url);
      if (!url) {
        reply.status(400);
        return {
          error: 'BAD_REQUEST',
          message: 'Body field "url" is required.',
        };
      }
      if (!workspaceRoot) {
        reply.status(503);
        return {
          error: 'WORKSPACE_NOT_CONFIGURED',
          message: 'GraphLemur PDF ingest requires a configured workspace root.',
        };
      }

      const title = stringValue(body.title);
      const vendor = stringValue(body.vendor) ?? inferVendorFromUrl(url);
      const requestedStudyId = stringValue(body.studyId);
      const ingestQuery = stringValue(body.query);
      if (requestedStudyId && !/^STU-[A-Za-z0-9_-]+$/.test(requestedStudyId)) {
        reply.status(400);
        return {
          error: 'BAD_REQUEST',
          message: `Body field "studyId" must match /^STU-[A-Za-z0-9_-]+$/ (got "${requestedStudyId}").`,
        };
      }

      try {
        let resolution: GraphLemurPdfResolution = { requestedUrl: url, pdfUrl: url, resolution: 'direct' };
        const downloadInput = (pdfUrl: string) => {
          const sourceDomain = (() => {
            try {
              return new URL(pdfUrl).hostname.replace(/^www\./, '');
            } catch {
              return undefined;
            }
          })();
          return {
            url: pdfUrl,
            workspaceRoot,
            ...(title ? { title, outputName: title } : {}),
            ...(sourceDomain ? { sourceDomain } : {}),
          };
        };
        let download: Awaited<ReturnType<typeof downloadVendorPdf>>;
        try {
          download = await downloadVendorPdf(downloadInput(url)).catch(async (directError) => {
            if (looksLikePdfUrl(url)) throw directError;
            resolution = await resolveGraphLemurPdfUrl(url);
            return downloadVendorPdf(downloadInput(resolution.pdfUrl));
          });
        } catch (downloadError) {
          // Some vendor CDNs (e.g. Thermo/Akamai) block server-side PDF
          // downloads at the TLS-fingerprint level — no header tweak gets
          // through (HTTP 403). Exa's own crawler/cache can usually still
          // return the document text, so fall back to seeding a TEXT-ONLY
          // protocol candidate instead of failing the ingest outright. No PDF
          // artifact is persisted in this path (there are no bytes to store).
          const exaConfig = resolveExaConfig(getAppConfig());
          if (!exaConfig) throw downloadError;
          let exaText: string | undefined;
          let exaTitle: string | undefined;
          try {
            const contents = await exaGetContents(exaConfig, {
              urls: [url],
              contentMode: 'text',
              maxCharacters: 12000,
            });
            const first = exaResults(contents)[0];
            exaText = first ? stringValue(first.text) : undefined;
            exaTitle = first ? stringValue(first.title) : undefined;
          } catch (exaError) {
            request.log?.warn?.({ err: exaError }, 'GraphLemur ingest: Exa text fallback failed');
          }
          if (!exaText) throw downloadError;

          const candidateTitle = title ?? exaTitle ?? url;
          const blockedMessage =
            'Vendor blocked the direct PDF download (HTTP 403); this candidate was seeded from Exa text. ' +
            'No PDF artifact was stored — tables/layout are unavailable.';
          const sourcePdf: SourcePdfSummary = {
            url,
            title: candidateTitle,
            ...(vendor ? { vendor } : {}),
          };
          const sourceProtocolCandidate: ProtocolCandidateSummary = {
            kind: 'vendor-protocol-candidate',
            title: candidateTitle,
            source: {
              documentId: 'graph-lemur-exa-text',
              ...(vendor ? { vendor } : {}),
              title: candidateTitle,
              url,
            },
            materials: [],
            labware: [],
            equipment: [],
            steps: candidateStepsFromText(exaText),
            diagnostics: [{ code: 'EXA_TEXT_FALLBACK', severity: 'warning', message: blockedMessage }],
          };
          // Persist a durable, text-only vendor-pdf record so the ingest is
          // NEVER silently lost — even in the free-floating ingestion surface
          // (no studyId). No `file` (the binary was blocked); the Exa-retrieved
          // text lands in `extractedText` so it's searchable and openable.
          // Content-addressed by the text hash for idempotency.
          let recordedArtifact: GraphLemurPdfIngestResponse['recordedArtifact'];
          if (store) {
            const sha256 = createHash('sha256').update(exaText).digest('hex');
            const recordId = `VPDF-${sha256.slice(0, 12).toUpperCase()}`;
            const documentId = `graph-lemur-${sha256.slice(0, 12)}`;
            const payload = {
              kind: 'vendor-pdf' as const,
              recordId,
              title: candidateTitle,
              state: 'ingested',
              source: {
                engine: 'exa' as const,
                ...(vendor ? { vendor } : {}),
                url,
                ...(ingestQuery ? { query: ingestQuery } : {}),
                ingestedAt: new Date().toISOString(),
                pageCount: 1,
              },
              extractedText: [{ pageNumber: 1, text: exaText }],
              vendorProtocolCandidateRef: {
                kind: 'record' as const,
                type: 'vendor-protocol-candidate' as const,
                id: documentId,
              },
              ...(requestedStudyId ? { links: { studyId: requestedStudyId } } : {}),
            };
            const envelope = createEnvelope(
              payload,
              'https://computable-lab.com/schema/computable-lab/vendor-pdf.schema.yaml',
              { kind: 'vendor-pdf' },
            );
            if (envelope) {
              const exists = await store.exists(recordId).catch(() => false);
              if (!exists) {
                const result = await store.create({
                  envelope,
                  message: `GraphLemur ingest (Exa text): ${candidateTitle}`,
                });
                if (result.success) {
                  recordedArtifact = {
                    recordId,
                    ...(requestedStudyId ? { studyId: requestedStudyId } : {}),
                    extractedTextPageCount: 1,
                  };
                } else {
                  request.log?.warn?.(
                    { error: result.error },
                    'GraphLemur ingest (Exa text): vendor-pdf record create failed',
                  );
                }
              } else {
                recordedArtifact = {
                  recordId,
                  ...(requestedStudyId ? { studyId: requestedStudyId } : {}),
                  extractedTextPageCount: 1,
                };
              }
            }
            // Phase 9 legacy: a study-scoped ARTIFACT record when studyId present
            // (mirrors the happy path), so in-study contexts keep the artifact too.
            if (requestedStudyId) {
              const artId = `ART-${sha256.slice(0, 12).toUpperCase()}`;
              const artPayload = {
                kind: 'artifact' as const,
                recordId: artId,
                title: candidateTitle,
                studyId: requestedStudyId,
                artifactKind: 'pdf' as const,
                extractedText: [{ pageNumber: 1, text: exaText }],
                source: {
                  ...(vendor ? { vendor } : {}),
                  url,
                  ...(ingestQuery ? { query: ingestQuery } : {}),
                  ingestedAt: new Date().toISOString(),
                  acquisition: 'exa-text',
                },
              };
              const artEnvelope = createEnvelope(
                artPayload,
                'https://computable-lab.com/schema/computable-lab/artifact.schema.yaml',
                { kind: 'artifact' },
              );
              if (artEnvelope) {
                const artExists = await store.exists(artId).catch(() => false);
                if (!artExists) {
                  await store.create({
                    envelope: artEnvelope,
                    message: `GraphLemur ingest (Exa text): ${candidateTitle}`,
                  });
                }
              }
            }
          }
          return {
            sourcePdf,
            sourceProtocolCandidate,
            extraction: {
              requestedUrl: resolution.requestedUrl,
              resolvedPdfUrl: resolution.pdfUrl,
              resolution: resolution.resolution,
              artifactPath: '',
              pageCount: 0,
              sectionCount: 0,
              tableCount: 0,
              diagnostics: [{ code: 'EXA_TEXT_FALLBACK', severity: 'warning', message: blockedMessage }],
            },
            ...(recordedArtifact ? { recordedArtifact } : {}),
          };
        }
        // Standalone Documents saves source bytes and text. Protocol extraction
        // belongs to the later authoring action, including for search results.
        if (body.sourceOnly === true && !requestedStudyId) {
          const bytes = await readFile(join(workspaceRoot, download.relativePath));
          const uploaded = Object.assign(Object.create(request), { body: {
            url, title, vendor, query: ingestQuery, fileName: basename(download.relativePath),
            contentBase64: bytes.toString('base64'),
          } });
          return this.ingestGraphLemurPdfUpload(uploaded, reply, 'exa');
        }
        const extraction = await extractVendorProtocolCandidateFromInput({
          workspaceRoot,
          artifactPath: download.relativePath,
          documentId: `graph-lemur-${download.sha256.slice(0, 12)}`,
          ...(vendor ? { vendor } : {}),
          persist: true,
        });
        const sourcePdf: SourcePdfSummary = {
          url: download.effectiveUrl || download.url,
          ...(title ? { title } : extraction.candidate.title ? { title: extraction.candidate.title } : {}),
          ...(vendor ? { vendor } : {}),
          artifactPath: download.relativePath,
          sha256: download.sha256,
        };
        const sourceProtocolCandidate = summarizeProtocolCandidate(extraction.candidate, {
          url: download.effectiveUrl || download.url,
          sha256: download.sha256,
          ...(vendor ? { vendor } : {}),
          ...(sourcePdf.title ? { title: sourcePdf.title } : {}),
        });
        // Phase 2: always persist a first-class vendor-pdf record.
        // Phase 9: also persist a study-scoped artifact record when studyId
        // is supplied (back-compat). Best-effort — a failure doesn't break
        // the legacy chat flow.

        // --- shared: layout extraction (reused by both record types) ---
        const artifactTitle =
          title ||
          extraction.candidate.title ||
          sourcePdf.url ||
          'Vendor PDF';
        let extractedTextPages: Array<{ pageNumber: number; text: string }> = [];
        try {
          const layout = await extractVendorPdfText({
            workspaceRoot,
            artifactPath: download.relativePath,
            fileName: download.relativePath.split('/').pop() ?? 'document.pdf',
            mode: 'layout',
          });
          extractedTextPages = layout.layoutText?.pages ?? [];
        } catch (extractionErr) {
          request.log?.warn?.(
            { err: extractionErr },
            'GraphLemur ingest: layout extraction failed; records will have no extractedText',
          );
        }

        const nowIso = new Date().toISOString();
        const documentId = `graph-lemur-${download.sha256.slice(0, 12)}`;
        const vpdfRecordId = `VPDF-${download.sha256.slice(0, 12).toUpperCase()}`;

        // --- shared: vendor-pdf record payload (first-class, durable) ---
        const vpdfPayload: Record<string, unknown> = {
          kind: 'vendor-pdf' as const,
          recordId: vpdfRecordId,
          title: artifactTitle,
          state: 'ingested',
          source: {
            engine: 'exa' as const,
            ...(vendor ? { vendor } : {}),
            url: sourcePdf.url,
            ...(ingestQuery ? { query: ingestQuery } : {}),
            ingestedAt: nowIso,
            pageCount: extraction.document.pageCount,
          },
          file: {
            file_name: download.relativePath.split('/').pop() ?? 'document.pdf',
            media_type: 'application/pdf',
            source_url: sourcePdf.url,
            size_bytes: download.bytesDownloaded,
            sha256: download.sha256,
            stored_path: download.relativePath,
            page_count: extraction.document.pageCount,
          },
          extractedText: extractedTextPages.map((p) => ({
            pageNumber: p.pageNumber,
            text: p.text,
          })),
          vendorProtocolCandidateRef: {
            kind: 'record',
            type: 'vendor-protocol-candidate',
            id: documentId,
          },
        };

        // When studyId was provided, add links.studyId to the vendor-pdf record.
        if (requestedStudyId) {
          vpdfPayload.links = { studyId: requestedStudyId };
        }

        let recordedArtifact: GraphLemurPdfIngestResponse['recordedArtifact'];

        // --- persist vendor-pdf (always, when store is available) ---
        if (store) {
          const vpdfEnvelope = createEnvelope(
            vpdfPayload,
            'https://computable-lab.com/schema/computable-lab/vendor-pdf.schema.yaml',
            { kind: 'vendor-pdf' },
          );
          if (vpdfEnvelope) {
            const exists = await store.exists(vpdfRecordId).catch(() => false);
            if (!exists) {
              const result = await store.create({
                envelope: vpdfEnvelope,
                message: `GraphLemur ingest (vendor-pdf): ${artifactTitle}`,
              });
              if (result.success) {
                recordedArtifact = {
                  recordId: vpdfRecordId,
                  ...(requestedStudyId ? { studyId: requestedStudyId } : {}),
                  extractedTextPageCount: extractedTextPages.length,
                };
              } else {
                request.log?.warn?.(
                  { error: result.error },
                  'GraphLemur ingest: vendor-pdf record create failed',
                );
              }
            } else {
              recordedArtifact = {
                recordId: vpdfRecordId,
                ...(requestedStudyId ? { studyId: requestedStudyId } : {}),
                extractedTextPageCount: extractedTextPages.length,
              };
            }
          }
        }

        // --- Phase 9 legacy: also persist study-scoped artifact when studyId present ---
        if (requestedStudyId && store) {
          const recordId = `ART-${download.sha256.slice(0, 12).toUpperCase()}`;
          const artifactPayload = {
            kind: 'artifact' as const,
            recordId,
            title: artifactTitle,
            studyId: requestedStudyId,
            artifactKind: 'pdf' as const,
            file: {
              file_name: download.relativePath.split('/').pop() ?? 'document.pdf',
              media_type: 'application/pdf',
              source_url: sourcePdf.url,
              size_bytes: download.bytesDownloaded,
              sha256: download.sha256,
              stored_path: download.relativePath,
              page_count: extraction.document.pageCount,
            },
            extractedText: extractedTextPages.map((p) => ({
              pageNumber: p.pageNumber,
              text: p.text,
            })),
            source: {
              ...(vendor ? { vendor } : {}),
              url: sourcePdf.url,
              ...(ingestQuery ? { query: ingestQuery } : {}),
              ingestedAt: nowIso,
            },
          };

          const envelope = createEnvelope(
            artifactPayload,
            'https://computable-lab.com/schema/computable-lab/artifact.schema.yaml',
            { kind: 'artifact' },
          );
          if (envelope) {
            const exists = await store.exists(recordId).catch(() => false);
            if (!exists) {
              const result = await store.create({
                envelope,
                message: `GraphLemur ingest: ${artifactTitle}`,
              });
              if (!result.success) {
                request.log?.warn?.(
                  { error: result.error },
                  'GraphLemur ingest: artifact record create failed',
                );
              }
            }
          }
        }

        return {
          sourcePdf,
          sourceProtocolCandidate,
          extraction: {
            requestedUrl: resolution.requestedUrl,
            resolvedPdfUrl: resolution.pdfUrl,
            resolution: resolution.resolution,
            artifactPath: download.relativePath,
            ...(extraction.candidatePath ? { candidatePath: extraction.candidatePath } : {}),
            pageCount: extraction.document.pageCount,
            sectionCount: extraction.document.sectionCount,
            tableCount: extraction.document.tableCount,
            diagnostics: extraction.document.diagnostics.map((diagnostic) => ({
              code: diagnostic.code,
              severity: diagnostic.severity,
              message: diagnostic.message,
            })),
          },
          ...(recordedArtifact ? { recordedArtifact } : {}),
        };
      } catch (err) {
        reply.status(502);
        return {
          error: 'GRAPH_LEMUR_PDF_INGEST_FAILED',
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },

    /**
     * Ingest a vendor PDF from an UPLOADED file (the user downloaded it
     * themselves because the vendor blocked our server-side download, then
     * brings it back). Persists a durable kind=vendor-pdf record —
     * content-addressed by the uploaded bytes — so it lands in the same
     * "Recent ingests" list as a direct-download ingest.
     */
    async ingestGraphLemurPdfUpload(
      request: FastifyRequest<{
        Body: {
          url?: string;
          title?: string;
          vendor?: string;
          query?: string;
          fileName?: string;
          contentBase64?: string;
          studyId?: string;
        };
      }>,
      reply: FastifyReply,
      acquisitionEngine: 'upload' | 'exa' = 'upload',
    ): Promise<GraphLemurPdfIngestResponse | ApiError> {
      const body = request.body ?? {};
      const contentBase64 = stringValue(body.contentBase64);
      if (!contentBase64) {
        reply.status(400);
        return {
          error: 'BAD_REQUEST',
          message: 'Body field "contentBase64" is required.',
        };
      }
      if (!workspaceRoot) {
        reply.status(503);
        return {
          error: 'WORKSPACE_NOT_CONFIGURED',
          message: 'GraphLemur PDF upload requires a configured workspace root.',
        };
      }

      const url = stringValue(body.url);
      const title = stringValue(body.title);
      const vendor = stringValue(body.vendor);
      const requestedStudyId = stringValue(body.studyId);
      const ingestQuery = stringValue(body.query);
      const fileName = stringValue(body.fileName) ?? (url ? basename(url) : 'document.pdf');
      if (requestedStudyId && !/^STU-[A-Za-z0-9_-]+$/.test(requestedStudyId)) {
        reply.status(400);
        return {
          error: 'BAD_REQUEST',
          message: 'Invalid studyId.',
        };
      }

      let data: Buffer;
      try {
        data = Buffer.from(contentBase64, 'base64');
      } catch {
        reply.status(400);
        return {
          error: 'BAD_REQUEST',
          message: 'contentBase64 is not valid base64.',
        };
      }
      if (data.length === 0) {
        reply.status(400);
        return {
          error: 'BAD_REQUEST',
          message: 'contentBase64 decoded to an empty file.',
        };
      }

      if (data.length > 25 * 1024 * 1024) {
        reply.status(413);
        return { error: 'DOCUMENT_TOO_LARGE', message: 'Choose a document up to 25 MiB.' };
      }

      // DOCINGEST-A A5: the readable-format gate is DATA — the extension set
      // comes from config/ingestion/document-extraction.yaml `formats:`, never
      // a hardcoded list in TS (CLAUDE.md "The Hard Boundary"). What nothing
      // can read is refused honestly (415-class) BEFORE any write or
      // extraction: a refusal must leave nothing behind.
      const format = await documentFormatFor(fileName);
      if (!format) {
        reply.status(415);
        return {
          error: 'UNSUPPORTED_DOCUMENT',
          message: `Unsupported document type "${fileName}". Supported: the extensions declared in config/ingestion/document-extraction.yaml.`,
        };
      }

      return this.saveDocumentBytes({ data, fileName, format, acquisitionEngine, url, title, vendor, requestedStudyId, ingestQuery, log:request.log });
    },

    async saveDocumentBytes({documentType,data,fileName,format,acquisitionEngine,url,title,vendor,requestedStudyId,ingestQuery,log,background,owner,textOnly}: {
      data:Buffer; fileName:string; format:NonNullable<Awaited<ReturnType<typeof documentFormatFor>>>;
      documentType?:string;acquisitionEngine:'upload'|'exa'|'paste'|'browser-print'|'email'; url?:string|undefined; title?:string|undefined; vendor?:string|undefined; requestedStudyId?:string|undefined; ingestQuery?:string|undefined;
      log?:FastifyRequest['log']; background?:boolean; textOnly?:boolean;
      owner?:(record:import('../../types/RecordEnvelope.js').RecordEnvelope)=>Promise<void>;
    }):Promise<GraphLemurPdfIngestResponse> {
      if (!workspaceRoot) throw Error('Document workspace unavailable');
      // A4/A5: the upload now runs REAL extraction through the ONE
      // acquisition path (format-dispatched) instead of stamping an empty
      // extractedText. A non-PDF arrives as one pseudo-page; the candidate
      // pipeline downstream never cares about the source format.
      let extraction: Awaited<ReturnType<typeof extractVendorPdfText>> | undefined;
      let extractionError: string | undefined;
      try {
        extraction = await extractVendorPdfText({
          workspaceRoot,
          buffer: data,
          fileName,
          mode: background && format.mediaKind === 'pdf' ? 'layout' : 'both',
        });
      } catch (err) {
        extractionError = err instanceof Error ? err.message : String(err);
        log?.warn?.({ err }, 'GraphLemur document upload: extraction failed');
      }
      const extractedTextPages = extraction?.layoutText?.pages ?? [];
      const warnings = extraction?.plainText?.diagnostics ?? extraction?.diagnostics ?? [];
      if (textOnly) warnings.push({code:'EXA_TEXT_FALLBACK',severity:'warning',message:'Only a text excerpt was available from Exa. Upload the original for complete coverage.'});
      if (extractionError) warnings.push({code:'DOCUMENT_EXTRACTION_FAILED',severity:'error',message:'Text extraction failed. The original document is preserved.'});
      const pageCount = extractedTextPages.length > 0
        ? extractedTextPages.length
        : extraction?.plainText?.pageCount ?? 0;
      // DOCINGEST-B: the acquisition path KNOWS what the bytes turned out to
      // be — a raster-only PDF comes back mediaKind 'image' from the scan arm
      // even though the extension maps to pdf. Trust the extraction; fall
      // back to the config format map. media_type stays the honest extension
      // stamp (a scan.pdf is still a PDF file; its pages are the images).
      const mediaKind = extraction?.mediaKind ?? format.mediaKind;

      const sha256 = createHash('sha256').update(data).digest('hex');
      const recordId = `VPDF-${sha256.slice(0, 12).toUpperCase()}`;
      const artifactTitle = title || url || fileName || 'Vendor document';

      // Write the uploaded bytes into the artifact store, content-addressed,
      // so the record points at real bytes the user can open/extract later.
      // The artifact keeps the ORIGINAL extension: a .md stored as .pdf would
      // make the blob handler serve text as application/pdf and the review
      // pane's pdf path choke. Best-effort: if it fails (e.g. storage dir
      // unavailable), still persist the durable record — the record is what
      // makes the ingest findable.
      const artifactPath = join(vendorPdfArtifactRoot(workspaceRoot), `${sha256.slice(0, 12)}.${format.extension}`);
      try {
        await mkdir(dirname(artifactPath), { recursive: true });
        await writeFile(artifactPath, data);
      } catch (err) {
        log?.warn?.({ err }, 'GraphLemur document upload: writing artifact bytes failed');
        if (background) throw err;
      }

      let recordedArtifact: GraphLemurPdfIngestResponse['recordedArtifact'];
      let recordWriteError: string | undefined;
      if (store) {
        const payload = {
          kind: 'vendor-pdf' as const,
          recordId,
          title: artifactTitle,
          ...(documentType?{documentType}:{}),
          state: 'ingested',
          source: {
            // OQ3 contract: an upload has no Exa provenance — stamp 'upload'.
            // (URL-ingest arms above keep 'exa'.) mediaKind/originalFileName
            // are declared in vendor-pdf.schema.yaml; source is
            // additionalProperties:false, so undeclared stamps would fail the
            // real envelope at runtime.
            engine: acquisitionEngine,
            ...(vendor ? { vendor } : {}),
            ...(url ? { url } : {}),
            ...(ingestQuery ? { query: ingestQuery } : {}),
            ingestedAt: new Date().toISOString(),
            pageCount,
            mediaKind,
            originalFileName: fileName,
          },
          file: {
            file_name: fileName,
            // Honest media_type from the config-declared format map — never a
            // hardcoded 'application/pdf'.
            media_type: format.mediaType,
            ...(url ? { source_url: url } : {}),
            size_bytes: data.length,
            sha256,
            stored_path: relative(workspaceRoot, artifactPath),
            // file-ref page_count has minimum 1: omit it for a non-paginated
            // document (a text pseudo-page is not a page model). A paginated
            // document — a PDF or a real page image — carries its honest count.
            ...((mediaKind === 'pdf' || mediaKind === 'image') && pageCount > 0 ? { page_count: pageCount } : {}),
          },
          extractedText: extractedTextPages,
          // S5 honesty: the extraction diagnostics ride ON the record. A
          // document nothing could read (e.g. .docx with no reader installed)
          // is still stored — and it carries WHY, so the review pane shows the
          // diagnostic instead of a blank successful-looking text pane.
          ...(() => {
            const diagnostics = (warnings as
              | Array<{ severity: 'info' | 'warning' | 'error'; code: string; message: string }>
              | undefined) ?? []
            return diagnostics.length > 0 ? { extractionDiagnostics: diagnostics } : {}
          })(),
          vendorProtocolCandidateRef: {
            kind: 'record',
            type: 'vendor-protocol-candidate',
            id: `graph-lemur-${sha256.slice(0, 12)}`,
          },
          ...(requestedStudyId ? { links: { studyId: requestedStudyId } } : {}),
        };
        const envelope = createEnvelope(
          payload,
          'https://computable-lab.com/schema/computable-lab/vendor-pdf.schema.yaml',
          { kind: 'vendor-pdf' },
        );
        if (envelope) {
          const exists = await store.exists(recordId).catch(() => false);
          if (!exists) {
            const result = await store.create({
              envelope,
              message: `GraphLemur PDF upload: ${artifactTitle}`,
            });
            if (result.success) {
              if (owner) await owner(envelope);
              recordedArtifact = {
                recordId,
                ...(requestedStudyId ? { studyId: requestedStudyId } : {}),
                extractedTextPageCount: extractedTextPages.length,
              };
            } else {
              // W2-8-FIX2 D2: the bytes are durable but the RECORD is not.
              // Surface the failure in the response instead of letting a 200
              // imply a content-addressed success that never landed.
              recordWriteError = result.error ?? 'vendor-pdf record create failed';
              log?.warn?.(
                { error: result.error },
                'GraphLemur PDF upload: vendor-pdf record create failed',
              );
            }
          } else {
            recordedArtifact = {
              recordId,
              ...(requestedStudyId ? { studyId: requestedStudyId } : {}),
              extractedTextPageCount: extractedTextPages.length,
            };
          }
        }
      }

      return {
        sourcePdf: {
          url: url ?? '',
          title: artifactTitle,
          ...(vendor ? { vendor } : {}),
          artifactPath: relative(workspaceRoot, artifactPath),
          sha256,
        },
        sourceProtocolCandidate: {
          kind: 'vendor-protocol-candidate',
          title: artifactTitle,
          source: {
            documentId: `graph-lemur-${sha256.slice(0, 12)}`,
            ...(vendor ? { vendor } : {}),
            title: artifactTitle,
            ...(url ? { url } : {}),
          },
          materials: [],
          labware: [],
          equipment: [],
          steps: candidateStepsFromText(''), // placeholder — extraction runs on the draft path
          diagnostics: [],
        },
        extraction: {
          requestedUrl: url ?? '',
          resolvedPdfUrl: url ?? '',
          resolution: 'direct',
          artifactPath: relative(workspaceRoot, artifactPath),
          pageCount,
          sectionCount: 0,
          tableCount: 0,
          diagnostics: [
            ...(warnings as Array<{
              code: string;
              severity: 'info' | 'warning' | 'error';
              message: string;
            }> ?? []),
          ],
        },
        ...(recordedArtifact ? { recordedArtifact } : {}),
        ...(recordWriteError ? { recordWriteError } : {}),
      };
    },

    /**
     * Protocol IDE–specific document search.
     *
     * Returns only document-oriented results from the curated vendor allowlist.
     * Each result includes vendor, title, pdfUrl, landingUrl, snippet, and
     * documentType for a clean developer-facing picker.
     */
    async searchProtocolIdeDocuments(
      request: FastifyRequest<{
        Querystring: {
          q?: string;
          vendors?: string;
          limit?: string;
        };
      }>,
      reply: FastifyReply,
    ): Promise<ProtocolIdeDocumentSearchResponse | ApiError> {
      const q = (request.query.q || '').trim();
      if (q.length < 2) {
        reply.status(400);
        return {
          error: 'BAD_REQUEST',
          message: 'Query parameter "q" must be at least 2 characters.',
        };
      }

      const requestedVendors = parseVendorIds(request.query.vendors || '');
      const vendors: VendorName[] = requestedVendors.length > 0 ? Array.from(new Set(requestedVendors)) : [...VALID_VENDOR_IDS];
      const limit = Math.min(Math.max(Number(request.query.limit) || 10, 1), 25);

      // Only search curated vendors for Protocol IDE
      const curatedVendors = vendors.filter((v): v is VendorName => isCuratedVendor(v));
      if (curatedVendors.length === 0) {
        return { items: [], foundryCandidates: [], vendors: [] };
      }

      const results: Array<ProtocolIdeDocumentSearchResponse['vendors'][number] & { items: VendorSearchResultItem[] }> = await Promise.all(
        curatedVendors.map(async (vendor) => {
          try {
            const items = await VENDOR_SEARCH_MAP[vendor](q, limit);
            return {
              vendor,
              success: true as const,
              items,
            };
          } catch (err) {
            return {
              vendor,
              success: false as const,
              items: [] as VendorSearchResultItem[],
              error: err instanceof Error ? err.message : String(err),
            };
          }
        }),
      );

      // Shape results into Protocol IDE document results
      const items: ProtocolIdeDocumentResult[] = [];
      const seen = new Set<string>();
      for (const entry of results) {
        for (const item of entry.items) {
          const shaped = shapeDocumentResult(
            item.vendor,
            item.name,
            item.productUrl,
            item.description,
          );
          if (shaped && !seen.has(shaped.sessionIdHint ?? '')) {
            seen.add(shaped.sessionIdHint ?? '');
            items.push(shaped);
          }
          if (items.length >= limit) break;
        }
        if (items.length >= limit) break;
      }

      const vendorStatuses: ProtocolIdeDocumentSearchResponse['vendors'] = results.map((entry) => ({
        vendor: entry.vendor,
        success: entry.success,
        ...(entry.error ? { error: entry.error } : {}),
      }));

      return {
        items,
        foundryCandidates: protocolIdeDocumentsToFoundryPdfCandidates(items, {
          searchQuery: q,
          provenance: {
            endpoint: 'protocol-ide-document-search',
            vendors: curatedVendors,
          },
        }),
        vendors: vendorStatuses,
      };
    },
  };
}

export type VendorSearchHandlers = ReturnType<typeof createVendorSearchHandlers>;
