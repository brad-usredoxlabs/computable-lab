import type { AppContext } from '../server.js';
import type { RecordEnvelope } from '../types/RecordEnvelope.js';
import { nativeCreationPolicy } from '../agent-runtime/nativeCreationPolicy.js';
import { CONSENT_SCHEMA, type OperationConsentPolicy } from '../policy/OperationConsent.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';

// A temporary write pause is not a change in scientific provenance.
export function provenancePolicy(policy: OperationConsentPolicy): OperationConsentPolicy {
  if (!policy.provisionalRecords) return policy;
  const { writesPaused: _pause, ...rules } = policy.provisionalRecords;
  return { ...policy, provisionalRecords: rules };
}

export function provisionalRevision(policy: OperationConsentPolicy) {
  return contentHash(provenancePolicy(policy));
}

export const metadataSchema =
  'https://computable-lab.com/schema/computable-lab/workflow/provisional-record.schema.yaml';
export const scopeKeys = ['installationId', 'projectId', 'designId', 'userId', 'agentId'] as const;
export type Scope = Record<(typeof scopeKeys)[number], string>;
type Source = {
  origin: 'scientist' | 'inferred' | 'reference';
  sourceId: string;
  sourceRevision: string;
  citations: string[];
};
type Field = 'name' | 'domain';
export interface ProvisionalMetadata extends Scope {
  version: 1;
  modelRevision: string;
  policyRevision: string;
  createdAt: string;
  variationOf?: { recordId: string; revision: string };
  renewedAt?: string;
  expiresAt: string;
  claims: Record<Field, Source & { standing: 'unverified' }>;
}

// Constructed by the authenticated host only. Never merge tool arguments into this object.
export interface ProvisionalHost extends Scope {
  grant?: Scope & { kind: 'material'; operation: 'propose-provisional' };
  consumer: 'design' | 'simulation';
  recordId: string;
  now: Date;
  countInDesign: number;
  modelRevision: string;
  sources: Partial<Record<Field, Source>>;
}
type Decision =
  | { status: 'denied' }
  | { status: 'symbolic'; reason: 'disabled' | 'no-grant' | 'quota' | 'incomplete'; missing?: Field[] }
  | { status: 'eligible'; preview: RecordEnvelope & { provisional: ProvisionalMetadata } };

function plain(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}

/** Plan admission only. No mutation, identity allocation, ACL grant or approval. */
export function assessProvisional(
  ctx: Pick<AppContext, 'validator'>,
  policy: OperationConsentPolicy,
  host: ProvisionalHost,
  proposal: unknown,
): Decision {
  const denied = { status: 'denied' } as const;
  if (
    !plain(proposal) ||
    Object.keys(proposal).some((k) => !['kind', 'fields'].includes(k)) ||
    proposal.kind !== 'material' ||
    !plain(proposal.fields)
  )
    return denied;
  if (!ctx.validator.validate(policy, CONSENT_SCHEMA).valid) return denied;
  const config = policy.provisionalRecords;
  if (!config) return { status: 'symbolic', reason: 'disabled' };
  const rule = config.material;
  const fields = proposal.fields;
  if (
    Object.keys(fields).some(
      (k) => !rule.fields.some((f) => f === k) || typeof fields[k] !== 'string' || !fields[k].trim(),
    )
  )
    return denied;
  if (!config.enabled || config.writesPaused) return { status: 'symbolic', reason: 'disabled' };
  const grant = host.grant;
  if (!grant) return { status: 'symbolic', reason: 'no-grant' };
  if (
    grant.operation !== 'propose-provisional' ||
    grant.kind !== proposal.kind ||
    scopeKeys.some((k) => typeof host[k] !== 'string' || !host[k].trim() || host[k] !== grant[k]) ||
    !rule.consumers.includes(host.consumer) ||
    !Number.isSafeInteger(host.countInDesign) ||
    host.countInDesign < 0 ||
    !Number.isFinite(host.now.getTime())
  )
    return denied;
  if (host.countInDesign >= rule.maxPerDesign) return { status: 'symbolic', reason: 'quota' };
  const missing = rule.fields.filter((field) => !Object.hasOwn(fields, field));
  if (missing.length) return { status: 'symbolic', reason: 'incomplete', missing };

  const owner = nativeCreationPolicy(ctx, rule.promotionAdapter);
  const adapter = object(object(owner.kinds).material);
  if (
    adapter.physical !== false ||
    adapter.schema !== 'https://computable-lab.com/schema/computable-lab/material.schema.yaml' ||
    typeof adapter.prefix !== 'string' ||
    !host.recordId.startsWith(adapter.prefix) ||
    !host.recordId.slice(adapter.prefix.length).trim()
  )
    return denied;
  const payload = { kind: 'material', id: host.recordId, ...fields };
  if (!ctx.validator.validate(payload, adapter.schema).valid) return denied;
  const expiry = new Date(host.now.getTime() + rule.retentionHours * 3600000);
  if (!Number.isFinite(expiry.getTime())) return denied;
  const { name, domain } = host.sources;
  if (!name || !domain) return denied;
  const claim = (source: Source) => ({ ...structuredClone(source), standing: 'unverified' as const });
  const provisional = {
    version: 1 as const,
    installationId: host.installationId,
    projectId: host.projectId,
    designId: host.designId,
    userId: host.userId,
    agentId: host.agentId,
    modelRevision: host.modelRevision,
    policyRevision: provisionalRevision(policy),
    createdAt: host.now.toISOString(),
    expiresAt: expiry.toISOString(),
    claims: { name: claim(name), domain: claim(domain) },
  };
  if (!ctx.validator.validate(provisional, metadataSchema).valid) return denied;
  return {
    status: 'eligible',
    preview: { recordId: host.recordId, schemaId: adapter.schema, payload, provisional },
  };
}
