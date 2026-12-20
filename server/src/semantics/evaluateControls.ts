/**
 * Controls Plan 2 — the modality-agnostic Observable evaluation boundary.
 *
 * (Subject Context, Observable, Criteria) -> normalized ControlEvaluationResult.
 * A pluggable registry of evaluators dispatches by evaluator kind; every
 * evaluator returns the SAME normalized result shape, which
 * ControlEvidenceService turns into one native EVD-* record. Nothing here
 * is plate-reader-locked: `scalar-comparator` is the first shipped
 * evaluator over `raw-readout` observables; `analysis-artifact` evaluators
 * (fixture or production) plug into the identical pipeline.
 *
 * Pure and read-only against the authorized store: evaluation never writes.
 * Policy (comparator preference, decision thresholds, coverage floor) is
 * loaded from DATA (config/controls/scalar-comparator.yaml, the
 * execute-chain-arithmetic.yaml precedent) — zero domain magic numbers in
 * TypeScript. Missing comparator/channel/expected_behavior or a missing
 * measurement yields 'inconclusive' with an explicit reason — never
 * 'supports'.
 *
 * Governing specs: specifications/controls-and-empirical-qms.md §2/§4,
 * specifications/computable-lab-principles.md (Principles 1/4/6/9).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import type { RecordEnvelope, RecordStore } from '../store/types.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';

export const SCALAR_COMPARATOR_POLICY_FILE = 'config/controls/scalar-comparator.yaml';

/** Production location of the scalar-comparator policy (module-relative;
 * the config/ dir lives at the repo root, two levels above server/src/semantics). */
export function defaultScalarComparatorPolicyPath(): string {
  return fileURLToPath(new URL(`../../../${SCALAR_COMPARATOR_POLICY_FILE}`, import.meta.url));
}

// ---------------------------------------------------------------------------
// Typed Observable union (controls-and-empirical-qms.md §2.2)
// ---------------------------------------------------------------------------

export interface RecordRef { kind: 'record'; id: string; type: string; label?: string; revisionRef?: { kind: 'record'; type: 'record-revision'; id: string } }

export interface RawReadoutObservable {
  kind: 'raw-readout';
  /** MCTX-* — the measurement context that scoped the read. */
  measurementContextRef: RecordRef;
  /** Readout definition (channel) the control is bound to. */
  readoutDefRef: RecordRef;
  /** The specific measurement rows this evaluation reads (optional: the
   * latest measurement of the context is used when absent). */
  measurementRef?: RecordRef;
}

export interface AnalysisArtifactSelector {
  targetRef?: RecordRef;
  channel?: string;
  gateId?: string;
  compoundSet?: string;
}

export interface AnalysisArtifactObservable {
  kind: 'analysis-artifact';
  /** Pinned analysis-run (ANR-*). */
  analysisRunRef: RecordRef;
  /** Pinned analysis-output-artifact (AOA-*). */
  artifactRef: RecordRef;
  selector?: AnalysisArtifactSelector;
}

export type Observable = RawReadoutObservable | AnalysisArtifactObservable;

export type ControlAssessment = 'supports' | 'refutes' | 'inconclusive';

export interface ControlStats {
  n: number;
  mean: number;
  /** null when n < 2 or mean is 0 — never fabricated 0/NaN (null-CV law). */
  sd: number | null;
  /** CV% (null under the null-CV law: n < 2 or mean 0 or sd null). */
  cvPercent: number | null;
  min: number | null;
  max: number | null;
}

export interface ComparatorBreakdown {
  roleType: string;
  assignmentId?: string;
  channelKey: string;
  stats: ControlStats;
  /** Per-well values used (well -> value), same channel only. */
  values: Array<{ well: string; value: number }>;
}

export interface ControlEvaluationResult {
  observable: Observable;
  /** The WRA-* being evaluated (absent for artifact-registered fixtures
   * that evaluate a synthetic subject; present for every record-backed
   * declaration). */
  assignment?: RecordRef | undefined;
  assertionRef?: RecordRef | undefined;
  roleType?: string | undefined;
  /** Subject wells (or artifact subject) under evaluation. */
  subjects: string[];
  channelKey: string;
  evaluator: string;
  assessment: ControlAssessment;
  diagnostic: string;
  /** Subject-group statistics on the declared channel. */
  subject?: ControlStats | undefined;
  comparator?: ComparatorBreakdown | undefined;
  /** Fold change subjectMean/comparatorMean when both means exist (null
   * when the comparator mean is 0 — never Infinity). */
  foldChange: number | null;
  /** Delta subjectMean - comparatorMean (null without comparator stats). */
  delta: number | null;
  /** Missing declared wells without a same-channel value. */
  missingWells: string[];
  /** Declared wells with a same-channel value / declared wells (0..1). */
  coverage: number | null;
  sourcePins: RecordRef[];
  /** Readout-definition labels/refs pinned for CAL- provenance display. */
  readout?: RecordRef | undefined;
  contextRef?: RecordRef | undefined;
}

// ---------------------------------------------------------------------------
// Evaluator registry
// ---------------------------------------------------------------------------

export interface EvaluateControlsDeps {
  store: Pick<RecordStore, 'get' | 'list'>;
  /** Injectable for tests; defaults to the production policy file. */
  policyPath?: string;
}

export type Evaluator = (
  input: ControlEvaluationInput,
  deps: EvaluateControlsDeps,
) => Promise<ControlEvaluationResult>;

export interface ControlEvaluationInput {
  observable: Observable;
  /** The declared WRA-* (raw-readout) or a declared subject descriptor. */
  assignment?: RecordEnvelope;
  assertionRef?: RecordRef;
  evaluator?: string;
  /** Explicit comparator: another declared WRA to compare against,
   * overriding the data-declared preference chain. */
  comparatorAssignmentId?: string;
}

const registry = new Map<string, Evaluator>();

/** Register an evaluator for a kind (production: scalar-comparator; the
 * fixture contract test registers its own analysis-artifact evaluator
 * through this same boundary). */
export function registerControlEvaluator(kind: string, evaluator: Evaluator): () => void {
  registry.set(kind, evaluator);
  return () => { if (registry.get(kind) === evaluator) registry.delete(kind); };
}

export function registeredEvaluatorKinds(): string[] {
  return [...registry.keys()].sort();
}

// ---------------------------------------------------------------------------
// Policy loading (DATA — config/controls/scalar-comparator.yaml)
// ---------------------------------------------------------------------------

export interface ScalarComparatorPolicy {
  comparatorPreference: string[];
  minChannelCoverage: number;
  rules: Record<string, { comparator?: { operator: string; threshold: number }; subject?: { operator: string; threshold?: number; toleranceFactor?: number; tolerance?: number } }>;
  diagnostics: Record<string, string>;
}

function requireNumber(value: unknown, field: string, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Malformed control policy at ${path}: '${field}' must be a number`);
  return value;
}

/** Load + structurally validate the scalar-comparator policy. ABSENT file =
 * LOUD off (console.warn; evaluations come back inconclusive with the
 * noPolicy diagnostic). Malformed data THROWS naming the path. */
export function loadScalarComparatorPolicy(filePath = defaultScalarComparatorPolicyPath()): ScalarComparatorPolicy | null {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    console.warn(`control policy absent at ${filePath} — scalar-comparator evaluation is OFF for this run (declared-data gap, never silent)`);
    return null;
  }
  let parsed: unknown;
  try { parsed = parseYaml(raw); } catch (err) {
    throw new Error(`Cannot parse control policy at ${filePath}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const doc = object(parsed);
  if (Object.keys(doc).length === 0) {
    console.warn(`control policy at ${filePath} is empty — scalar-comparator evaluation is OFF (declared-data gap, never silent)`);
    return null;
  }
  const preference = doc.comparatorPreference;
  if (!Array.isArray(preference) || preference.some(entry => typeof entry !== 'string')) {
    throw new Error(`Malformed control policy at ${filePath}: 'comparatorPreference' must be a list of role-type strings`);
  }
  const minChannelCoverage = requireNumber(doc.minChannelCoverage, 'minChannelCoverage', filePath);
  const rulesRaw = doc.rules;
  if (!Array.isArray(rulesRaw)) {
    throw new Error(`Malformed control policy at ${filePath}: 'rules' must be a list of {behavior, comparator?, subject?} entries`);
  }
  const rules: ScalarComparatorPolicy['rules'] = {};
  for (const entry of rulesRaw) {
    const rule = object(entry);
    const behavior = typeof rule.behavior === 'string' ? rule.behavior : '';
    if (!behavior) throw new Error(`Malformed control policy at ${filePath}: every rules entry needs a 'behavior' string`);
    const comparatorRaw = object(rule.comparator);
    const subjectRaw = object(rule.subject);
    rules[behavior] = {
      ...(Object.keys(comparatorRaw).length ? { comparator: {
        operator: String(comparatorRaw.operator ?? ''),
        threshold: requireNumber(comparatorRaw.threshold, 'comparator.threshold', `${filePath} rules.${behavior}`),
      } } : {}),
      ...(Object.keys(subjectRaw).length ? { subject: {
        operator: String(subjectRaw.operator ?? ''),
        ...(subjectRaw.threshold !== undefined ? { threshold: requireNumber(subjectRaw.threshold, 'subject.threshold', `${filePath} rules.${behavior}`) } : {}),
        ...(subjectRaw.toleranceFactor !== undefined ? { toleranceFactor: requireNumber(subjectRaw.toleranceFactor, 'subject.toleranceFactor', `${filePath} rules.${behavior}`) } : {}),
        ...(subjectRaw.tolerance !== undefined ? { tolerance: requireNumber(subjectRaw.tolerance, 'subject.tolerance', `${filePath} rules.${behavior}`) } : {}),
      } } : {}),
    };
  }
  const diagnosticsRaw = object(doc.diagnostics);
  const diagnostics: Record<string, string> = {};
  for (const [key, value] of Object.entries(diagnosticsRaw)) {
    if (typeof value !== 'string') throw new Error(`Malformed control policy at ${filePath}: diagnostics.${key} must be a string`);
    diagnostics[key] = value;
  }
  return { comparatorPreference: preference as string[], minChannelCoverage, rules, diagnostics };
}

function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? `{${key}}`));
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

export function computeStats(values: number[]): ControlStats {
  const n = values.length;
  if (n === 0) return { n: 0, mean: 0, sd: null, cvPercent: null, min: null, max: null };
  const mean = values.reduce((sum, v) => sum + v, 0) / n;
  const sd = n < 2 ? null : Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (n - 1));
  // Null-CV law: CV is null when n < 2 or the mean is 0 — never 0, never NaN.
  const cvPercent = sd === null || mean === 0 ? null : (sd / Math.abs(mean)) * 100;
  return { n, mean, sd, cvPercent, min: Math.min(...values), max: Math.max(...values) };
}

// ---------------------------------------------------------------------------
// raw-readout matching: strict (measurement_context, readout_def) + channel
// ---------------------------------------------------------------------------

function refOf(payload: Record<string, unknown>, key: string): RecordRef | undefined {
  // Some keys hold an array of refs (subject_refs); the single-ref reader
  // never fabricates a ref from an array.
  if (Array.isArray(payload[key])) return undefined;
  const value = object(payload[key]);
  const id = typeof value.id === 'string' ? value.id : undefined;
  if (!id) return undefined;
  return { kind: 'record', id, type: String(value.type ?? ''), ...(typeof value.label === 'string' ? { label: value.label } : {}),
    ...(object(value.revisionRef).id ? { revisionRef: { kind: 'record', type: 'record-revision', id: String(object(value.revisionRef).id) } } : {}) };
}

function refList(payload: Record<string, unknown>, key: string): RecordRef[] {
  const value = payload[key];
  if (!Array.isArray(value)) return [];
  // Each entry IS the ref (refOf reads by key); never re-key an entry.
  return value.map(entry => refOf({ id: entry }, 'id')).filter((r): r is RecordRef => Boolean(r));
}

/** The explicit well-membership snapshot (subject_refs — the WRA's declared
 * members). The well-group's CURRENT membership is never used: the snapshot
 * is the accepted membership revision, and reading the mutable group would
 * let a later group edit silently rewrite a recorded evaluation. */
function subjectWells(assignment: RecordEnvelope): string[] {
  return [...new Set(refList(object(assignment.payload), 'subject_refs')
    .map(r => r.id.split('#')[1]).filter((w): w is string => Boolean(w)))].sort();
}

/** Rows of a measurement payload restricted to the declared channel key.
 * Rows without a channelId are matched against the empty channel key; a
 * row on a NON-empty channel never satisfies an empty-channel observable
 * and vice versa (channel isolation is strict, never fuzzy). */
function channelRows(measurementPayload: Record<string, unknown>, channelKey: string): Array<{ well: string; value: number }> {
  const rows = Array.isArray(measurementPayload.data) ? measurementPayload.data.map(object) : [];
  return rows
    .filter(row => {
      const rowChannel = typeof row.channelId === 'string' ? row.channelId.trim() : '';
      return rowChannel === channelKey && typeof row.value === 'number' && Number.isFinite(row.value);
    })
    .map(row => ({ well: String(row.well ?? ''), value: row.value as number }))
    .filter(row => Boolean(row.well));
}

/** Strict channel key for an observable: the readout id itself. Never mixes
 * channels — a WRA bound to readout X is only ever compared with values and
 * declarations on readout X. */
function channelKeyOf(observable: Observable): string {
  return observable.kind === 'raw-readout' ? observable.readoutDefRef.id : `${observable.artifactRef.id}${observable.selector?.gateId ? `#${observable.selector.gateId}` : ''}${observable.selector?.channel ? `#${observable.selector.channel}` : ''}`;
}

// ---------------------------------------------------------------------------
// scalar-comparator evaluator (raw-readout)
// ---------------------------------------------------------------------------

interface MeasurementChoice { measurement: RecordEnvelope; payload: Record<string, unknown> }

/** Resolve the measurement for a raw-readout evaluation: the explicitly
 * pinned measurementRef, else the most recently updated measurement whose
 * measurementContextRef matches (declared, deterministic — no "latest
 * magic" beyond the declared updatedAt/recordId ordering already used by
 * resolveSourceEventGraph). */
async function selectMeasurement(deps: EvaluateControlsDeps, contextId: string, explicit?: RecordRef): Promise<MeasurementChoice | null> {
  if (explicit) {
    const record = await deps.store.get(explicit.id);
    if (!record || object(record.payload).kind !== 'measurement') return null;
    return { measurement: record, payload: object(record.payload) };
  }
  const candidates: RecordEnvelope[] = [];
  for (const envelope of await deps.store.list({ kind: 'measurement' })) {
    const payload = object(envelope.payload);
    if (payload.kind !== 'measurement') continue;
    const contextRef = refOf(payload, 'measurementContextRef');
    if (contextRef?.id === contextId) candidates.push(envelope);
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const at = a.meta?.updatedAt ?? '';
    const bt = b.meta?.updatedAt ?? '';
    if (at !== bt) return at < bt ? 1 : -1;
    return a.recordId < b.recordId ? 1 : -1;
  });
  return { measurement: candidates[0]!, payload: object(candidates[0]!.payload) };
}

export const scalarComparatorEvaluator: Evaluator = async (input, deps): Promise<ControlEvaluationResult> => {
  const observable = input.observable;
  if (observable.kind !== 'raw-readout') {
    throw new Error(`The scalar-comparator evaluator evaluates raw-readout observables; got '${observable.kind}'.`);
  }
  const policy = loadScalarComparatorPolicy(deps.policyPath);
  const channelKey = channelKeyOf(observable);
  const base: Omit<ControlEvaluationResult, 'assessment' | 'diagnostic' | 'subjects'> = {
    observable, channelKey, evaluator: 'scalar-comparator',
    ...(input.assignment ? { assignment: { kind: 'record' as const, id: input.assignment.recordId, type: 'well-role-assignment' } } : {}),
    ...(input.assertionRef ? { assertionRef: input.assertionRef } : {}),
    roleType: typeof object(input.assignment?.payload).role_type === 'string' ? String(object(input.assignment?.payload).role_type) : undefined,
    sourcePins: [] as RecordRef[],
    foldChange: null as number | null, delta: null as number | null, missingWells: [] as string[], coverage: null as number | null,
  };
  if (!policy) {
    return { ...base, assessment: 'inconclusive', diagnostic: policyDiagnostic(policy, 'noPolicy') ?? 'The control policy is absent.', subjects: [], sourcePins: [] };
  }
  const assignmentPayload = input.assignment ? object(input.assignment.payload) : {};
  const roleType = typeof assignmentPayload.role_type === 'string' ? assignmentPayload.role_type : undefined;
  const expectedBehavior = typeof assignmentPayload.expected_behavior === 'string' ? assignmentPayload.expected_behavior : undefined;
  const wells = input.assignment ? subjectWells(input.assignment) : [];
  const readoutRef = refOf(assignmentPayload, 'readout_def_ref') ?? observable.readoutDefRef;
  const contextRef = refOf(assignmentPayload, 'measurement_context_ref') ?? observable.measurementContextRef;
  const sourcePins: RecordRef[] = [contextRef, readoutRef];

  if (!expectedBehavior || expectedBehavior === 'none') {
    return { ...base, subjects: wells, readout: readoutRef, contextRef, sourcePins,
      assessment: 'inconclusive', diagnostic: policyDiagnostic(policy, 'missingExpectedBehavior') ?? 'No expected response was recorded for this control.' };
  }
  const rule = policy.rules[expectedBehavior];
  if (!rule) {
    return { ...base, subjects: wells, readout: readoutRef, contextRef, sourcePins, roleType,
      assessment: 'inconclusive', diagnostic: fill(policyDiagnostic(policy, 'unknownBehavior') ?? 'The expected behavior has no declared rule.', { behavior: expectedBehavior }) };
  }
  const selection = await selectMeasurement(deps, contextRef.id, observable.measurementRef);
  if (!selection) {
    return { ...base, subjects: wells, readout: readoutRef, contextRef, sourcePins, roleType,
      assessment: 'inconclusive', diagnostic: policyDiagnostic(policy, 'missingMeasurement') ?? 'No measurement is linked to this measurement context yet.' };
  }
  sourcePins.push(refOf(selection.payload, 'recordId') ?? { kind: 'record', id: selection.measurement.recordId, type: 'measurement' });

  // Subject statistics on this channel, restricted to the declared wells.
  const rows = channelRows(selection.payload, channelKey);
  const declared = new Set(wells);
  const subjectValues = rows.filter(row => declared.size === 0 || declared.has(row.well));
  const presentWells = new Set(subjectValues.map(row => row.well));
  const missingWells = wells.filter(well => !presentWells.has(well));
  const coverage = wells.length === 0 ? null : presentWells.size / wells.length;
  const subjectStats = computeStats(subjectValues.map(row => row.value));

  // Comparator: explicit WRA, else the data-declared preference chain, on
  // the SAME (measurement context, readout, channel). Never mixes channels.
  const declarations = await controlDeclarations(deps, contextRef.id, readoutRef.id);
  const comparatorSource = input.comparatorAssignmentId
    ? declarations.find(entry => entry.assignment.recordId === input.comparatorAssignmentId)
    : policy.comparatorPreference
        .map(role => declarations.find(entry => entry.roleType === role && entry.assignment.recordId !== input.assignment?.recordId))
        .find((entry): entry is { assignment: RecordEnvelope; roleType: string } => Boolean(entry));
  let comparator: ComparatorBreakdown | undefined;
  if (comparatorSource) {
    const comparatorWells = new Set(subjectWells(comparatorSource.assignment));
    const comparatorValues = rows.filter(row => comparatorWells.size === 0 || comparatorWells.has(row.well));
    const comparatorStats = computeStats(comparatorValues.map(row => row.value));
    comparator = {
      roleType: comparatorSource.roleType, assignmentId: comparatorSource.assignment.recordId, channelKey,
      stats: comparatorStats, values: comparatorValues,
    };
  }

  // Coverage floor (DATA): below the declared minimum the comparison is
  // inconclusive — never supports/refutes.
  if (coverage !== null && coverage < policy.minChannelCoverage) {
    return { ...base, subjects: wells, readout: readoutRef, contextRef, sourcePins, roleType,
      subject: subjectStats, comparator, missingWells, coverage,
      assessment: 'inconclusive',
      diagnostic: fill(policyDiagnostic(policy, 'lowCoverage') ?? 'Channel coverage is below the declared minimum.', { coverage: `${Math.round(coverage * 100)}%`, minCoverage: `${Math.round(policy.minChannelCoverage * 100)}%` }) };
  }
  if (subjectStats.n === 0) {
    return { ...base, subjects: wells, readout: readoutRef, contextRef, sourcePins, roleType, missingWells, coverage,
      assessment: 'inconclusive',
      diagnostic: `No values on channel '${channelKey}' for the control's wells in the selected measurement.` };
  }

  const foldChange = comparator && comparator.stats.mean !== 0 ? subjectStats.mean / comparator.stats.mean : null;
  const delta = comparator ? subjectStats.mean - comparator.stats.mean : null;
  const subjectCheck = rule.subject?.operator;
  const comparatorCheck = rule.comparator?.operator;
  const comparatorNeeded = comparatorCheck !== undefined;
  if (comparatorNeeded && !comparator) {
    const wanted = policy.comparatorPreference.join(' / ');
    return { ...base, subjects: wells, readout: readoutRef, contextRef, sourcePins, roleType, subject: subjectStats,
      missingWells, coverage, foldChange, delta,
      assessment: 'inconclusive',
      diagnostic: fill(policyDiagnostic(policy, 'missingComparator') ?? 'No comparator values exist on this channel.', { role: wanted }) };
  }

  // Generic decision over the declared rule (all thresholds are DATA).
  let verdict: ControlAssessment | null = null;
  let reason = '';
  if (subjectCheck === 'aboveComparator' && comparator) {
    const pass = comparator.stats.mean !== 0 && subjectStats.mean > comparator.stats.mean;
    verdict = pass ? 'supports' : 'refutes';
    reason = pass ? 'above comparator' : 'not above comparator';
  } else if (subjectCheck === 'belowComparator' && comparator) {
    const pass = comparator.stats.mean !== 0 && subjectStats.mean < comparator.stats.mean;
    verdict = pass ? 'supports' : 'refutes';
    reason = pass ? 'below comparator' : 'not below comparator';
  } else if (subjectCheck === 'atOrBelowComparator' && comparator) {
    // Absence: subject mean must sit at/below comparator mean + tolerance
    // band (toleranceFactor * comparator SD — comparator spread, never a
    // TS literal).
    const band = comparator.stats.sd === null ? 0 : comparator.stats.sd * (rule.subject?.toleranceFactor ?? 1);
    const pass = subjectStats.mean <= comparator.stats.mean + band;
    verdict = pass ? 'supports' : 'refutes';
    reason = pass ? 'at or below comparator band' : 'above comparator band';
  } else if (subjectCheck === 'withinRelativeTolerance' && comparator) {
    const tolerance = rule.subject?.tolerance ?? 0;
    const pass = comparator.stats.mean !== 0 && Math.abs(subjectStats.mean - comparator.stats.mean) <= Math.abs(comparator.stats.mean) * tolerance;
    verdict = pass ? 'supports' : 'refutes';
    reason = pass ? 'within declared relative tolerance' : 'outside declared relative tolerance';
  } else if (comparatorCheck === 'ratioAtLeast') {
    const pass = foldChange !== null && foldChange >= rule.comparator!.threshold;
    verdict = pass ? 'supports' : 'refutes';
    reason = pass ? `fold change >= ${rule.comparator!.threshold}` : `fold change < ${rule.comparator!.threshold}`;
  } else if (comparatorCheck === 'ratioAtMost') {
    const pass = foldChange !== null && foldChange <= rule.comparator!.threshold;
    verdict = pass ? 'supports' : 'refutes';
    reason = pass ? `fold change <= ${rule.comparator!.threshold}` : `fold change > ${rule.comparator!.threshold}`;
  }
  if (verdict === null) {
    return { ...base, subjects: wells, readout: readoutRef, contextRef, sourcePins, roleType, subject: subjectStats,
      comparator, missingWells, coverage, foldChange, delta,
      assessment: 'inconclusive',
      diagnostic: `The declared rule for '${expectedBehavior}' has no interpretable decision operator against the available data.` };
  }
  const summary = `expected ${expectedBehavior}: ${reason}${foldChange !== null ? ` · fold change ${foldChange.toFixed(2)}x` : ''}${comparator ? ` · comparator ${comparator.roleType} (n=${comparator.stats.n})` : ''}`;
  return { ...base, subjects: wells, readout: readoutRef, contextRef, sourcePins, roleType,
    subject: subjectStats, comparator, missingWells, coverage, foldChange, delta,
    assessment: verdict, diagnostic: summary };
};

function policyDiagnostic(policy: ScalarComparatorPolicy | null, key: string): string | undefined {
  return policy?.diagnostics[key];
}

/** Every declared WRA for one (measurement context, readout) pair that
 * carries a control-family role — the comparator pool. Channel isolation is
 * strict: declarations bound to a different readout never enter. */
async function controlDeclarations(deps: EvaluateControlsDeps, contextId: string, readoutId: string): Promise<Array<{ assignment: RecordEnvelope; roleType: string }>> {
  const entries: Array<{ assignment: RecordEnvelope; roleType: string }> = [];
  for (const envelope of await deps.store.list({ kind: 'well-role-assignment' })) {
    const payload = object(envelope.payload);
    if (payload.kind !== 'well-role-assignment') continue;
    if (refOf(payload, 'measurement_context_ref')?.id !== contextId) continue;
    const readout = refOf(payload, 'readout_def_ref');
    const readouts = refList(payload, 'readout_def_refs');
    const bound = readout?.id ?? (readouts.length === 1 ? readouts[0]!.id : undefined);
    if (bound !== readoutId) continue;
    if (payload.role_family !== 'control') continue;
    const roleType = typeof payload.role_type === 'string' ? payload.role_type : '';
    entries.push({ assignment: envelope, roleType });
  }
  return entries;
}

registerControlEvaluator('scalar-comparator', scalarComparatorEvaluator);

// ---------------------------------------------------------------------------
// Fixture-only contract evaluator: analysis-artifact (gated count)
// ---------------------------------------------------------------------------

/** Reads a gated-count fixture out of the pinned analysis-output-artifact's
 * inlineValue: { gated: { count: number } }. Contract-only: proves an
 * analysis-artifact evaluator plugs into the exact same pipeline. */
export const gatedCountFixtureEvaluator: Evaluator = async (input, deps): Promise<ControlEvaluationResult> => {
  const observable = input.observable;
  if (observable.kind !== 'analysis-artifact') {
    throw new Error(`The gated-count evaluator evaluates analysis-artifact observables; got '${observable.kind}'.`);
  }
  const gateId = observable.selector?.gateId;
  const pins: RecordRef[] = [observable.analysisRunRef, observable.artifactRef];
  const base = { observable, channelKey: channelKeyOf(observable), evaluator: 'gated-count-fixture',
    ...(input.assignment ? { assignment: { kind: 'record' as const, id: input.assignment.recordId, type: 'well-role-assignment' } } : {}),
    ...(input.assertionRef ? { assertionRef: input.assertionRef } : {}),
    foldChange: null as number | null, delta: null as number | null, missingWells: [] as string[], coverage: null as number | null, sourcePins: pins };
  if (!gateId) {
    return { ...base, assessment: 'inconclusive', subjects: [], diagnostic: 'The observable selector carries no gateId; nothing to evaluate.' };
  }
  const artifact = await deps.store.get(observable.artifactRef.id);
  if (!artifact || object(artifact.payload).kind !== 'analysis-output-artifact') {
    return { ...base, assessment: 'inconclusive', subjects: [], diagnostic: `The analysis artifact is missing: ${observable.artifactRef.id}.` };
  }
  const inline = object(object(artifact.payload).inlineValue);
  const gated = object(inline.gated);
  const count = typeof gated.count === 'number' ? gated.count : undefined;
  const expectedMin = typeof inline.expectedMinGated === 'number' ? inline.expectedMinGated : undefined;
  if (count === undefined || expectedMin === undefined) {
    return { ...base, assessment: 'inconclusive', subjects: [], diagnostic: 'The artifact inlineValue carries no gated.count or expectedMinGated fixture data.' };
  }
  const stats = computeStats([count]);
  return { ...base, assessment: count >= expectedMin ? 'supports' : 'refutes',
    subjects: [gateId], subject: stats,
    diagnostic: `gated count ${count} ${count >= expectedMin ? '>=' : '<'} expected minimum ${expectedMin} for gate ${gateId}` };
};

// ---------------------------------------------------------------------------
// evaluateControls — the boundary
// ---------------------------------------------------------------------------

export interface EvaluateControlsInput {
  observable: Observable;
  /** For raw-readout: the declared WRA-* record id (or envelope). The
   * boundary reads it from the store; an explicit envelope skips the read. */
  assignment?: string | RecordEnvelope;
  evaluator?: string;
  comparatorAssignmentId?: string;
}

export interface EvaluateControlsOutcome {
  result: ControlEvaluationResult;
}

/** Run one declared control through the registered evaluator. Read-only:
 * the store surface used is get/list. Unknown evaluator kinds throw. */
export async function evaluateControls(input: EvaluateControlsInput, deps: EvaluateControlsDeps): Promise<ControlEvaluationResult> {
  const kind = input.observable.kind === 'raw-readout' ? (input.evaluator ?? 'scalar-comparator') : (input.evaluator ?? 'gated-count-fixture');
  const evaluator = registry.get(kind);
  if (!evaluator) throw new Error(`No control evaluator is registered for kind '${kind}'.`);
  let assignment = input.assignment;
  if (typeof assignment === 'string') {
    const envelope = await deps.store.get(assignment);
    if (!envelope) throw new Error(`The declared control is missing: ${assignment}.`);
    assignment = envelope;
  }
  let assertionRef = assignment ? refOf(object(assignment.payload), 'generated_assertion_ref') : undefined;
  if (!assertionRef && input.observable.kind === 'raw-readout' && assignment) {
    // Fall back to the assertion the assignment's context carries.
    assertionRef = refOf(object(assignment.payload), 'generated_assertion_ref') ?? undefined;
  }
  return evaluator({ observable: input.observable, ...(assignment ? { assignment } : {}), ...(assertionRef ? { assertionRef } : {}), evaluator: kind,
    ...(input.comparatorAssignmentId ? { comparatorAssignmentId: input.comparatorAssignmentId } : {}) }, deps);
}

export { contentHash };