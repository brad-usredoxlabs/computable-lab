/**
 * Controls & QMS Plan 5 (M2) — the read-only Auditor Packet.
 *
 * A bounded, ACL-aware graph walk for one run, emitted as deterministic open
 * YAML + human-readable Markdown. The packet is a PROJECTION: it reads
 * records and renders them; it never writes, never captures a revision, and
 * never mutates a lifecycle (strictly zero writes — the export path has no
 * store.create/update surface at all).
 *
 * Sections (all sorted by record id for deterministic re-emission):
 *  - run + event-graph, each with its EXISTING record-revision pins listed
 *    (revisions are listed, never captured — zero writes);
 *  - measurement contexts + biological contexts, well groups;
 *  - observable-bound control assignments (WRA-*) and the assertions (ASN-*)
 *    they stand on;
 *  - evidence (EVD-*) — PASSING AND FAILING verdicts alike, with the stance
 *    and assessment verbatim (a refutes verdict stays durable evidence);
 *  - material provenance chains: a bounded walk over the material kinds
 *    (material → material-instance → aliquot / material-lot / material-spec /
 *    material-receiving). Principle 4: the hierarchy is NEVER collapsed —
 *    every layer stays its own entry with its own refs;
 *  - calibration pins (CAL-*): every calibration-record referencing an
 *    equipment record in scope, expired or not;
 *  - training / competency (TRR-*, AUTH-*): records referenced from any
 *    in-scope payload;
 *  - signatures (SIG-*): signer + timestamp + explicit meaning (action code
 *    + statement), content-hash bound;
 *  - append-only audit events (EVT-*) whose subject is in scope;
 *  - linked deviations (DEV-*): whose evidence/context/run refs touch the
 *    run scope.
 *
 * ACL FAILS CLOSED: a record the actor may not read is OMITTED entirely — no
 * id, no title, no payload, no count. With no ACL surface wired at all,
 * NOTHING is readable (the packet comes back empty and says so).
 *
 * Determinism: section arrays are sorted by record id; the packet content
 * hash is computed over the sections BEFORE the generation timestamp is
 * attached, so re-emitting the same scope yields the same content hash.
 */
import { stringify as yamlStringify } from 'yaml';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { RunWorkspaceService } from '../run-workspace/RunWorkspaceService.js';
import type { RecordEnvelope } from '../store/types.js';
import type { ReadView } from '../security/SourceReadService.js';

/** Material-provenance family (Principle 4 hierarchy — never collapsed).
 *  The kind list is a read-projection inventory in the RunWorkspaceService
 *  pattern (that service lists its kinds the same way); it carries no policy. */
const MATERIAL_KINDS = new Set(['material', 'material-instance', 'aliquot', 'material-lot', 'material-spec', 'material-receiving']);
/** Training / competency kinds reported when referenced from scope. */
const TRAINING_KINDS = new Set(['training-record', 'competency-authorization']);
/** Bounded walk depth for the material provenance chains. */
const MATERIAL_WALK_DEPTH = 6;

export type AuditorPacketFormat = 'yaml' | 'markdown';

export class AuditorPacketError extends Error {
  constructor(public code: string, message: string, public status = 500) { super(message); }
}

export interface PacketStore {
  get(id: string): Promise<RecordEnvelope | null>;
  list(filter?: { kind?: string; schemaId?: string; limit?: number }): Promise<RecordEnvelope[]>;
}

export interface AuditorPacketDeps {
  store: PacketStore;
  /** The ACL projection of the requesting actor (SourceReadService.view).
   *  Absent → the authorizationService check is used. Absent BOTH → nothing
   *  is readable (fail closed; the packet's acl note says so). */
  view?: ReadView;
  authorizationService?: { canAccess(userId: string, action: 'read', record: RecordEnvelope): Promise<boolean> };
  actor?: string;
}

export interface PacketRecord {
  recordId: string;
  kind: string;
  schemaId: string;
  /** Content hash of the record head at emission time (revision identity
   *  without a capture — zero writes). */
  contentHash: string;
  /** Existing record-revision pins for this record (listed, never created). */
  revisionRefs: string[];
  title?: string;
  /** Verbatim payload for the judgment-bearing sections (evidence verdicts,
   *  signatures, deviations, calibration, training, materials); an id+hash
   *  inventory for the structural sections. */
  payload?: Record<string, unknown>;
}

export interface AuditorPacketSections {
  run: PacketRecord | null;
  eventGraph: PacketRecord | null;
  measurementContexts: PacketRecord[];
  contexts: PacketRecord[];
  wellGroups: PacketRecord[];
  controlAssignments: PacketRecord[];
  assertions: PacketRecord[];
  claims: PacketRecord[];
  evidence: PacketRecord[];
  deviations: PacketRecord[];
  materials: PacketRecord[];
  calibration: PacketRecord[];
  training: PacketRecord[];
  signatures: PacketRecord[];
  auditEvents: PacketRecord[];
}

export interface AuditorPacket {
  kind: 'auditor-packet';
  packetId: string;
  runId: string;
  /** ISO generation timestamp — attached AFTER the content hash so the hash
   *  stays deterministic across re-emissions of the same scope. */
  generatedAt: string;
  contentHash: string;
  acl: { mode: 'view' | 'authorization-service' | 'none'; note: string };
  sections: AuditorPacketSections;
}

/** A record ref collected from a payload ({kind:'record', id, ...}). */
interface CollectedRef { id: string; type?: string }

export class AuditorPacketService {
  constructor(private readonly deps: AuditorPacketDeps) {}

  /** The full packet object (deterministic content + generation stamp).
   *  Null when the run is missing or the actor may not read it. */
  async build(runId: string): Promise<AuditorPacket | null> {
    this.readable.clear();
    const { store } = this.deps;
    const runEnvelope = await store.get(runId);
    if (!runEnvelope || object(runEnvelope.payload).kind !== 'run') return null;
    if (!await this.canRead(runEnvelope)) return null; // fail closed: NO packet for an unreadable run

    // The run-scoped assembly reuses the existing run-workspace authority
    // (same service + ACL view the /runs/:id/workspace route serves).
    const workspaceStore = (this.deps.view ? this.deps.view.store : store) as PacketStore;
    const workspace = await new RunWorkspaceService(workspaceStore as never, this.deps.view).getRunWorkspace(runId);
    if (!workspace) return null;

    const scopeIds = new Set<string>([runId]);
    const add = (id: string | undefined | null): void => { if (typeof id === 'string' && id) scopeIds.add(id); };
    add(workspace.run.recordId);
    add(workspace.eventGraph?.recordId);
    for (const context of workspace.measurementContexts) add(context.recordId);
    for (const group of workspace.wellGroups) add(group.recordId);
    for (const assignments of Object.values(workspace.wellRoleAssignmentsByContext)) for (const a of assignments) add(a.recordId);
    for (const measurement of workspace.measurements) add(measurement.recordId);
    for (const claim of workspace.claims) add(claim.recordId);
    for (const assertion of workspace.assertions) add(assertion.recordId);
    for (const evidence of workspace.evidence) add(evidence.recordId);

    const candidates: Array<RecordEnvelope> = [
      workspace.run,
      ...(workspace.eventGraph ? [workspace.eventGraph] : []),
      ...workspace.measurementContexts,
      ...workspace.wellGroups,
      ...Object.values(workspace.wellRoleAssignmentsByContext).flat(),
      ...workspace.measurements,
      ...workspace.claims,
      ...workspace.assertions,
      ...workspace.evidence,
    ];
    const inScopeEnvelopes: RecordEnvelope[] = [];
    for (const envelope of candidates) {
      if (await this.canRead(envelope)) inScopeEnvelopes.push(envelope);
    }

    // Collect every record ref from every in-scope payload (shallow by design).
    const refs = new Map<string, CollectedRef>();
    for (const envelope of inScopeEnvelopes) {
      for (const ref of collectRecordRefs(envelope.payload)) refs.set(ref.id, ref);
    }

    // Existing revision pins, listed ONCE and grouped (never captured).
    const revisionsBySource = new Map<string, string[]>();
    try {
      for (const revision of await store.list({ kind: 'record-revision', limit: 5000 })) {
        const sourceId = object(revision.payload).sourceRecordId;
        if (typeof sourceId !== 'string') continue;
        const list = revisionsBySource.get(sourceId) ?? [];
        list.push(revision.recordId);
        revisionsBySource.set(sourceId, list);
      }
    } catch {
      // A store without revision listing reports empty pins honestly.
    }
    const pinsFor = (id: string): string[] => [...(revisionsBySource.get(id) ?? [])].sort();

    // Material provenance: seed from refs whose kind is in the material
    // family, then walk their material-family refs (bounded depth). Every
    // layer stays its own entry — never collapsed (Principle 4).
    const materials = new Map<string, PacketRecord>();
    let frontier = [...refs.values()].filter(ref => !ref.type || MATERIAL_KINDS.has(ref.type));
    for (let depth = 0; depth < MATERIAL_WALK_DEPTH && frontier.length > 0; depth += 1) {
      const next: CollectedRef[] = [];
      for (const ref of frontier) {
        if (materials.has(ref.id)) continue;
        const envelope = await this.readReadable(ref.id);
        if (!envelope || !MATERIAL_KINDS.has(String(object(envelope.payload).kind ?? ''))) continue;
        materials.set(ref.id, await this.packetRecord(envelope, true, pinsFor));
        for (const nested of collectRecordRefs(envelope.payload)) {
          if (materials.has(nested.id)) continue;
          if (nested.type && !MATERIAL_KINDS.has(nested.type)) continue;
          next.push(nested);
        }
      }
      frontier = next;
    }

    // Biological contexts (CTX-*): listed by their declared schema id, kept
    // when the context itself or a ref inside it touches the run scope.
    const contexts: PacketRecord[] = [];
    try {
      for (const envelope of await store.list({ schemaId: 'computable-lab/context', limit: 5000 })) {
        if (contexts.some(c => c.recordId === envelope.recordId)) continue;
        if (!await this.canRead(envelope)) continue;
        const touches = scopeIds.has(envelope.recordId)
          || collectRecordRefs(envelope.payload).some(ref => scopeIds.has(ref.id));
        if (!touches) continue;
        contexts.push(await this.packetRecord(envelope, false, pinsFor));
      }
    } catch {
      // Context listing unavailable → the section reports empty, honestly.
    }

    // Equipment used in scope (measurement contexts) — the calibration and
    // competency links hang off this set.
    const equipmentIds = new Set<string>();
    for (const context of workspace.measurementContexts) {
      const equipmentId = object(object(context.payload).equipment_ref).id;
      if (typeof equipmentId === 'string' && equipmentId) equipmentIds.add(equipmentId);
    }

    // Calibration pins: every CAL-* referencing an in-scope equipment record
    // (or referenced from an in-scope payload), expired or not.
    const calibration: PacketRecord[] = [];
    try {
      for (const envelope of await store.list({ kind: 'calibration-record', limit: 1000 })) {
        const equipmentRef = object(object(envelope.payload).equipmentRef);
        const linked = typeof equipmentRef.id === 'string' && equipmentIds.has(equipmentRef.id);
        if (!linked && !refs.has(envelope.recordId)) continue;
        if (!await this.canRead(envelope)) continue;
        calibration.push(await this.packetRecord(envelope, true, pinsFor));
      }
    } catch { /* section reports empty */ }

    // Training / competency: TRR-*/AUTH-* referenced from any in-scope
    // payload, or authorizing equipment used in scope (equipmentRefs).
    const training: PacketRecord[] = [];
    const considerTraining = async (envelope: RecordEnvelope): Promise<void> => {
      if (training.some(t => t.recordId === envelope.recordId)) return;
      if (!await this.canRead(envelope)) return;
      training.push(await this.packetRecord(envelope, true, pinsFor));
    };
    for (const ref of refs.values()) {
      const envelope = await this.readReadable(ref.id);
      if (envelope && TRAINING_KINDS.has(String(object(envelope.payload).kind ?? ''))) await considerTraining(envelope);
    }
    try {
      for (const kind of TRAINING_KINDS) {
        for (const envelope of await store.list({ kind, limit: 1000 })) {
          // competency-authorization declares its equipment scope under
          // `scope.equipmentRefs`; check the declared shape, not a guess.
          const equipmentRefs = object(object(envelope.payload).scope).equipmentRefs
            ?? object(envelope.payload).equipmentRefs;
          const linked = Array.isArray(equipmentRefs) && equipmentRefs.some(ref => {
            const id = object(ref).id;
            return typeof id === 'string' && equipmentIds.has(id);
          });
          if (linked) await considerTraining(envelope);
        }
      }
    } catch { /* section reports empty */ }
    // One-level expansion: an included authorization names its training
    // records (basis.trainingRecordRefs) — they travel with it.
    for (const record of [...training]) {
      for (const ref of collectRecordRefs(record.payload)) {
        if (ref.type && !TRAINING_KINDS.has(ref.type)) continue;
        if (training.some(t => t.recordId === ref.id)) continue;
        const envelope = await this.readReadable(ref.id);
        if (envelope && TRAINING_KINDS.has(String(object(envelope.payload).kind ?? ''))) await considerTraining(envelope);
      }
    }

    // Linked deviations: evidence/affected/context/run refs touching scope.
    // Collected BEFORE signatures/audit events so a signature or event bound
    // to a deviation counts as in-scope.
    const deviations: PacketRecord[] = [];
    try {
      for (const envelope of await store.list({ kind: 'deviation', limit: 1000 })) {
        const payload = object(envelope.payload);
        const linked = [
          ...refIds(payload.evidence_refs), ...refIds(payload.affected_record_refs),
          ...(object(payload.context_ref).id ? [String(object(payload.context_ref).id)] : []),
          ...(object(payload.source_run_ref).id ? [String(object(payload.source_run_ref).id)] : []),
        ].some(id => scopeIds.has(id));
        if (!linked) continue;
        if (!await this.canRead(envelope)) continue;
        add(envelope.recordId);
        deviations.push(await this.packetRecord(envelope, true, pinsFor));
      }
    } catch { /* section reports empty */ }

    // Signatures bound to an in-scope record: signer + timestamp + meaning.
    const signatures: PacketRecord[] = [];
    try {
      for (const envelope of await store.list({ kind: 'signature', limit: 5000 })) {
        const subjectId = object(object(envelope.payload).subject).recordId;
        if (typeof subjectId !== 'string' || !scopeIds.has(subjectId)) continue;
        if (!await this.canRead(envelope)) continue;
        signatures.push(await this.packetRecord(envelope, true, pinsFor));
      }
    } catch { /* section reports empty */ }

    // Append-only audit events whose subject is in scope.
    const auditEvents: PacketRecord[] = [];
    try {
      for (const envelope of await store.list({ kind: 'audit-event', limit: 5000 })) {
        const subjectId = object(envelope.payload).subjectId;
        if (typeof subjectId !== 'string' || !scopeIds.has(subjectId)) continue;
        if (!await this.canRead(envelope)) continue;
        auditEvents.push(await this.packetRecord(envelope, false, pinsFor));
      }
    } catch { /* section reports empty */ }

    const sections: AuditorPacketSections = {
      run: await this.packetRecord(workspace.run, true, pinsFor),
      eventGraph: workspace.eventGraph ? await this.packetRecord(workspace.eventGraph, true, pinsFor) : null,
      measurementContexts: await this.records(workspace.measurementContexts, pinsFor),
      contexts: sortById(contexts),
      wellGroups: await this.records(workspace.wellGroups, pinsFor),
      controlAssignments: await this.records(Object.values(workspace.wellRoleAssignmentsByContext).flat(), pinsFor),
      assertions: await this.records(workspace.assertions, pinsFor),
      claims: await this.records(workspace.claims, pinsFor),
      // Passing AND failing verdicts alike — a refutes verdict is durable
      // evidence, so the section carries the verbatim payload (judgment-bearing).
      evidence: await this.recordsWithPayload(workspace.evidence, pinsFor),
      deviations: sortById(deviations),
      materials: sortById([...materials.values()]),
      calibration: sortById(calibration),
      training: sortById(training),
      signatures: sortById(signatures),
      auditEvents: sortById(auditEvents),
    };

    // The content hash covers the SECTIONS only; generatedAt is attached
    // afterwards so re-emission of the same scope is hash-stable.
    const hash = contentHash(sections);
    const acl = this.deps.view
      ? { mode: 'view' as const, note: 'Emitted under the requesting actor\'s source-read view; unreadable records are omitted entirely.' }
      : this.deps.authorizationService && this.deps.actor
        ? { mode: 'authorization-service' as const, note: 'Emitted under the authorization service\'s read checks; unreadable records are omitted entirely.' }
        : { mode: 'none' as const, note: 'No ACL surface was wired — nothing is readable and the packet is empty by construction.' };
    return {
      kind: 'auditor-packet',
      packetId: `PKT-${hash.slice(0, 16).toUpperCase()}`,
      runId,
      generatedAt: new Date().toISOString(),
      contentHash: hash,
      acl,
      sections,
    };
  }

  /** Render the packet as deterministic open YAML. */
  static toYaml(packet: AuditorPacket): string {
    return yamlStringify(packet, { lineWidth: 0 });
  }

  /** Render the packet as human-readable Markdown. */
  static toMarkdown(packet: AuditorPacket): string {
    const lines: string[] = [];
    lines.push(`# Auditor Packet — ${packet.runId}`);
    lines.push('');
    lines.push(`- Packet: \`${packet.packetId}\``);
    lines.push(`- Generated: ${packet.generatedAt}`);
    lines.push(`- Content hash: \`${packet.contentHash}\``);
    lines.push(`- ACL: ${packet.acl.mode} — ${packet.acl.note}`);
    lines.push('');
    const section = (title: string, records: PacketRecord[] | PacketRecord | null, render?: (r: PacketRecord) => string[]): void => {
      const list = records === null ? [] : Array.isArray(records) ? records : [records];
      lines.push(`## ${title} (${list.length})`);
      lines.push('');
      if (list.length === 0) { lines.push('_None in scope._'); lines.push(''); return; }
      for (const record of list) {
        lines.push(...(render
          ? render(record)
          : [`- \`${record.recordId}\` (${record.kind}) — content \`${record.contentHash.slice(0, 12)}\`${record.revisionRefs.length ? ` — revisions: ${record.revisionRefs.map(r => `\`${r}\``).join(', ')}` : ''}`]));
      }
      lines.push('');
    };
    const withRevisions = (r: PacketRecord): string[] => [
      `- \`${r.recordId}\`${typeof object(r.payload).title === 'string' ? ` — ${String(object(r.payload).title)}` : ''} (content \`${r.contentHash.slice(0, 12)}\`)`,
      ...(r.revisionRefs.length ? [`  - existing revisions: ${r.revisionRefs.map(v => `\`${v}\``).join(', ')}`] : []),
    ];
    section('Run', packet.sections.run, withRevisions);
    section('Event graph', packet.sections.eventGraph, withRevisions);
    section('Control verdicts (evidence — passing and failing)', packet.sections.evidence, r => {
      const payload = object(r.payload ?? {});
      const stance = Array.isArray(payload.supports) ? 'supports' : Array.isArray(payload.refutes) ? 'refutes' : Array.isArray(payload.assesses) ? 'assesses' : '—';
      return [
        `- \`${r.recordId}\` — assessment: **${String(payload.assessment ?? '—')}**, stance: ${stance}, status: ${String(payload.status ?? 'active')}`,
        ...(r.revisionRefs.length ? [`  - pinned revisions: ${r.revisionRefs.map(v => `\`${v}\``).join(', ')}`] : []),
      ];
    });
    section('Control assignments (observable-bound)', packet.sections.controlAssignments);
    section('Assertions', packet.sections.assertions);
    section('Claims', packet.sections.claims);
    section('Measurement contexts', packet.sections.measurementContexts);
    section('Biological contexts', packet.sections.contexts);
    section('Well groups', packet.sections.wellGroups);
    section('Material provenance (Concept → Formulation → Instance → Aliquot — never collapsed)', packet.sections.materials, r => [
      `- \`${r.recordId}\` (${r.kind})${typeof r.title === 'string' ? ` — ${r.title}` : ''} (content \`${r.contentHash.slice(0, 12)}\`)`,
      ...collectRecordRefs(r.payload).map(ref => `  - ref → \`${ref.id}\`${ref.type ? ` (${ref.type})` : ''}`),
    ]);
    section('Calibration pins', packet.sections.calibration, r => [
      `- \`${r.recordId}\` — status: ${String(object(r.payload).status ?? '—')}, performed: ${String(object(r.payload).performedAt ?? '—')}, due: ${String(object(r.payload).dueAt ?? '—')}, equipment: ${String(object(object(r.payload).equipmentRef).id ?? '—')}`,
    ]);
    section('Training / competency', packet.sections.training, r => [
      `- \`${r.recordId}\` (${r.kind}) — basis: ${String(object(r.payload).qualificationBasis ?? object(r.payload).method ?? '—')}`,
    ]);
    section('Signatures (signer + timestamp + explicit meaning)', packet.sections.signatures, r => {
      const payload = object(r.payload ?? {});
      const meaning = object(payload.meaning);
      return [
        `- \`${r.recordId}\` — signed by **${String(payload.signedBy ?? '—')}** at ${String(payload.signedAt ?? '—')}, action: \`${String(payload.action ?? '—')}\`${typeof meaning.statement === 'string' ? ` — "${meaning.statement}"` : ''}, subject: ${String(object(payload.subject).recordId ?? '—')} (content \`${r.contentHash.slice(0, 12)}\`)`,
      ];
    });
    section('Audit events (append-only)', packet.sections.auditEvents, r => [
      `- \`${r.recordId}\` — ${String(object(r.payload).occurredAt ?? '—')} ${String(object(r.payload).actor ?? '—')} \`${String(object(r.payload).action ?? '—')}\` → ${String(object(r.payload).subjectId ?? '—')}`,
    ]);
    section('Linked deviations', packet.sections.deviations, r => [
      `- \`${r.recordId}\` — disposition: ${String(object(r.payload).disposition ?? '—')}, state: ${String(object(r.payload).state ?? '—')}`,
      ...(Array.isArray(object(r.payload).evidence_refs) ? (object(r.payload).evidence_refs as Array<Record<string, unknown>>).map(ref => `  - evidence → \`${String(object(ref).id)}\` pinned at \`${String(object(object(ref).revisionRef).id ?? '—')}\``) : []),
    ]);
    return lines.join('\n');
  }

  /** Per-build readability memo (cleared at the start of every build). */
  private readonly readable = new Map<string, boolean>();

  private async canRead(envelope: RecordEnvelope): Promise<boolean> {
    const cached = this.readable.get(envelope.recordId);
    if (cached !== undefined) return cached;
    let result = false;
    if (this.deps.view) {
      result = this.deps.view.ids.has(envelope.recordId) && await this.deps.view.canRead(envelope.recordId);
    } else if (this.deps.authorizationService && this.deps.actor) {
      result = await this.deps.authorizationService.canAccess(this.deps.actor, 'read', envelope);
    }
    // else: fail closed — no ACL surface → nothing is readable
    this.readable.set(envelope.recordId, result);
    return result;
  }

  /** Read a record only when the actor may read it (fail closed → null). */
  private async readReadable(id: string): Promise<RecordEnvelope | null> {
    const envelope = await this.deps.store.get(id);
    if (!envelope) return null;
    return await this.canRead(envelope) ? envelope : null;
  }

  private async records(envelopes: RecordEnvelope[], pinsFor: (id: string) => string[]): Promise<PacketRecord[]> {
    const out: PacketRecord[] = [];
    for (const envelope of envelopes) {
      if (!await this.canRead(envelope)) continue; // omitted entirely — never leaked
      out.push(await this.packetRecord(envelope, false, pinsFor));
    }
    return sortById(out);
  }

  /** Like records(), but embeds the verbatim payload (judgment-bearing sections). */
  private async recordsWithPayload(envelopes: RecordEnvelope[], pinsFor: (id: string) => string[]): Promise<PacketRecord[]> {
    const out: PacketRecord[] = [];
    for (const envelope of envelopes) {
      if (!await this.canRead(envelope)) continue; // omitted entirely — never leaked
      out.push(await this.packetRecord(envelope, true, pinsFor));
    }
    return sortById(out);
  }

  /** Build one packet entry. `withPayload` embeds the verbatim payload for
   *  the judgment-bearing sections; structural sections get the id+hash
   *  inventory. Revision pins are LISTED from existing record-revision
   *  records — never captured (zero writes). */
  private async packetRecord(envelope: RecordEnvelope, withPayload: boolean, pinsFor: (id: string) => string[]): Promise<PacketRecord> {
    const payload = object(envelope.payload);
    const record: PacketRecord = {
      recordId: envelope.recordId,
      kind: String(payload.kind ?? 'record'),
      schemaId: envelope.schemaId,
      contentHash: contentHash(envelope.payload),
      revisionRefs: pinsFor(envelope.recordId),
    };
    if (typeof payload.title === 'string') record.title = payload.title;
    if (withPayload) {
      // Refs to records the actor may not read are redacted so a readable
      // record never leaks an unreadable record's identity (fail closed).
      const redacted = new Set<string>();
      for (const ref of collectRecordRefs(payload)) {
        if (redacted.has(ref.id)) continue;
        const target = await this.deps.store.get(ref.id);
        if (!target || !await this.canRead(target)) redacted.add(ref.id);
      }
      record.payload = redacted.size ? redactPayload(payload, redacted) as Record<string, unknown> : payload;
    }
    return record;
  }
}

/** Deep copy with every id/recordId naming a redacted record replaced by
 *  `[redacted]` — the link stays visible, the identity does not. */
function redactPayload(value: unknown, redacted: Set<string>): unknown {
  if (Array.isArray(value)) return value.map(item => redactPayload(item, redacted));
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if ((key === 'id' || key === 'recordId') && typeof item === 'string' && redacted.has(item)) out[key] = '[redacted]';
    else out[key] = redactPayload(item, redacted);
  }
  return out;
}

function sortById<T extends { recordId: string }>(records: T[]): T[] {
  return [...records].sort((a, b) => a.recordId.localeCompare(b.recordId));
}

function refIds(value: unknown): string[] {
  return Array.isArray(value) ? value.map(item => object(item).id).filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
}

/** Shallow collector of {kind:'record', id, type} refs from a payload. */
export function collectRecordRefs(payload: unknown): CollectedRef[] {
  const out: CollectedRef[] = [];
  const seen = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) { for (const item of value) visit(item); return; }
    if (!value || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    if (record.kind === 'record' && typeof record.id === 'string' && record.id && !seen.has(record.id)) {
      seen.add(record.id);
      out.push({ id: record.id, ...(typeof record.type === 'string' ? { type: record.type } : {}) });
    }
    for (const key of Object.keys(record)) visit(record[key]);
  };
  visit(payload);
  return out;
}
