import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from '../../server.js';
import type { ApiError } from '../types.js';
import type { RecordEnvelope, RecordStore, StoreResult } from '../../store/types.js';
import { getInstrumentRegistry, type InstrumentDefinition } from '../../registry/InstrumentRegistry.js';
import { getReadoutDefinitionRegistry, type ReadoutDefinition } from '../../registry/ReadoutDefinitionRegistry.js';
import { getAssayDefinitionRegistry, type AssayDefinition } from '../../registry/AssayDefinitionRegistry.js';
import { RoleAssignmentService, DesignationError, type RoleDesignation } from '../../semantics/RoleAssignmentService.js';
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
  };
}

export type SemanticsHandlers = ReturnType<typeof createSemanticsHandlers>;
