import {createProtocolStepEditing} from './ProtocolStepEditingCore.js';
type Payload = Record<string, unknown>
type Step = Record<string, unknown> & { stepId: string }

/** The exact D4 stale-sha message (acceptance string — reproduce VERBATIM). */
export const STALE_PROTOCOL_WRITE_MESSAGE = 'Someone changed this protocol - reload and try again.'

/**
 * The payload fields a `step_insert` op may carry, PROTO-AI-9 (architect
 * ruling Option (i)): the per-kind step payload the envelope
 * (protocol-edit-op.schema.yaml StepInsertOp) requires per kind, mirroring
 * protocol.schema.yaml kind payloads. The envelope validates completeness
 * server-side BEFORE this ever runs; the applier copies these fields through
 * EXPLICITLY onto the minted record step — never a spread of the op, so
 * op/anchor keys cannot leak into the record. Shapes are the validated
 * record-schema shapes (WellSelector/Expr/concentration/reference-ratio/RoleId
 * strings); the applier keeps them structural — schema-owned, re-typed here
 * only as the type mirror.
 */
interface InsertPayloadFields {
  /** { labwareRole, wells? } (envelope $defs/InsertTarget). */
  target?: Record<string, unknown>
  /** { labwareRole, wells? } (envelope $defs/InsertSource). */
  source?: Record<string, unknown>
  /** { materialRole } | { materialId } (envelope $defs/InsertMaterial). */
  material?: Record<string, unknown>
  /** WellSelector shape (protocol.schema.yaml:612-649). */
  wells?: Record<string, unknown>
  modality?: string
  channels?: string[]
  instrumentRole?: string
  /** Expr: number | boolean | string | { param } (protocol.schema.yaml:654-667). */
  cycles?: unknown
  volume_uL?: unknown
  washVolume_uL?: unknown
  duration_min?: unknown
  temperature_C?: unknown
  working_concentration?: Record<string, unknown>
  ratio?: Record<string, unknown>
  producesArtifactId?: string
}

/**
 * The payload fields a kind-changing `step_update` op may carry, PROTO-AI-2/8
 * (architect ruling Option (i) RELAXED): the NEW kind's payload fields,
 * permitted ONLY together with `kind`, required by NOTHING at envelope level
 * (per-kind completeness is the record PUT's authority). Same field vocabulary
 * as insert, mirrored here from envelope $defs/UpdateTarget/UpdateSource/
 * UpdateMaterial/WellSelector/Expr and the per-kind whitelists (protocol-edit-
 * op.schema.yaml StepUpdateOp allOf); parity of the per-kind sets with the
 * record defs is drift-locked in ProtocolEditOpSchema.test.ts.
 */
type UpdatePayloadFields = InsertPayloadFields & {
  /** Optional authoring hint (StepTransfer.mappingHint, protocol.schema.yaml:923-927). */
  mappingHint?: Record<string, unknown>
}

/** The declared payload-field SUPERSET (update side) — the ONLY keys the
 *  kind-change rebuild reads off the op and prunes off the step (explicit
 *  picks; never a spread of the op, so op/stepId can never leak). Mirrors the
 *  envelope's whitelist union; order mirrors INSERT_PAYLOAD_FIELDS + mappingHint. */
const UPDATE_PAYLOAD_FIELDS = [
  'target', 'source', 'material', 'wells', 'modality', 'channels', 'instrumentRole',
  'cycles', 'volume_uL', 'washVolume_uL', 'duration_min', 'temperature_C',
  'working_concentration', 'ratio', 'producesArtifactId', 'mappingHint',
] as const satisfies readonly (keyof UpdatePayloadFields)[]

/**
 * kind → allowed payload fields on a kind change — the TypeScript MIRROR of
 * envelope $defs/StepPayloadFields (protocol-edit-op.schema.yaml). The applier
 * keeps the rebuild's keep/drop decision DATA-shaped here so the envelope
 * stays the single vocabulary authority (parity drift-locked in
 * ProtocolEditOpSchema.test.ts; envelope → record-def parity, and the app
 * mirror below is pinned to these exact sets by protocolEditOps.test.ts).
 * Superseded-field disposition (architect §4): on a kind change the step is
 * rebuilt keeping every BASE field untouched; a payload field rides the new
 * step only if the NEW kind allows it — the op's explicit value wins, else the
 * step's existing value is kept; a field outside the new kind's list is DROPPED
 * (dead data never rides the ledger).
 */
const STEP_PAYLOAD_FIELDS_BY_KIND: Record<string, ReadonlySet<string>> = {
  add_material: new Set(['target', 'wells', 'material', 'working_concentration', 'ratio', 'volume_uL']),
  transfer: new Set(['source', 'target', 'working_concentration', 'ratio', 'volume_uL', 'mappingHint']),
  mix: new Set(['target', 'wells', 'cycles', 'volume_uL']),
  wash: new Set(['target', 'wells', 'cycles', 'washVolume_uL']),
  incubate: new Set(['target', 'wells', 'duration_min', 'temperature_C']),
  read: new Set(['target', 'wells', 'modality', 'channels', 'instrumentRole']),
  harvest: new Set(['source', 'wells', 'volume_uL', 'producesArtifactId']),
  other: new Set<string>(),
}

/** The declared payload fields in list order — the ONLY keys the applier
 *  copies onto the minted step (explicit picks; op/anchor/label/kind/description
 *  are handled by name). Keys absent on the op are absent on the step — never
 *  written as `undefined` (exactOptionalPropertyTypes). */
const INSERT_PAYLOAD_FIELDS = [
  'target', 'source', 'material', 'wells', 'modality', 'channels', 'instrumentRole',
  'cycles', 'volume_uL', 'washVolume_uL', 'duration_min', 'temperature_C',
  'working_concentration', 'ratio', 'producesArtifactId',
] as const satisfies readonly (keyof InsertPayloadFields)[]

/** The op vocabulary mirrored from the merged envelope
 * (protocol-edit-op.schema.yaml). This is a TYPE mirror for call sites only —
 * the schema file stays the single validation authority (server PROTO-AI-7
 * validates before this ever runs); no runtime vocabulary switchboard lives here.
 */
export type ProtocolEditOp =
  | ({ op: 'step_update'; stepId: string; label?: string; description?: string; notes?: string; kind?: string; settings?: unknown[] } & UpdatePayloadFields)
  | { op: 'step_insert'; afterStepId?: string; beforeStepId?: string; label: string; kind: string; description?: string } & InsertPayloadFields
  | { op: 'step_delete'; stepId: string }
  | { op: 'step_move';stepId:string;beforeStepId?:string;afterStepId?:string }
  | { op: 'step_replace';stepId:string;replacement:Step }
  | { op: 'labware_add' | 'labware_update' | 'labware_delete'; roleId: string; description?: string; expectedLabwareKinds?: string[] }
  | { op: 'equipment_add' | 'equipment_update' | 'equipment_delete'; roleId: string; description?: string; allowedInstrumentIds?: string[] }

export interface ApplyOpsOptions {
  /** stepId mint seam (deterministic in tests); defaults to the human editor's mint. */
  mint?: () => string
  editing?: ReturnType<typeof createProtocolStepEditing>
}

export interface ApplyProtocolEditOutcome {
  /** False when the proposal changed nothing against the fetched record (no write was issued). */
  wrote: boolean
  /** The payload as it now stands (applied no-op payload on `wrote: false`). */
  payload: Payload
}

/** The human editor's mint (ProtocolStepEditModal.tsx:88): `step-` + 24 lowercase hex.
 *  getRandomValues also works on the lab's plain-HTTP LAN origin. */
export function mintStepId(): string {
  return `step-${Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('')}`
}

/** The human editor's plain-text → rich document fallback
 *  (ProtocolStepEditModal.tsx plainTextDocument, kept byte-for-byte). */
function plainTextDocument(text: string): unknown {
  return { type: 'doc', content: text.split(/\n\s*\n/).map(paragraph => ({
    type: 'paragraph',
    content: paragraph.split('\n').flatMap((line, index) => [
      ...(index ? [{ type: 'hardBreak' }] : []),
      ...(line ? [{ type: 'text', text: line }] : []),
    ]),
  })) }
}

/** A step's description change, with its derived consistent rich-text companion. */
function descriptionChanges(description: string): Payload {
  return { description, descriptionRichText: { plainText: description, document: plainTextDocument(description) } }
}

/** Structural deep equality for the double-accept no-op check. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]))
  if (typeof a === 'object' && typeof b === 'object' && a && b) {
    const ak = Object.keys(a); const bk = Object.keys(b)
    return ak.length === bk.length && ak.every(k => k in (b as Payload) && deepEqual((a as Payload)[k], (b as Payload)[k]))
  }
  return false
}

/**
 * Rebuild a step for a kind change (PROTO-AI-2/8, architect §3.4/§4):
 * `{ ...baseFields, kind: op.kind, ...explicitPayloadPicks }`.
 *  - baseFields = every key the step already has that is NOT a payload key
 *    (i.e. stepId, ordinal, label, description(+RichText), notes, settings,
 *    executionMeta, isOptional, phaseId, phase, plannedOffset, semanticVerb,
 *    methodRequirement, executionPreference, subGraphRef — everything
 *    ProtocolStep :752-839 declares OUTSIDE payloads, plus anything unknown,
 *    which is base by exclusion), carried UNTOUCHED, with the op's listed base
 *    edits (label/description/notes/settings) overriding and the rich-text
 *    ruling honoured.
 *  - Payload: for each key the NEW kind allows (explicit picks over
 *    UPDATE_PAYLOAD_FIELDS — never a spread of the op), the op's explicit
 *    value wins; else the step's existing value is kept; absent stays absent
 *    (never written as undefined). Keys outside the allow-set are DROPPED —
 *    the superseded-field disposition.
 */
function applyOpsToStepKindChange(
  step: Step,
  newKind: string,
  op: { label?: string; description?: string; notes?: string; settings?: unknown[] } & UpdatePayloadFields,
  allowed: ReadonlySet<string>,
): Step {
  const base: Payload = {}
  for (const [key, value] of Object.entries(step)) {
    if (!(UPDATE_PAYLOAD_FIELDS as readonly string[]).includes(key)) base[key] = value
  }
  if (op.label !== undefined) base.label = op.label
  if (op.description !== undefined) Object.assign(base, descriptionChanges(op.description))
  if (op.notes !== undefined) base.notes = op.notes
  if (op.settings !== undefined) base.settings = op.settings
  const rebuilt: Step = { ...(base as Step), kind: newKind }
  for (const field of UPDATE_PAYLOAD_FIELDS) {
    if (!allowed.has(field)) continue
    const fromOp = op[field]
    if (fromOp !== undefined) rebuilt[field] = fromOp
    else if (field in step) rebuilt[field] = step[field]
  }
  return rebuilt
}

/**
 * Apply the ops to a COPY of the payload — pure: the input payload is never
 * mutated. Ops run strictly in listed order, each through the human editor's
 * gated functions; the first rejection throws naming the OP INDEX and the
 * gate's own reason (the caller has already seen no writes at all).
 */
export function applyOps(payload: Payload, ops: ProtocolEditOp[], options: ApplyOpsOptions = {}): Payload {
  const mint = options.mint ?? mintStepId
  let current = payload
  ops.forEach((op, index) => {
    try {
      current = applyOne(current, op, mint, options.editing ?? createProtocolStepEditing())
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(`Edit op ${index} (${op && typeof op === 'object' && 'op' in op ? String(op.op) : 'unknown'}): ${reason}`)
    }
  })
  return current
}

function applyOne(payload: Payload, op: ProtocolEditOp, mint: () => string, editing:ReturnType<typeof createProtocolStepEditing>): Payload {
  const {editableProtocolSteps,insertProtocolStep,deleteProtocolStep,addLabwareRole,updateLabwareRole,deleteLabwareRole,addInstrumentRole,updateInstrumentRole,deleteInstrumentRole}=editing
  switch (op.op) {
    case 'step_update': {
      const steps = editableProtocolSteps(payload)
      const step = steps.find(s => s.stepId === op.stepId)
      if (!step) throw new Error('This step no longer exists. Reload the protocol.')
      // PROTO-AI-2/8 kind-change (architect ruling Option (i) RELAXED, §4):
      //   - op WITHOUT kind: the ordinary edit — EXACT legacy behaviour, the
      //     spread-merge below, byte-identical to today (regression-pinned).
      //   - op WITH kind: the step is REBUILT as
      //     { ...baseFields, kind, ...explicitPayloadPicks } — every BASE field
      //     ProtocolStep declares outside payloads rides untouched (plus the
      //     op's listed base edits); a payload field survives only if the NEW
      //     kind's allow-set (STEP_PAYLOAD_FIELDS_BY_KIND, the envelope
      //     $defs/StepPayloadFields mirror) permits it: the op's explicit value
      //     wins, else the step's existing value is kept; superseded fields are
      //     DROPPED — dead data (a washVolume_uL on an incubate step) must not
      //     ride the ledger. Explicit picks only, never a spread of the op.
      if (op.kind === undefined) {
        const changes: Payload = {}
        if (op.label !== undefined) changes.label = op.label
        if (op.description !== undefined) Object.assign(changes, descriptionChanges(op.description))
        if (op.notes !== undefined) changes.notes = op.notes
        if (op.settings !== undefined) changes.settings = op.settings
        return { ...payload, steps: steps.map(s => s.stepId === op.stepId ? { ...s, ...changes } : s) }
      }
      const allowed = STEP_PAYLOAD_FIELDS_BY_KIND[op.kind]
      if (!allowed) throw new Error(`Unknown step kind '${op.kind}'.`)
      const rebuilt = applyOpsToStepKindChange(step, op.kind, op, allowed)
      return { ...payload, steps: steps.map(s => s.stepId === op.stepId ? rebuilt : s) }
    }
    case 'step_insert': {
      if (op.afterStepId === undefined === (op.beforeStepId === undefined)) {
        throw new Error('Exactly one of afterStepId/beforeStepId must name the anchor step.')
      }
      const anchorId = op.afterStepId ?? op.beforeStepId!
      // PROTO-AI-9: the envelope guarantees a COMPLETE per-kind payload before
      // an Accept is ever offered; the applier copies exactly the declared
      // payload fields onto the minted step (explicit picks, never a spread of
      // the op, so op/anchor keys can never leak into the record). Absent
      // fields stay absent — never written as undefined.
      const payloadFields: Payload = {}
      for (const field of INSERT_PAYLOAD_FIELDS) {
        if (op[field] !== undefined) payloadFields[field] = op[field]
      }
      const step: Step = {
        stepId: mint(),
        label: op.label,
        kind: op.kind,
        ...(op.description !== undefined ? descriptionChanges(op.description) : {}),
        ...payloadFields,
      }
      return insertProtocolStep(payload, anchorId, op.afterStepId !== undefined ? 'after' : 'before', step)
    }
    case 'step_move': {
      const steps=[...editableProtocolSteps(payload)],index=steps.findIndex(step=>step.stepId===op.stepId);
      if(index<0)throw new Error('This step no longer exists. Reload the protocol.');
      if((op.afterStepId===undefined)===(op.beforeStepId===undefined))throw new Error('Choose exactly one step anchor.');
      const anchor=op.afterStepId??op.beforeStepId!;
      if(anchor===op.stepId)throw new Error('A step cannot anchor itself.');
      const step=steps.splice(index,1)[0]!;const at=steps.findIndex(candidate=>candidate.stepId===anchor);
      if(at<0)throw new Error('The anchor step no longer exists.');
      steps.splice(at+(op.afterStepId!==undefined?1:0),0,step);
      return {...payload,steps:steps.map((item,i)=>({...item,ordinal:i+1}))};
    }
    case 'step_replace': {
      const steps=editableProtocolSteps(payload),at=steps.findIndex(step=>step.stepId===op.stepId);
      if(at<0)throw new Error('This step no longer exists. Reload the protocol.');
      if(op.replacement.stepId!==op.stepId)throw new Error('A replacement must preserve the step identity.');
      if(Object.prototype.hasOwnProperty.call(op.replacement,'executionMeta'))throw new Error('Execution facts do not belong in a replacement method step.');
      if(steps[at]!.executionMeta)throw new Error('An executed step cannot be replaced.');
      return {...payload,steps:steps.map((step,i)=>step.stepId===op.stepId?{...op.replacement,ordinal:i+1}:step)};
    }
    case 'step_delete':
      return deleteProtocolStep(payload, op.stepId)
    case 'labware_add':
      return addLabwareRole(payload, { roleId: op.roleId,
        ...(op.description !== undefined ? { description: op.description } : {}),
        ...(op.expectedLabwareKinds !== undefined ? { expectedLabwareKinds: op.expectedLabwareKinds } : {}) })
    case 'labware_update':
      return updateLabwareRole(payload, op.roleId, {
        ...(op.description !== undefined ? { description: op.description } : {}),
        ...(op.expectedLabwareKinds !== undefined ? { expectedLabwareKinds: op.expectedLabwareKinds } : {}) })
    case 'labware_delete':
      return deleteLabwareRole(payload, op.roleId)
    case 'equipment_add':
      return addInstrumentRole(payload, { roleId: op.roleId,
        ...(op.description !== undefined ? { description: op.description } : {}),
        ...(op.allowedInstrumentIds !== undefined ? { allowedInstrumentIds: op.allowedInstrumentIds } : {}) })
    case 'equipment_update':
      return updateInstrumentRole(payload, op.roleId, {
        ...(op.description !== undefined ? { description: op.description } : {}),
        ...(op.allowedInstrumentIds !== undefined ? { allowedInstrumentIds: op.allowedInstrumentIds } : {}) })
    case 'equipment_delete':
      return deleteInstrumentRole(payload, op.roleId)
    default:
      throw new Error('Unknown edit operation.')
  }
}
