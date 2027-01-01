import { recordDecision } from '../transactions/recordOperation.js';
import { RecordRevisionService, contentHash, revisionRef, token, type RevisionRef } from '../revisions/RecordRevisionService.js';
import { randomUUID } from 'node:crypto';
import type { RecordEnvelope, RecordStore } from '../store/types.js';
import { slugifyRecordLabel } from '../compiler/material/MaterialCompiler.js';
import { buildSetupSections, type InheritedRoles } from '../compiler/protocol/LocalProtocolBuilder.js';
import { protocolIdsOf } from './runProtocolList.js';

const LOCAL_PROTOCOL_SCHEMA_ID = 'https://computable-lab.com/schema/computable-lab/local-protocol.schema.yaml';
const PLANNED_RUN_SCHEMA_ID = 'https://computable-lab.com/schema/computable-lab/planned-run.schema.yaml';
const EVENT_GRAPH_SCHEMA_ID = 'https://computable-lab.com/schema/computable-lab/event-graph.schema.yaml';

export interface ProtocolContextQuery {
  studyId?: string;
  experimentId?: string;
  runId?: string;
  /**
   * Case-insensitive substring filter across record title / recordId /
   * humanStepsText (and step labels). Applied BEFORE scope grouping so every
   * produced group (availableProtocols, runMethods, project/experiment
   * scopes) honors the query. Empty/absent means no filtering.
   */
  q?: string;
}

export interface ProtocolContextResponse {
  projectTemplates: RecordEnvelope[];
  experimentProtocols: RecordEnvelope[];
  runMethods: RecordEnvelope[];
  promotableRunMethods: RecordEnvelope[];
  availableProtocols: RecordEnvelope[];
  /** Free-floating ingested vendor PDFs matching the query (when q set).
   *  NOT attachable via useProtocolInRun, so they ride in their own field
   *  and the UI renders them with an Open action, never Attach. */
  ingestedPdfs: RecordEnvelope[];
}

export interface UseProtocolInRunOptions {
  protocolId: string;
  runId: string;
  studyId?: string;
  experimentId?: string;
  title?: string;
  replace?: boolean;
  actor?: string;
}

export interface UseProtocolInRunResult {
  plannedRunId: string;
  methodEventGraphId: string;
  runId: string;
}

export interface SpecializeForExperimentOptions {
  actor?: string;
  protocolId: string;
  studyId: string;
  experimentId: string;
  title?: string;
}

export interface PromoteRunMethodOptions {
  runId?: string;
  plannedRunId?: string;
  eventGraphId?: string;
  studyId?: string;
  title?: string;
}

export class ProtocolContextError extends Error {
  constructor(public statusCode: number, public code: string, message: string) {
    super(message);
  }
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function linksOf(record: RecordEnvelope | null | undefined): Record<string, unknown> {
  return asObject(asObject(record?.payload).links);
}

function payloadString(record: RecordEnvelope | null | undefined, key: string): string | undefined {
  const value = asObject(record?.payload)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function linkString(record: RecordEnvelope | null | undefined, key: string): string | undefined {
  const value = linksOf(record)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function recordKind(record: RecordEnvelope): string | undefined {
  return payloadString(record, 'kind');
}

function recordTitle(record: RecordEnvelope | null | undefined): string | undefined {
  return payloadString(record, 'title') ?? payloadString(record, 'name');
}

// A protocol is localization-ready when it has at least one step and every
// step carries a realization reference (an event graph, a graph-component,
// or a referenced protocol/local-protocol). A bare concept with no step
// realizations yet is not a usable, attachable recipe.
export function isLocalized(record: RecordEnvelope): boolean {
  const p = record.payload as Record<string, unknown> | undefined;
  const steps = (Array.isArray(p?.steps) ? p.steps : []) as Array<Record<string, unknown>>;
  if (steps.length === 0) return false;
  return steps.every((s) => {
    const ref = s.subGraphRef as { type?: string } | undefined;
    return Boolean(ref && ['graph-component-instance', 'event-graph', 'protocol', 'local-protocol'].includes(ref.type ?? ''));
  });
}

// Shallow-clone the envelope with localizationReady added to the payload,
// so we never mutate the store's records.
function withLocalization(record: RecordEnvelope): RecordEnvelope {
  const payload = { ...(record.payload as Record<string, unknown>), localizationReady: isLocalized(record) };
  return { ...record, payload } as RecordEnvelope;
}

function refFor(recordId: string, type: string, label?: string): Record<string, unknown> {
  return { kind: 'record', id: recordId, type, ...(label ? { label } : {}) };
}

function refId(value: unknown): string | undefined {
  if (typeof value === 'string' && value.length > 0) return value;
  const object = asObject(value);
  return typeof object.id === 'string' && object.id.length > 0 ? object.id : undefined;
}

function uniqueById(records: RecordEnvelope[]): RecordEnvelope[] {
  const seen = new Set<string>();
  const result: RecordEnvelope[] = [];
  for (const record of records) {
    if (seen.has(record.recordId)) continue;
    seen.add(record.recordId);
    result.push(record);
  }
  return result;
}

function makeId(prefix: string, title: string): string {
  return `${prefix}${slugifyRecordLabel(title).slice(0, 48)}-${randomUUID().replace(/-/g, '').slice(0, 8)}`;
}

export class ProtocolContextService {
  constructor(private store: RecordStore) {}

  async getContext(query: ProtocolContextQuery): Promise<ProtocolContextResponse> {
    const needle = (query.q ?? '').trim().toLowerCase();
    const matchesQuery = (record: RecordEnvelope): boolean => {
      const p = (record.payload ?? {}) as Record<string, unknown>;
      const steps = Array.isArray(p.steps) ? (p.steps as Array<{ label?: unknown }>).map((s) => typeof s.label === 'string' ? s.label : '').join(' ') : '';
      const haystack = [
        typeof p.title === 'string' ? p.title : '',
        record.recordId,
        typeof p.humanStepsText === 'string' ? p.humanStepsText : '',
        steps,
      ].join(' ').toLowerCase();
      return haystack.includes(needle);
    };
    const scoped = <T extends RecordEnvelope>(list: T[]): T[] => (needle ? list.filter(matchesQuery) : list);

    const [protocols, localProtocols, plannedRuns, eventGraphs, vendorPdfs] = await Promise.all([
      this.store.list({ kind: 'protocol' }),
      this.store.list({ kind: 'local-protocol' }),
      this.store.list({ kind: 'planned-run' }),
      this.store.list({ kind: 'event-graph' }),
      this.store.list({ kind: 'vendor-pdf' }),
    ]);

    const filteredProtocols = scoped(protocols);
    const filteredLocalProtocols = scoped(localProtocols);
    const filteredPlannedRuns = scoped(plannedRuns);
    const filteredEventGraphs = scoped(eventGraphs);

    // Research drafts are usable without asserting QMS approval. Controlled
    // documents retain their lifecycle eligibility requirements.
    const approvedUniversal = filteredProtocols.filter((record) =>
      !asObject(record.payload).lifecycleId
        ? !['archived', 'superseded', 'deprecated'].includes(String(asObject(record.payload).state))
        : asObject(record.payload).state === 'effective',
    );
    const approvedLocal = filteredLocalProtocols.filter((record) =>
      !asObject(record.payload).lifecycleId
        ? !['archived', 'superseded', 'deprecated'].includes(String(asObject(record.payload).state))
        : asObject(record.payload).state === 'effective',
    );

    const projectTemplates = query.studyId
      ? uniqueById([
          ...approvedUniversal.filter((record) => linkString(record, 'studyId') === query.studyId && !linkString(record, 'experimentId') && !linkString(record, 'runId')),
          ...approvedLocal.filter((record) => linkString(record, 'studyId') === query.studyId && !linkString(record, 'experimentId') && !linkString(record, 'runId')),
        ]).map(withLocalization)
      : [];

    const experimentProtocols = query.experimentId
      ? approvedLocal.filter((record) => {
          if (linkString(record, 'experimentId') !== query.experimentId) return false;
          return !query.studyId || linkString(record, 'studyId') === query.studyId;
        }).map(withLocalization)
      : query.studyId
        ? approvedLocal.filter((record) => linkString(record, 'studyId') === query.studyId && Boolean(linkString(record, 'experimentId'))).map(withLocalization)
        : [];

    const runPlannedMethods = query.runId
      ? filteredPlannedRuns.filter((record) => linkString(record, 'runId') === query.runId)
      : [];
    const runEventGraphMethods = query.runId
      ? filteredEventGraphs.filter((record) => linkString(record, 'runId') === query.runId)
      : [];
    const runMethods = uniqueById([...runPlannedMethods, ...runEventGraphMethods]);
    const promotableRunMethods = runMethods.filter((record) => ['planned-run', 'event-graph'].includes(recordKind(record) ?? ''));

    // Lab-wide universal protocols: no study / experiment / run scope. These
    // are the "Lab Protocols" the selector offers in addition to project /
    // experiment / run-scoped ones.
    const labProtocols = uniqueById([
      ...approvedUniversal.filter(
        (record) => !linkString(record, 'studyId') && !linkString(record, 'experimentId') && !linkString(record, 'runId'),
      ),
      ...approvedLocal.filter(
        (record) => !linkString(record, 'studyId') && !linkString(record, 'experimentId') && !linkString(record, 'runId'),
      ),
    ]).map(withLocalization);

    return {
      projectTemplates,
      experimentProtocols,
      runMethods,
      promotableRunMethods,
      availableProtocols: uniqueById([...labProtocols, ...runMethods, ...experimentProtocols, ...projectTemplates]),
      ingestedPdfs: uniqueById(scoped(vendorPdfs)),
    };
  }

  async useProtocolInRun(options: UseProtocolInRunOptions): Promise<UseProtocolInRunResult> {
    return recordDecision(this.store,{input:{options},message:'ProtocolContextService.useProtocolInRun'},async()=>{
    let protocol = await this.store.get(options.protocolId);
    if (!protocol) throw new ProtocolContextError(404, 'NOT_FOUND', `Protocol not found: ${options.protocolId}`);
    const kind = recordKind(protocol);
    if (kind !== 'protocol' && kind !== 'local-protocol') {
      throw new ProtocolContextError(400, 'BAD_PROTOCOL', `Record ${options.protocolId} is not a protocol or local-protocol.`);
    }

    const run = await this.store.get(options.runId);
    if (!run) throw new ProtocolContextError(404, 'NOT_FOUND', `Run not found: ${options.runId}`);
    const runPayload = asObject(run.payload);
    if (runPayload.kind !== 'run') throw new ProtocolContextError(400, 'BAD_RUN', `Record ${options.runId} is not a run.`);
    if (typeof runPayload.methodEventGraphId === 'string' && runPayload.methodEventGraphId.length > 0 && !options.replace) {
      throw new ProtocolContextError(409, 'METHOD_ALREADY_ATTACHED', `Run ${options.runId} already has an attached method.`);
    }

    const studyId = options.studyId ?? linkString(protocol, 'studyId') ?? payloadString(run, 'studyId') ?? linkString(run, 'studyId');
    const experimentId = options.experimentId ?? linkString(protocol, 'experimentId') ?? payloadString(run, 'experimentId') ?? linkString(run, 'experimentId');
    const protocolTitle = recordTitle(protocol) ?? options.protocolId;
    const plannedRunTitle = options.title ?? `Plan: ${protocolTitle}`;
    const plannedRunId = makeId('PLR-', plannedRunTitle);
    const methodEventGraphId = makeId('EVG-', `${protocolTitle} Method`);
    const now = new Date().toISOString();
    const revisions = new RecordRevisionService(this.store);
    protocol = await revisions.pinInheritance(protocol, options.actor ?? 'system');
    const sourceRevision = await revisions.capture(protocol, options.actor ?? 'system', 'derivation');
    const protocolRef = { ...refFor(options.protocolId, kind, protocolTitle), revisionRef: revisionRef(sourceRevision.recordId) };
    const parentRef = asObject(asObject(protocol.payload).inherits_from);
    const canonicalSource = kind === 'protocol' ? protocol
      : typeof parentRef.id === 'string' ? await revisions.resolve({ id: parentRef.id, ...(parentRef.revisionRef ? { revisionRef: parentRef.revisionRef as RevisionRef } : {}) }) : null;
    const protocolSource = canonicalSource && token(canonicalSource)
      ? { recordId: canonicalSource.recordId, contentHash: contentHash(canonicalSource.payload), sourceToken: token(canonicalSource)! }
      : undefined;
    const links = {
      ...(studyId ? { studyId } : {}),
      ...(experimentId ? { experimentId } : {}),
      runId: options.runId,
    };

    const plannedRunPayload = {
      kind: 'planned-run',
      recordId: plannedRunId,
      title: plannedRunTitle,
      protocolLayer: 'lab',
      sourceType: kind,
      sourceRef: protocolRef,
      ...(kind === 'protocol' ? { protocolRef } : {}),
      ...(kind === 'local-protocol' ? { localProtocolRef: protocolRef } : {}),
      links,
      methodEventGraphId,
      state: 'draft',
      bindings: {
        labware: [],
        materials: [],
        contexts: [],
      },
      createdAt: now,
      updatedAt: now,
    };

    const eventGraphPayload = {
      kind: 'event-graph',
      ...(protocolSource ? { protocolSource } : {}),
      id: methodEventGraphId,
      name: `${protocolTitle} Method`,
      events: [],
      labwares: [],
      status: 'filed',
      links,
      methodContext: {
        runId: options.runId,
        vocabId: 'liquid-handling/v1',
        platform: 'manual',
        deckVariant: 'default',
        locked: false,
        plannedRunRef: refFor(plannedRunId, 'planned-run', plannedRunTitle),
        ...(kind === 'protocol' ? { protocolRef } : {}),
        ...(kind === 'local-protocol' ? { localProtocolRef: protocolRef } : {}),
      },
      createdAt: now,
      updatedAt: now,
    };

    const plannedRunEnvelope: RecordEnvelope = {
      recordId: plannedRunId,
      schemaId: PLANNED_RUN_SCHEMA_ID,
      payload: plannedRunPayload,
      meta: { createdAt: now, updatedAt: now },
    };
    const eventGraphEnvelope: RecordEnvelope = {
      recordId: methodEventGraphId,
      schemaId: EVENT_GRAPH_SCHEMA_ID,
      payload: eventGraphPayload,
      meta: { createdAt: now, updatedAt: now },
    };

    const plannedCreate = await this.store.create({ envelope: plannedRunEnvelope, message: `Use ${options.protocolId} in run ${options.runId}` });
    if (!plannedCreate.success) throw new ProtocolContextError(422, 'CREATE_FAILED', plannedCreate.error ?? 'Failed to create planned-run.');
    const eventGraphCreate = await this.store.create({ envelope: eventGraphEnvelope, message: `Create method graph for ${plannedRunId}` });
    if (!eventGraphCreate.success) throw new ProtocolContextError(422, 'CREATE_FAILED', eventGraphCreate.error ?? 'Failed to create method event graph.');

    const updatedRunPayload = {
      ...runPayload,
      methodEventGraphId,
      // The run schema's plannedRunRef/localProtocolRef use
      // `additionalProperties: false` (kind/id/type only), so strip the
      // display `label` the generic refFor adds — otherwise run validation
      // rejects the update (un-evaluated property `label`).
      plannedRunRef: { kind: 'record', id: plannedRunId, type: 'planned-run' },
      ...(kind === 'local-protocol' ? { localProtocolRef: { kind: 'record', id: options.protocolId, type: 'local-protocol' } } : {}),
      methodPlatform: 'manual',
      methodVocabId: 'liquid-handling/v1',
      methodAttachedAt: now,
      updatedAt: now,
    };
    const runUpdate = await this.store.update({
      envelope: {
        ...run,
        payload: updatedRunPayload,
        meta: { ...run.meta, updatedAt: now },
      },
      message: `Attach ${plannedRunId} to ${options.runId}`,
    });
    if (!runUpdate.success) throw new ProtocolContextError(422, 'UPDATE_FAILED', runUpdate.error ?? 'Failed to attach protocol to run.');

    return { plannedRunId, methodEventGraphId, runId: options.runId };

    });
  }

  async specializeForExperiment(options: SpecializeForExperimentOptions): Promise<RecordEnvelope> {
    return recordDecision(this.store,{input:{options},message:'ProtocolContextService.specializeForExperiment'},async()=>{
    if (!options.studyId) throw new ProtocolContextError(400, 'BAD_REQUEST', 'studyId is required.');
    if (!options.experimentId) throw new ProtocolContextError(400, 'BAD_REQUEST', 'experimentId is required.');
    const source = await this.store.get(options.protocolId);
    if (!source) throw new ProtocolContextError(404, 'NOT_FOUND', `Protocol not found: ${options.protocolId}`);
    const kind = recordKind(source);
    if (kind !== 'protocol' && kind !== 'local-protocol') {
      throw new ProtocolContextError(400, 'BAD_PROTOCOL', `Record ${options.protocolId} is not a protocol or local-protocol.`);
    }
    const sourcePayload = asObject(source.payload);
    const title = options.title ?? `${recordTitle(source) ?? options.protocolId} experiment method`;
    const recordId = makeId('LPR-', title);
    const inheritedRef = kind === 'local-protocol'
      ? asObject(sourcePayload.inherits_from)
      : refFor(options.protocolId, 'protocol', recordTitle(source));
    if (kind === 'protocol') {
      const revision = await new RecordRevisionService(this.store).capture(source, options.actor ?? 'system', 'derivation');
      inheritedRef.revisionRef = revisionRef(revision.recordId);
    }
    // Seed the plate-setting sections from the inherited universal protocol's
    // abstract roles. Specializing from a universal protocol: roles are on the
    // source payload (already loaded — no extra fetch). Specializing from an
    // existing local protocol: roles live on its universal parent — one fetch.
    let inheritedRoles: InheritedRoles | undefined;
    if (kind === 'protocol') {
      inheritedRoles = asObject(sourcePayload.roles);
    } else {
      const parentProtocolId = asObject(sourcePayload.inherits_from).id;
      if (typeof parentProtocolId === 'string') {
        const parent = await new RecordRevisionService(this.store).resolve({ id: parentProtocolId, ...(inheritedRef.revisionRef ? { revisionRef: inheritedRef.revisionRef as import('../revisions/RecordRevisionService.js').RevisionRef } : {}) });
        inheritedRoles = asObject(asObject(parent?.payload).roles);
      }
    }
    const now = new Date().toISOString();
    const payload = {
      kind: 'local-protocol',
      protocolLayer: 'lab',
      recordId,
      title,
      inherits_from: Object.keys(inheritedRef).length > 0 ? inheritedRef : refFor(options.protocolId, kind, recordTitle(source)),
      status: 'draft',
      links: {
        studyId: options.studyId,
        experimentId: options.experimentId,
      },
      ...(typeof sourcePayload.overview === 'string' ? { overview: sourcePayload.overview } : {}),
      ...(typeof sourcePayload.purpose === 'string' ? { purpose: sourcePayload.purpose } : {}),
      ...(typeof sourcePayload.notes === 'string' ? { notes: sourcePayload.notes } : {}),
      ...buildSetupSections(inheritedRoles),
      overrides: {},
      createdAt: now,
      updatedAt: now,
    };
    const envelope: RecordEnvelope = { recordId, schemaId: LOCAL_PROTOCOL_SCHEMA_ID, payload, meta: { createdAt: now, updatedAt: now } };
    const created = await this.store.create({ envelope, message: `Specialize ${options.protocolId} for ${options.experimentId}` });
    if (!created.success || !created.envelope) throw new ProtocolContextError(422, 'CREATE_FAILED', created.error ?? 'Failed to create local-protocol.');
    return created.envelope;

    });
  }

  async promoteRunMethod(options: PromoteRunMethodOptions): Promise<RecordEnvelope> {
    return recordDecision(this.store,{input:{options},message:'ProtocolContextService.promoteRunMethod'},async()=>{
    const run = options.runId ? await this.store.get(options.runId) : null;
    const plannedRunId = options.plannedRunId ?? refId(asObject(run?.payload).plannedRunRef);
    const plannedRun = plannedRunId ? await this.store.get(plannedRunId) : null;
    const eventGraphId = options.eventGraphId ?? payloadString(run, 'methodEventGraphId') ?? payloadString(plannedRun, 'methodEventGraphId');
    const eventGraph = eventGraphId ? await this.store.get(eventGraphId) : null;

    if (!run && !plannedRun && !eventGraph) {
      throw new ProtocolContextError(400, 'BAD_REQUEST', 'Provide runId, plannedRunId, or eventGraphId for promotion.');
    }

    const studyId = options.studyId
      ?? payloadString(run, 'studyId')
      ?? linkString(run, 'studyId')
      ?? linkString(plannedRun, 'studyId')
      ?? linkString(eventGraph, 'studyId');
    if (!studyId) throw new ProtocolContextError(400, 'BAD_REQUEST', 'studyId is required or must be available from the run method.');

    let inheritedRef: Record<string, unknown> | undefined;
    const plannedPayload = asObject(plannedRun?.payload);
    const plannedHasRefs = protocolIdsOf(plannedPayload).length > 0 || asObject(plannedPayload.localProtocolRef).id !== undefined;
    const localProtocolSource = plannedHasRefs ? plannedPayload : asObject(run?.payload);
    const localProtocolId = protocolIdsOf(localProtocolSource)[0];
    if (localProtocolId) {
      const localProtocol = await this.store.get(localProtocolId);
      inheritedRef = asObject(asObject(localProtocol?.payload).inherits_from);
    }
    if (!inheritedRef || Object.keys(inheritedRef).length === 0) {
      const sourceRef = asObject(plannedPayload.sourceRef);
      if (typeof sourceRef.id === 'string' && typeof sourceRef.type === 'string') inheritedRef = sourceRef;
    }
    if (!inheritedRef || Object.keys(inheritedRef).length === 0) {
      const methodContext = asObject(asObject(eventGraph?.payload).methodContext);
      inheritedRef = asObject(methodContext.protocolRef);
      if (Object.keys(inheritedRef).length === 0) inheritedRef = asObject(methodContext.localProtocolRef);
    }
    if (!inheritedRef || Object.keys(inheritedRef).length === 0) {
      if (eventGraphId) inheritedRef = refFor(eventGraphId, 'event-graph', recordTitle(eventGraph));
      else if (plannedRunId) inheritedRef = refFor(plannedRunId, 'planned-run', recordTitle(plannedRun));
    }

    const baseTitle = options.title
      ?? `${recordTitle(run) ?? recordTitle(plannedRun) ?? recordTitle(eventGraph) ?? 'Promoted method'} template`;
    const recordId = makeId('LPR-', baseTitle);
    const now = new Date().toISOString();
    const payload = {
      kind: 'local-protocol',
      protocolLayer: 'lab',
      recordId,
      title: baseTitle,
      inherits_from: inheritedRef,
      status: 'draft',
      links: { studyId },
      notes: [
        options.runId ? `Promoted from run ${options.runId}.` : undefined,
        plannedRunId ? `Planned-run ${plannedRunId}.` : undefined,
        eventGraphId ? `Method event graph ${eventGraphId}.` : undefined,
      ].filter(Boolean).join(' '),
      overrides: {},
      createdAt: now,
      updatedAt: now,
    };
    const envelope: RecordEnvelope = { recordId, schemaId: LOCAL_PROTOCOL_SCHEMA_ID, payload, meta: { createdAt: now, updatedAt: now } };
    const created = await this.store.create({ envelope, message: `Promote run method to project template ${recordId}` });
    if (!created.success || !created.envelope) throw new ProtocolContextError(422, 'CREATE_FAILED', created.error ?? 'Failed to create project template.');
    return created.envelope;

    });
  }
}
