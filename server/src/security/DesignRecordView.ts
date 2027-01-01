// Server only. No store handle or unfiltered collection escapes the view.
import { currentReadActor, retrievalPolicy, type SourceReadService } from './SourceReadService.js';
import { designReadOnly } from './ProvisionalBoundary.js';
import type { AppContext } from '../server.js';
import type { RecordEnvelope } from '../types/RecordEnvelope.js';
import type { OperationConsentPolicy } from '../policy/OperationConsent.js';
import { CONSENT_SCHEMA } from '../policy/OperationConsent.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { collectRefMatches } from '../store/recordRefTraversal.js';
import { marked, restricted } from './ProvisionalBoundary.js';
import {
  provisionalRevision,
  metadataSchema,
  scopeKeys,
  type Scope,
  type ProvisionalHost,
} from './ProvisionalRecords.js';
import { readCll, type Snapshot } from '../cll/read.js';
import type { Document } from '../cll/ast.js';

export interface DesignSource {
  record: RecordEnvelope;
  revision: string;
  aliases?: string[];
  // Host lineage, including computed inputs absent from the scientific payload.
  dependencies?: string[];
}
export interface DesignAccess extends Scope {
  purpose: 'design' | 'simulation';
  permissionRevision: string;
  grant?: ProvisionalHost['grant'];
  policy: OperationConsentPolicy;
  now: Date;
  // Ordinary inputs must already have passed the current source ACL.
  allowedRecordIds?: readonly string[];
  permanent: DesignSource[];
  // Host-owned candidates only. Never accept this collection from a tool.
  working: DesignSource[];
}

function dependencies(record: RecordEnvelope, ids: Set<string>) {
  return collectRefMatches(record.payload, {
    initialPointer: '',
    skipTopLevelKeys: ['id', 'recordId', 'kind', '$schema'],
    includeBareStrings: true,
    descendIntoRefObjects: true,
  })
    .filter((m) => m.via === 'ref-object' || ids.has(m.targetId))
    .map((m) => m.targetId);
}

function unavailable(): never {
  throw new Error('Design preview unavailable');
}

/** Reopen the authenticated snapshot on every use, including cache hits. */
export class DesignRecordView {
  #cache?: { key: string; result: ReturnType<typeof readCll> };
  constructor(
    private readonly ctx: Pick<AppContext, 'validator'>,
    private readonly current: () => DesignAccess | undefined,
  ) {}

  private snapshot() {
    const access = this.current();
    if (!access) return unavailable();
    const { policy, grant, purpose, permissionRevision, now, permanent, working } = access;
    const config = policy.provisionalRecords;
    if (
      !this.ctx.validator.validate(policy, CONSENT_SCHEMA).valid ||
      !config?.enabled ||
      !config.material.consumers.includes(purpose) ||
      !permissionRevision ||
      !Number.isFinite(now.getTime()) ||
      grant?.operation !== 'propose-provisional' ||
      grant.kind !== 'material' ||
      scopeKeys.some((k) => !access[k] || grant[k] !== access[k])
    )
      return unavailable();

    const policyRevision = provisionalRevision(policy);
    const rows = new Map<string, DesignSource>();
    const duplicates = new Set<string>();
    const ordinary = new Set<string>();
    for (const source of [...permanent, ...working]) {
      const id = source.record.recordId;
      if (rows.has(id)) duplicates.add(id);
      rows.set(id, source);
    }
    for (const { record } of permanent) {
      if (restricted(record)) duplicates.add(record.recordId);
      else ordinary.add(record.recordId);
    }
    const ids = new Set(rows.keys());
    const visible = new Map<string, { source: DesignSource; parents: string[]; roots: string[] }>();
    const visited = new Set<string>();
    const visit = (id: string, depth = 0): boolean => {
      if (visited.has(id)) return visible.has(id);
      visited.add(id);
      const source = rows.get(id);
      if (
        (access.allowedRecordIds && !access.allowedRecordIds.includes(id)) ||
        !source ||
        duplicates.has(id) ||
        !source.revision ||
        depth > 64
      )
        return false;
      const { record } = source;
      if (marked(record.payload) || 'provisionalDependencies' in record) return false;
      const roots = new Set<string>();
      if (marked(record)) {
        const meta = record.provisional;
        const payload = object(record.payload);
        if (
          !meta ||
          !this.ctx.validator.validate(meta, metadataSchema).valid ||
          scopeKeys.some((k) => meta[k] !== access[k]) ||
          meta.policyRevision !== policyRevision ||
          !(Date.parse(meta.createdAt) <= now.getTime() && now.getTime() < Date.parse(meta.expiresAt)) ||
          Date.parse(meta.renewedAt ?? meta.createdAt) < Date.parse(meta.createdAt) ||
          Date.parse(meta.renewedAt ?? meta.createdAt) > now.getTime() ||
          Date.parse(meta.expiresAt) - Date.parse(meta.renewedAt ?? meta.createdAt) !==
            config.material.retentionHours * 3600000 ||
          record.schemaId !== 'https://computable-lab.com/schema/computable-lab/material.schema.yaml' ||
          payload.id !== id ||
          payload.kind !== 'material' ||
          Object.keys(payload).some((k) => !['id', 'kind', ...config.material.fields].includes(k)) ||
          !this.ctx.validator.validate(payload, record.schemaId).valid
        )
          return false;
        roots.add(id);
      }
      const parents = [...new Set([...(source.dependencies ?? []), ...dependencies(record, ids)])];
      for (const parent of parents) {
        if (!visit(parent, depth + 1)) return false;
        for (const root of visible.get(parent)!.roots) roots.add(root);
      }
      // Never pass off a persisted dependency as working data, or an
      // unmarked working row with no protected ancestor as permanent.
      if (ordinary.has(id) !== (roots.size === 0)) return false;
      visible.set(id, { source, parents, roots: [...roots] });
      return true;
    };
    for (const id of ids) visit(id);
    const revision = contentHash({ grant, purpose, permissionRevision, policyRevision, rows: [...visible] });
    return { visible, revision, project: access.projectId, ids };
  }

  preview() {
    return this.snapshot().revision;
  }
  private checked(revision: string) {
    const view = this.snapshot();
    if (view.revision !== revision) return unavailable();
    return view;
  }
  private results(revision: string) {
    const { visible } = this.checked(revision);
    return [...visible.values()].map(({ source, parents, roots }) =>
      structuredClone({
        ...source,
        record:
          roots.length && !marked(source.record)
            ? { ...source.record, provisionalDependencies: roots }
            : source.record,
        parents,
        provenance: roots.map((id) => visible.get(id)!.source.record.provisional!),
      }),
    );
  }
  get(revision: string, id: string) {
    return this.results(revision).find((row) => row.record.recordId === id);
  }
  resolve(revision: string, alias: string) {
    const matches = this.results(revision).filter((row) => row.aliases?.includes(alias));
    return matches.length === 1 ? matches[0] : undefined;
  }
  search(revision: string, text: string, limit = 25) {
    const term = text.trim().toLowerCase();
    return this.results(revision)
      .filter(({ record, aliases }) =>
        [record.recordId, object(record.payload).name, ...(aliases ?? [])].some(
          (value) => typeof value === 'string' && value.toLowerCase().includes(term),
        ),
      )
      .slice(0, Math.max(0, limit));
  }
  // The host calls this before publication or operational consumption.
  // Check the full dependency set, not just IDs visible to this actor.
  canUsePermanently(revision: string, record: RecordEnvelope, inputs: string[]) {
    const { visible, ids } = this.checked(revision);
    if (restricted(record) || (ids.has(record.recordId) && visible.get(record.recordId)?.roots.length !== 0))
      return false;
    return [...inputs, ...dependencies(record, ids)].every((id) => visible.get(id)?.roots.length === 0);
  }

  query(revision: string, document: Document) {
    const { visible, project } = this.checked(revision);
    const key = contentHash({ revision, document });
    if (this.#cache?.key !== key) {
      const table: Snapshot['tables'][number] = {
        name: 'material',
        fields: { id: 'text', name: 'text', domain: 'text', provisional: 'boolean' },
        rows: [],
      };
      for (const [id, { source, roots }] of visible) {
        const { kind, name, domain } = object(source.record.payload);
        if (kind !== 'material' || typeof name !== 'string' || typeof domain !== 'string') continue;
        table.rows.push({
          key: id,
          values: { id, name, domain, provisional: !!roots.length },
          evidence: [source.revision, ...roots],
        });
      }
      const result = readCll(document, { id: revision, project, tables: [table], relations: [], units: {} });
      this.#cache = { key, result };
    }
    return structuredClone(this.#cache.result);
  }
}

// One operation per authenticated host request. Only identifiers cross from the
// host's ordinary selection. Load the actual payloads through the source ACL.
export async function withDesignRecords<T>(
  ctx: Pick<AppContext, 'validator'>,
  sources: SourceReadService,
  current: () => (Omit<DesignAccess, 'permanent'> & { permanentIds: string[] }) | undefined,
  read: (view: DesignRecordView) => T | Promise<T>,
): Promise<T> {
  const actor = currentReadActor();
  const start = current();
  if (
    !actor ||
    !start ||
    actor.userId !== start.userId ||
    start.permanentIds.length > retrievalPolicy.query.maxRecordReads
  )
    return unavailable();
  const selection = contentHash({ actor, ids: start.permanentIds });
  const load = async () => {
    const authorized = await sources.view(actor);
    const records = await authorized.records([...new Set(start.permanentIds)]);
    return records.map((record) => ({ record, revision: contentHash(record) }));
  };
  const permanent = await load();
  let active = true;
  const view = new DesignRecordView(ctx, () => {
    const access = current();
    if (
      !active ||
      !access ||
      access.userId !== actor.userId ||
      contentHash({ actor: currentReadActor(), ids: access.permanentIds }) !== selection
    )
      return undefined;
    return {
      ...access,
      permanent,
      ...(actor.allowedRecordIds ? { allowedRecordIds: actor.allowedRecordIds } : {}),
    };
  });
  try {
    const revision = view.preview();
    const result = await designReadOnly.run(true, () => read(view));
    if (contentHash(await load()) !== contentHash(permanent) || view.preview() !== revision)
      return unavailable();
    return result;
  } finally {
    active = false;
  }
}
