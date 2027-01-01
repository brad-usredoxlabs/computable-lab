// Authenticated host only. Authoring, replaying CLL text and model tools never call this writer.
import { z } from 'zod';
import type { AppContext } from '../server.js';
import {
  loadOperationConsentPolicy,
  CONSENT_SCHEMA,
  type OperationConsentPolicy,
} from '../policy/OperationConsent.js';
import { contentHash, token } from '../revisions/RecordRevisionService.js';
import { transactionId } from '../transactions/contract.js';
import { recordDecision, recoverRecordDecision } from '../transactions/recordOperation.js';
import { AuthorizationService } from '../security/AuthorizationService.js';
import { currentReadActor, type SourceReadService } from '../security/SourceReadService.js';
import { withDesignRecords, type DesignRecordView } from '../security/DesignRecordView.js';
import { designReadOnly, provisionalId } from '../security/ProvisionalBoundary.js';
import {
  metadataSchema,
  provisionalRevision,
  provenancePolicy,
  scopeKeys,
  type Scope,
  type ProvisionalHost,
  type ProvisionalMetadata,
} from '../security/ProvisionalRecords.js';
import { installedContext } from './author.js';
import { sourceTools } from './source.js';
import * as parser from './index.js';
import * as resolver from './resolve.js';

const tools = sourceTools(parser, resolver);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const requestKey = z
  .string()
  .min(1)
  .max(256)
  .refine((s) => s.trim() === s);
const createInput = z.object({ requestKey, source: z.string().min(1).max(65536), revision: hash }).strict();
const discardInput = z
  .object({ requestKey, recordId: z.string().regex(provisionalId), revision: hash })
  .strict();
const envelope = z
  .object({
    recordId: z.string().regex(provisionalId),
    schemaId: z.literal('https://computable-lab.com/schema/computable-lab/material.schema.yaml'),
    payload: z
      .object({ kind: z.literal('material'), id: z.string(), name: z.string(), domain: z.string() })
      .strict(),
    provisional: z.custom<ProvisionalMetadata>((v) => !!v && typeof v === 'object'),
  })
  .strict();
const priorSchema = z
  .object({
    record: envelope,
    revision: hash,
    operation: z.enum(['edit', 'renew', 'archive', 'discard']),
    at: z.string().datetime(),
    transactionId: z.string(),
  })
  .strict();
const stateSchema = z
  .object({
    version: z.literal(1),
    scope: hash,
    history: z.array(priorSchema).optional(),
    entries: z.array(z.object({ record: envelope, revision: hash }).strict()),
  })
  .strict();
type State = z.infer<typeof stateSchema>;
type Context = Pick<AppContext, 'store' | 'repoAdapter' | 'validator'>;
export type MaterialHost = Omit<ProvisionalHost, 'countInDesign' | 'recordId'> & {
  permissionRevision: string;
  // Supplied only by the authenticated host, never by the generated document.
  protectedFields?: (id: string) => readonly string[];
  retention?: (id: string) => {
    held: boolean;
    pinned: boolean;
    open: boolean;
    mayRenew: boolean;
    archiveAfterHours: number;
  };

  // Consult the current design, including any live derived objectives, before discard.
  inUse: (recordId: string) => boolean;
};
type Receipt = {
  operation: 'create' | 'discard' | 'renew' | 'archive' | 'edit';
  recordId: string;
  revision: string;
  transactionId: string;
  candidates: string[];
};
function refuse(): never {
  throw new Error('Provisional material operation unavailable or stale.');
}
function partition({ installationId, projectId, designId }: Scope) {
  return contentHash({ installationId, projectId, designId });
}
function scopeOf(host: Scope) {
  return Object.fromEntries(scopeKeys.map((k) => [k, host[k]]));
}
function label(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function canArchive(host: MaterialHost, id: string, expiresAt: string) {
  const policy = host.retention?.(id);
  return (
    policy &&
    policy.open === false &&
    policy.held === false &&
    policy.pinned === false &&
    host.inUse(id) === false &&
    Number.isFinite(policy.archiveAfterHours) &&
    policy.archiveAfterHours >= 0 &&
    Date.parse(expiresAt) + policy.archiveAfterHours * 3600000 <= host.now.getTime()
  );
}
export class ProvisionalMaterialService {
  constructor(
    private readonly ctx: Context,
    private readonly current: () => MaterialHost | undefined,
    private readonly policy: () => OperationConsentPolicy = () => loadOperationConsentPolicy(ctx),
  ) {}

  private access(write: boolean) {
    const host = this.current(),
      actor = currentReadActor(),
      policy = this.policy();
    const rule = policy.provisionalRecords;
    if (
      !host ||
      !actor ||
      actor.userId !== host.userId ||
      actor.allowedRecordIds ||
      !host.permissionRevision ||
      !this.ctx.validator.validate(policy, CONSENT_SCHEMA).valid ||
      !rule?.enabled ||
      !rule.material.consumers.includes(host.consumer) ||
      host.grant?.operation !== 'propose-provisional' ||
      host.grant.kind !== 'material' ||
      scopeKeys.some((k) => !host[k]?.trim() || host.grant?.[k] !== host[k]) ||
      !Number.isFinite(host.now.getTime()) ||
      (write && (host.consumer !== 'design' || designReadOnly.getStore()))
    )
      return refuse();
    const scope = partition(host);
    return {
      host,
      policy,
      scope,
      stamp: contentHash({
        scope: scopeOf(host),
        consumer: host.consumer,
        permission: host.permissionRevision,
        policy,
        model: host.modelRevision,
        sources: host.sources,
      }),
    };
  }

  private async load(scope: string, staged: boolean): Promise<State> {
    const repo = staged ? this.ctx.store.transactionRepository() : this.ctx.repoAdapter;
    if (!repo) return refuse();
    const file = await repo.getFile('.computable/provisional/' + scope + '.json');
    if (!file) return { version: 1, scope, entries: [] };
    const state = stateSchema.parse(JSON.parse(file.content));
    if (state.scope !== scope) return refuse();
    const seen = new Set<string>();
    for (const { record, revision } of state.entries) {
      if (
        seen.has(record.recordId) ||
        record.payload.id !== record.recordId ||
        contentHash(record) !== revision ||
        !this.ctx.validator.validate(record.provisional, metadataSchema).valid ||
        partition(record.provisional) !== scope ||
        !this.ctx.validator.validate(record.payload, record.schemaId).valid
      )
        return refuse();
      seen.add(record.recordId);
    }
    for (const { record, revision } of state.history ?? []) {
      if (
        contentHash(record) !== revision ||
        record.payload.id !== record.recordId ||
        !this.ctx.validator.validate(record.provisional, metadataSchema).valid ||
        partition(record.provisional) !== scope ||
        !this.ctx.validator.validate(record.payload, record.schemaId).valid
      )
        return refuse();
    }
    return state;
  }

  async read<T>(
    sources: SourceReadService,
    permanentIds: string[],
    read: (view: DesignRecordView) => T | Promise<T>,
  ) {
    const { scope, stamp } = this.access(false);
    const state = await this.load(scope, false);
    const result = await withDesignRecords(
      this.ctx,
      sources,
      () => {
        const { host, policy, stamp: live } = this.access(false);
        if (live !== stamp) return undefined;
        return { ...host, policy, purpose: host.consumer, permanentIds, working: state.entries };
      },
      read,
    );
    if (
      contentHash(await this.load(scope, false)) !== contentHash(state) ||
      this.access(false).stamp !== stamp
    )
      return refuse();
    return result;
  }

  // Host selects a relationship in its current document. No model-supplied
  // payload, grant, identity or revision is accepted as evidence.
  async bindDependency(
    sources: SourceReadService,
    currentSource: () => string,
    link: { objective: string; field: string; revision: string },
  ) {
    const { host, stamp, policy } = this.access(true);
    const context = installedContext(false);
    const source = currentSource();
    const result = tools.resolveSource(source, context);
    if (
      result.revision !== link.revision ||
      result.project ||
      result.diagnostics.some((d) => d.severity === 'error') ||
      result.objectives.some((o) => o.design.kind !== 'design')
    )
      return refuse();
    const o = result.objectives.find((item) => item.objective === link.objective) ?? refuse();
    const matches = resolver.planObjective(o).review.provisional.filter((c) => c.field === link.field);
    const candidate = matches[0];
    if (!candidate || matches.length !== 1 || host.sources.domain?.origin !== 'inferred') return refuse();
    const { name, domain } = candidate;
    // Require exact agreement on scope, concept, evidence, model and policy.
    // Independent objectives can reuse the identity even after unrelated edits.
    const identity = contentHash({
      scope: scopeOf(host),
      name,
      domain,
      claims: host.sources,
      model: host.modelRevision,
      policy: provenancePolicy(policy),
    });
    const check = () => {
      if (this.access(true).stamp !== stamp || currentSource() !== source) refuse();
    };
    const receipt = await this.decide(
      'dependency/' + identity,
      { operation: 'create', fields: { name, domain }, revision: identity },
      check,
    );
    check();
    // A historical receipt cannot revive an expired or discarded record.
    const row = await this.read(sources, [], (view) => view.get(view.preview(), receipt.recordId));
    check();
    if (!row || row.revision !== receipt.revision || !row.record.provisional) return refuse();
    return {
      ...candidate,
      status: 'provisional',
      recordId: receipt.recordId,
      recordRevision: row.revision,
      designRevision: result.revision,
      expiresAt: row.record.provisional.expiresAt,
      claims: row.record.provisional.claims,
      permanentUse: false,
    };
  }

  // A downstream consumer checks its host-held link immediately before reuse.
  // Recheck the document on both sides of the asynchronous scope read.
  async dependencyCurrent(
    sources: SourceReadService,
    currentSource: () => string,
    link: Awaited<ReturnType<ProvisionalMaterialService['bindDependency']>>,
  ) {
    const source = currentSource();
    const result = tools.resolveSource(source, installedContext(false));
    if (result.revision !== link.designRevision) return false;
    const objective = result.objectives.find((o) => o.objective === link.objective);
    if (
      !objective ||
      !resolver
        .planObjective(objective)
        .review.provisional.some(
          (c) => c.field === link.field && c.name === link.name && c.domain === link.domain,
        )
    )
      return false;
    const row = await this.read(sources, [], (view) => view.get(view.preview(), link.recordId));
    const parsed = envelope.safeParse(row?.record);
    return (
      parsed.success &&
      currentSource() === source &&
      row?.revision === link.recordRevision &&
      parsed.data.payload.name === link.name &&
      parsed.data.payload.domain === link.domain
    );
  }

  // The design host owns both callbacks. No provisional ID from a browser
  // or a generated INSERT is sufficient to establish this relationship.
  async promotionOrigin(
    sources: SourceReadService,
    currentSource: () => string,
    link: Awaited<ReturnType<ProvisionalMaterialService['bindDependency']>>,
  ) {
    const { host, stamp } = this.access(true);
    if (!(await this.dependencyCurrent(sources, currentSource, link))) return refuse();
    const row = await this.read(sources, [], (view) => view.get(view.preview(), link.recordId));
    const meta = row?.record.provisional;
    if (!meta || row?.revision !== link.recordRevision) return refuse();
    for (const claim of Object.values(meta.claims)) {
      if (claim.origin !== 'reference') continue;
      const source = await this.ctx.store.get(claim.sourceId);
      if (
        !source ||
        token(source) !== claim.sourceRevision ||
        !(await new AuthorizationService(this.ctx.store).canAccess(host.userId, 'read', source))
      )
        return refuse();
    }
    if (this.access(true).stamp !== stamp) return refuse();
    const { recordId, recordRevision, designRevision, objective, field, name, domain } = link;
    return {
      recordId,
      recordRevision,
      designRevision,
      objective,
      field,
      name,
      domain,
      scope: scopeOf(host),
      expiresAt: meta.expiresAt,
      claims: meta.claims,
    };
  }

  async create(input: unknown) {
    const { source, revision, requestKey } = createInput.parse(input);
    if (Buffer.byteLength(source) > 65536) return refuse();
    const context = installedContext(false);
    const resolved = tools.resolveSource(source, context);
    const objective = resolved.objectives[0];
    if (
      !objective ||
      resolved.revision !== revision ||
      !resolved.complete ||
      resolved.navigation.length ||
      resolved.project ||
      resolved.objectives.length !== 1
    )
      return refuse();
    const plan = resolver.planObjective(objective);
    if (
      !('supplied' in plan) ||
      plan.operation !== 'INSERT PROVISIONAL' ||
      plan.target !== 'material' ||
      !plan.ready
    )
      return refuse();
    return this.decide(requestKey, { operation: 'create', fields: plan.supplied, revision });
  }

  async change(input: unknown) {
    const { source, revision, requestKey } = createInput.parse(input);
    const result = tools.resolveSource(source, installedContext(false));
    if (
      result.revision !== revision ||
      !result.complete ||
      result.objectives.length !== 1 ||
      result.navigation.length ||
      result.project
    )
      return refuse();
    const plan = resolver.planObjective(result.objectives[0]!);
    if (
      !('change' in plan) ||
      !plan.change ||
      !plan.ready ||
      plan.target !== 'material' ||
      plan.change.record.form !== 'key'
    )
      return refuse();
    const recordId = plan.change.record.value;
    const pin = { recordId, revision: plan.change.expected };
    if (plan.operation === 'RETIRE PROVISIONAL') return this.discard({ ...pin, requestKey });
    if (plan.operation !== 'UPDATE PROVISIONAL') return refuse();
    if (!provisionalId.test(recordId)) {
      // An experimental variation copies only the allowed concept fields.
      const { host, stamp } = this.access(true);
      const base = await this.ctx.store.get(recordId);
      if (
        !base ||
        token(base) !== pin.revision ||
        !(await new AuthorizationService(this.ctx.store).canAccess(host.userId, 'read', base))
      )
        return refuse();
      const payload = base.payload as Record<string, unknown>;
      if (
        payload.kind !== 'material' ||
        typeof payload.name !== 'string' ||
        typeof payload.domain !== 'string'
      )
        return refuse();
      for (const key of ['name', 'domain'] as const) {
        const claim = host.sources[key];
        if (
          !claim ||
          (!Object.hasOwn(plan.supplied, key) &&
            (claim.origin !== 'reference' ||
              claim.sourceId !== recordId ||
              claim.sourceRevision !== pin.revision))
        )
          return refuse();
      }
      if (stamp !== this.access(true).stamp) return refuse();
      return this.decide(requestKey, {
        operation: 'create',
        revision,
        fields: { name: payload.name, domain: payload.domain, ...plan.supplied },
        base: pin,
      });
    }
    return this.decide(requestKey, { ...pin, operation: 'edit', fields: plan.supplied });
  }

  async renew(input: unknown) {
    const { requestKey, ...pin } = discardInput.parse(input);
    return this.decide(requestKey, { ...pin, operation: 'renew' });
  }

  async history(id: string) {
    const { host, scope, stamp, policy } = this.access(false);
    const state = await this.load(scope, false);
    if (this.access(false).stamp !== stamp) return refuse();
    const visible = (r: State['entries'][number]) =>
      r.record.recordId === id && scopeKeys.every((k) => r.record.provisional[k] === host[k]);
    const history = (state.history ?? []).filter(visible);
    const current = state.entries.find(
      (r) => visible(r) && r.record.provisional.policyRevision === provisionalRevision(policy),
    );
    if (!history.length && !current) return refuse();
    const expired = current && Date.parse(current.record.provisional.expiresAt) <= host.now.getTime();
    return {
      history,
      current: expired ? undefined : current,
      dependent: host.inUse(id),
      retention: host.retention?.(id),
      expired,
    };
  }

  async cleanup() {
    const { host, scope, stamp } = this.access(true);
    const state = await this.load(scope, false);
    const archived: Receipt[] = [],
      preserved: string[] = [];
    for (const entry of state.entries) {
      const m = entry.record.provisional;
      if (!scopeKeys.every((k) => m[k] === host[k]) || Date.parse(m.expiresAt) > host.now.getTime()) continue;
      const recordId = entry.record.recordId,
        revision = entry.revision;
      const current = this.access(true);
      if (current.stamp !== stamp) return refuse();
      if (!canArchive(current.host, recordId, m.expiresAt)) {
        preserved.push(recordId);
        continue;
      }
      archived.push(await this.decide('archive/' + revision, { operation: 'archive', recordId, revision }));
    }
    if (this.access(true).stamp !== stamp) return refuse();
    return { archived, preserved };
  }

  async discard(input: unknown) {
    const { requestKey, recordId, revision } = discardInput.parse(input);
    return this.decide(requestKey, { operation: 'discard', recordId, revision });
  }

  private async decide(
    key: string,
    change:
      | {
          operation: 'create';
          fields: Record<string, string>;
          revision: string;
          base?: { recordId: string; revision: string };
        }
      | { operation: 'edit'; fields: Record<string, string>; recordId: string; revision: string }
      | { operation: 'renew' | 'archive'; recordId: string; revision: string }
      | { operation: 'discard'; recordId: string; revision: string },
    validateLink?: () => void,
  ): Promise<Receipt> {
    const { store } = this.ctx;
    if (!store.transactionRequest || store.activeTransaction() || store.preparingRecords()) return refuse();
    const { host, policy, scope, stamp } = this.access(true);
    if (policy.provisionalRecords?.writesPaused) return refuse();
    const operationId = 'provisional/' + scope + '/' + contentHash(key);
    const operation = {
      actorId: host.userId,
      operationId,
      message: 'Record provisional material decision',
      input: {
        change,
        scope: scopeOf(host),
        ...(change.operation === 'create' || change.operation === 'edit'
          ? { sources: host.sources, model: host.modelRevision }
          : {}),
      },
    };
    const live = () => {
      validateLink?.();
      const access = this.access(true);
      if (access.stamp !== stamp || access.policy.provisionalRecords?.writesPaused) return refuse();
      return access.host;
    };
    const work = async (): Promise<Receipt> => {
      const state = await this.load(scope, true);
      const now = live().now;
      const active = state.entries.filter((e) => Date.parse(e.record.provisional.expiresAt) > now.getTime());
      const policyRevision = provisionalRevision(policy);
      const owned = active.filter(
        (e) =>
          scopeKeys.every((k) => e.record.provisional[k] === host[k]) &&
          e.record.provisional.policyRevision === policyRevision &&
          Date.parse(e.record.provisional.createdAt) <= now.getTime(),
      );
      const transaction = store.activeTransaction() ?? refuse();
      const receipt = {
        operation: change.operation,
        transactionId: transactionId(transaction),
        candidates: [] as string[],
      };
      let entry: State['entries'][number];
      let previousExpiry = 0;
      if (change.operation === 'create' && change.base) {
        const source = await store.get(change.base.recordId);
        if (
          !source ||
          token(source) !== change.base.revision ||
          !(await new AuthorizationService(store).canAccess(host.userId, 'read', source))
        )
          return refuse();
      }
      if (change.operation === 'create' || change.operation === 'edit') {
        for (const claim of Object.values(host.sources)) {
          if (claim.origin !== 'reference') continue;
          const source = await store.get(claim.sourceId);
          if (
            !source ||
            token(source) !== claim.sourceRevision ||
            !(await new AuthorizationService(store).canAccess(host.userId, 'read', source))
          )
            return refuse();
        }
      }
      if (change.operation === 'create') {
        const recordId = 'MAT-PROV-' + contentHash({ scope, actor: host.userId, key }).toUpperCase();
        if (state.entries.some((e) => e.record.recordId === recordId)) return refuse();
        const decision = AuthorizationService.assessProvisional(
          this.ctx,
          policy,
          { ...host, now, countInDesign: active.length, recordId },
          { kind: 'material', fields: change.fields },
        );
        if (decision.status !== 'eligible') return refuse();
        const record = envelope.parse(decision.preview);
        if (change.base) {
          record.provisional.variationOf = change.base;
          if (!this.ctx.validator.validate(record.provisional, metadataSchema).valid) return refuse();
        }
        if (!(await store.lint(record)).valid) return refuse();
        entry = { record, revision: contentHash(record) };
        receipt.candidates = owned
          .filter((e) => label(e.record.payload.name) === label(record.payload.name))
          .map((e) => e.record.recordId);
        state.entries.push(entry);
      } else {
        const pool =
          change.operation === 'archive'
            ? state.entries.filter((e) => scopeKeys.every((k) => e.record.provisional[k] === host[k]))
            : owned;
        entry =
          pool.find((e) => e.record.recordId === change.recordId && e.revision === change.revision) ??
          refuse();
        const prior = structuredClone(entry);
        (state.history ??= []).push({
          ...prior,
          at: now.toISOString(),
          operation: change.operation,
          transactionId: receipt.transactionId,
        });
        const meta = entry.record.provisional;
        if (change.operation === 'edit') {
          for (const [key, value] of Object.entries(change.fields)) {
            if (key !== 'name' && key !== 'domain') return refuse();
            const claim = host.sources[key];
            if (
              !claim ||
              meta.claims[key].origin === 'scientist' ||
              !value.trim() ||
              !policy.provisionalRecords!.material.fields.includes(key)
            )
              return refuse();
            entry.record.payload[key] = value;
            meta.claims[key] = { ...claim, standing: 'unverified' };
          }
          meta.modelRevision = host.modelRevision;
          if (
            !this.ctx.validator.validate(meta, metadataSchema).valid ||
            !this.ctx.validator.validate(entry.record.payload, entry.record.schemaId).valid ||
            !(await store.lint(entry.record)).valid
          )
            return refuse();
          entry.revision = contentHash(entry.record);
          if (entry.revision === prior.revision) return refuse();
        } else if (change.operation === 'renew') {
          previousExpiry = Date.parse(meta.expiresAt);
          if (now.getTime() <= Date.parse(meta.renewedAt ?? meta.createdAt)) return refuse();
          meta.renewedAt = now.toISOString();
          meta.expiresAt = new Date(
            now.getTime() + policy.provisionalRecords!.material.retentionHours * 3600000,
          ).toISOString();
          entry.revision = contentHash(entry.record);
        } else state.entries = state.entries.filter((e) => e !== entry);
      }
      const verify = () => {
        const current = live(),
          id = entry.record.recordId,
          meta = entry.record.provisional;
        if (change.operation === 'archive') {
          if (!canArchive(current, id, meta.expiresAt)) refuse();
          return;
        }
        if (
          Date.parse(meta.createdAt) > current.now.getTime() ||
          Date.parse(meta.expiresAt) <= current.now.getTime()
        )
          refuse();
        if (
          change.operation === 'renew' &&
          (current.now.getTime() >= previousExpiry || current.retention?.(id)?.mayRenew !== true)
        )
          refuse();
        if (
          change.operation === 'edit' &&
          (!current.protectedFields ||
            Object.keys(change.fields).some((k) => current.protectedFields!(id).includes(k)))
        )
          refuse();
        if (change.operation === 'discard') {
          const r = current.retention?.(id);
          if (current.inUse(id) !== false || r?.held || r?.open || r?.pinned) refuse();
        }
      };
      verify();
      await store.stageProvisionalScope(scope, JSON.stringify(state) + '\n', verify);
      return { ...receipt, recordId: entry.record.recordId, revision: entry.revision };
    };
    let result: Receipt;
    try {
      result = await recordDecision(store, operation, work);
    } catch (error) {
      // Two callers can miss the initial receipt lookup before either publishes.
      // Recover only a matching committed fingerprint, never resubmit a changed plan.
      if (!(error instanceof Error && 'transaction' in error)) throw error;
      // A failed post-commit provenance follow-up must still reach the host.
      const outcome = error.transaction;
      if (
        !outcome ||
        typeof outcome !== 'object' ||
        !('status' in outcome) ||
        outcome.status !== 'not-committed'
      )
        throw error;
      live();
      const recovered = await recoverRecordDecision<Receipt>(store, operation);
      if (!recovered.found) throw error;
      result = recovered.value;
    }
    live();
    return result;
  }
}
