import type { AppContext } from '../server.js';
import type { SourcePin } from '../provenance/types.js';
import {
  contentHash,
  object,
  RecordRevisionService,
  revisionRef,
} from '../revisions/RecordRevisionService.js';
import { SourceUnavailable } from '../retrieval/types.js';
import { retryRecordDecision } from '../transactions/recordOperation.js';
import type { RecordEnvelope } from '../types/RecordEnvelope.js';

export const schemaBase = 'https://computable-lab.com/schema/computable-lab/';
export const recordId = (prefix: string, ...values: unknown[]) =>
  prefix + '-' + contentHash(values).slice(0, 32);
export function invalid(message: string): never {
  throw Object.assign(new Error(message), { status: 422 });
}
/** A transaction freezes source heads and records every exact revision used in a decision. */
export class KnowledgeRecords {
  readonly revisions: RecordRevisionService;
  readonly inputs = new Map<string, SourcePin>();
  constructor(
    readonly ctx: AppContext,
    readonly actor: string,
  ) {
    this.revisions = new RecordRevisionService(ctx.store, undefined, actor);
  }
  async current(kind: string, id: string, action: 'read' | 'write' = 'read') {
    const r = await this.ctx.store.get(id);
    if (
      !r ||
      r.schemaId !== schemaBase + kind + '.schema.yaml' ||
      !(await this.ctx.authorizationService.canAccess(this.actor, action, r))
    )
      throw new SourceUnavailable();
    return r;
  }
  async capture(record: RecordEnvelope): Promise<SourcePin> {
    const revision = await this.revisions.capture(
      record,
      this.actor,
      'research-use',
      undefined,
      'creator-private',
    );
    const pin: SourcePin = {
      kind: 'record',
      type: String(object(record.payload).kind),
      id: record.recordId,
      revisionRef: revisionRef(revision.recordId),
      contentHash: revision.payload.contentHash,
    };
    this.inputs.set(pin.revisionRef.id, pin);
    return pin;
  }
  async resolve(pin: SourcePin, kind = pin?.type) {
    if (!pin || pin.type !== kind || !pin.revisionRef?.id) throw new SourceUnavailable();
    const rev = await this.revisions.read(pin.revisionRef, pin.id);
    if (!(await this.ctx.authorizationService.canAccess(this.actor, 'read', rev)))
      throw new SourceUnavailable();
    if (
      rev.payload.contentHash !== pin.contentHash ||
      rev.payload.sourceSchemaId !== schemaBase + kind + '.schema.yaml'
    )
      throw new SourceUnavailable();
    this.inputs.set(pin.revisionRef.id, pin);
    return rev.payload.snapshot;
  }
  async head(kind: string, id: string) {
    return this.capture(await this.current(kind, id));
  }
  async save(kind: string, id: string, fields: Record<string, unknown>) {
    if (!this.ctx.store.activeTransaction?.())
      throw new Error('Knowledge records require a record transaction.');
    const payload = { kind, id, ...fields },
      existing = await this.ctx.store.get(id);
    if (existing) {
      await this.current(kind, id);
      if (contentHash(existing.payload) !== contentHash(payload))
        invalid('An immutable knowledge record has changed.');
      return this.capture(existing);
    }
    const saved = await this.ctx.store.create({
      envelope: { schemaId: schemaBase + kind + '.schema.yaml', recordId: id, payload },
      visibilityLimit: 'creator-private',
    });
    if (!saved.success || !saved.envelope)
      invalid(
        [
          kind,
          saved.error,
          ...(saved.lint?.violations ?? []).map((v) => v.message),
          ...(saved.validation?.errors ?? []).map((e) => e.message),
        ]
          .filter(Boolean)
          .join(' · '),
      );
    await this.ctx.authorizationService.ensureOwnerPolicy(
      saved.envelope,
      this.actor,
      undefined,
      'creator-private',
    );
    return this.capture(saved.envelope);
  }
  decision<T>(verb: string, input: unknown, work: () => Promise<T>) {
    return retryRecordDecision(
      this.ctx.store,
      {
        actorId: this.actor,
        operationId: verb + '/' + contentHash([this.actor, input]),
        input,
        message: verb,
      },
      () => {
        this.inputs.clear();
        return work();
      },
    );
  }
}
