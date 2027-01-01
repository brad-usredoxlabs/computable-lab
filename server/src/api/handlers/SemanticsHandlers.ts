import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from '../../server.js';
import type { ApiError } from '../types.js';
import type { RecordEnvelope, RecordStore, StoreResult } from '../../store/types.js';
import { getInstrumentRegistry, type InstrumentDefinition } from '../../registry/InstrumentRegistry.js';
import { getReadoutDefinitionRegistry, type ReadoutDefinition } from '../../registry/ReadoutDefinitionRegistry.js';
import { getAssayDefinitionRegistry, type AssayDefinition } from '../../registry/AssayDefinitionRegistry.js';
import { RoleAssignmentService, DesignationError, type RoleDesignation } from '../../semantics/RoleAssignmentService.js';
import { ControlEvidenceService, ControlEvaluationError, type ControlEvaluationRequest } from '../../semantics/ControlEvidenceService.js';
import { DeviationDrafter, DeviationDrafterError, type DeviationDraftInput, type DeviationAcceptInput } from '../../semantics/DeviationDrafter.js';
import { DEFAULT_CONFIG } from '../../config/types.js';
import { ControlLabMemory } from '../../semantics/ControlLabMemory.js';
import { ControlTranslator } from '../../semantics/ControlTranslator.js';
import { deriveWellContext } from '../../semantics/deriveWellContext.js';
import { contentHash } from '../../revisions/RecordRevisionService.js';

type RefShape = {
  kind: 'record' | 'ontology';
  id: string;
  type?: string;
  label?: string;
  namespace?: string;
  uri?: string;
};

type MeasurementContextBody = {
  name?: string;
  sourceRef?: RefShape;
  equipmentRef?: RefShape;
  assayDefRef?: RefShape;
  readoutDefRefs?: RefShape[];
  timepoint?: string;
  seriesId?: string;
  notes?: string;
  tags?: string[];
};

type WellGroupBody = {
  name?: string;
  sourceRef?: RefShape;
  wellIds?: string[];
  notes?: string;
  tags?: string[];
};

type WellRoleAssignmentBody = RoleDesignation;

const SCHEMA_IDS = {
  instrumentDefinition: 'https://computable-lab.com/schema/computable-lab/instrument-definition.schema.yaml',
  readoutDefinition: 'https://computable-lab.com/schema/computable-lab/readout-definition.schema.yaml',
  assayDefinition: 'https://computable-lab.com/schema/computable-lab/assay-definition.schema.yaml',
  measurementContext: 'https://computable-lab.com/schema/computable-lab/measurement-context.schema.yaml',
  wellRoleAssignment: 'https://computable-lab.com/schema/computable-lab/well-role-assignment.schema.yaml',
  wellGroup: 'https://computable-lab.com/schema/computable-lab/well-group.schema.yaml',
  context: 'computable-lab/context',
  claim: 'https://computable-lab.com/schema/computable-lab/claim.schema.yaml',
  assertion: 'https://computable-lab.com/schema/computable-lab/assertion.schema.yaml',
  evidence: 'https://computable-lab.com/schema/computable-lab/evidence.schema.yaml',
} as const;

function token(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function refValue(value: unknown): RefShape | undefined {
  if (!isObject(value)) return undefined;
  const id = stringValue(value.id);
  if (!id) return undefined;
  const kind = value.kind === 'ontology' ? 'ontology' : 'record';
  const type = stringValue(value.type);
  const label = stringValue(value.label);
  const namespace = stringValue(value.namespace);
  const uri = stringValue(value.uri);
  return {
    kind,
    id,
    ...(type ? { type } : {}),
    ...(label ? { label } : {}),
    ...(namespace ? { namespace } : {}),
    ...(uri ? { uri } : {}),
  };
}

function refList(value: unknown): RefShape[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => refValue(entry)).filter((entry): entry is RefShape => Boolean(entry));
}

function dedupeStrings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
  return items.length > 0 ? Array.from(new Set(items)) : undefined;
}

function payloadOf(envelope: RecordEnvelope | null): Record<string, unknown> | null {
  return envelope && isObject(envelope.payload) ? envelope.payload : null;
}

async function createRecord(store: RecordStore, recordId: string, schemaId: string, payload: Record<string, unknown>, message: string): Promise<StoreResult> {
  return store.create({
    envelope: { recordId, schemaId, payload },
    message,
  });
}

function filterDefinitions<T extends { instrument_type?: string }>(items: T[], instrumentType?: string): T[] {
  const normalized = stringValue(instrumentType);
  return normalized ? items.filter((item) => item.instrument_type === normalized) : items;
}

function friendlyNameFromContext(body: MeasurementContextBody): string {
  const assay = body.assayDefRef?.label ?? body.assayDefRef?.id;
  const equipment = body.equipmentRef?.label ?? body.equipmentRef?.id;
  const timepoint = stringValue(body.timepoint);
  return [assay, equipment, timepoint].filter(Boolean).join(' · ') || 'Measurement Context';
}

function roleAssignmentsForContext(assignments: RecordEnvelope[], measurementContextRef: string): RecordEnvelope[] {
  return assignments.filter((envelope) => {
    const payload = payloadOf(envelope);
    const ref = payload ? refValue(payload.measurement_context_ref) : undefined;
    return ref?.id === measurementContextRef;
  });
}

// ---------------------------------------------------------------------------
// Seeded definitions sourced from YAML registries
// ---------------------------------------------------------------------------

type SeededDef = { schemaId: string; payload: Record<string, unknown> };

function buildSeededDefinitions(): SeededDef[] {
  const definitions: SeededDef[] = [];

  // Readout definitions from registry
  for (const readout of getReadoutDefinitionRegistry().list()) {
    definitions.push({
      schemaId: SCHEMA_IDS.readoutDefinition,
      payload: {
        kind: 'readout-definition',
        id: readout.id,
        name: readout.name,
        instrument_type: readout.instrument_type,
        mode: readout.mode,
        ...(readout.channel_label ? { channel_label: readout.channel_label } : {}),
        ...(readout.excitation_nm !== undefined ? { excitation_nm: readout.excitation_nm } : {}),
        ...(readout.emission_nm !== undefined ? { emission_nm: readout.emission_nm } : {}),
        ...(readout.units ? { units: readout.units } : {}),
        ...(readout.proxy_ref ? { proxy_ref: readout.proxy_ref } : {}),
        ...(readout.target_ref ? { target_ref: readout.target_ref } : {}),
        ...(readout.tags?.length ? { tags: readout.tags } : {}),
      },
    });
  }

  // Instrument definitions from registry
  for (const instrument of getInstrumentRegistry().list()) {
    definitions.push({
      schemaId: SCHEMA_IDS.instrumentDefinition,
      payload: {
        kind: 'instrument-definition',
        id: instrument.id,
        name: instrument.name,
        vendor: instrument.vendor,
        model: instrument.model,
        instrument_type: instrument.instrument_type,
        supported_readout_def_refs: instrument.supported_readout_def_refs,
        ...(instrument.tags?.length ? { tags: instrument.tags } : {}),
      },
    });
  }

  // Assay definitions from registry
  for (const assay of getAssayDefinitionRegistry().list()) {
    definitions.push({
      schemaId: SCHEMA_IDS.assayDefinition,
      payload: {
        kind: 'assay-definition',
        id: assay.id,
        name: assay.name,
        assay_type: assay.assay_type,
        instrument_type: assay.instrument_type,
        readout_def_refs: assay.readout_def_refs,
        ...(assay.target_refs?.length ? { target_refs: assay.target_refs } : {}),
        ...(assay.panel_targets?.length ? { panel_targets: assay.panel_targets } : {}),
        ...(assay.expected_role_types?.length ? { expected_role_types: assay.expected_role_types } : {}),
        ...(assay.notes ? { notes: assay.notes } : {}),
        ...(assay.tags?.length ? { tags: assay.tags } : {}),
      },
    });
  }

  return definitions;
}

const SEEDED_DEFINITIONS: readonly SeededDef[] = buildSeededDefinitions();

async function listDefinitionPayloads(store: RecordStore, kind: string): Promise<Record<string, unknown>[]> {
  const definitions = new Map(SEEDED_DEFINITIONS.filter(d => d.payload.kind === kind).map(d => [String(d.payload.id), d.payload]));
  for (const envelope of await store.list({ kind })) {
    const payload = payloadOf(envelope);
    if (payload) definitions.set(envelope.recordId, payload);
  }
  return [...definitions.values()];
}

export function createSemanticsHandlers(ctx: AppContext) {
  return {
    async listInstruments(
      request: FastifyRequest<{ Querystring: { instrumentType?: string } }>,
    ): Promise<{ items: InstrumentDefinition[] }> {
      const items = (await listDefinitionPayloads(ctx.store, 'instrument-definition')) as InstrumentDefinition[];
      return { items: filterDefinitions(items, request.query.instrumentType) };
    },

    async listReadouts(
      request: FastifyRequest<{ Querystring: { instrumentType?: string } }>,
    ): Promise<{ items: ReadoutDefinition[] }> {
      const items = (await listDefinitionPayloads(ctx.store, 'readout-definition')) as ReadoutDefinition[];
      return { items: filterDefinitions(items, request.query.instrumentType) };
    },

    async listAssays(
      request: FastifyRequest<{ Querystring: { instrumentType?: string } }>,
    ): Promise<{ items: AssayDefinition[] }> {
      const items = (await listDefinitionPayloads(ctx.store, 'assay-definition')) as AssayDefinition[];
      return { items: filterDefinitions(items, request.query.instrumentType) };
    },

    async listMeasurementContexts(
      request: FastifyRequest<{ Querystring: { sourceRef?: string } }>,
      reply: FastifyReply,
    ): Promise<{ items: Array<Record<string, unknown>>; versions?: Record<string, string> } | ApiError> {
      const sourceRef = stringValue(request.query.sourceRef);
      if (!sourceRef) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'sourceRef is required' };
      }
      const [contextEnvelopes, measurementEnvelopes] = await Promise.all([
        ctx.store.list({ kind: 'measurement-context' }),
        ctx.store.list({ kind: 'measurement' }),
      ]);
      const counts = new Map<string, { count: number; measurementIds: string[] }>();
      for (const envelope of measurementEnvelopes) {
        const payload = payloadOf(envelope);
        const contextRef = payload ? refValue(payload.measurementContextRef) : undefined;
        if (!contextRef) continue;
        const current = counts.get(contextRef.id) ?? { count: 0, measurementIds: [] };
        current.count += 1;
        current.measurementIds.push(envelope.recordId);
        counts.set(contextRef.id, current);
      }
      const items = contextEnvelopes
        .map((envelope) => payloadOf(envelope))
        .filter((payload): payload is Record<string, unknown> => Boolean(payload))
        .filter((payload) => refValue(payload.source_ref)?.id === sourceRef)
        .map((payload) => {
          const linked = counts.get(stringValue(payload.id) ?? '');
          return {
            ...payload,
            measurement_count: linked?.count ?? 0,
            linked_measurement_ids: linked?.measurementIds ?? [],
          };
        });
      const scopedContexts = contextEnvelopes.filter(envelope => refValue(payloadOf(envelope)?.source_ref)?.id === sourceRef);
      const versions = Object.fromEntries(scopedContexts.map(envelope => [envelope.recordId, contentHash(envelope.payload)]));
      const readoutIds = [...new Set(scopedContexts.flatMap(envelope => refList(payloadOf(envelope)?.readout_def_refs).map(ref => ref.id)))];
      for (const envelope of await Promise.all(readoutIds.map(id => ctx.store.get(id)))) {
        if (envelope) versions[envelope.recordId] = contentHash(envelope.payload);
      }
      return { items, versions };
    },

    async createMeasurementContext(
      request: FastifyRequest<{ Body: MeasurementContextBody }>,
      reply: FastifyReply,
    ): Promise<{ success: true; measurementContextId: string } | ApiError> {
      const sourceRef = refValue(request.body.sourceRef);
      const equipmentRef = refValue(request.body.equipmentRef);
      const readoutDefRefs = refList(request.body.readoutDefRefs);
      const assayDefRef = refValue(request.body.assayDefRef);
      if (!sourceRef || !equipmentRef || readoutDefRefs.length === 0) {
        reply.status(400);
        return {
          error: 'BAD_REQUEST',
          message: 'sourceRef, equipmentRef, and at least one readoutDefRef are required',
        };
      }
      const recordId = token('MCTX');
      const payload: Record<string, unknown> = {
        kind: 'measurement-context',
        id: recordId,
        name: stringValue(request.body.name) ?? friendlyNameFromContext(request.body),
        title: stringValue(request.body.name) ?? friendlyNameFromContext(request.body),
        source_ref: sourceRef,
        equipment_ref: equipmentRef,
        readout_def_refs: readoutDefRefs,
        ...(assayDefRef ? { assay_def_ref: assayDefRef } : {}),
        ...(stringValue(request.body.timepoint) ? { timepoint: stringValue(request.body.timepoint) } : {}),
        ...(stringValue(request.body.seriesId) ? { series_id: stringValue(request.body.seriesId) } : {}),
        ...(stringValue(request.body.notes) ? { notes: stringValue(request.body.notes) } : {}),
        ...(dedupeStrings(request.body.tags) ? { tags: dedupeStrings(request.body.tags) } : {}),
      };
      const result = await createRecord(ctx.store, recordId, SCHEMA_IDS.measurementContext, payload, `Create measurement context ${recordId}`);
      if (!result.success) {
        reply.status(400);
        return { error: 'CREATE_FAILED', message: result.error ?? 'Unable to create measurement context' };
      }
      reply.status(201);
      return { success: true, measurementContextId: recordId };
    },

    async listWellGroups(
      request: FastifyRequest<{ Querystring: { sourceRef?: string } }>,
      reply: FastifyReply,
    ): Promise<{ items: Array<Record<string, unknown>>; versions?: Record<string, string> } | ApiError> {
      const sourceRef = stringValue(request.query.sourceRef);
      if (!sourceRef) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'sourceRef is required' };
      }
      const items = (await ctx.store.list({ kind: 'well-group' }))
        .map((envelope) => payloadOf(envelope))
        .filter((payload): payload is Record<string, unknown> => Boolean(payload))
        .filter((payload) => refValue(payload.source_ref)?.id === sourceRef);
      return { items, versions: Object.fromEntries(items.map(item => [String(item.id), contentHash(item)])) };
    },

    async createWellGroup(
      request: FastifyRequest<{ Body: WellGroupBody }>,
      reply: FastifyReply,
    ): Promise<{ success: true; wellGroupId: string } | ApiError> {
      const sourceRef = refValue(request.body.sourceRef);
      const wellIds = dedupeStrings(request.body.wellIds);
      if (!sourceRef || !wellIds || wellIds.length === 0) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'sourceRef and at least one wellId are required' };
      }
      const recordId = token('WG');
      const payload: Record<string, unknown> = {
        kind: 'well-group',
        id: recordId,
        name: stringValue(request.body.name) ?? `Well Group ${recordId}`,
        title: stringValue(request.body.name) ?? `Well Group ${recordId}`,
        source_ref: sourceRef,
        well_ids: wellIds,
        ...(stringValue(request.body.notes) ? { notes: stringValue(request.body.notes) } : {}),
        ...(dedupeStrings(request.body.tags) ? { tags: dedupeStrings(request.body.tags) } : {}),
      };
      const result = await createRecord(ctx.store, recordId, SCHEMA_IDS.wellGroup, payload, `Create well group ${recordId}`);
      if (!result.success) {
        reply.status(400);
        return { error: 'CREATE_FAILED', message: result.error ?? 'Unable to create well group' };
      }
      reply.status(201);
      return { success: true, wellGroupId: recordId };
    },

    async listWellRoleAssignments(
      request: FastifyRequest<{ Querystring: { measurementContextRef?: string } }>,
      reply: FastifyReply,
    ): Promise<{ items: Array<Record<string, unknown>>; versions?: Record<string, string> } | ApiError> {
      const measurementContextRef = stringValue(request.query.measurementContextRef);
      if (!measurementContextRef) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'measurementContextRef is required' };
      }
      const envelopes = await ctx.store.list({ kind: 'well-role-assignment' });
      const items = roleAssignmentsForContext(envelopes, measurementContextRef)
        .map((envelope) => payloadOf(envelope))
        .filter((payload): payload is Record<string, unknown> => Boolean(payload));
      return { items, versions: Object.fromEntries(items.map(item => [String(item.id), contentHash(item)])) };
    },

    /**
     * Read-only preview of the deterministic well-context derivation for a
     * measurement context's source + selected wells (or a non-plate subject).
     * Zero writes: opens the popover without committing any record.
     */
    async previewWellContext(
      request: FastifyRequest<{ Querystring: { measurementContextRef?: string; wells?: string; subjectId?: string; subjectType?: string } }>,
      reply: FastifyReply,
    ): Promise<{ derived: unknown; eventGraphRef?: unknown; versions: Record<string, string> } | ApiError> {
      const measurementContextRef = stringValue(request.query.measurementContextRef);
      if (!measurementContextRef) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'measurementContextRef is required' };
      }
      const record = await ctx.store.get(measurementContextRef);
      const payload = payloadOf(record);
      if (!record || !payload || payload.kind !== 'measurement-context') {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `The measurement context is missing: ${measurementContextRef}.` };
      }
      const wells = (stringValue(request.query.wells) ?? '')
        .split(',').map((entry) => entry.trim()).filter(Boolean);
      const subjectId = stringValue(request.query.subjectId);
      const subjectType = stringValue(request.query.subjectType);
      if (wells.length === 0 && !subjectId) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'Select wells (wells) or a non-plate subject (subjectId) to preview.' };
      }
      const sourceRef = refValue(payload.source_ref);
      const derived = await deriveWellContext(ctx.store, {
        sourceRef: { id: sourceRef?.id ?? measurementContextRef },
        wellIds: wells,
        ...(subjectId ? { subjectRef: { id: subjectId, type: subjectType ?? 'sample' } } : {}),
      });
      return {
        derived,
        ...(derived.event_graph_ref ? { eventGraphRef: derived.event_graph_ref } : {}),
        versions: { [measurementContextRef]: contentHash(payload) },
      };
    },

    /**
     * Controls Plan 3 (M1) — deterministic lab-memory pattern lookup.
     * Read-only: computes the well-free context signature for the queried
     * wells and returns prior accepted control patterns (ACL-filtered).
     * Zero writes, same friction law as the well-context preview.
     */
    async listControlPatterns(
      request: FastifyRequest<{ Querystring: { measurementContextRef?: string; wells?: string; subjectId?: string; subjectType?: string; readoutDefRef?: string } }>,
      reply: FastifyReply,
    ) {
      const measurementContextRef = stringValue(request.query.measurementContextRef);
      if (!measurementContextRef) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'measurementContextRef is required' };
      }
      const user = await ctx.localIdentityService?.resolveRequestUser(request);
      const actor = user?.userId ?? 'USR-system';
      const wells = (stringValue(request.query.wells) ?? '')
        .split(',').map((entry) => entry.trim()).filter(Boolean);
      const subjectId = stringValue(request.query.subjectId);
      if (wells.length === 0 && !subjectId) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'Select wells (wells) or a non-plate subject (subjectId) to look up lab patterns.' };
      }
      try {
        const memory = new ControlLabMemory(ctx, actor);
        const subjectType = stringValue(request.query.subjectType);
        const readoutDefRef = stringValue(request.query.readoutDefRef);
        const result = await memory.matchingPatterns(actor, {
          measurementContextRef,
          wells,
          ...(subjectId ? { subjectRef: { id: subjectId, ...(subjectType ? { type: subjectType } : {}) } } : {}),
          ...(readoutDefRef ? { readoutDefRef } : {}),
        });
        return result;
      } catch (error) {
        reply.status(500);
        return { error: 'PATTERN_LOOKUP_FAILED', message: error instanceof Error ? error.message : 'Unable to look up lab patterns.' };
      }
    },

    /**
     * Controls Plan 3 (M2) — AI control translation through the
     * deterministic compiler. Compile-only: zero record writes; Accept goes
     * through the ordinary well-role-assignments POST (no second writer).
     */
    async proposeControlTranslation(
      request: FastifyRequest<{ Body: { measurementContextRef?: string; wells?: string[]; subjectRef?: { id: string; type?: string }; readoutDefRef?: string; description?: string } }>,
      reply: FastifyReply,
    ) {
      const body = isObject(request.body) ? request.body : {};
      const measurementContextRef = stringValue(body.measurementContextRef);
      const description = stringValue(body.description);
      if (!measurementContextRef || !description) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'measurementContextRef and description are required' };
      }
      const user = await ctx.localIdentityService?.resolveRequestUser(request);
      const actor = user?.userId ?? 'USR-system';
      const subject = isObject(body.subjectRef) ? body.subjectRef : undefined;
      const subjectId = stringValue(subject?.id);
      const subjectType = stringValue(subject?.type);
      const readoutDefRef = stringValue(body.readoutDefRef);
      try {
        const translator = new ControlTranslator(ctx, actor);
        const result = await translator.compile({
          measurementContextRef,
          description,
          ...(Array.isArray(body.wells) ? { wells: body.wells.filter((well): well is string => typeof well === 'string') } : {}),
          ...(subjectId ? { subjectRef: { id: subjectId, ...(subjectType ? { type: subjectType } : {}) } } : {}),
          ...(readoutDefRef ? { readoutDefRef } : {}),
        });
        return result;
      } catch (error) {
        reply.status(500);
        return { error: 'TRANSLATION_FAILED', message: error instanceof Error ? error.message : 'Unable to translate the control description.' };
      }
    },

    async createWellRoleAssignment(
      request: FastifyRequest<{ Body: WellRoleAssignmentBody }>, reply: FastifyReply,
    ) {
      const user = await ctx.localIdentityService?.resolveRequestUser(request);
      if (ctx.localIdentityService && !user?.userId) {
        reply.status(401);
        return { error: 'UNAUTHENTICATED', message: 'Sign in to record scientific meaning.' };
      }
      try {
        const result = await new RoleAssignmentService(ctx, user?.userId ?? 'USR-system').accept(request.body);
        reply.status(201);
        return result;
      } catch (error) {
        const known = error instanceof DesignationError;
        reply.status(known ? error.status : 500);
        return { error: known ? error.code : 'SAVE_FAILED', message: error instanceof Error ? error.message : 'Unable to record meaning.' };
      }
    },

    /**
     * Read-only preview of the control evaluation for one observable
     * (Controls Plan 2, M2.1). Zero writes: renders the per-observable
     * verdict without committing any record.
     */
    async previewControlEvaluation(
      request: FastifyRequest<{ Body: ControlEvaluationRequest }>,
      reply: FastifyReply,
    ) {
      try {
        const service = new ControlEvidenceService(ctx, 'USR-system');
        const result = await service.preview(request.body ?? { observable: undefined as never });
        return result;
      } catch (error) {
        const known = error instanceof ControlEvaluationError;
        reply.status(known ? error.status : 500);
        return { error: known ? error.code : 'EVALUATION_FAILED', message: error instanceof Error ? error.message : 'Unable to evaluate the control.' };
      }
    },

    /**
     * Explicit save/publish of the evaluated control as native EVD-*
     * evidence (Controls Plan 2, M2.2). Idempotent by request hash;
     * refuses stale sources with 409; enforces actor ACL.
     */
    async publishControlEvaluation(
      request: FastifyRequest<{ Body: ControlEvaluationRequest }>,
      reply: FastifyReply,
    ) {
      const user = await ctx.localIdentityService?.resolveRequestUser(request);
      if (ctx.localIdentityService && !user?.userId) {
        reply.status(401);
        return { error: 'UNAUTHENTICATED', message: 'Sign in to publish control evidence.' };
      }
      try {
        const service = new ControlEvidenceService(ctx, user?.userId ?? 'USR-system');
        const result = await service.publish(request.body ?? { observable: undefined as never });
        reply.status(result.created ? 201 : 200);
        return { success: result.success, evidenceId: result.evidenceId, created: result.created, assessment: result.assessment };
      } catch (error) {
        const known = error instanceof ControlEvaluationError;
        reply.status(known ? error.status : 500);
        return { error: known ? error.code : 'SAVE_FAILED', message: error instanceof Error ? error.message : 'Unable to publish control evidence.' };
      }
    },

    /**
     * Controls & QMS Plan 5 (M1): PURE preview of evidence-pinned deviation
     * drafts from failed control evidence (EVD-* refutes) or expired
     * calibration findings (CAL-*). Zero writes. The bundle-data gate
     * (`deviationDrafting`) decides whether proposals are offered at all —
     * POL-SANDBOX (deny) returns gated with zero proposals.
     */
    async previewDeviationDraft(
      request: FastifyRequest<{ Body: DeviationDraftInput }>,
      reply: FastifyReply,
    ) {
      const user = await ctx.localIdentityService?.resolveRequestUser(request);
      try {
        const service = new DeviationDrafter(ctx, user?.userId ?? 'USR-system', {
          getPolicySettings: () => ctx.policyBundleService.resolveSettings(
            ctx.appConfig?.lab?.policyBundleId ?? DEFAULT_CONFIG.lab?.policyBundleId ?? 'POL-SANDBOX'
          ),
        });
        return await service.preview(request.body ?? {});
      } catch (error) {
        const known = error instanceof DeviationDrafterError;
        reply.status(known ? error.status : 500);
        return { error: known ? error.code : 'DRAFT_PREVIEW_FAILED', message: error instanceof Error ? error.message : 'Unable to compile the deviation draft.' };
      }
    },

    /**
     * Controls & QMS Plan 5 (M1): explicit human ACCEPT of a compiled
     * deviation draft. Writes the DEV-* through the ordinary governed
     * store/lifecycle path with exact REV- pins. Accept alone is never a
     * regulated signature — closure stays signature-gated (deviation-control
     * lifecycle). Reject has no endpoint by design: Reject writes nothing.
     */
    async acceptDeviationDraft(
      request: FastifyRequest<{ Body: DeviationAcceptInput }>,
      reply: FastifyReply,
    ) {
      const user = await ctx.localIdentityService?.resolveRequestUser(request);
      if (ctx.localIdentityService && !user?.userId) {
        reply.status(401);
        return { error: 'UNAUTHENTICATED', message: 'Sign in to accept a deviation draft.' };
      }
      try {
        const service = new DeviationDrafter(ctx, user?.userId ?? 'USR-system', {
          getPolicySettings: () => ctx.policyBundleService.resolveSettings(
            ctx.appConfig?.lab?.policyBundleId ?? DEFAULT_CONFIG.lab?.policyBundleId ?? 'POL-SANDBOX'
          ),
        });
        const result = await service.accept(request.body ?? {} as DeviationAcceptInput);
        reply.status(result.created ? 201 : 200);
        return { success: result.success, deviationId: result.deviationId, created: result.created };
      } catch (error) {
        const known = error instanceof DeviationDrafterError;
        reply.status(known ? error.status : 500);
        return { error: known ? error.code : 'SAVE_FAILED', message: error instanceof Error ? error.message : 'Unable to accept the deviation draft.' };
      }
    },
  };
}

export type SemanticsHandlers = ReturnType<typeof createSemanticsHandlers>;
