import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError } from '../types.js';
import type { RecordEnvelope } from '../../store/types.js';
import type { RecordStore } from '../../store/types.js';
import type { IndexManager } from '../../index/IndexManager.js';
import type { LifecycleEngine } from '../../lifecycle/LifecycleEngine.js';
import { checkLifecycleTransition } from '../../lifecycle/lifecycleMiddleware.js';
import type { LocalIdentityService } from '../../security/LocalIdentityService.js';
import type { RoleResolver } from '../../security/RoleResolver.js';
import type { PolicyDisposition } from '../../policy/types.js';
import { toStoredConcentration, type Concentration } from '../../materials/concentration.js';
import { extractPrimaryDeclaredConcentration } from '../../materials/vendorComposition.js';

export const SCHEMA_IDS = {
  material: 'https://computable-lab.com/schema/computable-lab/material.schema.yaml',
  vendorProduct: 'https://computable-lab.com/schema/computable-lab/vendor-product.schema.yaml',
  materialSpec: 'https://computable-lab.com/schema/computable-lab/material-spec.schema.yaml',
  materialInstance: 'https://computable-lab.com/schema/computable-lab/material-instance.schema.yaml',
  aliquot: 'https://computable-lab.com/schema/computable-lab/aliquot.schema.yaml',
  materialDerivation: 'https://computable-lab.com/schema/computable-lab/material-derivation.schema.yaml',
  context: 'computable-lab/context',
  term: 'https://computable-lab.com/schema/computable-lab/term.schema.yaml',
} as const;

type RefShape = {
  kind: 'record' | 'ontology';
  id: string;
  type?: string;
  label?: string;
  namespace?: string;
  uri?: string;
};

type Quantity = { value: number; unit: string };

type MaterialSearchCategory = 'saved-stock' | 'vendor-reagent' | 'prepared-material' | 'biological-derived' | 'concept-only';

type MaterialSearchItem = {
  recordId: string;
  kind: string;
  title: string;
  category: MaterialSearchCategory;
  subtitle?: string;
  /** Biological signal for canonical term nodes: term.kind (organism/condition/...). */
  termKind?: string;
  /** material.domain hint (e.g. cell_line) — drives the measure-rule gate. */
  domain?: string;
  /** ontology CURIE of the term (NCBITaxon:10090, CLO:0020273) — picks the rule. */
  curie?: string;
  /**
   * A record's own `material_ref` discriminator (vendor products and other
   * records link to their material concept through the schema-required ref).
   * ABSENT when the record carries no ref — never `undefined` (eOPT).
   */
  materialRefKind?: 'record' | 'ontology';
  /** The ref's `id`: a CURIE for `ontology`, a recordId for `record`. */
  materialRefId?: string;
};

type MaterialLineageResponse = {
  material: Record<string, unknown>;
  parent?: { recordId: string; kind: string; title: string };
  children: Array<{ recordId: string; kind: string; title: string }>;
  derivation?: {
    recordId: string;
    derivationType?: string;
    inputs: Array<{ recordId: string; kind: string; title: string }>;
    outputs: Array<{ recordId: string; kind: string; title: string }>;
  };
};

type CreateMaterialInstanceBody = {
  name?: string;
  materialRef?: RefShape;
  materialSpecRef?: RefShape;
  vendorProductRef?: RefShape;
  parentMaterialInstanceRef?: RefShape;
  preparedOn?: string;
  concentration?: Concentration;
  volume?: Quantity;
  lot?: Record<string, unknown>;
  storage?: Record<string, unknown>;
  status?: string;
  tags?: string[];
  biologicalState?: Record<string, unknown>;
  derivedState?: Record<string, unknown>;
  derivationRef?: RefShape;
};

type SplitMaterialInstanceBody = {
  items?: Array<{
    id?: string;
    name?: string;
    volume?: Quantity;
    lot?: Record<string, unknown>;
    storage?: Record<string, unknown>;
    tags?: string[];
  }>;
  count?: number;
  defaultVolume?: Quantity;
};

type SplitItem = NonNullable<SplitMaterialInstanceBody['items']>[number];

type CreateMaterialDerivationBody = {
  name?: string;
  derivationType?: string;
  inputs?: RefShape[];
  protocolRef?: RefShape;
  sourceEventGraphRef?: RefShape;
  conditions?: Record<string, unknown>;
  notes?: string;
  output?: CreateMaterialInstanceBody & { name?: string };
};

type PromoteMaterialFromContextBody = {
  sourceContextIds?: string[];
  outputMode?: 'prepared-material' | 'biological-material' | 'derived-material';
  name?: string;
  materialRef?: RefShape;
  materialSpecRef?: RefShape;
  vendorProductRef?: RefShape;
  derivationType?: string;
  preparedOn?: string;
  volume?: Quantity;
  storage?: Record<string, unknown>;
  lot?: Record<string, unknown>;
  notes?: string;
  biologicalState?: Record<string, unknown>;
  derivedState?: Record<string, unknown>;
};

/**
 * Generate a stable lifecycle id like "MAT-…", "MINST-…", "ALQ-…".
 * Exported so other server modules (e.g. AI mention auto-bind) mint with the
 * same shape as the regular UI handlers.
 */
export function token(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asPayload(envelope: RecordEnvelope | null): Record<string, unknown> | null {
  return envelope && isObject(envelope.payload) ? envelope.payload : null;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function quantityValue(value: unknown): Quantity | undefined {
  if (!isObject(value)) return undefined;
  const numeric = numberValue(value.value);
  const unit = stringValue(value.unit);
  if (numeric === undefined || !unit) return undefined;
  return { value: numeric, unit };
}

function refValue(value: unknown): RefShape | undefined {
  if (!isObject(value)) return undefined;
  const kind = value.kind === 'ontology' ? 'ontology' : 'record';
  const id = stringValue(value.id);
  if (!id) return undefined;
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

/** First ontology CURIE on a term's linkouts (NCBITaxon/CLO/EFO/...), for rule matching. */
function firstOntologyCurie(payload: Record<string, unknown>): string | undefined {
  const linkouts = Array.isArray(payload.linkouts) ? payload.linkouts : [];
  for (const lo of linkouts) {
    if (!isObject(lo)) continue;
    if (lo.kind !== 'ontology') continue;
    const curie = stringValue(lo.curie);
    if (curie) return curie;
  }
  return undefined;
}

function toRef(id: string, type: string, label?: string): RefShape {
  return { kind: 'record', id, type, ...(label ? { label } : {}) };
}

function normalizeDateTime(value?: string): string | undefined {
  const trimmed = stringValue(value);
  if (!trimmed) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return `${trimmed}T00:00:00.000Z`;
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
}

function dedupeStrings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const filtered = value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0).map((entry) => entry.trim());
  return filtered.length > 0 ? Array.from(new Set(filtered)) : undefined;
}

/**
 * Thin wrapper over store.create. Returns the persisted envelope on success or
 * null on failure. Exported so other server modules (AI mention auto-bind, etc.)
 * use the same write path as the lifecycle handlers.
 */
export async function createRecord(store: RecordStore, recordId: string, schemaId: string, payload: Record<string, unknown>, message: string): Promise<RecordEnvelope | null> {
  const result = await store.create({
    envelope: { recordId, schemaId, payload },
    message,
  });
  return result.success ? (result.envelope ?? { recordId, schemaId, payload }) : null;
}

export function classifyMaterialRecord(envelope: RecordEnvelope): MaterialSearchItem | null {
  const payload = asPayload(envelope);
  if (!payload) return null;
  // Canonical term nodes (the identity spine): payload.kind is the TermKind
  // (organism/condition/material/...), NOT the record kind 'term', so discriminate
  // by schema. Surface organisms/cell lines/conditions as concept-only picks so
  // the add-material form can GATE on term.kind/domain.
  if (envelope.schemaId === SCHEMA_IDS.term) {
    const termKind = stringValue(payload.kind) ?? '';
    const domain = stringValue(payload.domain);
    const title = stringValue(payload.preferredLabel) ?? stringValue(payload.name) ?? envelope.recordId;
    return {
      recordId: envelope.recordId,
      kind: 'term',
      title,
      category: 'concept-only',
      subtitle: [termKind ? `${termKind.charAt(0).toUpperCase()}${termKind.slice(1)}` : '', domain ? ` · ${domain}` : ''].join(''),
      ...(termKind ? { termKind } : {}),
      ...(domain ? { domain } : {}),
      ...(firstOntologyCurie(payload) ? { curie: firstOntologyCurie(payload)! } : {}),
    };
  }
  const kind = stringValue(payload.kind) ?? '';
  const title = stringValue(payload.name) ?? stringValue(payload.title) ?? envelope.recordId;
  if (!kind) return null;

  if (kind === 'material-spec') {
    // Specs that differ only by concentration (1 mM vs 2 mM) must be
    // distinguishable in the add-material picker: the client prints
    // `category · subtitle`, so surface formulation concentration here.
    // Author specs may also carry a top-level concentration; formulation wins.
    const formulation = isObject(payload.formulation) ? payload.formulation : null;
    const concentration =
      quantityValue(formulation?.concentration) ?? quantityValue(payload.concentration);
    return {
      recordId: envelope.recordId,
      kind,
      title,
      category: 'saved-stock',
      subtitle: concentration
        ? `Saved stock or formulation · ${concentration.value} ${concentration.unit}`
        : 'Saved stock or formulation',
    };
  }
  if (kind === 'vendor-product') {
    const vendor = stringValue(payload.vendor);
    const catalog = stringValue(payload.catalog_number);
    const concentration = extractPrimaryDeclaredConcentration(payload.declared_composition);
    // D1: the concept link is the record's OWN schema-required `material_ref`.
    // Guard the shape (the schema requires it, but envelopes can be legacy);
    // OMIT the fields when absent — never emit `undefined` (eOPT).
    const materialRef = isObject(payload.material_ref) ? payload.material_ref : null;
    const refKindRaw = stringValue(materialRef?.kind);
    const materialRefKind: 'record' | 'ontology' | undefined =
      refKindRaw === 'record' || refKindRaw === 'ontology' ? refKindRaw : undefined;
    const materialRefId = stringValue(materialRef?.id);
    return {
      recordId: envelope.recordId,
      kind,
      title,
      category: 'vendor-reagent',
      subtitle: [vendor, catalog, concentration ? `${concentration.value} ${concentration.unit}` : undefined].filter(Boolean).join(' · ') || 'Commercial reagent',
      ...(materialRefKind ? { materialRefKind } : {}),
      ...(materialRefId ? { materialRefId } : {}),
    };
  }
  if (kind === 'material-instance') {
    const biologicalState = isObject(payload.biological_state) ? payload.biological_state : null;
    const derivedState = isObject(payload.derived_state) ? payload.derived_state : null;
    const category: MaterialSearchCategory = biologicalState || derivedState ? 'biological-derived' : 'prepared-material';
    const passage = biologicalState ? numberValue(biologicalState.passage_number) : undefined;
    return {
      recordId: envelope.recordId,
      kind,
      title,
      category,
      subtitle: biologicalState
        ? `Biological material${passage !== undefined ? ` · Passage ${passage}` : ''}`
        : derivedState
          ? `Derived material${stringValue(derivedState.derivation_type) ? ` · ${stringValue(derivedState.derivation_type)}` : ''}`
          : 'Prepared material',
    };
  }
  if (kind === 'aliquot') {
    return {
      recordId: envelope.recordId,
      kind,
      title,
      category: 'prepared-material',
      subtitle: 'Aliquot from a prepared batch',
    };
  }
  if (kind === 'material') {
    return {
      recordId: envelope.recordId,
      kind,
      title,
      category: 'concept-only',
      subtitle: Array.isArray(payload.ontology_links)&&payload.ontology_links.some(l=>isObject(l)&&l.role==='identity')?'Ontology-linked concept':'Bare concept record',
    };
  }
  return null;
}

function matchesSearch(item: MaterialSearchItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [item.recordId, item.title, item.subtitle ?? '', item.kind].some((entry) => entry.toLowerCase().includes(q));
}

function collectSearchableStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed) out.push(trimmed);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry) => collectSearchableStrings(entry, out));
    return;
  }
  if (isObject(value)) {
    Object.values(value).forEach((entry) => collectSearchableStrings(entry, out));
  }
}

function payloadMatchesSearch(payload: Record<string, unknown>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const searchable: string[] = [];
  collectSearchableStrings(
    {
      name: payload.name,
      title: payload.title,
      definition: payload.definition,
      synonyms: payload.synonyms,
      tags: payload.tags,
      status: payload.status,
      vendor: payload.vendor,
      catalog_number: payload.catalog_number,
      formulation: payload.formulation,
      description: payload.description,
      material_ref: payload.material_ref,
      material_spec_ref: payload.material_spec_ref,
      vendor_product_ref: payload.vendor_product_ref,
      lot: payload.lot,
      biological_state: payload.biological_state,
      derived_state: payload.derived_state,
      class: payload.class,
      ontology_links: payload.ontology_links,
    },
    searchable,
  );
  return searchable.some((entry) => entry.toLowerCase().includes(q));
}

function lowerIncludes(value: unknown, query: string): boolean {
  return typeof value === 'string' && value.toLowerCase().includes(query);
}

function recordSummary(envelope: RecordEnvelope | null): { recordId: string; kind: string; title: string } | null {
  const payload = asPayload(envelope);
  if (!payload) return null;
  const kind = stringValue(payload.kind) ?? '';
  if (!kind) return null;
  return {
    recordId: envelope!.recordId,
    kind,
    title: stringValue(payload.name) ?? stringValue(payload.title) ?? envelope!.recordId,
  };
}

function buildInstancePayload(recordId: string, body: CreateMaterialInstanceBody, fallbackName: string): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    kind: 'material-instance',
    id: recordId,
    name: stringValue(body.name) ?? fallbackName,
  };
  const materialRef = refValue(body.materialRef);
  const materialSpecRef = refValue(body.materialSpecRef);
  const vendorProductRef = refValue(body.vendorProductRef);
  const parentMaterialInstanceRef = refValue(body.parentMaterialInstanceRef);
  const derivationRef = refValue(body.derivationRef);
  if (materialRef) payload.material_ref = materialRef;
  if (materialSpecRef) payload.material_spec_ref = materialSpecRef;
  if (vendorProductRef) payload.vendor_product_ref = vendorProductRef;
  if (parentMaterialInstanceRef) payload.parent_material_instance_ref = parentMaterialInstanceRef;
  if (derivationRef) payload.derivation_ref = derivationRef;
  const preparedOn = normalizeDateTime(body.preparedOn);
  if (preparedOn) payload.prepared_on = preparedOn;
  const concentration = toStoredConcentration(body.concentration);
  if (concentration) payload.concentration = concentration;
  const volume = quantityValue(body.volume);
  if (volume) payload.volume = volume;
  if (isObject(body.lot)) payload.lot = body.lot;
  if (isObject(body.storage)) payload.storage = body.storage;
  const status = stringValue(body.status);
  if (status) payload.status = status;
  const tags = dedupeStrings(body.tags);
  if (tags) payload.tags = tags;
  if (isObject(body.biologicalState)) payload.biological_state = body.biologicalState;
  if (isObject(body.derivedState)) payload.derived_state = body.derivedState;
  return payload;
}

async function inferContextMaterial(store: RecordStore, sourceContextIds: string[]): Promise<{ materialRef?: RefShape; totalVolume?: Quantity; contextPayloads: Record<string, unknown>[] }> {
  const contexts = await Promise.all(sourceContextIds.map((id) => store.get(id)));
  const payloads = contexts.map(asPayload).filter((entry): entry is Record<string, unknown> => Boolean(entry));
  const firstContent = payloads.flatMap((payload) => Array.isArray(payload.contents) ? payload.contents : []).find(isObject);
  const materialRef = firstContent ? refValue(firstContent.material_ref) : undefined;
  const totalVolume = quantityValue(firstContent && isObject(firstContent.volume) ? firstContent.volume : payloads[0]?.total_volume);
  return {
    ...(materialRef ? { materialRef } : {}),
    ...(totalVolume ? { totalVolume } : {}),
    contextPayloads: payloads,
  };
}

const MATERIAL_SEARCH_SCHEMA_IDS = [
  SCHEMA_IDS.materialSpec,
  SCHEMA_IDS.vendorProduct,
  SCHEMA_IDS.materialInstance,
  SCHEMA_IDS.aliquot,
  SCHEMA_IDS.material,
  // canonical term nodes (identity spine) — organisms/conditions/cell lines
  'https://computable-lab.com/schema/computable-lab/term.schema.yaml',
] as const;

export function createMaterialLifecycleHandlers(
  store: RecordStore,
  indexManager?: IndexManager,
  lifecycleEngine?: LifecycleEngine,
  security?: {
    identityService?: LocalIdentityService;
    roleResolver?: RoleResolver;
    getPolicySettings?: () => { enforceTransitionRoles: PolicyDisposition };
  },
) {
  async function createDerivationFromBody(
    body: CreateMaterialDerivationBody,
    reply: FastifyReply,
  ): Promise<{ success: true; derivationId: string; materialInstanceId: string } | ApiError> {
    const output = body.output ?? {};
    const outputId = token('MINST');
    const derivationId = token('MDER');
    const outputPayload = buildInstancePayload(outputId, output, stringValue(output.name) ?? outputId);
    const createdOutput = await createRecord(store, outputId, SCHEMA_IDS.materialInstance, outputPayload, `Create derived material instance: ${outputId}`);
    if (!createdOutput) {
      reply.status(400);
      return { error: 'CREATE_FAILED', message: 'Failed to create derived material instance' };
    }
    const derivationPayload: Record<string, unknown> = {
      kind: 'material-derivation',
      id: derivationId,
      name: stringValue(body.name) ?? `${stringValue(output.name) ?? outputId} derivation`,
      derivation_type: stringValue(body.derivationType) ?? 'other',
      inputs: Array.isArray(body.inputs) ? body.inputs.map(refValue).filter((entry): entry is RefShape => Boolean(entry)) : [],
      outputs: [toRef(outputId, 'material-instance', stringValue(outputPayload.name) ?? outputId)],
      ...(refValue(body.protocolRef) ? { protocol_ref: refValue(body.protocolRef) } : {}),
      ...(refValue(body.sourceEventGraphRef) ? { source_event_graph_ref: refValue(body.sourceEventGraphRef) } : {}),
      ...(isObject(body.conditions) ? { conditions: body.conditions } : {}),
      ...(stringValue(body.notes) ? { notes: stringValue(body.notes) } : {}),
    };
    const createdDerivation = await createRecord(store, derivationId, SCHEMA_IDS.materialDerivation, derivationPayload, `Create material derivation: ${derivationId}`);
    if (!createdDerivation) {
      reply.status(400);
      return { error: 'CREATE_FAILED', message: 'Failed to create material derivation' };
    }
    const finalOutputPayload = { ...outputPayload, derivation_ref: toRef(derivationId, 'material-derivation', derivationPayload.name as string) };
    const updateResult = await store.update({
      envelope: { recordId: outputId, schemaId: SCHEMA_IDS.materialInstance, payload: finalOutputPayload },
      message: `Link material instance to derivation: ${outputId}`,
    });
    if (!updateResult.success) {
      reply.status(400);
      return { error: 'UPDATE_FAILED', message: 'Created derivation but failed to link it on the material instance' };
    }
    reply.status(201);
    return { success: true, derivationId, materialInstanceId: outputId };
  }

  return {
    async searchMaterials(
      request: FastifyRequest<{ Querystring: { q?: string; limit?: string; category?: string; status?: string; vendor?: string; derivationType?: string } }>,
      _reply: FastifyReply,
    ): Promise<{ items: MaterialSearchItem[] }> {
      return searchMaterialRecords(store, request.query, indexManager);
    },

    async getMaterial(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ): Promise<{ record: RecordEnvelope } | ApiError> {
      const record = await store.get(request.params.id);
      if (!record) {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `Material record not found: ${request.params.id}` };
      }
      return { record };
    },

    async updateMaterialStatus(
      request: FastifyRequest<{ Params: { id: string }; Body: { status?: string; note?: string; changedAt?: string } }>,
      reply: FastifyReply,
    ): Promise<{ success: true; status: string } | ApiError> {
      const envelope = await store.get(request.params.id);
      const payload = asPayload(envelope);
      if (!payload) {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `Material record not found: ${request.params.id}` };
      }
      const status = stringValue(request.body?.status);
      if (!status) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'status is required' };
      }
      const updatedPayload: Record<string, unknown> = {
        ...payload,
        status,
      };
      if (lifecycleEngine) {
        // Actor identity comes from the authenticated session user, never the
        // spoofable x-actor-id header. No 401 in this path: if no user
        // resolves, the actor stays 'anonymous'.
        let actorId = 'anonymous'
        let userId: string | undefined
        if (security?.identityService) {
          const user = await security.identityService.resolveRequestUser(request)
          actorId = user.userId ?? 'anonymous'
          userId = user.userId ?? undefined
        }
        const nextLifecycleId = (updatedPayload.lifecycleId as string | undefined)
        const actorRoles = security?.roleResolver && userId
          ? await security.roleResolver.rolesFor(userId, nextLifecycleId)
          : []
        const enforceTransitionRoles = (security?.getPolicySettings?.().enforceTransitionRoles ?? 'allow') === 'deny'
        const lifecycleResult = checkLifecycleTransition(lifecycleEngine, {
          previousPayload: payload,
          nextPayload: updatedPayload,
          actorId,
          actorRoles,
          enforceTransitionRoles,
        });
        if (!lifecycleResult.allowed) {
          reply.status(422);
          return {
            error: 'LIFECYCLE_TRANSITION_DENIED',
            message: lifecycleResult.error || 'Lifecycle transition not allowed',
          };
        }
      }
      const updated = await store.update({
        envelope: {
          recordId: envelope!.recordId,
          schemaId: envelope!.schemaId,
          payload: updatedPayload,
        },
        message: `Update material status: ${request.params.id} -> ${status}`,
      });
      if (!updated.success) {
        reply.status(400);
        return { error: 'UPDATE_FAILED', message: updated.error || 'Failed to update material status' };
      }
      return { success: true, status };
    },

    async getMaterialLineage(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ): Promise<MaterialLineageResponse | ApiError> {
      const envelope = await store.get(request.params.id);
      const payload = asPayload(envelope);
      if (!payload) {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `Material record not found: ${request.params.id}` };
      }

      const parentRef = refValue(payload.parent_material_instance_ref) ?? refValue(payload.parent_aliquot_ref);
      const derivationRef = refValue(payload.derivation_ref);
      const parent = parentRef ? recordSummary(await store.get(parentRef.id)) : null;

      const [aliquots, instances, derivationEnvelope] = await Promise.all([
        store.list({ schemaId: SCHEMA_IDS.aliquot, limit: 2000 }),
        store.list({ schemaId: SCHEMA_IDS.materialInstance, limit: 2000 }),
        derivationRef ? store.get(derivationRef.id) : Promise.resolve(null),
      ]);

      const children = [...aliquots, ...instances]
        .map((entry) => ({ entry, payload: asPayload(entry) }))
        .filter((entry) => entry.payload)
        .filter(({ payload }) => {
          const childParent = refValue(payload!.parent_material_instance_ref) ?? refValue(payload!.parent_aliquot_ref);
          return childParent?.id === request.params.id;
        })
        .map(({ entry }) => recordSummary(entry))
        .filter((entry): entry is { recordId: string; kind: string; title: string } => Boolean(entry));

      const derivationPayload = asPayload(derivationEnvelope);
      const derivation = (() => {
        if (!derivationPayload) return undefined;
        const derivationType = stringValue(derivationPayload.derivation_type);
        return {
          recordId: derivationEnvelope!.recordId,
          inputs: (Array.isArray(derivationPayload.inputs) ? derivationPayload.inputs : [])
            .map(refValue)
            .filter((entry): entry is RefShape => Boolean(entry))
            .map((entry) => ({ recordId: entry.id, kind: entry.type || 'record', title: entry.label || entry.id })),
          outputs: (Array.isArray(derivationPayload.outputs) ? derivationPayload.outputs : [])
            .map(refValue)
            .filter((entry): entry is RefShape => Boolean(entry))
            .map((entry) => ({ recordId: entry.id, kind: entry.type || 'record', title: entry.label || entry.id })),
          ...(derivationType ? { derivationType } : {}),
        };
      })();

      return {
        material: payload,
        ...(parent ? { parent } : {}),
        children,
        ...(derivation ? { derivation } : {}),
      };
    },

    async createMaterialInstance(
      request: FastifyRequest<{ Body: CreateMaterialInstanceBody }>,
      reply: FastifyReply,
    ): Promise<{ success: true; materialInstanceId: string } | ApiError> {
      const body = request.body ?? {};
      if (isObject(body.lot)) {
        const sourceRef = refValue(body.vendorProductRef) ?? refValue(body.materialSpecRef) ?? refValue(body.materialRef);
        if (!sourceRef) {
          reply.status(400);
          return { error: 'LOT_WITHOUT_SOURCE', message: 'A lot requires a source material ref (vendorProductRef, materialSpecRef, or materialRef)' };
        }
      }
      const recordId = token('MINST');
      const fallbackName = refValue(body.materialSpecRef)?.label
        ?? refValue(body.vendorProductRef)?.label
        ?? refValue(body.materialRef)?.label
        ?? recordId;
      const payload = buildInstancePayload(recordId, body, fallbackName);
      const created = await createRecord(store, recordId, SCHEMA_IDS.materialInstance, payload, `Create material instance: ${recordId}`);
      if (!created) {
        reply.status(400);
        return { error: 'CREATE_FAILED', message: 'Failed to create material instance' };
      }
      reply.status(201);
      return { success: true, materialInstanceId: recordId };
    },

    async splitMaterialInstance(
      request: FastifyRequest<{ Params: { id: string }; Body: SplitMaterialInstanceBody }>,
      reply: FastifyReply,
    ): Promise<{ success: true; aliquotIds: string[] } | ApiError> {
      const parent = await store.get(request.params.id);
      const parentPayload = asPayload(parent);
      if (!parentPayload || stringValue(parentPayload.kind) !== 'material-instance') {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `Material instance not found: ${request.params.id}` };
      }
      const generatedItems: SplitItem[] = Array.from({ length: Math.max(Number(request.body?.count) || 0, 0) }, (_, index) => ({
        name: `${stringValue(parentPayload.name) ?? request.params.id} aliquot ${index + 1}`,
        ...(request.body?.defaultVolume ? { volume: request.body.defaultVolume } : {}),
      }));
      const items: SplitItem[] = Array.isArray(request.body?.items) && request.body.items.length > 0
        ? request.body.items
        : generatedItems;
      if (items.length === 0) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'Provide aliquot items or a positive count' };
      }
      const parentName = stringValue(parentPayload.name) ?? request.params.id;
      const parentSpecRef = refValue(parentPayload.material_spec_ref);
      const parentConcentration = toStoredConcentration(parentPayload.concentration);
      const createdIds: string[] = [];
      for (const item of items) {
        const aliquotId = stringValue(item.id) ?? token('ALQ');
        const payload: Record<string, unknown> = {
          kind: 'aliquot',
          id: aliquotId,
          name: stringValue(item.name) ?? `${parentName} aliquot`,
          parent_material_instance_ref: toRef(request.params.id, 'material-instance', parentName),
          ...(parentSpecRef ? { material_spec_ref: parentSpecRef } : {}),
          ...(quantityValue(item.volume) ? { volume: quantityValue(item.volume) } : {}),
          ...(parentConcentration ? { concentration: parentConcentration } : {}),
          ...(isObject(item.lot) ? { lot: item.lot } : {}),
          ...(isObject(item.storage) ? { storage: item.storage } : {}),
          ...(dedupeStrings(item.tags) ? { tags: dedupeStrings(item.tags) } : {}),
          status: 'available',
        };
        const created = await createRecord(store, aliquotId, SCHEMA_IDS.aliquot, payload, `Create aliquot from material instance: ${aliquotId}`);
        if (!created) {
          reply.status(400);
          return { error: 'CREATE_FAILED', message: `Failed to create aliquot ${aliquotId}` };
        }
        createdIds.push(aliquotId);
      }
      reply.status(201);
      return { success: true, aliquotIds: createdIds };
    },

    async createMaterialDerivation(
      request: FastifyRequest<{ Body: CreateMaterialDerivationBody }>,
      reply: FastifyReply,
    ): Promise<{ success: true; derivationId: string; materialInstanceId: string } | ApiError> {
      return createDerivationFromBody(request.body ?? {}, reply);
    },

    async promoteMaterialFromContext(
      request: FastifyRequest<{ Body: PromoteMaterialFromContextBody }>,
      reply: FastifyReply,
    ): Promise<{ success: true; materialInstanceId: string; derivationId?: string } | ApiError> {
      const body = request.body ?? {};
      const sourceContextIds = Array.isArray(body.sourceContextIds) ? body.sourceContextIds.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0) : [];
      if (sourceContextIds.length === 0) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'sourceContextIds must contain at least one context ID' };
      }
      const { materialRef: inferredMaterialRef, totalVolume, contextPayloads } = await inferContextMaterial(store, sourceContextIds);
      if (contextPayloads.length !== sourceContextIds.length) {
        reply.status(404);
        return { error: 'NOT_FOUND', message: 'One or more context records were not found' };
      }
      const outputMode = body.outputMode ?? 'prepared-material';
      const outputName = stringValue(body.name) ?? `Promoted material from ${sourceContextIds[0]}`;
      const sourceEventGraphRef = refValue(contextPayloads[0]?.event_graph_ref);
      const bodyMaterialRef = refValue(body.materialRef) ?? inferredMaterialRef;
      const bodyMaterialSpecRef = refValue(body.materialSpecRef);
      const bodyVendorProductRef = refValue(body.vendorProductRef);
      const outputBody: CreateMaterialInstanceBody = {
        name: outputName,
        ...(bodyMaterialRef ? { materialRef: bodyMaterialRef } : {}),
        ...(bodyMaterialSpecRef ? { materialSpecRef: bodyMaterialSpecRef } : {}),
        ...(bodyVendorProductRef ? { vendorProductRef: bodyVendorProductRef } : {}),
        preparedOn: body.preparedOn ?? new Date().toISOString(),
        ...(quantityValue(body.volume) ?? totalVolume ? { volume: quantityValue(body.volume) ?? totalVolume } : {}),
        ...(isObject(body.lot) ? { lot: body.lot } : {}),
        ...(isObject(body.storage) ? { storage: body.storage } : {}),
        ...(outputMode === 'biological-material' && isObject(body.biologicalState) ? { biologicalState: body.biologicalState } : {}),
        ...(outputMode === 'derived-material'
          ? { derivedState: { derivation_type: stringValue(body.derivationType) ?? 'collection', ...(isObject(body.derivedState) ? body.derivedState : {}) } }
          : {}),
      };
      if (outputMode === 'prepared-material') {
        const recordId = token('MINST');
        const payload = buildInstancePayload(recordId, outputBody, outputName);
        const created = await createRecord(store, recordId, SCHEMA_IDS.materialInstance, payload, `Promote context to material instance: ${recordId}`);
        if (!created) {
          reply.status(400);
          return { error: 'CREATE_FAILED', message: 'Failed to create promoted material instance' };
        }
        reply.status(201);
        return { success: true, materialInstanceId: recordId };
      }

      const derivationType = outputMode === 'biological-material' ? 'culture' : (stringValue(body.derivationType) ?? 'collection');
      const note = stringValue(body.notes);
      const derivationBody: CreateMaterialDerivationBody = {
        name: `${outputName} derivation`,
        derivationType,
        inputs: sourceContextIds.map((id) => toRef(id, 'context', id)),
        ...(sourceEventGraphRef ? { sourceEventGraphRef } : {}),
        ...(note ? { notes: note } : {}),
        output: outputBody,
      };
      return createDerivationFromBody(derivationBody, reply);
    },
  };
}

export type MaterialLifecycleHandlers = ReturnType<typeof createMaterialLifecycleHandlers>;

export async function searchMaterialRecords(store:RecordStore, queryParams:{q?:string;limit?:string;category?:string;status?:string;vendor?:string;derivationType?:string},indexManager?:IndexManager) {
  const query = stringValue(queryParams.q) ?? '';
  const category = stringValue(queryParams.category);
  const statusFilter = stringValue(queryParams.status)?.toLowerCase();
  const vendorFilter = stringValue(queryParams.vendor)?.toLowerCase();
  const derivationTypeFilter = stringValue(queryParams.derivationType)?.toLowerCase();
  const limit = Math.min(Math.max(Number(queryParams.limit) || 25, 1), 100);

  let rawEnvelopes: RecordEnvelope[];
  if (indexManager) {
    // Fast path: use the in-memory index to find matching paths by
    // schemaId, then load envelopes by path. Avoids store.get's
    // recordId→path lookup which does a full recursive directory scan.
    const indexHits = (await Promise.all(
      MATERIAL_SEARCH_SCHEMA_IDS.map((schemaId) => indexManager.query({ schemaId })),
    )).flat();
    const loaded = await Promise.all(
      indexHits.map(async (entry) => {
        try {
          const byPath = await store.getByPath(entry.path);
          if (byPath) return byPath;
        } catch {
          // Seed records are merged into the index with absolute filesystem
          // paths, which the repository path contract rejects. Fall back to
          // a recordId lookup, which also resolves seed-backed records.
        }
        return store.get(entry.recordId);
      }),
    );
    rawEnvelopes = loaded.filter((env): env is RecordEnvelope => env !== null);
  } else {
    // Fallback: scan via store.list. Slower because each call walks the
    // full records tree and parses every YAML file before filtering.
    rawEnvelopes = (await Promise.all(
      MATERIAL_SEARCH_SCHEMA_IDS.map((schemaId) => store.list({ schemaId, limit: 1000 })),
    )).flat();
  }

  const envelopes = rawEnvelopes
    .map((envelope) => ({ envelope, payload: asPayload(envelope) }))
    .filter((entry) => entry.payload);
  const items = envelopes
    .map((entry) => ({ item: classifyMaterialRecord(entry.envelope), payload: entry.payload! }))
    .filter((entry): entry is { item: MaterialSearchItem; payload: Record<string, unknown> } => Boolean(entry.item))
    .filter(({ item, payload }) => {
      if (category && item.category !== category) return false;
      if (statusFilter && stringValue(payload.status)?.toLowerCase() !== statusFilter) return false;
      if (vendorFilter) {
        const lot = isObject(payload.lot) ? payload.lot : null;
        const vendor = stringValue(payload.vendor) ?? stringValue(lot?.vendor);
        if (!lowerIncludes(vendor, vendorFilter)) return false;
      }
      if (derivationTypeFilter) {
        const derived = isObject(payload.derived_state) ? payload.derived_state : null;
        if (!lowerIncludes(stringValue(derived?.derivation_type), derivationTypeFilter)) return false;
      }
      return matchesSearch(item, query)
        || payloadMatchesSearch(payload, query)
        || lowerIncludes(stringValue(payload.status), query)
        || lowerIncludes(stringValue(isObject(payload.lot) ? payload.lot.lot_number : undefined), query)
        || lowerIncludes(stringValue(isObject(payload.lot) ? payload.lot.catalog_number : undefined), query);
    })
    .map(({ item }) => item)
    .sort((a, b) => a.title.localeCompare(b.title))
    .slice(0, limit);
  return { items };
}
