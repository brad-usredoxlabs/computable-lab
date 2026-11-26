/**
 * Stage 3/4 of the GC standard review — the declared contract.
 *
 * Pins the things that must not drift:
 *  - the `identify-gc-standard` and `approve-gc-calibration` intents are
 *    schema-valid, and the schema refuses an assignment without an identity
 *    state or a calibration without a stock concentration;
 *  - the declared adapter registry exposes both operations with resolvable
 *    request-schema pointers (no second capability system);
 *  - the Restek 35077 library is DATA: 37 components, C4:0 declared
 *    unavailable (never a zero), and the elution order marked as an assumption.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import {loadAllSchemas} from '../schema/SchemaLoader.js';
import {createSchemaRegistry} from '../schema/SchemaRegistry.js';
import {createValidator} from '../validation/AjvValidator.js';
import { getCompoundClassRegistry } from '../registry/CompoundClassRegistry.js';

const ROOT = resolve(__dirname, '../../..');

function reviewSchema(): Record<string, unknown> {
  return parse(readFileSync(resolve(ROOT, 'schema/workflow/gc-review.schema.yaml'), 'utf8'));
}

// The same registered dependency graph used by the native compiler. A payload
// can reference the versioned collection contract without inventing a test schema.
const loaded = await loadAllSchemas({basePath:resolve(ROOT, 'schema'),recursive:true});
if(loaded.errors.length)throw new Error(JSON.stringify(loaded.errors));
const registry=createSchemaRegistry(),validator=createValidator();registry.addSchemas(loaded.entries);
for(const id of registry.getTopologicalOrder())validator.addSchema(registry.getById(id)!.schema,id);
function compilerFor(def: string) {
  return (value:unknown)=>validator.validate(value,`https://computable-lab.com/schema/computable-lab/workflow/gc-review.schema.yaml#/$defs/${def}`).valid;
}

const assignment = {
  peak: 3,
  compoundRef: {
    kind: 'ontology',
    id: 'FAME-LOCAL:methyl-butyrate-n4',
    namespace: 'FAME-LOCAL',
    label: 'Methyl butyrate',
  },
  measuredRtMin: 8.1,
  rtWindowMin: 0.15,
  assignmentState: 'provisional',
};

describe('GC standard review — identification draft', () => {
  it('validates a declared identification draft', () => {
    const valid = compilerFor('identification');
    expect(
      valid({
        operation: 'identify-gc-standard',
        runId: 'RUN-1',
        methodId: 'GCM-GC-1',
        libraryId: 'restek-35077',
        elutionOrderAssumption: 'certificate-line-order',
        assignments: [assignment],
        unavailable: [{ label: 'C4:0 Methyl butyrate', reason: 'solvent-interference' }],
      }),
    ).toBe(true);
  });

  it('refuses an assignment with no identity state (no silent default)', () => {
    const valid = compilerFor('identification');
    const { assignmentState: _omitted, ...withoutState } = assignment;
    expect(
      valid({
        operation: 'identify-gc-standard',
        methodId: 'GCM-GC-1',
        libraryId: 'restek-35077',
        assignments: [withoutState],
      }),
    ).toBe(false);
  });

  it('accepts the ONE-SAVE shape: every name plus the completion in a single intent', () => {
    const valid = compilerFor('identification');
    expect(
      valid({
        operation: 'identify-gc-standard',
        measurementId: 'MSR-GC-1',
        methodId: 'GCM-GC-1',
        analysisRunId: 'ANR-GC-1',
        assignments: [assignment],
        complete: { unassignedReason: 'Peak 2 below the reporting threshold' },
      }),
    ).toBe(true);
  });

  it('accepts a save with no declared library and an empty completion object', () => {
    const valid = compilerFor('identification');
    expect(
      valid({
        operation: 'identify-gc-standard',
        measurementId: 'MSR-GC-1',
        methodId: 'GCM-GC-1',
        assignments: [assignment],
        complete: {},
      }),
    ).toBe(true);
  });

  it('accepts a declared co-eluting GROUP on one measured peak', () => {
    const valid = compilerFor('identification');
    expect(
      valid({
        operation: 'identify-gc-standard',
        measurementId: 'MSR-GC-1',
        methodId: 'GCM-GC-1',
        assignments: [
          {
            peak: 24,
            assignmentState: 'verified',
            measuredRtMin: 53.28,
            group: {
              id: 'GRP-C203-C204-24',
              basis: 'declared-fraction',
              members: [
                { compoundRef: { kind: 'ontology', id: 'FAME-LOCAL:methyl-eicosatrienoate-n20-11-14-17', namespace: 'FAME-LOCAL', label: 'Methyl eicosatrienoate — C20:3 (c11,c14,c17)' }, declaredFraction: 0.45 },
                { compoundRef: { kind: 'ontology', id: 'FAME-LOCAL:methyl-arachidonate-n20', namespace: 'FAME-LOCAL', label: 'Methyl arachidonate — C20:4 (c5,c8,c11,c14)' }, declaredFraction: 0.55 },
              ],
            },
          },
        ],
      }),
    ).toBe(true);
  })

  it('refuses an assignment that is BOTH a compound and a group', () => {
    const valid = compilerFor('identification');
    expect(
      valid({
        operation: 'identify-gc-standard',
        methodId: 'GCM-GC-1',
        assignments: [
          {
            peak: 1,
            assignmentState: 'verified',
            compoundRef: { kind: 'ontology', id: 'FAME-LOCAL:methyl-decanoate-n10', namespace: 'FAME-LOCAL', label: 'Methyl decanoate' },
            group: { id: 'GRP-X', basis: 'unresolved', members: [
              { compoundRef: { kind: 'ontology', id: 'FAME-LOCAL:a', namespace: 'FAME-LOCAL', label: 'A' } },
              { compoundRef: { kind: 'ontology', id: 'FAME-LOCAL:b', namespace: 'FAME-LOCAL', label: 'B' } },
            ] },
          },
        ],
      }),
    ).toBe(false);
  })

  it('refuses a group with fewer than two members', () => {
    const valid = compilerFor('identification');
    expect(
      valid({
        operation: 'identify-gc-standard',
        methodId: 'GCM-GC-1',
        assignments: [
          { peak: 1, assignmentState: 'verified', group: { id: 'GRP-X', basis: 'unresolved', members: [
            { compoundRef: { kind: 'ontology', id: 'FAME-LOCAL:a', namespace: 'FAME-LOCAL', label: 'A' } },
          ] } },
        ],
      }),
    ).toBe(false);
  })

  it('refuses an empty assignment list', () => {
    const valid = compilerFor('identification');
    expect(
      valid({
        operation: 'identify-gc-standard',
        methodId: 'GCM-GC-1',
        libraryId: 'restek-35077',
        assignments: [],
      }),
    ).toBe(false);
  });
});

describe('GC standard review — regional integration settings', () => {
  it('accepts a timed event that declares its own sensitivity, width and area reject', () => {
    const integration = compilerFor('integration')
    expect(
      integration({
        operation: 'integrate-gc',
        measurementId: 'MSR-GC-1',
        parameters: {
          baseline_correction: 'vertical_drop',
          baseline_window_s: 12,
          peak_width_s: 12,
          slope_sensitivity: 0.001,
          min_width_factor: 0.2,
          max_width_factor: 3,
          saturated_top_fraction_of_max: 0.005,
          saturated_min_plateau_points: 250,
          backend: 'stdlib',
          timed_events: [
            { at_min: 2.76, integration: 'off' },
            { at_min: 6.79, integration: 'on' },
            // A later region tuned for drift and band broadening.
            { at_min: 40, integration: 'on', slope_sensitivity: 0.002, peak_width_s: 30, area_reject_pa_min: 5, height_reject_pa: 0.5 },
          ],
        },
      }),
    ).toBe(true)
  })
})

describe('GC standard review — calibration approval', () => {
  it('validates an approval carrying its identification draft and stock facts', () => {
    const valid = compilerFor('calibrationApproval');
    expect(
      valid({
        operation: 'approve-gc-calibration',
        runId: 'RUN-1',
        methodId: 'GCM-GC-1',
        libraryId: 'restek-35077',
        assignments: [assignment],
        stock: {
          concentration: { value: 1000, unit: 'ug/mL' },
          fractionBasis: 'percent-by-weight',
          dilutionFactor: 1,
          lot: 'L1',
          scope: 'standard review',
        },
      }),
    ).toBe(true);
  });

  it('refuses an approval without a stock concentration', () => {
    const valid = compilerFor('calibrationApproval');
    expect(
      valid({
        operation: 'approve-gc-calibration',
        methodId: 'GCM-GC-1',
        libraryId: 'restek-35077',
        stock: { fractionBasis: 'percent-by-weight' },
      }),
    ).toBe(false);
  });
});

describe('GC adapter declarations expose the new operations', () => {
  it('registers identify-gc-standard and approve-gc-calibration with resolvable request schemas', () => {
    const manifest = parse(readFileSync(resolve(ROOT, 'config/agent/interaction-adapters.yaml'), 'utf8')) as {
      adapters?: Record<
        string,
        { discovery?: { operations?: Array<{ id: string; requestSchema?: string }> } }
      >;
    };
    const operations = Object.values(manifest.adapters ?? {}).flatMap(
      (entry) => entry.discovery?.operations ?? [],
    );
    for (const id of ['identify-gc-standard', 'approve-gc-calibration']) {
      const declared = operations.find((operation) => operation.id === id);
      expect(declared, `${id} must be declared`).toBeDefined();
      const pointer = String(declared!.requestSchema ?? '');
      expect(pointer).toContain('gc-review.schema.yaml#/$defs/');
      expect(pointer.split('#/$defs/')[1]).toBe(
        id === 'identify-gc-standard' ? 'identification' : 'calibrationApproval',
      );
    }
  });
});

describe('Restek 35077 library is declared data', () => {
  it('declares 37 components, the unavailable C4:0 row and an elution-order assumption', () => {
    const library = getCompoundClassRegistry().get('restek-35077');
    expect(library).toBeDefined();
    expect(library!.gcLibrary).toBe(true);
    expect(library!.candidates).toHaveLength(37);
    expect(library!.unavailable?.map((entry) => entry.chain)).toContain('C4:0');
    expect(library!.elutionOrderAssumption).toBe('certificate-line-order');
    // The assumption is explicit data, never inferred from line order.
    expect(library!.suggestedElutionOrder).toHaveLength(37);
  });

  it('declares its STARTING threshold as data, and never declares a solvent region', () => {
    const library = getCompoundClassRegistry().get('restek-35077');
    // A suggestion with a reason attached — the surface must show it, not apply it.
    expect(library!.integrationDefaults?.areaRejectPaS).toBe(100);
    expect(library!.integrationDefaults?.note).toBeTruthy();
    // The solvent window depends on each run's column/temperature program, so
    // the library declares no exclusion REGION (only the C4:0 interference
    // note). Checked structurally, so prose may still mention the solvent.
    expect(Object.keys(library!.integrationDefaults ?? {}).sort()).toEqual(['areaRejectPaS', 'note']);
    const raw = parse(
      readFileSync(resolve(ROOT, 'schema/registry/compound-classes/restek-35077.yaml'), 'utf8'),
    ) as Record<string, unknown>;
    expect(raw).not.toHaveProperty('solventExclusions');
    expect(raw).not.toHaveProperty('timedEvents');
    expect(raw).not.toHaveProperty('integrationDefaults.solventExclusion');
  });
});
