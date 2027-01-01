import { prepareRecordDecision } from '../transactions/recordOperation.js';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import type { AppContext } from '../server.js';
import { ArtifactBlobStore, createArtifactBlobStoreRecorder } from '../ingestion/ArtifactBlobStore.js';
import { extractVendorPdfText } from '../vendor-documents/pdfAcquisition.js';
import { extractHtmlText } from '../extract/HtmlTextAdapter.js';
import { object, withRecordLock } from '../revisions/RecordRevisionService.js';
import { productIntakePolicy } from './policy.js';
import { BASE, type ProductSource } from './types.js';
import { discoverVendorDocuments } from './ProductDocumentDiscovery.js';
import { storedSourceUrl, type DocumentCandidate } from './VendorDocumentRegistry.js';
import { exaGetContents, resolveExaConfig } from '../integrations/exa.js';

export interface ProductIntakeRequest {
  labwareDraft?: true;
  task?: {conversationId: string; taskId: string; actionId: string};
  url: string; title: string; snippet?: string; documentUrl?: string; documentKind?: string; priorExtractionId?: string;
  upload?: { fileName: string; contentBase64: string };
  pastedSource?: { text: string; url?: string };
}
function httpUrl(value: string, base?: string) {
  const url = new URL(value.replaceAll('&amp;', '&'), base);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Source links must use HTTP or HTTPS');
  return url.href;
}
export function discoverProductDocuments(html: string, base: string) {
  const config = productIntakePolicy().source, seen = new Set<string>();
  const docs: Array<{ url: string; title: string; documentKind: string }> = [];
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/giu)) {
    const raw = match[1]!, title = (match[2] ?? '').replace(/<[^>]*>/gu, ' ').replace(/\s+/gu, ' ').trim();
    let url: string; try { url = httpUrl(raw, base); } catch { continue; }
    if (seen.has(url)) continue;
    const role = config.documentRoles.find(role => new RegExp(role.pattern, 'iu').test(`${url} ${title}`));
    if (!role && !new RegExp(config.pdfLinkPattern, 'iu').test(url)) continue;
    seen.add(url); docs.push({ url, title: title || basename(new URL(url).pathname), documentKind: role?.kind ?? 'product_sheet' });
  }
  return docs;
}
export async function fetchDocument(url: string) {
  const config = productIntakePolicy().source;
  const response = await fetch(httpUrl(url), { signal: AbortSignal.timeout(config.timeoutMs), headers: {
    'User-Agent': config.userAgent, Accept: 'application/pdf,text/html;q=0.9,*/*;q=0.5',
    'Accept-Language': 'en-US,en;q=0.9', Referer: new URL(url).origin + '/',
  } });
  if (!response.ok) throw new Error(`Source download returned HTTP ${response.status}`);
  const chunks: Buffer[] = []; let size = 0;
  if (!response.body) throw new Error('Source download returned no body');
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > config.maxBytes) throw new Error('Source exceeds the configured download limit');
    chunks.push(Buffer.from(chunk));
  }
  const bytes = Buffer.concat(chunks), pdf = bytes.subarray(0, 5).toString() === '%PDF-';
  const reported = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
  if (reported === 'application/pdf' && !pdf) throw new Error('The source claimed PDF but did not return PDF bytes');
  if (!pdf && !reported.includes('html') && !reported.startsWith('text/')) throw new Error('This source is neither a readable document page nor a PDF');
  return { bytes, mediaType: pdf ? 'application/pdf' : reported || 'text/html', url: response.url || url };
}
async function saveSource(ctx: AppContext, actor: string, bytes: Buffer, input: { url?: string; title: string; mediaType: string; documentKind: string; fileName?: string; engine?: 'paste'; retrievalMethod?: 'exa-contents' | 'search-result' }) {
  return prepareRecordDecision(ctx.store,{actorId:actor,input:{sha256:createHash('sha256').update(bytes).digest('hex'),input},message:'Capture vendor product source'},()=>saveSourceImpl(ctx,actor,bytes,input));
}

async function saveSourceImpl(ctx: AppContext, actor: string, bytes: Buffer, input: { url?: string; title: string; mediaType: string; documentKind: string; fileName?: string; engine?: 'paste'; retrievalMethod?: 'exa-contents' | 'search-result' }) {
  if (input.url) input = {...input, url: storedSourceUrl(input.url)};
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const actorKey = createHash('sha256').update(actor).digest('hex').slice(0, 8).toUpperCase();
  // A supplied/copied text capture has its own provenance even when another
  // URL or a downloaded page happens to contain identical bytes.
  const capture = input.engine ?? input.retrievalMethod;
  const captureKey = capture ? '-' + createHash('sha256').update(`${capture}:${input.url ?? ''}`).digest('hex').slice(0, 8).toUpperCase() : '';
  const id = `VPDF-${sha256.slice(0, 16).toUpperCase()}-${actorKey}${captureKey}`;
  return withRecordLock(ctx.store, id, async () => {
    const prior = await ctx.store.get(id);
    if (prior && object(object(prior.payload).file).sha256 !== sha256) throw new Error('The saved source does not match its original document bytes.');
    const fileName = input.fileName ?? `${sha256.slice(0, 16)}.${input.mediaType === 'application/pdf' ? 'pdf' : input.mediaType.includes('html') ? 'html' : 'txt'}`;
    const blob = prior ? null : await withRecordLock(ctx.store, 'vendor-product-blob-allocation', () => new ArtifactBlobStore(ctx.storageService, 'vendor-documents', createArtifactBlobStoreRecorder(ctx.store)).save({ artifactId: id, fileName, contentBase64: bytes.toString('base64') }));
    let pages: ProductSource['pages'] = [], failure: string | undefined;
    if (input.mediaType === 'application/pdf') {
      const workspace = await mkdtemp(join(tmpdir(), 'cl-product-text-'));
      try {
        const extracted = await extractVendorPdfText({ workspaceRoot: workspace, contentBase64: bytes.toString('base64'), fileName, mode: 'both' });
        pages = extracted.layoutText?.pages ?? (extracted.plainText ? [{ pageNumber: 1, text: extracted.plainText.text }] : []);
      } catch (error) { failure = error instanceof Error ? error.message : 'PDF text extraction failed'; }
      finally { await rm(workspace, { recursive: true, force: true }); }
    } else pages = [{ pageNumber: 1, text: input.mediaType.includes('html') ? (await extractHtmlText(bytes)).text : bytes.toString('utf8') }];
    if (prior) {
      const payload=object(prior.payload);
      // A failed re-extraction must not erase an existing readable source.
      if (!failure && JSON.stringify(payload.extractedText)!==JSON.stringify(pages)) {
        if (ctx.authorizationService && !await ctx.authorizationService.canAccess(actor,'write',prior)) throw new Error('The saved source transcription cannot be repaired by this user.');
        const updated=await ctx.store.update({envelope:{...prior,payload:{...payload,extractedText:pages,state:pages.some(page=>page.text.trim())?'extracted':'ingested'}}});
        if(!updated.success)throw new Error('The source transcription could not be saved.');
      }
      const stored=await ctx.store.get(id);
      if(!stored)throw new Error('The saved source could not be read back.');
      return sourceView(id,object(stored.payload),input.documentKind);
    }
    const envelope = { recordId: id, schemaId: BASE + 'vendor-pdf.schema.yaml', payload: {
      kind: 'vendor-pdf', recordId: id, title: input.title, state: pages.some(page => page.text.trim()) ? 'extracted' : 'ingested',
      source: { engine: input.engine ?? (input.url ? 'exa' : 'upload'), ...(input.url ? { url: input.url } : {}), ...(input.engine === 'paste' ? {providedBy: actor} : {}), ...(input.retrievalMethod ? {retrievalMethod: input.retrievalMethod} : {}), ingestedAt: new Date().toISOString(), mediaKind: input.mediaType === 'application/pdf' ? 'pdf' : 'text', pageCount: pages.length },
      file: { file_name: fileName, media_type: input.mediaType, ...(input.url ? { source_url: input.url } : {}), size_bytes: blob!.sizeBytes, sha256, stored_path: blob!.storedPath },
      dataReferenceRef: { kind: 'record', id: blob!.drefId, type: 'data-reference' }, extractedText: pages,
      ...(failure ? { extractionDiagnostics: [{ severity: 'warning', code: 'PRODUCT_DOCUMENT_TEXT_UNAVAILABLE', message: failure }] } : {}),
    } };
    const saved = await ctx.store.create({ envelope });
    if (!saved.success) throw new Error(`Could not save the source document: ${JSON.stringify(saved)}`);
    if (ctx.authorizationService) {
      await ctx.authorizationService.ensureOwnerPolicy(envelope, actor);
      const dataRef = await ctx.store.get(blob!.drefId);
      if (dataRef) await ctx.authorizationService.ensureOwnerPolicy(dataRef, actor);
    }
    const stored=await ctx.store.get(id);
    if(!stored)throw new Error('The saved source could not be read back.');
    return sourceView(id, object(stored.payload), input.documentKind);
  });
}
export function sourceView(id: string, payload: Record<string, unknown>, documentKind: string): ProductSource {
  const file = object(payload.file), origin = object(payload.source);
  return { id, title: String(payload.title), ...(origin.url ? { url: String(origin.url) } : {}), documentKind,
    ...(typeof origin.engine === 'string' ? {engine: origin.engine} : {}),
    ...(typeof origin.providedBy === 'string' ? {providedBy: origin.providedBy} : {}),
    ...(typeof origin.retrievalMethod === 'string' ? {retrievalMethod: origin.retrievalMethod} : {}),
    mediaType: String(file.media_type), sha256: typeof file.sha256 === 'string' ? file.sha256 : null,
    ...(object(payload.dataReferenceRef).id ? { dataRefId: String(object(payload.dataReferenceRef).id) } : {}), pages: (payload.extractedText ?? []) as ProductSource['pages'] };
}
/** Preserve selected metadata separately from downloaded documents. Headers
 * often identify the catalog item even when Exa Contents omits navigation. */
export async function captureProductSelection(ctx: AppContext, actor: string, input: Pick<ProductIntakeRequest, 'url' | 'title' | 'snippet'>) {
  const text = [input.title, ...(input.snippet?.trim() ? [input.snippet] : [])].join('\n\n');
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > productIntakePolicy().source.maxBytes) throw new Error('Selected product metadata exceeds the configured source limit');
  return saveSource(ctx, actor, bytes, {url: input.url, title: 'Selected search result', mediaType: 'text/plain', documentKind: 'other', fileName: 'selected-search-result.txt', retrievalMethod: 'search-result'});
}
export async function acquireProductSources(ctx: AppContext, actor: string, input: ProductIntakeRequest, previousSources: ProductSource[] = [], stage?: (value:string)=>void) {
  // Resolve storage before any download: never silently put originals in git.
  if (!ctx.storageService.listDevices().length) {
    throw new Error('Product intake needs a storage device for original files. Add one in Settings under Storage Devices and restart the server, then try again. No vendor download was attempted.');
  }
  stage?.('Reading the product page');
  const sources: ProductSource[] = [...previousSources], warnings: string[] = [];
  const config = productIntakePolicy().source;
  if (input.documentKind && config.documentRoles.some(role => role.kind === input.documentKind && role.target !== 'vendor-product'))
    throw new Error('This certificate belongs to the material instance and its actual lot, rather than the catalog product.');
  if (input.pastedSource) {
    const bytes = Buffer.from(input.pastedSource.text, 'utf8');
    if (!input.pastedSource.text.trim()) throw new Error('Paste the vendor specifications before extracting.');
    if (bytes.length > config.maxBytes) throw new Error('Pasted source exceeds the configured size limit');
    // Keep the newly supplied table inside the extraction text budget even
    // when an earlier HTML capture contains a long navigation/footer tail.
    sources.unshift(await saveSource(ctx, actor, bytes, {url: httpUrl(input.pastedSource.url ?? input.url), title: config.pasted.title, fileName: config.pasted.fileName, mediaType: 'text/plain', documentKind: input.documentKind ?? config.pasted.documentKind, engine: 'paste'}));
    return {sources: [...new Map(sources.map(source => [`${source.id}:${source.documentKind}`, source])).values()], warnings: ['Specifications were supplied as pasted text. The copied-from URL was recorded without downloading or verifying its contents.']};
  }
  const queue: DocumentCandidate[] = [];
  let html = '';
  try {
    const page = await fetchDocument(input.url);
    sources.push(await saveSource(ctx, actor, page.bytes, { url: page.url, title: input.title, mediaType: page.mediaType, documentKind: page.mediaType === 'application/pdf' ? 'product_sheet' : 'other' }));
    if (page.mediaType.includes('html')) { html = page.bytes.toString('utf8'); queue.push(...discoverProductDocuments(html, page.url)); }
  } catch (error) { warnings.push(`Product page: ${error instanceof Error ? error.message : String(error)}`); }
  // Full text, not search highlights or AI summaries, is an independent source
  // when direct HTML misses rendered tables or the vendor blocks our fetch.
  const exa = config.exaContents.enabled ? resolveExaConfig(ctx.appConfig) : null;
  if (exa && (!sources.length || html)) {
    try {
      const response = object(await exaGetContents(exa, {urls: [input.url], contentMode: 'text', maxCharacters: config.maxTextCharacters, maxAgeHours: config.exaContents.maxAgeHours}));
      const result = (Array.isArray(response.results) ? response.results : []).map(object).find(result => {
        try { return httpUrl(String(result.url ?? result.id)) === httpUrl(input.url); } catch { return false; }
      });
      const text = result?.text;
      if (typeof text !== 'string' || !text.trim()) throw new Error('No readable page text was returned');
      const bytes = Buffer.from(text, 'utf8');
      if (bytes.length > config.maxBytes) throw new Error('Exa page text exceeds the configured size limit');
      sources.unshift(await saveSource(ctx, actor, bytes, {url: input.url, title: config.exaContents.title, fileName: config.exaContents.fileName, mediaType: 'text/plain', documentKind: 'other', retrievalMethod: 'exa-contents'}));
    } catch (error) { warnings.push(`Exa page text: ${error instanceof Error ? error.message : String(error)}`); }
  }
  stage?.('Looking for product documents');
  const productRoles = productIntakePolicy().source.documentRoles.filter(role => role.target === 'vendor-product');
  const registered = await discoverVendorDocuments(ctx, input, html, queue, {skipSearch:true});
  queue.unshift(...registered.documents); warnings.push(...registered.warnings);
  if (input.documentUrl) queue.unshift({ url: input.documentUrl, title: 'Attached product document', documentKind: input.documentKind ?? 'product_sheet' });
  const kinds = new Set(sources.map(source => source.documentKind)), attempted = new Set<string>();
  async function download(document: DocumentCandidate) {
    if (!productRoles.some(role => role.kind === document.documentKind) && document.documentKind !== 'other') return;
    if (kinds.has(document.documentKind) || kinds.size >= productIntakePolicy().source.maxDocuments) return;
    if (attempted.has(document.url)) return;
    attempted.add(document.url);
    try {
      stage?.('Downloading '+document.documentKind.replaceAll('_',' '));
      const downloaded = await fetchDocument(document.url);
      if (document.formats && !document.formats.includes(downloaded.mediaType)) throw new Error('The vendor returned an unexpected document format');
      sources.push(await saveSource(ctx, actor, downloaded.bytes, { ...document, url: downloaded.url, mediaType: downloaded.mediaType }));
      kinds.add(document.documentKind);
    } catch (error) { warnings.push(`${document.title}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  for (const document of queue) await download(document);
  stage?.('Searching for missing documents');
  const searched = await discoverVendorDocuments(ctx, input, html, sources.filter(source => source.url).map(source => ({url:source.url!, title:source.title,documentKind:source.documentKind})), {searchOnly:true});
  warnings.push(...searched.warnings);
  for (const document of searched.documents) await download(document);
  if (input.upload) {
    const bytes = Buffer.from(input.upload.contentBase64, 'base64');
    if (bytes.length > productIntakePolicy().source.maxBytes) throw new Error('Uploaded source exceeds the configured limit');
    const pdf = bytes.subarray(0, 5).toString() === '%PDF-';
    if (!pdf && input.upload.fileName.toLowerCase().endsWith('.pdf')) throw new Error('Uploaded PDF does not contain PDF bytes');
    const extension = input.upload.fileName.split('.').at(-1)?.toLowerCase() ?? '';
    const mediaType = pdf ? 'application/pdf' : productIntakePolicy().source.uploadMediaTypes[extension];
    if (!mediaType || (!pdf && mediaType === 'application/pdf')) throw new Error('Unsupported document format. Attach a PDF, HTML page or text file.');
    if (!pdf) {
      try { if (new TextDecoder('utf-8', { fatal: true }).decode(bytes).includes('\0')) throw new Error('Binary content'); }
      catch { throw new Error('Unsupported document format: the uploaded file is not readable text.'); }
    }
    sources.push(await saveSource(ctx, actor, bytes, { fileName: input.upload.fileName, title: input.upload.fileName, mediaType, documentKind: input.documentKind ?? 'product_sheet' }));
  }
  if (!sources.some(source => source.pages.some(page => page.text.trim()))) throw new Error(`No readable source was acquired. Paste the specifications, add a document URL or upload the source. ${warnings.join(' ')}`);
  if (!sources.some(source => source.mediaType === 'application/pdf')) warnings.push('No PDF was downloaded. The available HTML/text sources are preserved in their original format; you can attach a PDF.');
  if (!sources.some(source => source.documentKind === 'safety_data_sheet')) warnings.push('No SDS was acquired automatically. Add its URL or upload it before finishing if needed.');
  return { sources: [...new Map(sources.map(source => [`${source.id}:${source.documentKind}`, source])).values()], warnings };
}
