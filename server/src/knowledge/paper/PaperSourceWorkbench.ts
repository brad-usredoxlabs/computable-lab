import { durableUrl, collectSupplements, PaperLinks, type Supplement } from './PaperSupplements.js';
import { createHash, randomUUID } from 'node:crypto';
import type { AppContext } from '../../server.js';
import type { ArtifactBlobStore } from '../../ingestion/ArtifactBlobStore.js';
import {
  contentHash,
  RecordRevisionService,
  revisionRef,
  token,
  withRecordLock,
} from '../../revisions/RecordRevisionService.js';
import type { SourcePin } from '../../provenance/types.js';
import { SourceUnavailable } from '../../retrieval/types.js';
import type { RecordEnvelope } from '../../store/types.js';
import { retryRecordDecision } from '../../transactions/recordOperation.js';
import { validatePdfBytes } from '../../vendor-documents/pdfAcquisition.js';
import {
  acquireRemote,
  extractPaper,
  fetchPaperResource,
  normalizeChoice,
  paperPolicy,
  PaperInputError,
  type PaperFetch,
  type PaperCitation,
  type SourceChoice,
} from './PaperAcquisition.js';
import {
  selectPaperText,
  reopenPaperText,
  type PaperRange,
  type PaperPage,
  type PaperSelection,
} from './PaperEvidence.js';

const base = 'https://computable-lab.com/schema/computable-lab/';
export const reviewSchema = base + 'paper-source-review.schema.yaml';
const sourceSchema = base + 'paper-source.schema.yaml';
interface Figure {
  page: number;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface SelectionInput {
  text: PaperRange & { excerptHash?: string };
  quote: string;
  figure?: Figure;
}
function withCitation(current: PaperCitation | undefined, incoming: PaperCitation | undefined) {
  if (!incoming) return {};
  const citation = current?.abstract?.trim() && !incoming.abstract ? current : incoming;
  const bibliography = incoming.bibliography ?? current?.bibliography;
  return { citation: { ...citation, ...(bibliography ? { bibliography } : {}) } };
}

export interface PaperRequest {
  host: string;
  request: 'metadata' | 'document';
  response: string;
}

interface Review {
  kind: 'paper-source-review';
  id: string;
  ownerUserId: string;
  pdfSha256?: string;
  selection: SourceChoice;
  supplements?: Supplement[];
  citation?: PaperCitation;
  status: 'selected' | 'acquiring' | 'needs-upload' | 'ready' | 'failed';
  attempt?: string;
  title?: string;
  message?: string;
  versions: SourcePin[];
  selections: (SelectionInput & { id: string; source: SourcePin })[];
}
interface Paper {
  kind: 'paper-source';
  id: string;
  title: string;
  pdfSha256: string;
  extractedText: PaperPage[];
  acquisition: { method: string; deviceId: string; fileName?: string; resolvedUrl?: string };
}
type Ctx = Pick<AppContext, 'store' | 'authorizationService' | 'validator'>;
const reviewId = (actor: string, choice: SourceChoice) =>
  'PSR-' + contentHash([actor, choice]).slice(0, 48).toUpperCase();
const paperId = (id: string) => 'PAPER-' + id.slice(4);

export class PaperSourceReader {
  protected revisions: RecordRevisionService;
  constructor(protected ctx: Ctx) {
    this.revisions = new RecordRevisionService(ctx.store);
  }
  protected async record(actor: string, id: string) {
    const record = await this.ctx.store.get(id);
    const review = record?.payload as Review | undefined;
    if (
      !record ||
      record.schemaId !== reviewSchema ||
      review?.ownerUserId !== actor ||
      reviewId(actor, review.selection) !== id ||
      !(await this.ctx.authorizationService.canAccess(actor, 'read', record))
    )
      throw new SourceUnavailable();
    return { record, review };
  }

  async get(actor: string, id: string) {
    const { review } = await this.record(actor, id);
    if (review.versions.length) {
      const source = await this.ctx.store.get(paperId(id));
      if (!source || !(await this.ctx.authorizationService.canAccess(actor, 'read', source)))
        throw new SourceUnavailable();
    }
    return review;
  }

  async version(actor: string, id: string, version: string) {
    const review = await this.get(actor, id);
    const pin = review.versions.find((p) => p.revisionRef.id === version && p.id === paperId(id));
    if (!pin) throw new SourceUnavailable();
    const { payload } = await this.revisions.read(pin.revisionRef, pin.id);
    if (payload.sourceSchemaId !== sourceSchema || payload.contentHash !== pin.contentHash)
      throw new SourceUnavailable();
    return { pin, paper: payload.snapshot as unknown as Paper };
  }
}

export class PaperSourceWorkbench extends PaperSourceReader {
  constructor(
    ctx: Ctx,
    private blobs: Pick<ArtifactBlobStore, 'retainPaper' | 'readPaper'>,
    private fetcher: PaperFetch = fetchPaperResource,
  ) {
    super(ctx);
  }

  private decision<T>(actor: string, message: string, id: string, work: () => Promise<T>) {
    return retryRecordDecision(this.ctx.store, { actorId: actor, message, input: { id } }, work);
  }

  private async write(
    actor: string,
    schemaId: string,
    id: string,
    payload: Review | Paper,
    existing?: RecordEnvelope,
  ) {
    const envelope = { schemaId, recordId: id, payload };
    const { store, authorizationService } = this.ctx;
    if (
      existing &&
      (existing.schemaId !== schemaId || !(await authorizationService.canAccess(actor, 'write', existing)))
    )
      throw new SourceUnavailable();
    const result = existing
      ? await store.update({ envelope, expectedSha: token(existing)! })
      : await store.create({ envelope, visibilityLimit: 'creator-private' });
    if (!result.success || !result.envelope) throw new Error(result.error ?? 'Unable to save paper source.');
    if (
      !existing &&
      !(await authorizationService.ensureOwnerPolicy(result.envelope, actor, undefined, 'creator-private'))
    )
      throw new Error('Cannot establish private paper ownership.');
    return result.envelope;
  }

  async select(actor: string, input: SourceChoice, citation?: Review['citation']) {
    const selection = normalizeChoice(input),
      id = reviewId(actor, selection);
    await this.decision(actor, 'Select paper source', id, async () => {
      if (await this.ctx.store.exists(id)) {
        const { record, review } = await this.record(actor, id);
        if (citation && !review.citation)
          await this.write(actor, reviewSchema, id, { ...review, citation }, record);
        return id;
      }
      await this.write(actor, reviewSchema, id, {
        id,
        kind: 'paper-source-review',
        ownerUserId: actor,
        selection,
        ...(citation ? { citation, title: citation.title } : {}),
        status: 'selected',
        versions: [],
        selections: [],
      });
      return id;
    });
    return this.get(actor, id);
  }

  async metadata(actor: string, id: string, revision: string) {
    return (await this.version(actor, id, revision)).paper;
  }
  async attachSupplement(
    actor: string,
    id: string,
    name: string,
    url: string,
    bytes: Buffer,
    printed = false,
  ) {
    if (
      !bytes.length ||
      bytes.length > paperPolicy.maxPdfBytes ||
      !/\.(?:csv|tsv|txt|pdf|zip|gz|xlsx?|docx?|pptx?|png|jpe?g|tiff?|json|xml|fasta|fa|fastq|mp4|mov|r|sav|dta)$/i.test(
        name,
      )
    )
      throw new PaperInputError('Choose a supported supplement up to 50 MiB.');
    if (/\.pdf$/i.test(name)) validatePdfBytes(bytes, 'application/pdf');
    if (/\.(?:zip|xlsx|docx|pptx)$/i.test(name) && bytes.subarray(0, 2).toString() !== 'PK')
      throw new PaperInputError('Invalid archive.');
    return withRecordLock(this.ctx.store, 'paper-acquisition/' + id, async () => {
      await this.get(actor, id);
      const saved = {
        ...(printed ? { method: 'browser-print' as const } : {}),
        ...(await this.blobs.retainPaper(actor, bytes)),
        size: bytes.length,
        retrievedAt: new Date().toISOString(),
      };
      return this.decision(actor, 'Attach paper supplement', id, async () => {
        const { record, review } = await this.record(actor, id);
        const supplements = review.supplements ?? [];
        if (supplements.some((s) => s.saved?.sha256 === saved.sha256)) return id;
        const next = supplements.filter((s) => s.saved || s.url !== url || s.name !== name);
        if (
          next.length >= paperPolicy.maxSupplementFiles ||
          next.reduce((n, s) => n + (s.saved?.size ?? 0), bytes.length) > paperPolicy.maxSupplementBytes
        )
          throw new PaperInputError('Supplement storage limit reached.');
        await this.write(
          actor,
          reviewSchema,
          id,
          { ...review, supplements: [...next, { url, source: url, name, saved }] },
          record,
        );
        return id;
      });
    });
  }

  async supplement(actor: string, id: string, sha: string) {
    const review = await this.get(actor, id);
    const item = review.supplements?.find((s) => s.saved?.sha256 === sha);
    if (!item?.saved) throw new SourceUnavailable();
    const bytes = await this.blobs.readPaper(actor, item.saved.deviceId, sha, paperPolicy.maxPdfBytes);
    await this.get(actor, id);
    return bytes;
  }

  async pdf(actor: string, id: string, revision: string) {
    const { paper } = await this.version(actor, id, revision);
    const bytes = await this.blobs.readPaper(
      actor,
      paper.acquisition.deviceId,
      paper.pdfSha256,
      paperPolicy.maxPdfBytes,
    );
    await this.get(actor, id);
    return bytes;
  }

  // A DOI alone may be a reference to another work. Require the stored title too.
  async matchingAbstract(actor: string, doi: string, firstPage: string) {
    const id = reviewId(actor, normalizeChoice({ method: 'doi', value: doi }));
    if (!(await this.ctx.store.exists(id))) return;
    const review = await this.get(actor, id);
    const normalize = (s: string) =>
      s
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, '');
    const title = normalize(review.citation?.title ?? review.title ?? '');
    if (
      review.status === 'needs-upload' &&
      !review.versions.length &&
      review.citation?.abstract?.trim() &&
      title.length >= 24 &&
      normalize(firstPage).includes(title)
    )
      return id;
    return undefined;
  }

  async acquire(
    actor: string,
    id: string,
    upload?: Buffer,
    fileName?: string,
    original?: { url: string; bytes?: Buffer; missingOnly?: boolean; printed?: boolean },
    options?: { requests?: PaperRequest[]; email?: boolean; missingOnly?: boolean },
  ) {
    return withRecordLock(this.ctx.store, 'paper-acquisition/' + id, async () => {
      const review = await this.get(actor, id);
      if (upload && (original?.missingOnly || options?.missingOnly) && review.versions.length) {
        if (review.pdfSha256 === createHash('sha256').update(upload).digest('hex')) return review;
        throw new PaperInputError('A PDF has already been saved for this paper.');
      }
      if (!upload && review.selection.method === 'upload')
        throw new PaperInputError('Choose the selected PDF to upload.');
      if (upload) {
        if (upload.length > paperPolicy.maxPdfBytes) throw new PaperInputError('PDF is too large.');
        try {
          validatePdfBytes(upload, 'application/pdf');
        } catch {
          throw new PaperInputError('Choose a valid PDF file.');
        }
        if (
          review.selection.method === 'upload' &&
          createHash('sha256').update(upload).digest('hex') !== review.selection.value
        )
          throw new PaperInputError('The file differs from the selected upload.');
      }
      const attempt = randomUUID();
      let supplements = review.supplements ?? [];
      const checkpoint = (
        status: Review['status'],
        message?: string,
        title?: string,
        citation?: Review['citation'],
      ) =>
        this.decision(actor, 'Checkpoint paper acquisition', id, async () => {
          const { record, review: current } = await this.record(actor, id);
          if (status !== 'acquiring' && current.attempt !== attempt) return id;
          const next = { ...current, status, ...(title ? { title } : {}) };
          delete next.message;
          delete next.attempt;
          if (status === 'acquiring') next.attempt = attempt;
          if (message) next.message = message;
          if (supplements.length) next.supplements = supplements;
          Object.assign(next, withCitation(current.citation, citation));
          await this.write(actor, reviewSchema, id, next, record);
          return id;
        });
      await checkpoint('acquiring');
      try {
        const discovery = new PaperLinks(paperPolicy.maxSupplementFiles);
        const blocked = new Set<string>();
        const recordRequest = (url: string, accept: string, response: string) => {
          const host = URL.canParse(url) ? new URL(url).hostname : '';
          if (host && options?.requests && options.requests.length < 32)
            options.requests.push({
              host,
              request: accept.includes('application/pdf') ? 'document' : 'metadata',
              response,
            });
        };
        const fetch: PaperFetch = async (url, limit, accept) => {
          try {
            const resource = await this.fetcher(url, limit, accept);
            recordRequest(
              resource.url,
              accept,
              resource.bytes.subarray(0, 5).toString() === '%PDF-'
                ? 'PDF'
                : /html/i.test(resource.contentType)
                  ? 'HTML'
                  : 'received',
            );
            return resource;
          } catch (error) {
            recordRequest(
              url,
              accept,
              error instanceof Error ? (error.message.match(/HTTP \d{3}/)?.[0] ?? 'failed') : 'failed',
            );
            if (
              error instanceof Error &&
              /HTTP (403|429)/.test(error.message) &&
              accept.includes('application/pdf')
            )
              blocked.add(new URL(url).hostname);
            throw error;
          }
        };
        const remote = upload ? undefined : await acquireRemote(review.selection, fetch, discovery, original);
        if (!upload)
          supplements = await collectSupplements(
            discovery,
            supplements,
            this.fetcher,
            (b) => this.blobs.retainPaper(actor, b),
            paperPolicy,
          );
        const bytes = upload ?? remote?.pdf?.bytes;
        if (!bytes) {
          await checkpoint(
            'needs-upload',
            blocked.size
              ? 'Download declined by ' + [...blocked].join(', ') + '. Retry or attach a copy.'
              : remote?.title
                ? 'Publication found. An accessible PDF was unavailable. Upload a copy or retry.'
                : 'Could not retrieve a PDF. Upload a copy or retry.',
            remote?.title,
            remote?.citation,
          );
        } else {
          const hash = createHash('sha256').update(bytes).digest('hex');
          const sourceId = paperId(id);
          const stored = await this.ctx.store.get(sourceId);
          const current = stored?.payload as Paper | undefined;
          // Always verify/retain the bytes, including retries after an interrupted upload.
          const blob = await this.blobs.retainPaper(actor, bytes);
          const same = current?.pdfSha256 === hash && current.acquisition.deviceId === blob.deviceId;
          const extraction = same ? undefined : await extractPaper(bytes);
          await this.decision(actor, 'Publish reviewed paper source version', id, async () => {
            const { record, review: latest } = await this.record(actor, id);
            if (latest.attempt !== attempt) return id;
            const head = await this.ctx.store.get(sourceId);
            let source = head;
            if (source && !(await this.ctx.authorizationService.canAccess(actor, 'write', source)))
              throw new SourceUnavailable();
            if (!same || !source || token(head!) !== token(stored!)) {
              if (!extraction) throw new Error('The source changed. Retry acquisition.');
              const payload = {
                id: sourceId,
                kind: 'paper-source' as const,
                title: remote?.title ?? latest.title ?? fileName ?? review.selection.value,
                ...(review.selection.method === 'doi' ? { doi: review.selection.value } : {}),
                pdfSha256: hash,
                ...extraction,
                acquisition: {
                  method: upload
                    ? options?.email
                      ? 'email'
                      : original?.printed
                        ? 'browser-print'
                        : 'upload'
                    : review.selection.method,
                  deviceId: blob.deviceId,
                  ...(fileName ? { fileName } : {}),
                  ...(remote?.pdf
                    ? { resolvedUrl: durableUrl(remote.pdf.url) }
                    : upload && original?.url
                      ? { resolvedUrl: durableUrl(original.url) }
                      : {}),
                },
              };
              source = await this.write(actor, sourceSchema, sourceId, payload, head ?? undefined);
            }
            const revision = await this.revisions.capture(
              source,
              actor,
              'research-use',
              undefined,
              'creator-private',
            );
            const pin: SourcePin = {
              kind: 'record',
              type: 'paper-source',
              id: sourceId,
              revisionRef: revisionRef(revision.recordId),
              contentHash: revision.payload.contentHash,
            };
            const versions = [...latest.versions.filter((p) => p.revisionRef.id !== revision.recordId), pin];
            const next: Review = {
              ...latest,
              ...(supplements.length ? { supplements } : {}),
              ...withCitation(latest.citation, remote?.citation),
              status: 'ready',
              pdfSha256: hash,
              title: (source.payload as Paper).title,
              versions,
            };
            delete next.attempt;
            delete next.message;
            await this.write(actor, reviewSchema, id, next, record);
            return id;
          });
        }
      } catch (error) {
        await checkpoint(
          'failed',
          'Acquisition failed. The selected source is saved. Retry or upload a PDF.',
        );
        throw error;
      }
      return this.get(actor, id);
    });
  }

  async saveSelection(actor: string, id: string, revision: string, input: SelectionInput) {
    await this.decision(actor, 'Save paper evidence selection', id, async () => {
      const { paper, pin } = await this.version(actor, id, revision);
      let text: PaperSelection;
      let quote: string;
      try {
        text = selectPaperText(paper.extractedText, input.text);
        quote = reopenPaperText(paper.extractedText, text);
      } catch {
        throw new PaperInputError('Reselect the passage in this PDF revision.');
      }
      if (quote !== input.quote || (input.text.excerptHash && input.text.excerptHash !== text.excerptHash))
        throw new PaperInputError('The selected quote differs from the source.');
      const f = input.figure;
      if (
        f &&
        (!paper.extractedText.some((p) => p.pageNumber === f.page) || f.x + f.width > 1 || f.y + f.height > 1)
      )
        throw new PaperInputError('Select a figure inside a page of this PDF.');
      const { review, record } = await this.record(actor, id);
      const selection = { ...input, text, source: pin, id: contentHash([pin, text, input.figure]) };
      if (!review.selections.some((s) => s.id === selection.id))
        await this.write(
          actor,
          reviewSchema,
          id,
          { ...review, selections: [...review.selections, selection] },
          record,
        );
      return selection.id;
    });
    return this.get(actor, id);
  }
}
