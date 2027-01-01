/**
 * Controls Plan 3 (M1) — deterministic lab-memory pattern lookup.
 *
 * "Once a lab has defined a control pattern … selecting a subject with a
 * matching context/observable signature pre-fills the Context-Role and
 * Assertion automatically." (specifications/controls-and-empirical-qms.md §3.2)
 *
 * Read-only by construction: this module never writes, never mutates a
 * store, and never introduces a second writer. It computes a canonical,
 * well-coordinate-free signature from the deterministic well-context
 * derivation (Plan 1), then ranks prior accepted WRA-* patterns by that
 * signature — filtered through the ordinary actor read ACL, so a private
 * prior control is never surfaced.
 *
 * The signature is the ingredients + conditions + observable kind:
 *   - every material reference resolved UP the provenance hierarchy to its
 *     concept (aliquot → instance → material), never collapsed to a flat name;
 *   - every derived condition (kind + recorded values), sorted;
 *   - the observable kind (readout mode + Ex/Em when recorded).
 * Identical ingredients in different wells therefore produce an identical
 * signature; well coordinates and event ids are deliberately excluded.
 */
import { createHash } from 'node:crypto';
import type { RecordEnvelope, RecordStore } from '../store/types.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { deriveWellContext, type DerivedWellContext } from './deriveWellContext.js';

export interface ControlPatternQuery {
  /** Measurement context whose source + wells define the queried ingredients. */
  measurementContextRef: string;
  wells?: string[];
  /** Non-plate subject (tube/vial/sample); same derivation input as the preview. */
  subjectRef?: { id: string; type?: string };
  /** Optional explicit channel binding; included in the observable kind. */
  readoutDefRef?: string;
}

export interface ControlPatternObservable {
  mode?: string;
  excitationNm?: number;
  emissionNm?: number;
  channelLabel?: string;
}

export interface ControlPattern {
  assignmentId: string;
  /** Prior generated context (CTX-*), when present. */
  contextRef?: { kind: 'record'; id: string; type: 'context' };
  roleFamily: string;
  roleType: string;
  expectedBehavior?: string;
  justification?: string;
  contextRoleRef?: { kind: 'record'; id: string; type: string };
  readoutDefRef?: { kind: 'record'; id: string; type: string; label?: string };
  observable: ControlPatternObservable;
  signature: string;
  /** Ingredient-concept overlap with the query (0..1); 1 = identical ingredients. */
  score: number;
  declaredAt?: string;
}

export interface ControlPatternLookup {
  signature: string;
  patterns: ControlPattern[];
}

type Ctx = Pick<AppContextShape, 'store'> & {
  authorizationService?: {
    canAccess(userId: string | null | undefined, action: string, record: RecordEnvelope): Promise<boolean>;
  };
};

// Minimal structural type so unit tests can pass { store } without the whole AppContext.
interface AppContextShape { store: RecordStore }

/** Hierarchy keys that point UP the provenance ladder (never collapsed). */
const UPWARD_KEYS = [
  'material_ref',
  'parent_material_instance_ref',
  'parent_aliquot_ref',
  'material_spec_ref',
  'vendor_product_ref',
  'source_lot_ref',
] as const;

const MAX_CONCEPT_DEPTH = 8;

/**
 * Resolve a material reference up the provenance hierarchy to its concept:
 * aliquot → parent instance → material; spec → material; instance → material.
 * Ontology refs and unresolvable records resolve to themselves. Bounded and
 * cycle-safe. Read-only.
 */
export async function resolveMaterialConcept(
  store: Pick<RecordStore, 'get'>,
  materialRef: { kind: string; id: string },
): Promise<string> {
  if (materialRef.kind === 'ontology') return materialRef.id;
  let current = materialRef;
  const seen = new Set<string>([materialRef.id]);
  for (let depth = 0; depth < MAX_CONCEPT_DEPTH; depth += 1) {
    const record = await store.get(current.id);
    if (!record) return current.id;
    const payload = object(record.payload);
    let next: { kind: string; id: string } | undefined;
    for (const key of UPWARD_KEYS) {
      const candidate = object(payload[key]);
      const id = typeof candidate.id === 'string' && candidate.id.trim() ? candidate.id.trim() : undefined;
      if (!id || seen.has(id)) continue;
      next = { kind: candidate.kind === 'ontology' ? 'ontology' : 'record', id };
      break;
    }
    if (!next) return current.id;
    seen.add(next.id);
    current = next;
  }
  return current.id;
}

function conditionToken(condition: DerivedWellContext['conditions'][number]): string {
  const parts: string[] = [condition.kind];
  if (condition.temperature) parts.push(`${condition.temperature.value}${condition.temperature.unit}`);
  if (condition.duration) parts.push(condition.duration);
  if (condition.buffer_label) parts.push(condition.buffer_label);
  if (condition.atmosphere) parts.push(condition.atmosphere);
  if (typeof condition.rpm === 'number') parts.push(`${condition.rpm}rpm`);
  if (typeof condition.co2_percent === 'number') parts.push(`${condition.co2_percent}co2`);
  if (condition.modality) parts.push(condition.modality);
  return parts.join('|');
}

/** Canonical, well-free signature input (materials + conditions). */
export interface SignatureInput {
  /** Concept refs of every recorded material (resolved up the hierarchy). */
  conceptIds: string[];
  conditions: DerivedWellContext['conditions'];
  observable: ControlPatternObservable;
}

/** Deterministic hash of the ingredients + conditions part of the signature. */
export function ingredientsHash(input: Pick<SignatureInput, 'conceptIds' | 'conditions'>): string {
  const canonical = JSON.stringify({
    materials: [...new Set(input.conceptIds)].sort(),
    conditions: input.conditions.map(conditionToken).sort(),
  });
  return createHash('sha256').update(canonical).digest('hex').slice(0, 32);
}

function observableToken(observable: ControlPatternObservable): string {
  return [
    observable.mode ?? 'unknown-mode',
    observable.excitationNm ?? '',
    observable.emissionNm ?? '',
  ].join('|');
}

/** Deterministic hash of the full canonical signature input. */
export function contextSignature(input: SignatureInput): string {
  return createHash('sha256').update(`${ingredientsHash(input)}#${observableToken(input.observable)}`).digest('hex').slice(0, 32);
}

/** Observable kind from a readout-definition payload (mode + Ex/Em when recorded). */
function observableOf(readoutPayload: Record<string, unknown>): ControlPatternObservable {
  return {
    ...(typeof readoutPayload.mode === 'string' ? { mode: readoutPayload.mode } : {}),
    ...(typeof readoutPayload.excitation_nm === 'number' ? { excitationNm: readoutPayload.excitation_nm } : {}),
    ...(typeof readoutPayload.emission_nm === 'number' ? { emissionNm: readoutPayload.emission_nm } : {}),
    ...(typeof readoutPayload.channel_label === 'string' ? { channelLabel: readoutPayload.channel_label } : {}),
  };
}

function refOf(value: unknown): { kind: 'record'; id: string; type: string } | undefined {
  const o = object(value);
  const id = typeof o.id === 'string' ? o.id : undefined;
  if (!id) return undefined;
  const type = typeof o.type === 'string' ? o.type : 'record';
  return { kind: 'record', id, type };
}

export class ControlLabMemory {
  constructor(
    private ctx: Ctx,
    /** Default actor for read-scoped lookups; callers may pass an explicit actor. */
    _defaultActor?: string,
  ) {}

  /**
   * Derive the queried context, compute its signature, and rank prior
   * accepted control patterns against it. Read-only; ACL-filtered.
   */
  async matchingPatterns(actor: string, query: ControlPatternQuery): Promise<ControlPatternLookup> {
    const { store } = this.ctx;
    const measurement = await store.get(query.measurementContextRef);
    if (!measurement || object(measurement.payload).kind !== 'measurement-context') {
      throw new Error(`The measurement context is missing: ${query.measurementContextRef}.`);
    }
    const sourceId = String(object(object(measurement.payload).source_ref).id ?? '');
    const readoutRefs = (Array.isArray(object(measurement.payload).readout_def_refs)
      ? object(measurement.payload).readout_def_refs as unknown[] : []).map(object);
    const derived = await deriveWellContext(store, {
      sourceRef: { id: sourceId || query.measurementContextRef },
      wellIds: (query.wells ?? []).slice().sort(),
      ...(query.subjectRef ? { subjectRef: { id: query.subjectRef.id, ...(query.subjectRef.type ? { type: query.subjectRef.type } : {}) } } : {}),
    });
    const concepts: string[] = [];
    for (const content of derived.contents) {
      if (!content.material_ref) continue;
      concepts.push(await resolveMaterialConcept(store, { kind: content.material_ref.kind, id: content.material_ref.id }));
    }
    const queryObservable = await this.observableFor(query.readoutDefRef);
    const signature = contextSignature({ conceptIds: concepts, conditions: derived.conditions, observable: queryObservable });

    const patterns: ControlPattern[] = [];
    for (const assignment of await store.list({ kind: 'well-role-assignment' })) {
      const payload = object(assignment.payload);
      const assignmentId = assignment.recordId;
      // ACL: a prior control the actor cannot read is never surfaced — not
      // even its existence, signature, or ingredients.
      if (this.ctx.authorizationService
        && !await this.ctx.authorizationService.canAccess(actor, 'read', assignment)) continue;
      const contextRef = refOf(payload.generated_context_ref);
      const contextRecord = contextRef ? await store.get(contextRef.id) : undefined;
      if (contextRef && !contextRecord) continue;
      if (contextRecord && this.ctx.authorizationService
        && !await this.ctx.authorizationService.canAccess(actor, 'read', contextRecord)) continue;
      const patternContext = contextRecord ?? assignment;
      const patternConcepts: string[] = [];
      const contents = Array.isArray(object(patternContext.payload).contents)
        ? object(patternContext.payload).contents as unknown[] : [];
      for (const entry of contents) {
        const materialRef = object(object(entry).material_ref);
        if (typeof materialRef.id !== 'string' || !materialRef.id) continue;
        patternConcepts.push(await resolveMaterialConcept(store, { kind: String(materialRef.kind ?? 'record'), id: materialRef.id }));
      }
      const observable = observableOf(await this.readoutPayload(object(payload).readout_def_ref));
      // Prior conditions: the generated context carries the recorded
      // derivation conditions on its open properties map (Plan 1 carrier).
      const priorConditions = Array.isArray(object(object(patternContext.payload).properties).derived_conditions)
        ? object(object(patternContext.payload).properties).derived_conditions as DerivedWellContext['conditions'] : [];
      // Match law: identical ingredients + conditions (canonical), and the
      // observable kind matches when the query binds one. Well coordinates
      // and event ids play no part.
      if (ingredientsHash({ conceptIds: patternConcepts, conditions: priorConditions })
        !== ingredientsHash({ conceptIds: concepts, conditions: derived.conditions })) continue;
      if (queryObservable.mode !== undefined && !priorObservableMatches(queryObservable, observable)) continue;
      const queryConceptSet = new Set(concepts);
      const patternConceptSet = new Set(patternConcepts);
      const union = new Set([...queryConceptSet, ...patternConceptSet]);
      const overlap = union.size === 0 ? 0 : [...queryConceptSet].filter(id => patternConceptSet.has(id)).length / union.size;
      const priorSignature = contextSignature({ conceptIds: patternConcepts, conditions: priorConditions, observable });
      const contextRoleRef = refOf(payload.context_role_ref);
      const readoutRef = refOf(payload.readout_def_ref);
      const expectedBehavior = typeof payload.expected_behavior === 'string' ? payload.expected_behavior : undefined;
      const justification = typeof payload.justification === 'string' ? payload.justification : undefined;
      const declaredAt = typeof payload.declared_at === 'string' ? payload.declared_at : undefined;
      patterns.push({
        assignmentId,
        ...(contextRef ? { contextRef: { kind: 'record' as const, id: contextRef.id, type: 'context' as const } } : {}),
        roleFamily: String(payload.role_family ?? 'control'),
        roleType: String(payload.role_type ?? 'other'),
        ...(expectedBehavior !== undefined ? { expectedBehavior } : {}),
        ...(justification !== undefined ? { justification } : {}),
        ...(contextRoleRef ? { contextRoleRef } : {}),
        ...(readoutRef ? { readoutDefRef: readoutRef } : {}),
        observable,
        signature: priorSignature,
        score: overlap,
        ...(declaredAt !== undefined ? { declaredAt } : {}),
      });
    }
    // Ranking: a pattern whose prior channel is attached to the queried
    // measurement context wins (its pre-fill is always applicable); then
    // ingredient overlap, then recency.
    const contextReadoutIds = new Set(readoutRefs.map(r => r.id));
    const attached = (pattern: ControlPattern): number =>
      pattern.readoutDefRef && contextReadoutIds.has(pattern.readoutDefRef.id) ? 1 : 0;
    patterns.sort((a, b) => attached(b) - attached(a)
      || b.score - a.score
      || (b.declaredAt ?? '').localeCompare(a.declaredAt ?? '')
      || a.assignmentId.localeCompare(b.assignmentId));
    return { signature, patterns };
  }

  private async observableFor(readoutDefRef: string | undefined): Promise<ControlPatternObservable> {
    if (!readoutDefRef) return {};
    return observableOf(await this.readoutPayload({ id: readoutDefRef }));
  }

  /** Readout spectra live on the readout-definition record (Plan 2 fact). */
  private async readoutPayload(readoutRef: unknown): Promise<Record<string, unknown>> {
    const id = typeof object(readoutRef).id === 'string' ? String(object(readoutRef).id) : undefined;
    if (!id) return {};
    const record = await this.ctx.store.get(id);
    return record ? object(record.payload) : {};
  }
}

function priorObservableMatches(query: ControlPatternObservable, prior: ControlPatternObservable): boolean {
  if ((query.mode ?? undefined) !== (prior.mode ?? undefined)) return false;
  if ((query.excitationNm ?? undefined) !== (prior.excitationNm ?? undefined)) return false;
  return (query.emissionNm ?? undefined) === (prior.emissionNm ?? undefined);
}

/** Convenience re-export so route handlers can hash request inputs consistently. */
export const hashRequest = contentHash;