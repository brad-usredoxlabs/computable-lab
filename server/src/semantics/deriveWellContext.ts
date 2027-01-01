/**
 * Deterministic well-context derivation from the run event graph.
 *
 * Pure and read-only: given a measurement source (plate labware OR a
 * non-plate subject such as a tube/vial/sample) and the target wells,
 * this replays the matching event graph and reports what actually
 * happened to those subjects — materials with their provenance layer,
 * recorded quantities, incubation/buffer/read conditions, per-well
 * event history, and explicit heterogeneity.
 *
 * Rules (computable-lab Principles 1/4/9):
 *  - Nothing is fabricated. Missing facts surface as `missing` strings
 *    and force `completeness: 'partial'`.
 *  - The material provenance hierarchy is never collapsed: the layer is
 *    preserved from the KEY the reference arrived under
 *    (material_ref ≠ material_spec_ref ≠ material_instance_ref ≠
 *    aliquot_ref ≠ vendor_product_ref ≠ bare name).
 *  - Heterogeneous well selections are surfaced explicitly, never averaged.
 *  - Works identically for plate wells and non-plate subjects (flow tubes,
 *    GC vials, qPCR reactions) — no plate-only assumptions.
 */
import type { RecordEnvelope, RecordStore } from '../store/types.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';

export interface SubjectRefInput { id: string; type?: string }

export interface DeriveWellContextInput {
  /** Measurement source: plate labware id, or non-plate subject id. */
  sourceRef: SubjectRefInput;
  /** Target wells (empty for non-plate subjects). */
  wellIds: string[];
  /** Non-plate subject (tube/vial/sample); matched by labware/subject id. */
  subjectRef?: SubjectRefInput;
}

export type ProvenanceLayer =
  | 'material' | 'formulation' | 'material-instance' | 'aliquot' | 'vendor-product' | 'unlinked-name';

export interface DerivedContent {
  event_id: string;
  provenance_layer: ProvenanceLayer;
  material_ref?: { kind: 'record' | 'ontology'; id: string; type?: string; label?: string };
  name?: string;
  volume?: { value: number; unit: string };
  concentration?: { value: number; unit: string };
  mass?: { value: number; unit: string };
  count?: number;
  count_estimate?: unknown;
  role?: string;
  phase?: string;
}

export interface DerivedCondition {
  event_id: string;
  kind: 'incubate' | 'wash' | 'read';
  temperature?: { value: number; unit: string };
  duration?: string;
  atmosphere?: string;
  rpm?: number;
  co2_percent?: number;
  buffer_ref?: string;
  buffer_label?: string;
  modality?: string;
  channels?: string[];
  instrument?: string;
}

export interface HeterogeneousWell {
  well_id: string;
  differs_from: string[];
  reason: string;
}

export interface DerivedWellContext {
  /** Subjects this derivation covers (wells, or the single subject id). */
  subjects: string[];
  eventIds: string[];
  contents: DerivedContent[];
  conditions: DerivedCondition[];
  /** Per-subject event ids in execution order — heterogeneity stays explicit. */
  per_well_events: Record<string, string[]>;
  heterogeneous_wells: HeterogeneousWell[];
  event_graph_ref?: { kind: 'record'; id: string; type: 'event-graph' };
  total_volume?: { value: number; unit: string };
  completeness: 'complete' | 'partial';
  missing: string[];
}

export interface EventGraphResolution {
  graph?: RecordEnvelope;
  /** Deterministic choice note when several graphs matched the source. */
  candidates: string[];
}

const MATERIAL_KEYS: Array<[key: string, layer: ProvenanceLayer]> = [
  ['material_ref', 'material'],
  ['material_spec_ref', 'formulation'],
  ['material_instance_ref', 'material-instance'],
  ['aliquot_ref', 'aliquot'],
  ['vendor_product_ref', 'vendor-product'],
];

const EMISSION_TYPES = new Set([
  'transfer', 'aspirate', 'wash', 'harvest', 'remove_supernatant', 'decant', 'discard', 'magnetize',
]);

/** Normalizes an event-detail material reference into a schema-valid Ref.
 * Record refs carry the resolved (or key-inferred) record type; ontology
 * refs carry the CURIE-namespace and a label. Nothing is invented beyond
 * what the ref key and the id itself already state. */
async function refFromValue(value: unknown, layerKey: string, store: Pick<RecordStore, 'get'>): Promise<DerivedContent['material_ref'] | undefined> {
  const raw = typeof value === 'string' ? { id: value } : object(value);
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : undefined;
  if (!id) return undefined;
  const kind = raw.kind === 'ontology' ? 'ontology' : 'record';
  if (kind === 'ontology') {
    const namespace = typeof raw.namespace === 'string' && raw.namespace.trim()
      ? raw.namespace.trim()
      : id.includes(':') ? id.split(':')[0]! : undefined;
    const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label : id;
    return { kind: 'ontology', id, ...(namespace ? { namespace } : {}), label };
  }
  let type = typeof raw.type === 'string' && raw.type.trim() ? raw.type : undefined;
  if (!type) {
    const record = await store.get(id);
    const payloadKind = record ? object(record.payload).kind : undefined;
    type = typeof payloadKind === 'string' && payloadKind.trim()
      ? payloadKind
      // Fallback: the layer the reference arrived under states the layer.
      : { material_ref: 'material', material_spec_ref: 'material-spec', material_instance_ref: 'material-instance', aliquot_ref: 'aliquot', vendor_product_ref: 'vendor-product' }[layerKey]!;
  }
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label : undefined;
  return { kind: 'record', id, type, ...(label ? { label } : {}) };
}

function quantity(value: unknown): { value: number; unit: string } | undefined {
  const o = object(value);
  return typeof o.value === 'number' && typeof o.unit === 'string' ? { value: o.value, unit: o.unit } : undefined;
}

function labwareIdsOf(graph: RecordEnvelope): string[] {
  const payload = object(graph.payload);
  return Array.isArray(payload.labwares)
    ? payload.labwares.map(entry => {
        const id = object(entry).labwareId;
        return typeof id === 'string' ? id : null;
      }).filter((id): id is string => Boolean(id))
    : [];
}

function eventsOf(graph: RecordEnvelope): Record<string, unknown>[] {
  const events = object(graph.payload).events;
  return Array.isArray(events) ? events.map(object) : [];
}

/**
 * Resolve the event graph that records events for a source (plate labware,
 * non-plate subject, or a run whose methodEventGraphId points at a graph).
 * Deterministic: matches by `labwares[].labwareId`, graph id, or the
 * run→graph chain; when several graphs match, the most recently updated
 * (then highest recordId) is chosen and all candidates are reported.
 */
export async function resolveSourceEventGraph(
  store: Pick<RecordStore, 'get' | 'list'>,
  input: DeriveWellContextInput,
): Promise<EventGraphResolution> {
  const ids = new Set<string>();
  if (input.sourceRef.id) ids.add(input.sourceRef.id);
  if (input.subjectRef?.id) ids.add(input.subjectRef.id);
  if (ids.size === 0) return { candidates: [] };

  // A source that is itself a run links to its method graph.
  const graphById = new Map<string, RecordEnvelope>();
  for (const id of ids) {
    const record = await store.get(id);
    if (!record) continue;
    const payload = object(record.payload);
    if (payload.kind === 'event-graph') {
      graphById.set(record.recordId, record);
      continue;
    }
    const methodGraphId = typeof payload.methodEventGraphId === 'string' ? payload.methodEventGraphId : undefined;
    if (methodGraphId) {
      const graph = await store.get(methodGraphId);
      if (graph && object(graph.payload).kind === 'event-graph') graphById.set(graph.recordId, graph);
    }
  }

  const candidates: RecordEnvelope[] = [];
  for (const graph of await store.list({ kind: 'event-graph' })) {
    if (graphById.has(graph.recordId)) continue;
    const labwareIds = new Set(labwareIdsOf(graph));
    if ([...ids].some(id => labwareIds.has(id))) candidates.push(graph);
  }
  candidates.sort((a, b) => {
    const at = a.meta?.updatedAt ?? '';
    const bt = b.meta?.updatedAt ?? '';
    if (at !== bt) return at < bt ? 1 : -1; // most recently updated first
    return a.recordId < b.recordId ? 1 : -1;
  });
  const matched = candidates.length > 0 ? candidates : [...graphById.values()].sort((a, b) => (a.recordId < b.recordId ? 1 : -1));
  return {
    ...(matched[0] ? { graph: matched[0] } : {}),
    candidates: matched.map(g => g.recordId).sort(),
  };
}

function wellsTouchedBy(details: Record<string, unknown>, eventType: string): { received: string[]; emitted: string[] } {
  const list = (value: unknown): string[] => Array.isArray(value) ? value.filter((w): w is string => typeof w === 'string') : [];
  const source = object(details.source);
  const target = object(details.target);
  const received = [
    ...list(details.wells),
    ...list(details.dest_wells),
    ...list(target.wells),
    ...(Array.isArray(details.mapping)
      ? details.mapping.flatMap(edge => list(object(edge).target_well ? [object(edge).target_well] : []))
      : []),
  ];
  const emitted = EMISSION_TYPES.has(eventType)
    ? [
        ...list(details.source_wells),
        ...list(source.wells),
        ...(Array.isArray(details.mapping)
          ? details.mapping.flatMap(edge => list(object(edge).source_well ? [object(edge).source_well] : []))
          : []),
      ]
    : [];
  return { received: [...new Set(received)], emitted: [...new Set(emitted)] };
}

interface SubjectState {
  eventIds: string[];
  receivedEventIds: string[];
  emittedEventIds: string[];
}

/**
 * Derive the context of the selected wells (or a single non-plate subject)
 * from the resolved event graph. Read-only; deterministic.
 */
export async function deriveWellContext(
  store: Pick<RecordStore, 'get' | 'list'>,
  input: DeriveWellContextInput,
): Promise<DerivedWellContext> {
  const subjectIds = input.wellIds.length > 0
    ? input.wellIds
    : input.subjectRef?.id ? [input.subjectRef.id] : [];
  const missing: string[] = [];
  const contents: DerivedContent[] = [];
  const conditions: DerivedCondition[] = [];
  const perWellEvents: Record<string, string[]> = {};
  const state = new Map<string, SubjectState>(subjectIds.map(id => [id, { eventIds: [], receivedEventIds: [], emittedEventIds: [] }]));

  const resolution = await resolveSourceEventGraph(store, input);
  const graph = resolution.graph;
  if (!graph) {
    missing.push('No event graph records events for this source.');
    return {
      subjects: subjectIds,
      eventIds: [],
      contents: [],
      conditions: [],
      per_well_events: Object.fromEntries(subjectIds.map(id => [id, []])),
      heterogeneous_wells: [],
      completeness: 'partial',
      missing,
    };
  }
  if (resolution.candidates.length > 1) {
    missing.push(`Several event graphs record this source (${resolution.candidates.join(', ')}); the most recently updated (${graph.recordId}) was used.`);
  }

  const labwareScope = new Set([...labwareIdsOf(graph), ...(input.sourceRef.id ? [input.sourceRef.id] : []), ...(input.subjectRef?.id ? [input.subjectRef.id] : [])]);

  for (const event of eventsOf(graph)) {
    const eventType = typeof event.event_type === 'string' ? event.event_type : 'other';
    const details = object(event.details);
    const scopeId = typeof details.labwareId === 'string' ? details.labwareId : undefined;
    if (scopeId && !labwareScope.has(scopeId)) continue;
    const eventId = typeof event.eventId === 'string' ? event.eventId : contentHash(event).slice(0, 16);
    const { received, emitted } = wellsTouchedBy(details, eventType);
    // Subject-scoped fallback: an event without explicit wells applies to the
    // non-plate subject it is scoped to, or — in a single-labware graph — to
    // every selected well of that labware (the graph records the whole plate).
    if (received.length === 0 && emitted.length === 0
      && ['add_material', 'incubate', 'wash', 'read', 'transfer', 'mix', 'dilute'].includes(eventType)) {
      if (scopeId && input.subjectRef?.id && scopeId === input.subjectRef.id) {
        received.push(scopeId);
      } else if ((!scopeId || labwareScope.has(scopeId)) && labwareScope.size === 1) {
        received.push(...state.keys());
      }
    }

    const touch = (wellId: string, bucket: 'received' | 'emitted') => {
      const entry = state.get(wellId);
      if (!entry) return;
      if (!entry.eventIds.includes(eventId)) entry.eventIds.push(eventId);
      if (bucket === 'received' && !entry.receivedEventIds.includes(eventId)) entry.receivedEventIds.push(eventId);
      if (bucket === 'emitted' && !entry.emittedEventIds.includes(eventId)) entry.emittedEventIds.push(eventId);
    };

    for (const well of received) touch(well, 'received');
    for (const well of emitted) touch(well, 'emitted');

    const affectsSelection = received.some(w => state.has(w)) || emitted.some(w => state.has(w));
    if (!affectsSelection) continue;

    // Materials: only additive events add contents; the provenance layer is
    // taken from the key the reference arrived under, never collapsed.
    if (eventType === 'add_material') {
      let entry: DerivedContent | undefined;
      for (const [key, layer] of MATERIAL_KEYS) {
        const materialRef = await refFromValue(details[key], key, store);
        if (materialRef) {
          entry = { event_id: eventId, provenance_layer: layer, material_ref: materialRef };
          break;
        }
      }
      if (!entry) {
        const bareName = typeof details.material === 'string' && details.material.trim() ? details.material.trim() : undefined;
        const mint = object(details.mint);
        const name = bareName ?? (typeof mint.label === 'string' ? mint.label : undefined);
        entry = { event_id: eventId, provenance_layer: 'unlinked-name', ...(name ? { name } : {}) };
        missing.push(name
          ? `Addition at event ${eventId} is recorded by name only (${name}); no material reference is linked.`
          : `Addition at event ${eventId} has neither a linked material reference nor a recorded name.`);
      }
      const volume = quantity(details.volume);
      const concentration = quantity(details.concentration);
      const mass = quantity(details.mass);
      const phase = typeof event.phase === 'string' ? event.phase : undefined;
      const role = typeof details.role === 'string' ? details.role : undefined;
      const count = typeof details.count === 'number' ? details.count : undefined;
      if (volume) entry.volume = volume;
      if (concentration) entry.concentration = concentration;
      if (mass) entry.mass = mass;
      if (count !== undefined) entry.count = count;
      if (details.count_estimate !== undefined) entry.count_estimate = details.count_estimate;
      if (role) entry.role = role;
      if (phase) entry.phase = phase;
      contents.push(entry);
    }

    if (eventType === 'incubate') {
      const condition: DerivedCondition = { event_id: eventId, kind: 'incubate' };
      const temperature = quantity(details.temperature);
      if (temperature) condition.temperature = temperature;
      if (typeof details.duration === 'string') condition.duration = details.duration;
      if (typeof details.atmosphere === 'string') condition.atmosphere = details.atmosphere;
      if (typeof details.rpm === 'number') condition.rpm = details.rpm;
      if (typeof details.co2Percent === 'number') condition.co2_percent = details.co2Percent;
      conditions.push(condition);
    }
    if (eventType === 'wash') {
      const condition: DerivedCondition = { event_id: eventId, kind: 'wash' };
      if (typeof details.buffer_ref === 'string') condition.buffer_ref = details.buffer_ref;
      if (typeof details.buffer_label === 'string') condition.buffer_label = details.buffer_label;
      conditions.push(condition);
    }
    if (eventType === 'read') {
      const condition: DerivedCondition = { event_id: eventId, kind: 'read' };
      if (typeof details.modality === 'string') condition.modality = details.modality;
      if (Array.isArray(details.channels)) condition.channels = details.channels.filter((c): c is string => typeof c === 'string');
      if (typeof details.instrument === 'string') condition.instrument = details.instrument;
      conditions.push(condition);
    }
  }

  for (const [well, entry] of state) perWellEvents[well] = entry.eventIds;

  // Heterogeneity: group selected wells by their received-event signature.
  const heterogeneous: HeterogeneousWell[] = [];
  const signatures = new Map<string, string[]>();
  for (const [well, entry] of state) {
    const signature = [...entry.receivedEventIds].sort().join(',');
    if (!signatures.has(signature)) signatures.set(signature, []);
    signatures.get(signature)!.push(well);
  }
  if (signatures.size > 1) {
    const representativeSignature = [...signatures.keys()].sort()[0]!;
    const representativeWells = signatures.get(representativeSignature) ?? [];
    for (const [signature, wells] of signatures) {
      if (signature === representativeSignature) continue;
      for (const well of wells) {
        heterogeneous.push({
          well_id: well,
          differs_from: representativeWells,
          reason: 'Wells in this selection did not receive identical recorded events; the difference is surfaced, not averaged.',
        });
      }
    }
    missing.push('Selected wells received different recorded events; the shared designation does not describe every well identically.');
  }

  for (const [well, entry] of state) {
    if (entry.receivedEventIds.length === 0) missing.push(`No recorded material events for ${well}.`);
  }

  // Total volume: only when deterministically summable — every recorded
  // addition on every subject carries a volume in one unit, and every
  // subject sums to the same per-subject total. Otherwise omit + say why.
  let totalVolume: DerivedWellContext['total_volume'];
  if (subjectIds.length > 0 && !missing.some(m => m.startsWith('No recorded material events'))) {
    const volumes = contents.map(c => c.volume);
    const units = new Set(volumes.filter((v): v is { value: number; unit: string } => Boolean(v)).map(v => v.unit));
    const perSubject = new Map<string, number>();
    for (const well of subjectIds) {
      const entry = state.get(well)!;
      let sum = 0;
      let complete = true;
      for (const content of contents) {
        if (!entry.receivedEventIds.includes(content.event_id)) continue;
        if (!content.volume) { complete = false; break; }
        sum += content.volume.value;
      }
      if (complete) perSubject.set(well, sum);
    }
    const totals = new Set(perSubject.values());
    if (contents.length > 0 && volumes.every(Boolean) && units.size === 1 && perSubject.size === subjectIds.length && totals.size === 1) {
      totalVolume = { value: [...totals][0]!, unit: [...units][0]! };
    } else if (volumes.some(v => !v)) {
      missing.push('Some recorded additions do not carry a volume; no total volume can be computed.');
    } else if (totals.size > 1) {
      missing.push('Recorded volumes differ across the selected subjects; no single total volume applies.');
    }
  }

  // Completeness law: complete only when a graph exists, every subject
  // received an identical additive event set, every addition resolves, and
  // nothing else is unresolved.
  const completeness = missing.length === 0 ? 'complete' : 'partial';

  return {
    subjects: subjectIds,
    eventIds: [...new Set([...state.values()].flatMap(s => s.eventIds))],
    contents,
    conditions,
    per_well_events: perWellEvents,
    heterogeneous_wells: heterogeneous,
    ...(graph ? { event_graph_ref: { kind: 'record', id: graph.recordId, type: 'event-graph' as const } } : {}),
    ...(totalVolume ? { total_volume: totalVolume } : {}),
    completeness,
    missing,
  };
}