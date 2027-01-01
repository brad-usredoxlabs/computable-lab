import { prepareRecordDecision } from '../transactions/recordOperation.js';
import { createHash } from 'node:crypto';
import type { RecordEnvelope, RecordStore } from '../store/types.js';
import { token } from '../revisions/RecordRevisionService.js';

export const WORKBENCH_SCHEMA = 'https://computable-lab.com/schema/computable-lab/protocol-source-workbench.schema.yaml';
export interface SourceRequest {
  task?: import('../agent-runtime/ProtocolTaskService.js').ProtocolTaskRequest;
  method: 'url' | 'upload' | 'existing'
  existingId?: string;
  url?: string;
  title?: string;
  vendor?: string;
  query?: string;
  fileName?: string;
  contentBase64?: string;
}
export type SourceSelection = Omit<SourceRequest, 'contentBase64' | 'task'> & { sha256?: string };
export interface SourceWorkbench {
  authoring?: ProtocolAuthoring;
  kind: 'protocol-source-workbench';
  recordId: string;
  runId: string;
  ownerUserId: string;
  selection: SourceSelection;
  fingerprint: string;
  status: 'acquiring' | 'ready' | 'needs-upload' | 'failed';
  sourceId?: string;
  error?: string;
}
export interface ProtocolAuthoring {
  sourceId: string;
  sourceToken: string;
  phase: 'extracting' | 'choosing' | 'drafting' | 'review' | 'failed';
  choices: Record<string, string>;
  candidateId?: string;
  candidateToken?: string;
  extractionVersion?: string;
  familyDraftId?: string;
  familyDraftToken?: string;
  lastRequestHash?: string;
  edited?: boolean;
  branchDraft?: import('./ProtocolWorkbenchProjection.js').ProtocolPreview;
  error?: string;
}
export interface AcquisitionResult {
  requiresUpload?: boolean;
  recordedArtifact?: { recordId: string };
  diagnostics?: Array<{ code: string; message: string }>;
  message?: string;
}
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

/** Owns acquisition receipts, not document extraction or protocol authoring.
 * The store performs the normal Ajv/lint validation on every checkpoint. */
export class ProtocolSourceWorkbench {
  private readonly pending = new Map<string, { fingerprint: string; result: Promise<SourceWorkbench> }>();
  constructor(
    private readonly store: RecordStore,
    private readonly visible: (actor: string, record: RecordEnvelope) => Promise<boolean> = async () => true,
  ) {}

  private id(actor: string, runId: string) { return `PSW-${hash(JSON.stringify([actor, runId])).slice(0, 24).toUpperCase()}`; }

  async get(actor: string, runId: string): Promise<SourceWorkbench | null> {
    const record = await this.store.get(this.id(actor, runId));
    const value = record?.payload as SourceWorkbench | undefined;
    if (!value) return null;
    if (value.ownerUserId !== actor || value.runId !== runId) throw new Error('Workbench identity mismatch');
    if (value.sourceId) {
      const source = await this.store.get(value.sourceId);
      if (!source || !(await this.visible(actor, source))) {
        const { sourceId: _unavailable, ...checkpoint } = value;
        return { ...checkpoint, status: 'failed', error: 'Selected source is unavailable. Choose another source.' };
      }
    }
    return value;
  }

  async acquire(actor: string, runId: string, request: SourceRequest, acquire: () => Promise<AcquisitionResult>, options?: { onlyIfEmpty: boolean }): Promise<SourceWorkbench> {

    const { contentBase64, ...fields } = request;
    const selection: SourceSelection = {
      ...fields,
      ...(contentBase64 ? { sha256: hash(Buffer.from(contentBase64, 'base64')) } : {}),
    };
    // Query/title spelling does not change source identity.
    const fingerprint = hash(JSON.stringify([selection.method, selection.existingId ?? selection.url ?? '', selection.sha256 ?? '']));
    const recordId = this.id(actor, runId);
    const active = this.pending.get(recordId);
    if (active) {
      if (active.fingerprint !== fingerprint) throw new Error('Source acquisition is already in progress');
      return active.result;
    }
    // Coalesce before opening a transaction so duplicate requests share the
    // same publication, including the commit acknowledgement.
    const perform = () => this.perform(actor, runId, recordId, fingerprint, selection, acquire, options?.onlyIfEmpty);
    const result = this.store.transactionRequest && !this.store.activeTransaction?.() && !this.store.preparingRecords?.()
      ? prepareRecordDecision(this.store, { input: {actor,runId,request,acquire}, message:'ProtocolSourceWorkbench.acquire', actorId:actor }, perform)
      : perform();
    this.pending.set(recordId, { fingerprint, result });
    try { return await result; }
    finally { this.pending.delete(recordId); }
  }

  private async save(value: SourceWorkbench): Promise<SourceWorkbench> {
    const prior = await this.store.get(value.recordId);
    const envelope = { ...prior, recordId: value.recordId, schemaId: WORKBENCH_SCHEMA, payload: value };
    const result = prior
      ? await this.store.update({ envelope, ...(token(prior) ? { expectedSha: token(prior)! } : {}), actor: value.ownerUserId })
      : await this.store.create({ envelope });
    if (!result.success) throw new Error(result.error ?? JSON.stringify(result.validation ?? result.lint));
    return value;
  }

  private async perform(actor: string, runId: string, recordId: string, fingerprint: string, selection: SourceSelection, acquire: () => Promise<AcquisitionResult>, onlyIfEmpty?: boolean) {
    const prior = await this.get(actor, runId);
    if (prior?.fingerprint === fingerprint && prior.status === 'ready') return prior;
    if (onlyIfEmpty && prior) throw new Error('A source was selected in the meantime. Review the current draft first.');
    if (selection.method === 'existing') {
      const source = selection.existingId && await this.store.get(selection.existingId);
      if (!source || (source.payload as {kind?:string}).kind !== 'vendor-pdf' || !await this.visible(actor, source))
        throw new Error('Selected source is unavailable. Choose another source.');
      return this.save({ kind: 'protocol-source-workbench', recordId, runId, ownerUserId: actor,
        selection, fingerprint, status: 'ready', sourceId: source.recordId });
    }
    const checkpoint: SourceWorkbench = { kind: 'protocol-source-workbench', recordId, runId, ownerUserId: actor, selection, fingerprint, status: 'acquiring' };
    await this.save(checkpoint);
    let completed: SourceWorkbench;
    try {
      // Recover bytes saved before a lost response/checkpoint, including after
      // process restart. Exa text fallback has no stored file and is excluded.
      const records = selection.sha256
        ? [await this.store.get(`VPDF-${selection.sha256.slice(0, 12).toUpperCase()}`)]
        : await this.store.list({ kind: 'vendor-pdf' });
      let source: RecordEnvelope | undefined;
      for (const record of records) {
        const payload = record?.payload as { file?: { stored_path?: string; sha256?: string }; source?: { url?: string } } | undefined;
        if (record && payload?.file?.stored_path && (selection.sha256 ? payload.file.sha256 === selection.sha256 : payload.source?.url === selection.url)
          && await this.visible(actor, record)) { source = record; break; }
      }
      if (source) {
        completed = { ...checkpoint, status: 'ready', sourceId: source.recordId };
      } else {
        const response = await acquire();
        const blocked = response.diagnostics?.find(item => item.code === 'EXA_TEXT_FALLBACK');
        if (blocked || response.requiresUpload) {
          completed = { ...checkpoint, status: 'needs-upload', error: blocked?.message ?? response.message ?? 'Download blocked. Open the source in your browser, then upload the document.' };
        } else {
          const id = response.recordedArtifact?.recordId;
          const record = id ? await this.store.get(id) : null;
          if (!record || !(await this.visible(actor, record))) throw new Error(response.message ?? 'The source document was not saved');
          completed = { ...checkpoint, status: 'ready', sourceId: record.recordId };
        }
      }
    } catch (error) {
      completed = { ...checkpoint, status: 'failed', error: error instanceof Error ? error.message : 'Source acquisition failed' };
    }
    // A checkpoint write failure must propagate. Do not disguise a missing
    // receipt as a successful acquisition; the next retry can recover bytes.
    return this.save(completed);
  }
}
