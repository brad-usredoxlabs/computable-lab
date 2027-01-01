import { recordDecision } from '../transactions/recordOperation.js';
import type { AppContext } from '../server.js';
import type { RecordEnvelope } from '../store/types.js';
import { stagingStore } from '../drafts/StagingStore.js';
import { RecordRevisionService, contentHash, controlledContent, object, withRecordLock } from '../revisions/RecordRevisionService.js';
import { deriveWellContext, resolveSourceEventGraph, type DeriveWellContextInput } from './deriveWellContext.js';

const BASE = 'https://computable-lab.com/schema/computable-lab/';
type Ref = { kind: 'record'; id: string; type: string; label?: string; revisionRef?: { kind: 'record'; type: 'record-revision'; id: string } };
export interface RoleDesignation {
  requestId?: string;
  measurementContextRef: Ref;
  subjectRefs: Ref[];
  roleFamily: string;
  roleType: string;
  readoutDefRef?: Ref;
  contextRoleRef?: Ref;
  targetRef?: Ref;
  expectedBehavior?: string;
  groupName?: string;
  justification?: string;
  notes?: string;
  calibration?: { standardLevel?: string; nominalValue?: number; nominalUnit?: string };
  sourceVersions?: Record<string, string>;
  supersedesRef?: Ref;
  /** Controls Plan 3 (M2): per-field epistemic sources from the AI control
   * translator (derived-from-event-graph / vendor-or-ontology-metadata /
   * ai-proposed-scientist-accepted). Rides the generated CTX-* open
   * properties map — the declared zero-schema-change carrier; the WRA
   * payload stays schema-closed. */
  epistemicSources?: Array<{ field: string; source: string; detail?: string }>;
}
export class DesignationError extends Error {
  constructor(public code: string, message: string, public status = 422) { super(message); }
}
const ref = (id: string, type: string, label?: string): Ref => ({ kind: 'record', id, type, ...(label ? { label } : {}) });
const refs = (value: unknown): Ref[] => Array.isArray(value) ? value as Ref[] : [];

/** WRA is the publication/ownership boundary for intended meaning. Neither
 * designation nor its linked assertion is an observation or evidence verdict.
 * All records are staged through the ordinary validator/linter first. A WRA
 * is written last; interrupted writes reconcile by identity on the same retry.
 * This is recoverable filesystem persistence, not an atomic transaction. */
export class RoleAssignmentService {
  constructor(private ctx: Pick<AppContext, 'store'> & Partial<Pick<AppContext, 'authorizationService'>>, private actor: string) {}

  async accept(input: RoleDesignation) {
  return recordDecision(this.ctx.store,{actorId:this.actor,input,operationId:'designation/'+(input.requestId??contentHash(input)),message:'accept'},async()=>{
    if (!input || !input.measurementContextRef?.id || !Array.isArray(input.subjectRefs) || !input.subjectRefs.length) {
      throw new DesignationError('BAD_REQUEST', 'Choose a measurement context and subjects.');
    }
    if (input.subjectRefs.some(r => r.kind !== 'record' || !r.id || !r.type)) {
      throw new DesignationError('BAD_REQUEST', 'Every subject needs a typed record reference.');
    }
    const requestHash = contentHash(input);
    const assignmentId = `WRA-${contentHash({ actor: this.actor, requestId: input.requestId ?? requestHash }).slice(0, 32)}`;
    return withRecordLock(this.ctx.store, `designation:${assignmentId}`, async () => {
      const prior = await this.ctx.store.get(assignmentId);
      if (prior) {
        if (object(prior.payload).request_hash !== requestHash) throw new DesignationError('REQUEST_CHANGED', 'This save request already recorded different meaning. Review the changed values.', 409);
        await this.ctx.authorizationService?.ensureOwnerPolicy(prior, this.actor);
        return this.result(prior);
      }
      // The ordinary store uses these same source locks for edits. Lock in a
      // stable order; re-read/check inside the region immediately before save.
      const measurementRecord = await this.ctx.store.get(input.measurementContextRef.id);
      const declaredReadouts = refs(object(measurementRecord?.payload).readout_def_refs);
      // The event graph that will derive the generated context is a locked,
      // revision-pinned source too (deterministic resolution, see write()).
      const graphResolution = await resolveSourceEventGraph(this.ctx.store, this.derivationInput(input, measurementRecord));
      const ids = [...new Set([input.measurementContextRef.id, ...declaredReadouts.map(r => r.id), ...input.subjectRefs.filter(r => r.type !== 'well-selection').map(r => r.id),
        ...(input.contextRoleRef ? [input.contextRoleRef.id] : []), ...(input.supersedesRef ? [input.supersedesRef.id] : []),
        ...(graphResolution.graph ? [graphResolution.graph.recordId] : [])])].sort();
      const lock = async (index: number): Promise<ReturnType<RoleAssignmentService['result']>> => index === ids.length
        ? this.write(input, assignmentId, requestHash)
        : withRecordLock(this.ctx.store, `write:${ids[index]}`, () => lock(index + 1));
      return lock(0);
    });

  });
}

  /** Derivation input shared by accept()'s lock ordering and write(). */
  private derivationInput(input: RoleDesignation, measurementRecord: RecordEnvelope | null): DeriveWellContextInput {
    const m = object(measurementRecord?.payload);
    const sourceId = String(object(m.source_ref).id ?? '');
    const subjects = input.subjectRefs ?? [];
    const wellSelections = subjects.filter(r => r.type === 'well-selection').map(r => r.id.split('#')[1]).filter((w): w is string => Boolean(w));
    return {
      sourceRef: { id: sourceId },
      wellIds: [...new Set(wellSelections)].sort(),
      ...(subjects.length === 1 && subjects[0]!.type !== 'well-selection'
        ? { subjectRef: { id: subjects[0]!.id, type: String(subjects[0]!.type) } }
        : {}),
    };
  }

  private result(assignment: RecordEnvelope) {
    const p = object(assignment.payload);
    return { success: true as const, assignmentId: assignment.recordId,
      generatedRecordIds: [object(p.generated_context_ref).id, object(p.generated_assertion_ref).id].filter((id): id is string => typeof id === 'string'),
      subjectRefs: refs(p.subject_refs), ...(p.well_group_ref ? { wellGroupRef: p.well_group_ref as Ref } : {}) };
  }

  private async write(input: RoleDesignation, assignmentId: string, requestHash: string) {
    const { store } = this.ctx;
    const stage = stagingStore(store);
    const sourceVersions: Record<string, string> = {};
    const read = async (r: Ref, kind: string, access: 'read' | 'write' = 'read') => {
      const record = await stage.store.get(r.id);
      if (!record || object(record.payload).kind !== kind) throw new DesignationError('SOURCE_NOT_FOUND', `The ${kind} is missing: ${r.id}.`, 404);
      if (this.ctx.authorizationService && !await this.ctx.authorizationService.canAccess(this.actor, access, record)) {
        throw new DesignationError('ACCESS_DENIED', 'You do not have access to designate these subjects.', 403);
      }
      const hash = contentHash(record.payload);
      if (input.sourceVersions?.[r.id] && input.sourceVersions[r.id] !== hash) throw new DesignationError('STALE_SOURCE', 'The group or readout changed. Reload and review the designation again.', 409);
      sourceVersions[r.id] = hash;
      return record;
    };
    const put = async (envelope: RecordEnvelope) => {
      const existing = await stage.store.get(envelope.recordId);
      if (existing) {
        if (existing.schemaId !== envelope.schemaId || controlledContent(existing.payload) !== controlledContent(envelope.payload)) {
          throw new DesignationError('PARTIAL_SAVE_CHANGED', 'A previous save used different source data. Reload and review before saving again.', 409);
        }
        return;
      }
      const saved = await stage.store.create({ envelope });
      if (!saved.success) throw new DesignationError('INVALID_DESIGNATION', [saved.error,
        ...saved.validation?.errors?.map(e => `${e.path}: ${e.message}`) ?? [],
        ...saved.lint?.violations?.map(e => e.message) ?? []].filter(Boolean).join('; '));
    };
    const measurement = await read(input.measurementContextRef, 'measurement-context', 'write');
    const m = object(measurement.payload);
    const readouts = refs(m.readout_def_refs);
    const readout = input.readoutDefRef ? readouts.find(r => r.id === input.readoutDefRef!.id) : (readouts.length === 1 ? readouts[0] : undefined);
    if (!readout || !readouts.some(r => r.id === readout.id)) throw new DesignationError('READOUT_REQUIRED', 'Choose one of this measurement context’s readouts.');
    const readoutRecord = await stage.store.get(readout.id) ? await read(readout, 'readout-definition') : undefined;
    let group: RecordEnvelope;
    if (input.subjectRefs.length === 1 && input.subjectRefs[0]!.type === 'well-group') {
      group = await read(input.subjectRefs[0]!, 'well-group', 'write');
      if (object(object(group.payload).source_ref).id !== object(m.source_ref).id) throw new DesignationError('SUBJECT_SCOPE', 'The group belongs to another source plate.');
    } else if (input.subjectRefs.length === 1 && input.subjectRefs[0]!.type !== 'well-selection') {
      const subject = input.subjectRefs[0]!;
      group = await read(subject, subject.type, 'write');
      if (object(m.source_ref).id !== group.recordId) throw new DesignationError('SUBJECT_SCOPE', 'The subject must be the measurement context’s source.');
    } else {
      const sourceId = String(object(m.source_ref).id ?? '');
      const wells = input.subjectRefs.map(r => {
        const [plate, well, extra] = r.id.split('#');
        if (r.type !== 'well-selection' || plate !== sourceId || !well || extra) throw new DesignationError('SUBJECT_SCOPE', 'Selected wells must belong to the measurement context’s source plate.');
        return well;
      });
      const wellIds = [...new Set(wells)].sort();
      const name = input.groupName?.trim() || wellIds.join(', ');
      const groupId = `WG-${contentHash({ sourceId, wellIds, name }).slice(0, 32)}`;
      const existing = await stage.store.get(groupId);
      if (existing) await read(ref(groupId, 'well-group'), 'well-group', 'write');
      group = existing ?? { recordId: groupId, schemaId: BASE + 'well-group.schema.yaml', payload: {
        kind: 'well-group', id: groupId, name, source_ref: m.source_ref, well_ids: wellIds, createdBy: this.actor,
      } };
      await put(group);
    }
    sourceVersions[group.recordId] = contentHash(group.payload);
    const isWellGroup = object(group.payload).kind === 'well-group';
    const subjectMembers = isWellGroup
      ? (object(group.payload).well_ids as string[]).map(well => ref(`${String(object(object(group.payload).source_ref).id)}#${well}`, 'well-selection', well))
      : [ref(group.recordId, String(object(group.payload).kind))];
    let role: RecordEnvelope | undefined;
    if (input.contextRoleRef) role = await read(input.contextRoleRef, 'context-role');
    let supersedes: RecordEnvelope | undefined;
    if (input.supersedesRef) {
      supersedes = await read(input.supersedesRef, 'well-role-assignment', 'write');
      const old = object(supersedes.payload);
      const groupMembers = subjectMembers.map(r => r.id).sort();
      const sameGroup = old.well_group_ref ? object(old.well_group_ref).id === group.recordId
        : refs(old.subject_refs).map(r => r.id).sort().join(',') === groupMembers.join(',');
      if (object(old.measurement_context_ref).id !== measurement.recordId
        || (object(old.readout_def_ref).id ?? (readouts.length === 1 ? readout.id : undefined)) !== readout.id
        || !sameGroup) throw new DesignationError('SUBJECT_SCOPE', 'Only the previous designation for this group and readout can be replaced.');
      const assignments = await store.list({ kind: 'well-role-assignment' });
      if (assignments.some(a => object(object(a.payload).supersedes_ref).id === supersedes!.recordId)) throw new DesignationError('STALE_SOURCE', 'This designation has already been revised. Reload and review it.', 409);
    }
    // Deterministic well-context derivation from the run event graph.
    // Resolved through the ordinary store (read-only); the resolved graph is
    // pinned through the same revision service and locked like every source.
    // Graph resolution matches accept()'s (source id + non-plate subject id);
    // the well set comes from the resolved group itself.
    const derivation = await deriveWellContext(store, {
      sourceRef: { id: String(object(m.source_ref).id ?? '') },
      wellIds: isWellGroup ? ((object(group.payload).well_ids as string[]) ?? []) : [],
      ...(isWellGroup ? {} : { subjectRef: { id: group.recordId, type: String(object(group.payload).kind) } }),
    });
    const graphEnvelope = derivation.event_graph_ref ? await store.get(derivation.event_graph_ref.id) : undefined;
    const revisions = new RecordRevisionService(stage.store);
    const pin = async (record: RecordEnvelope, type: string): Promise<Ref> => ({ ...ref(record.recordId, type),
      revisionRef: { kind: 'record', type: 'record-revision', id: (await revisions.capture(record, this.actor, 'research-use')).recordId } });
    const graphRef = graphEnvelope ? await pin(graphEnvelope, 'event-graph') : undefined;
    if (graphEnvelope) sourceVersions[graphEnvelope.recordId] = contentHash(graphEnvelope.payload);
    const groupRef = await pin(group, isWellGroup ? 'well-group' : String(object(group.payload).kind));
    const measurementRef = await pin(measurement, 'measurement-context');
    const readoutRef = readoutRecord ? { ...readout, revisionRef: (await pin(readoutRecord, 'readout-definition')).revisionRef! } : readout;
    const roleRef = role ? await pin(role, 'context-role') : undefined;
    const contextId = `CTX-${assignmentId.slice(4)}`;
    const assertionId = `ASN-${assignmentId.slice(4)}`;
    const contextRef = ref(contextId, 'context');
    const assertionRef = ref(assertionId, 'assertion');
    const contextMissing = ['Scientific prerequisites have not been evaluated for this designation.',
      ...readoutRecord ? [] : ['The referenced readout definition has not been recorded.'],
      ...derivation.missing,
      ...(input.expectedBehavior ? [] : ['Expected response not recorded for this control.'])];
    const context: RecordEnvelope = { recordId: contextId, schemaId: 'computable-lab/context', payload: {
      // The kind discriminator lets the ordinary ACL/ownership stamping and
      // list-by-kind paths recognise generated contexts like every other kind.
      kind: 'context',
      id: contextId, subject_ref: groupRef,
      createdBy: this.actor,
      ...(m.timepoint ? { timepoint: m.timepoint } : {}),
      ...(graphRef ? { event_graph_ref: graphRef } : {}),
      ...(derivation.contents.length ? { contents: derivation.contents } : {}),
      ...(derivation.total_volume ? { total_volume: derivation.total_volume } : {}),
      properties: { assignment_id: assignmentId, measurement_context_ref: measurementRef,
        ...(isWellGroup ? { well_ids: object(group.payload).well_ids } : {}),
        ...(derivation.conditions.length ? { derived_conditions: derivation.conditions } : {}),
        ...(derivation.eventIds.length ? { event_ids: derivation.eventIds } : {}),
        ...(derivation.heterogeneous_wells.length ? { heterogeneous_wells: derivation.heterogeneous_wells } : {}),
        ...(input.epistemicSources?.length ? { epistemic_sources: input.epistemicSources.map(entry => ({
          field: entry.field, source: entry.source, ...(entry.detail ? { detail: entry.detail } : {}),
        })) } : {}),
        per_well_events: derivation.per_well_events },
      completeness: contextMissing.length === 0 ? 'complete' : 'partial',
      missing: contextMissing,
    } };
    await put(context);
    const label = input.roleType?.replace(/_/g, ' ');
    await put({ recordId: assertionId, schemaId: BASE + 'assertion.schema.yaml', payload: {
      kind: 'assertion', id: assertionId, scope: 'single_context',
      createdBy: this.actor,
      statement: `${String(object(group.payload).name ?? object(group.payload).title ?? group.recordId)} is designated as ${label} for ${readout.label ?? readout.id}.`,
      context_refs: [contextRef], ...(roleRef ? { roles: [{ role_ref: roleRef, context_ref: contextRef }] } : {}),
      evidence_refs: [], status: 'active',
    } });
    const assignment: RecordEnvelope = { recordId: assignmentId, schemaId: BASE + 'well-role-assignment.schema.yaml', payload: {
      kind: 'well-role-assignment', id: assignmentId, measurement_context_ref: measurementRef,
      ...(isWellGroup ? { well_group_ref: groupRef } : {}),
      subject_refs: isWellGroup ? subjectMembers : [groupRef],
      role_family: input.roleFamily, role_type: input.roleType, readout_def_ref: readoutRef,
      ...(roleRef ? { context_role_ref: roleRef } : {}), ...(input.targetRef ? { target_ref: input.targetRef } : {}),
      ...(input.expectedBehavior ? { expected_behavior: input.expectedBehavior } : {}),
      ...(input.justification?.trim() ? { justification: input.justification.trim() } : {}),
      ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
      ...(input.calibration ? { calibration: {
        ...(input.calibration.standardLevel ? { standard_level: input.calibration.standardLevel } : {}),
        ...(input.calibration.nominalValue !== undefined ? { nominal_value: input.calibration.nominalValue } : {}),
        ...(input.calibration.nominalUnit ? { nominal_unit: input.calibration.nominalUnit } : {}),
      } } : {}),
      generated_context_ref: contextRef, generated_assertion_ref: assertionRef,
      request_hash: requestHash, source_versions: sourceVersions,
      createdBy: this.actor, declared_at: new Date().toISOString(),
      ...(supersedes ? { supersedes_ref: ref(supersedes.recordId, 'well-role-assignment') } : {}),
    } };
    // Preflight the publication record too, before the first backing write.
    await put(assignment);
    for (const envelope of stage.writes.values()) {
      const saved = await store.create({ envelope, message: `Record intended meaning ${assignmentId}` });
      if (!saved.success) {
        const concurrent = await store.get(envelope.recordId);
        if (!concurrent || concurrent.schemaId !== envelope.schemaId || controlledContent(concurrent.payload) !== controlledContent(envelope.payload)) {
          throw new DesignationError('SAVE_INCOMPLETE', 'The designation was not completed. Retry the same save to finish it.', 503);
        }
      }
      await this.ctx.authorizationService?.ensureOwnerPolicy(saved.envelope ?? envelope, this.actor);
    }
    return this.result((await store.get(assignmentId))!);
  }
}
