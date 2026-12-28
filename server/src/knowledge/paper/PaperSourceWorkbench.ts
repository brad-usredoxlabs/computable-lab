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
interface Review {
  kind: 'paper-source-review';
  id: string;
  ownerUserId: string;
  selection: SourceChoice;
  citation?: {
    source: 'europepmc';
    retrievedAt: string;
    title: string;
    authors: string;
    journal: string;
    year: string;
    pmid: string;
    pmcid: string;
    url: string;
    abstract: string;
  };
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

  async acquire(actor: string, id: string, upload?: Buffer, fileName?: string) {
    return withRecordLock(this.ctx.store, 'paper-acquisition/' + id, async () => {
      const review = await this.get(actor, id);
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
      const checkpoint = (status: Review['status'], message?: string, title?: string) =>
        this.decision(actor, 'Checkpoint paper acquisition', id, async () => {
          const { record, review: current } = await this.record(actor, id);
          if (status !== 'acquiring' && current.attempt !== attempt) return id;
          const next = { ...current, status, ...(title ? { title } : {}) };
          delete next.message;
          delete next.attempt;
          if (status === 'acquiring') next.attempt = attempt;
          if (message) next.message = message;
          await this.write(actor, reviewSchema, id, next, record);
          return id;
        });
      await checkpoint('acquiring');
      try {
        const remote = upload ? undefined : await acquireRemote(review.selection, this.fetcher);
        const bytes = upload ?? remote?.pdf?.bytes;
        if (!bytes) {
          await checkpoint(
            'needs-upload',
            remote?.title
              ? 'Publication found. An accessible PDF was unavailable. Upload a copy or retry.'
              : 'Could not retrieve a PDF. Upload a copy or retry.',
            remote?.title,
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
                  method: upload ? 'upload' : review.selection.method,
                  deviceId: blob.deviceId,
                  ...(fileName ? { fileName } : {}),
                  ...(remote?.pdf ? { resolvedUrl: remote.pdf.url } : {}),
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
              status: 'ready',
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
