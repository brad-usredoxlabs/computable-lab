/**
 * Controls Plan 3 (M2) — AI Control Translator & channel-mismatch gap-finder.
 *
 * The translator is bounded: it assembles server-owned read context, asks
 * the injected ControlProposalPort (the AI boundary) for a proposal, and
 * runs deterministic compiler checks. No live LLM is required: the
 * production-default port is the declarative mapping declared in
 * config/controls/control-translation.yaml (DATA, per-call load); these
 * tests declare their own mapping data file, exactly like the private
 * stack declares its controlled mapping.
 *
 * Proven:
 *  (a) the 7-word ROS prompt auto-proposes the Cy5 644/665 channel with the
 *      derived HepG2/DMEM/rotenone/CellROX mechanism;
 *  (b) a Texas-Red-only plate produces a concrete channel-mismatch warning
 *      naming both spectra;
 *  (c) a missing indicator reagent produces an explicit gap, nothing invented;
 *  (d) compile performs zero store writes.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAllSchemas } from '../schema/SchemaLoader.js';
import { createSchemaRegistry } from '../schema/SchemaRegistry.js';
import { createValidator } from '../validation/AjvValidator.js';
import { createLintEngine } from '../lint/LintEngine.js';
import { loadAllLintSpecs } from '../lint/LintSpecLoader.js';
import { createLocalRepoAdapter } from '../repo/LocalRepoAdapter.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import type { RecordStore } from '../store/types.js';
import { object } from '../revisions/RecordRevisionService.js';
import { ControlTranslator, type ControlProposalDraft, type ControlProposalPort, type ControlProposalPortInput } from './ControlTranslator.js';
import { RoleAssignmentService, type RoleDesignation } from './RoleAssignmentService.js';

const BASE = 'https://computable-lab.com/schema/computable-lab/';
const ref = (id: string, type: string, label?: string) => ({ kind: 'record' as const, id, type, ...(label ? { label } : {}) });

let validator: ReturnType<typeof createValidator>;
let lint: ReturnType<typeof createLintEngine>;
let store: RecordStore;
let root: string;
let policyDir: string;

/** Declared translation mapping data (DATA — never a baked-in mock). */
const POLICY = `
policyVersion: 1
roleVocabulary: [positive_control, negative_control, vehicle_control, blank]
roleKeywords:
  - roleType: positive_control
    phrases: ['positive control']
  - roleType: negative_control
    phrases: ['negative control']
expectedBehaviorDefaults:
  positive_control: increase
  negative_control: absent
channelMatch:
  excitationToleranceNm: 15
  emissionToleranceNm: 15
diagnostics:
  channelMismatch: "Channel mismatch: {indicator} is recorded at {indicatorSpectrum} but the bound channel {channel} is {channelSpectrum}; the wrong filter would read the wrong dye."
  spectrumUnknown: "Spectrum unknown — not compared: {subject} has no recorded vendor/ontology spectrum or the channel carries no Ex/Em."
  missingIndicator: "No indicator/detection reagent is recorded for these wells; the control's detection mechanism stays unresolved."
  noChannel: "No attached acquisition channel matches the recorded indicator spectrum; choose the channel explicitly."
  roleNotInVocabulary: "The proposed role '{role}' is not in the declared control-role vocabulary; it was not carried into the proposal."
  targetNotStated: "The proposed target term does not appear in the scientist's description; it was not carried into the proposal."
  behaviorNotDeclared: "No expected response is declared for this control; the field stays an explicit unresolved gap."
  noPolicy: "The control translation policy is absent or empty; translation is off (declared-data gap, never silent)."
`;

const READOUTS = [
  { id: 'RDEF-FLUO-644-665', name: 'Fluo 644/665', mode: 'fluorescence', excitation_nm: 644, emission_nm: 665 },
  { id: 'RDEF-FLUO-595-615', name: 'Texas Red 595/615', mode: 'fluorescence', excitation_nm: 595, emission_nm: 615 },
];

async function create(schema: string, payload: Record<string, unknown>): Promise<void> {
  const saved = await store.create({ envelope: { recordId: String(payload.id ?? payload.recordId), schemaId: BASE + schema + '.schema.yaml', payload } });
  if (!saved.success) throw new Error(`seed ${String(payload.id)}: ${saved.error ?? JSON.stringify(saved.validation?.errors)}`);
}

beforeAll(async () => {
  const basePath = fileURLToPath(new URL('../../../schema', import.meta.url));
  const loaded = await loadAllSchemas({ basePath, recursive: true });
  expect(loaded.errors).toEqual([]);
  const registry = createSchemaRegistry(); registry.addSchemas(loaded.entries);
  validator = createValidator();
  for (const id of registry.getTopologicalOrder()) { const e = registry.getById(id); if (e) validator.addSchema(e.schema, id); }
  lint = createLintEngine();
  const specs = await loadAllLintSpecs({ basePath, recursive: true });
  for (const { name, spec } of specs.specs) lint.addSpec(name, spec);
});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cl-control-translator-'));
  policyDir = await mkdtemp(join(tmpdir(), 'cl-control-policy-'));
  await writeFile(join(policyDir, 'control-translation.yaml'), POLICY);
  store = createRecordStore(createLocalRepoAdapter({ basePath: root }), validator, lint);
  await create('material', { kind: 'material', id: 'MAT-HEPG2', name: 'HepG2 cells', domain: 'cell_line' });
  await create('material', { kind: 'material', id: 'MAT-DMEM', name: 'DMEM', domain: 'media' });
  await create('material', { kind: 'material', id: 'MAT-ROTENONE', name: 'rotenone', domain: 'chemical' });
  await create('material', { kind: 'material', id: 'MAT-CELLROX', name: 'CellROX Deep Red', domain: 'reagent' });
  await create('material-instance', { kind: 'material-instance', id: 'INST-CELLROX', name: 'CellROX Deep Red (bottle)', material_ref: ref('MAT-CELLROX', 'material', 'CellROX Deep Red') });
  await create('aliquot', { kind: 'aliquot', id: 'ALQ-CELLROX', name: 'CellROX Deep Red aliquot', parent_material_instance_ref: ref('INST-CELLROX', 'material-instance', 'CellROX Deep Red (bottle)') });
  for (const readout of READOUTS) await create('readout-definition', { kind: 'readout-definition', ...readout, instrument_type: 'plate_reader' });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(policyDir, { recursive: true, force: true });
});

/** Plate with the full ingredient stack, optionally without the indicator. */
async function seedPlate(opts: { plateId: string; contextId: string; graphId: string; readoutIds: string[]; withIndicator?: boolean; wells?: string[] }) {
  const wells = opts.wells ?? ['A1', 'A2'];
  const prefix = opts.graphId;
  const events: unknown[] = [
    { eventId: `${prefix}-1`, event_type: 'add_material', details: { labwareId: opts.plateId, wells, material_ref: ref('MAT-HEPG2', 'material', 'HepG2 cells'), count: 50000, volume: { value: 100, unit: 'uL' }, role: 'cells' } },
    { eventId: `${prefix}-2`, event_type: 'add_material', details: { labwareId: opts.plateId, wells, material_ref: ref('MAT-DMEM', 'material', 'DMEM'), volume: { value: 100, unit: 'uL' }, role: 'medium' } },
    { eventId: `${prefix}-3`, event_type: 'add_material', details: { labwareId: opts.plateId, wells, material_ref: ref('MAT-ROTENONE', 'material', 'rotenone'), volume: { value: 1, unit: 'uL' }, concentration: { value: 10, unit: 'uM' }, role: 'perturbation' } },
  ];
  if (opts.withIndicator !== false) {
    events.push({ eventId: `${prefix}-4`, event_type: 'add_material', details: { labwareId: opts.plateId, wells, aliquot_ref: ref('ALQ-CELLROX', 'aliquot', 'CellROX Deep Red aliquot'), volume: { value: 2, unit: 'uL' }, role: 'detection' } });
  }
  events.push({ eventId: `${prefix}-5`, event_type: 'incubate', details: { labwareId: opts.plateId, wells, temperature: { value: 37, unit: 'C' }, duration: 'PT1H' } });
  await create('event-graph', { kind: 'event-graph', id: opts.graphId, recordId: opts.graphId,
    labwares: [{ labwareId: opts.plateId, labwareType: 'plate_96', name: opts.plateId }], events });
  await create('measurement-context', { kind: 'measurement-context', id: opts.contextId, name: opts.contextId,
    source_ref: ref(opts.plateId, 'labware'), equipment_ref: ref('EQP-1', 'equipment'),
    readout_def_refs: opts.readoutIds.map(id => ref(id, 'readout-definition')) });
}

/** Fixture spectral metadata supplied through the injected lookup (vendor/ontology data). */
const fixtureSpectra = (name: string) => {
  const normalized = name.trim().toLowerCase();
  if (normalized.includes('cellrox deep red')) return { name: 'CellROX Deep Red', excitationNm: 644, emissionNm: 665, source: 'fixture-vendor-metadata' };
  return undefined;
};

const translate = (port: ControlProposalPort | undefined) =>
  new ControlTranslator({ store }, 'USR-scientist', {
    policyPath: join(policyDir, 'control-translation.yaml'),
    ...(port ? { port } : {}),
    resolveSpectrum: fixtureSpectra,
  });

const DESCRIPTION = 'rotenone is the positive control for ROS';

describe('ControlTranslator — AI translation through the deterministic compiler', () => {
  it('(a) auto-proposes the Cy5 644/665 channel with the derived mechanism from a 7-word prompt', async () => {
    await seedPlate({ plateId: 'PLATE-1', contextId: 'MCTX-1', graphId: 'EVG-1', readoutIds: ['RDEF-FLUO-644-665', 'RDEF-FLUO-595-615'] });
    const result = await translate(undefined).compile({
      measurementContextRef: 'MCTX-1', wells: ['A1', 'A2'], description: DESCRIPTION,
    });
    expect(result.proposal.role.roleType).toBe('positive_control');
    expect(result.proposal.role.roleFamily).toBe('control');
    expect(result.proposal.targetTerm).toBe('ROS');
    expect(result.proposal.expectedBehavior).toBe('increase');
    // Channel bound by spectral match: CellROX 644/665 vs the 595/615 channel.
    expect(result.proposal.observable.binding).toBe('spectral-match');
    expect(object(result.proposal.observable.channel).id).toBe('RDEF-FLUO-644-665');
    expect(result.proposal.observable.indicator).toMatchObject({ name: 'CellROX Deep Red', excitationNm: 644, emissionNm: 665 });
    // Mechanism links every stated ingredient to an actual derived CTX entry.
    const labels = result.proposal.mechanism.map(entry => entry.label);
    expect(labels).toEqual(expect.arrayContaining(['HepG2 cells', 'DMEM', 'rotenone', 'CellROX Deep Red aliquot']));
    expect(result.proposal.mechanism.every(entry => entry.eventId.startsWith('EVG-'))).toBe(true);
    // No mismatch: 644/665 matches the indicator spectrum.
    expect(result.proposal.warnings).toHaveLength(0);
    // Epistemic sources per field, ready for the accept path.
    const sources = result.proposal.epistemicSources.map(entry => entry.source);
    expect(sources).toContain('derived-from-event-graph');
    expect(sources).toContain('vendor-or-ontology-metadata');
    expect(sources).toContain('ai-proposed-scientist-accepted');
    // Lab memory is consulted (no prior pattern here, but the lookup ran).
    expect(result.proposal.labMemory).toEqual([]);
  });

  it('(b) warns concretely on a Texas-Red-only plate, naming both spectra', async () => {
    await seedPlate({ plateId: 'PLATE-TR', contextId: 'MCTX-TR', graphId: 'EVG-TR', readoutIds: ['RDEF-FLUO-595-615'] });
    const result = await translate(undefined).compile({
      measurementContextRef: 'MCTX-TR', wells: ['A1', 'A2'], description: DESCRIPTION,
    });
    const mismatch = result.proposal.warnings.find(warning => warning.code === 'channel-mismatch');
    expect(mismatch, 'a concrete channel-mismatch warning exists').toBeTruthy();
    for (const fragment of ['644', '665', '595', '615', 'CellROX Deep Red', 'Texas Red 595/615']) {
      expect(mismatch!.message).toContain(fragment);
    }
    // The single attached channel is still the bound observable (saved-with-gaps stays possible).
    expect(object(result.proposal.observable.channel).id).toBe('RDEF-FLUO-595-615');
    expect(result.proposal.observable.binding).toBe('single-channel');
  });

  it('(c) flags a missing indicator reagent explicitly and invents nothing', async () => {
    await seedPlate({ plateId: 'PLATE-NI', contextId: 'MCTX-NI', graphId: 'EVG-NI', readoutIds: ['RDEF-FLUO-644-665'], withIndicator: false });
    const result = await translate(undefined).compile({
      measurementContextRef: 'MCTX-NI', wells: ['A1', 'A2'], description: DESCRIPTION,
    });
    const gap = result.proposal.gaps.find(entry => entry.code === 'missing-indicator');
    expect(gap, 'an explicit missing-indicator gap exists').toBeTruthy();
    expect(result.proposal.observable.indicator).toBeUndefined();
    // Nothing invented: the mechanism carries only recorded events.
    const labels = result.proposal.mechanism.map(entry => entry.label);
    expect(labels.some(label => label.toLowerCase().includes('cellrox'))).toBe(false);
    expect(labels).toEqual(expect.arrayContaining(['HepG2 cells', 'rotenone']));
    // No channel can be spectrally matched without an indicator: explicit gap.
    expect(result.proposal.gaps.some(entry => entry.code === 'no-channel' || entry.code === 'missing-indicator')).toBe(true);
    expect(result.proposal.observable.binding).not.toBe('spectral-match');
  });

  it('(d) performs zero store writes during compile, and an injected port stays the only AI boundary', async () => {
    await seedPlate({ plateId: 'PLATE-1', contextId: 'MCTX-1', graphId: 'EVG-1', readoutIds: ['RDEF-FLUO-644-665'] });
    const before = new Map<string, number>();
    for (const kind of ['well-role-assignment', 'context', 'assertion', 'record-revision', 'well-group', 'event-graph', 'measurement-context']) {
      before.set(kind, (await store.list({ kind })).length);
    }
    const calls: ControlProposalPortInput[] = [];
    const stubPort: ControlProposalPort = {
      propose: async (input) => {
        calls.push(input);
        const draft: ControlProposalDraft = { roleType: 'positive_control' };
        return draft;
      },
    };
    const result = await translate(stubPort).compile({
      measurementContextRef: 'MCTX-1', wells: ['A1'], description: DESCRIPTION,
    });
    // The injected port received the assembled read context (server-owned).
    expect(calls).toHaveLength(1);
    expect(calls[0]!.description).toBe(DESCRIPTION);
    expect(calls[0]!.readouts.map(readout => readout.id)).toContain('RDEF-FLUO-644-665');
    expect(result.proposal.role.roleType).toBe('positive_control');
    for (const [kind, count] of before) {
      expect((await store.list({ kind })).length, `no new ${kind} records`).toBe(count);
    }
  });

  it('accepts the compiled proposal through the ordinary RoleAssignmentService path with epistemic sources', async () => {
    await seedPlate({ plateId: 'PLATE-1', contextId: 'MCTX-1', graphId: 'EVG-1', readoutIds: ['RDEF-FLUO-644-665'] });
    const compiled = await translate(undefined).compile({
      measurementContextRef: 'MCTX-1', wells: ['A1', 'A2'], description: DESCRIPTION,
    });
    const designation: RoleDesignation = {
      requestId: 'req-translate-1',
      measurementContextRef: ref('MCTX-1', 'measurement-context'),
      subjectRefs: [ref('PLATE-1#A1', 'well-selection'), ref('PLATE-1#A2', 'well-selection')],
      roleFamily: compiled.proposal.role.roleFamily,
      roleType: compiled.proposal.role.roleType,
      readoutDefRef: ref(object(compiled.proposal.observable.channel).id as string, 'readout-definition'),
      ...(compiled.proposal.expectedBehavior ? { expectedBehavior: compiled.proposal.expectedBehavior as RoleDesignation['expectedBehavior'] } : {}),
      justification: compiled.proposal.description,
      epistemicSources: compiled.proposal.epistemicSources,
    };
    const saved = await new RoleAssignmentService({ store }, 'USR-scientist').accept(designation);
    expect(saved.success).toBe(true);
    const assignmentPayload = object((await store.get(saved.assignmentId))!.payload);
    const contextId = String(object(assignmentPayload.generated_context_ref).id);
    const context = object((await store.get(contextId))!.payload);
    // Per-field epistemic sources ride the generated context's open properties map.
    const sources = object(context.properties).epistemic_sources as Array<Record<string, unknown>>;
    expect(Array.isArray(sources)).toBe(true);
    const byField = new Map(sources.map(entry => [String(entry.field), String(entry.source)]));
    expect(byField.get('role_type')).toBe('ai-proposed-scientist-accepted');
    expect(byField.get('mechanism')).toBe('derived-from-event-graph');
    expect(byField.get('indicator_spectrum')).toBe('vendor-or-ontology-metadata');
  });
});