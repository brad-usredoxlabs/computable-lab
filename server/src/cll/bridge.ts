// The sole CLL event producer is the installed scientist-intent pipeline.
// This module verifies its output. No run scheduling, inventory writes or apply.
import { parseScientistIntent } from '../compiler/scientistIntent/parseScientistIntent.js';
import {
  compileScientistIntent,
  type ScientistIntentCompileDeps,
  type ScientistIntentCompileResult,
} from '../compiler/scientistIntent/compileScientistIntent.js';
import { contentHash } from '../revisions/RecordRevisionService.js';
import { planObjective, type resolveCll } from './resolve.js';

type Resolution = ReturnType<typeof resolveCll>;
type Plan = ReturnType<typeof planObjective>;
type Pin = { revision: string; context: string; objective: string; compiler: string };
export interface PreviewHost {
  compilerRevision: string;
  deps: ScientistIntentCompileDeps;
  // Must recheck the caller, project, bindings and revisions against live authority.
  current: (pin: Readonly<Pin>) => Promise<boolean>;
}

function verify(plan: Plan, result: ScientistIntentCompileResult): string | null {
  const action = plan.action!;
  const { events, gaps, directives, resolvedLabwares } = result.terminalArtifacts;
  if (
    result.outcome !== 'complete' ||
    gaps.length ||
    result.clarifications.length ||
    result.diagnostics.some((d) => d.severity === 'error')
  )
    return 'CLL_COMPILER_BLOCKED';
  if (!events.length) return 'CLL_EMPTY_PREVIEW';
  if (
    directives.length ||
    events.some((e) => !e.eventId) ||
    new Set(events.map((e) => e.eventId)).size !== events.length
  )
    return 'CLL_INVALID_GRAPH';
  const labware = action.labware ?? action.target;
  if (
    resolvedLabwares?.length !== 1 ||
    resolvedLabwares[0]?.hint !== labware ||
    resolvedLabwares[0]?.recordId !== labware
  )
    return 'CLL_REFERENCE_MISMATCH';
  const lost = 'CLL_FIELD_LOSS';
  if (plan.implementation?.verifier === 'read' && action.action === 'read') {
    const e = events[0]!;
    return events.length === 1 &&
      e.event_type === 'read' &&
      e.labwareId === labware &&
      e.details.mode === action.mode &&
      Object.keys(action).every((k) => ['action', 'labware', 'mode'].includes(k))
      ? null
      : lost;
  }
  if (plan.implementation?.verifier !== 'serial-pattern' || action.action !== 'serial_dilution')
    return 'CLL_NO_IMPLEMENTATION';
  const { points, replicates, factor, volumeUl, direction } = action;
  const patterns = result.normalized.protocolIntent?.patterns;
  const pattern = patterns?.[0];
  if (
    !pattern ||
    patterns?.length !== 1 ||
    pattern.kind !== action.action ||
    pattern.targetLabware !== labware ||
    typeof points !== 'number' ||
    typeof replicates !== 'number' ||
    events.length !== 2 * points * replicates ||
    Object.keys(action).some(
      (k) => !['action', 'target', 'points', 'replicates', 'factor', 'volumeUl', 'direction'].includes(k),
    ) ||
    Object.entries({ points, replicates, factor, volumeUl, direction }).some(
      ([k, v]) => pattern.params?.[k] !== v,
    )
  )
    return lost;
  // Check coverage, order, connectivity and identity; never synthesize a missing child.
  const positions = new Set<string>();
  for (const [i, e] of events.entries()) {
    const d = e.details;
    const point = Math.floor(i / 2) % points;
    const replicate = Math.floor(i / (2 * points));
    const row = direction ? replicate : point;
    const column = !direction ? replicate + 1 : direction === 'right_to_left' ? points - point : point + 1;
    const expectedWell = String.fromCharCode(65 + row) + column;
    const discard = i % 2 === 1 && point === points - 1;
    if (
      d.protocolIntentPatternId !== pattern.id ||
      d.protocolIntentPatternKind !== pattern.kind ||
      d.serialDilutionPoint !== point ||
      d.serialDilutionReplicate !== replicate ||
      d.serialDilutionFactor !== factor ||
      (discard ? d.phase !== 'final_discard' : d.serialDilutionRatio !== '1:' + factor)
    )
      return lost;
    if (i % 2 === 0) {
      if (
        e.event_type !== 'mix' ||
        e.labwareId !== labware ||
        d.well !== expectedWell ||
        positions.has(d.well)
      )
        return lost;
      positions.add(d.well);
    } else {
      const volume = d.volume as { value?: number; unit?: string } | undefined;
      if (volume?.unit !== 'uL' || volume.value !== volumeUl || e.labwareId !== d.destination_labware)
        return lost;
      if (
        e.event_type !== 'transfer' ||
        d.source_labware !== labware ||
        d.source_well !== events[i - 1]!.details.well ||
        d.volumeUl !== volumeUl
      )
        return lost;
      if (point === points - 1) {
        if (!d.waste || d.destination_labware !== d.waste) return lost;
      } else if (d.destination_labware !== labware || d.well !== events[i + 1]!.details.well) return lost;
    }
  }
  return null;
}

export async function compilePreview(resolution: Resolution, name: string, host: PreviewHost) {
  const o = resolution.objectives.find((item) => item.objective === name);
  if (!o) throw new Error('Expected a resolved objective');
  const plan = planObjective(structuredClone(o));
  const pin = Object.freeze({
    revision: resolution.revision,
    context: resolution.context,
    objective: name,
    compiler: host.compilerRevision,
  });
  const blocked = (code: string) => ({
    complete: false as const,
    applied: false as const,
    code,
    plan,
    pin,
    diagnostics: plan.obligations.map(({ id, span }) => ({ obligation: id, span, code })),
  });
  if (
    !plan.action ||
    !plan.ready ||
    resolution.diagnostics.some(
      (d) => d.objective === name || (d.slot === 'project' && d.code === 'CLL_REFERENCE'),
    )
  )
    return blocked('CLL_INCOMPLETE');
  if (!pin.compiler || !pin.revision || !pin.context || !(await host.current(pin)))
    return blocked('CLL_STALE');
  const { direction, ...fields } = plan.action;
  const wire = direction === undefined ? fields : { ...fields, params: { serialDirection: direction } };
  const envelope = { intentId: 'cll-' + name, actions: [wire] };
  let result: ScientistIntentCompileResult;
  try {
    const parsed = parseScientistIntent(JSON.stringify(envelope));
    if (contentHash(parsed.actions) !== contentHash(envelope.actions)) return blocked('CLL_FIELD_LOSS');
    result = await compileScientistIntent(parsed, host.deps);
  } catch {
    return blocked('CLL_COMPILER_ERROR');
  }
  if (!(await host.current(pin)) || host.compilerRevision !== pin.compiler) return blocked('CLL_STALE');
  const failure = verify(plan, result);
  if (failure) return blocked(failure);
  const events = structuredClone(result.terminalArtifacts.events);
  const warnings = result.diagnostics
    .filter((d) => d.severity === 'warning')
    .map((d) => d.code ?? 'compiler-warning');
  const trace = events.map((event, index) => ({
    eventId: event.eventId,
    index,
    group: event.details.protocolIntentPatternId ?? name,
    obligations: plan.obligations.map((item) => item.id),
  }));
  const payload = {
    version: 1,
    pin,
    implementation: plan.implementation,
    action: plan.action,
    obligations: plan.obligations,
    inputs: plan.steps[0]!.inputs,
    references: plan.steps[0]!.references,
    events,
    trace,
    warnings,
  };
  const artifact = { ...payload, revision: contentHash(payload) };
  return {
    complete: true as const,
    applied: false as const,
    reviewRequired: true,
    plan: { ...plan, complete: true },
    pin,
    artifact,
  };
}
type Artifact = Extract<Awaited<ReturnType<typeof compilePreview>>, { complete: true }>['artifact'];

function intact(artifact: Artifact) {
  const { revision, ...payload } = artifact;
  return revision === contentHash(payload);
}
// A review receipt must pin the original digest outside the editable payload.
export async function checkPreview(artifact: Artifact, expected: string, host: PreviewHost) {
  if (!intact(artifact) || artifact.revision !== expected) return 'CLL_OVERRIDE_CONFLICT';
  if (artifact.pin.compiler !== host.compilerRevision || !(await host.current(artifact.pin)))
    return 'CLL_STALE';
  return intact(artifact) && artifact.revision === expected ? 'current' : 'CLL_OVERRIDE_CONFLICT';
}
export function diffPreviews(before: Artifact, after: Artifact) {
  if (!intact(before) || !intact(after) || before.pin.objective !== after.pin.objective)
    return { conflict: true };
  const fields = new Set([...Object.keys(before.action), ...Object.keys(after.action)]);
  // Compiler-generated IDs may change even for identical inputs.
  const changed = Array.from(
    { length: Math.max(before.events.length, after.events.length) },
    (_, i) => i,
  ).filter((i) => {
    const a = before.events[i],
      b = after.events[i];
    if (!a || !b) return true;
    return contentHash({ ...a, eventId: null }) !== contentHash({ ...b, eventId: null });
  });
  return {
    conflict: false,
    inputs: [...fields].filter((k) => before.action[k] !== after.action[k]),
    changed,
  };
}
