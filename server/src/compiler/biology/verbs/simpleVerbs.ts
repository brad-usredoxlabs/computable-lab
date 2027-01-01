/**
 * Simple biology verb expanders.
 * 
 * This module registers expanders for 13 simple biology verbs that can be
 * lowered to primitive event types. Each expander is kept under 20 lines.
 */

import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import { registerVerbExpander, makeEventId, type BiologyVerbExpander, type PlateEventPrimitive, type VerbInput } from '../BiologyVerbExpander.js';
import { getAssaySpecRegistry } from '../../../registry/AssaySpecRegistry.js';
import { expandWellTokens } from '../../../ai/wellRange.js';

registerVerbExpander({
  verb: 'aspirate',
  expand({params}) {
    return [{
      eventId: makeEventId('aspirate'), event_type: 'aspirate',
      details: {
        ...(Array.isArray(params.wells ?? params.source_wells) ? {wells: expandWellTokens((params.wells ?? params.source_wells) as string[])} : {}),
        ...(params.volume_uL !== undefined ? {volume: {value: params.volume_uL, unit: 'uL'}} : {}),
        ...(params.assumedDoublingTimeHours !== undefined ? {growth_assumption: {doublingTimeHours: params.assumedDoublingTimeHours, origin: 'assumed'}} : {}),
      },
      labwareId: (params.labware_id ?? params.labware ?? params.source_labware) as string | undefined,
    }];
  },
});
// MIXFRAC-1 (OQ-2 ruling): the declared fraction convention applied at
// snapshot emission. The evaluator is generic (zero domain knowledge) and the
// parse patterns + canonical rendering form are DATA in
// config/drafting/composition-fraction-convention.yaml. No fraction, reagent,
// or phrase literal lives here beyond the existing `of the mixture` site.
import {
  FRACTION_CONVENTION_PATH,
  formatFractionString,
  loadFractionConvention,
  parseFractionValue,
  type FractionConventionConfig,
} from '../../scientistIntent/compositionFractions.js';

/** MIXFRAC-1 (§3.2): the fraction string the snapshot `source` carries.
 *  The declared convention is applied BEFORE the `of the mixture` copy: a
 *  declared fraction that parses under the DATA patterns is emitted in the
 *  convention's canonical final-of-mixture form (the DATA `fractionFormat`
 *  template renders it, so a bare number and a spaced-percent form land in
 *  the SAME canonical shape the app's shape parser consumes). A declared
 *  fraction that
 *  parses to NO number passes through VERBATIM — never guessed. An absent
 *  convention file turns this off (the loader warns LOUD, naming the path) and
 *  the declared string passes through unchanged. */
function conventionAppliedFraction(declared: string, config: FractionConventionConfig | undefined): string {
  if (!config) return declared;
  const parsed = parseFractionValue(declared, config.fractionPatterns);
  if (parsed === undefined) return declared;
  return formatFractionString(parsed, config);
}

/** MIXFRAC-1 (§3 OUT pin caution): the ratified snapshot source form, routed
 *  through the ONE `of the mixture` site in this file (the existing :385
 *  emission, now a helper so the flat entry AND the flattened-nested entry
 *  share the identical byte-stable form). */
function mixtureSourceString(fractionText: string): string {
  return `${fractionText} of the mixture`;
}

/**
 * Shared helper for verbs that do add_material + incubate.
 * Creates two events: add_material followed by incubate.
 */
function addMaterialAndIncubate(
  verb: string,
  input: VerbInput,
  defaultDurationIso: string,
  defaultTempC: number
): PlateEventPrimitive[] {
  const { params } = input;
  const materialName = (params.material_name || params.reagent || params[`${verb}_reagent`] || `${verb}_agent`) as string;
  const volume = params.volume as string | undefined;
  const duration = (params.incubation_duration || params.duration || defaultDurationIso) as string;
  const temp = (params.temperature ?? defaultTempC) as number;
  
  const events: PlateEventPrimitive[] = [];
  
  // add_material event
  events.push({
    eventId: makeEventId(`${verb}_add`),
    event_type: 'add_material',
    details: {
      material: materialName,
      ...(volume ? { volume } : {}),
    },
    ...((params.labware_id as string | undefined) ? { labwareId: params.labware_id as string } : {}),
  });
  
  // incubate event
  events.push({
    eventId: makeEventId(`${verb}_incubate`),
    event_type: 'incubate',
    details: {
      duration,
      temperature: temp,
      ...(params.atmosphere ? { atmosphere: params.atmosphere } : {}),
    },
    ...((params.labware_id as string | undefined) ? { labwareId: params.labware_id as string } : {}),
    t_offset: duration,
  });
  
  return events;
}

/**
 * seed: add_material event for seeding cells into wells.
 */
export const seedExpander: BiologyVerbExpander = {
  verb: 'seed',
  expand(input) {
    const { params } = input;
    const material = (params.cell_ref || params.material_ref || params.cells || params.material) as string;
    const volume = params.volume as string | undefined;
    const labwareId = params.labware_id as string | undefined;
    // SHORTHAND-COMP-4 Stage B (OQ2 ruling): the declared composition arg is
    // CONSUMED, not silently dropped (declared-reachability doctrine) — the
    // SAME helper the add_material expander uses, no new name knowledge.
    const composition = compositionSnapshotFromParams(params.composition, params.material);

    return [{
      eventId: makeEventId('seed'),
      event_type: 'add_material',
      details: {
        material,
        ...(volume ? { volume } : {}),
        ...plannedCountDetails(params),
        ...((params.volumeUl ?? params.volume_uL) !== undefined ? {volume:{value:params.volumeUl ?? params.volume_uL,unit:'uL'}} : {}),
        ...(Array.isArray(params.wells) ? {wells:params.wells} : {}),
        ...(composition
          ? {
              composition_snapshot: composition.snapshot,
              formulation_kind: composition.formulationKind,
              material_ref: composition.materialRef,
              ...(composition.count !== undefined ? { count: composition.count } : {}),
              ...(composition.counterDensity ? { counter_density: composition.counterDensity } : {}),
            }
          : {}),
      },
      labwareId,
    }];
  },
};

/**
 * incubate: single incubate event.
 */
export const incubateExpander: BiologyVerbExpander = {
  verb: 'incubate',
  expand(input) {
    const { params } = input;
    const duration = params.duration ?? params.incubation_duration;
    const temperature = params.temperature ?? params.temperatureC;
    const policy = parse(readFileSync(new URL('../../../../../config/drafting/labware-operations.yaml', import.meta.url), 'utf8')) as {temperatureUnit:string};
    const labware=params.labware_id ?? params.labware ?? params.source_labware;
    return [{
      eventId: makeEventId('incubate'),
      event_type: 'incubate',
      details: {
        ...(duration !== undefined ? {duration} : {}),
        ...(temperature !== undefined ? {temperature:typeof temperature==='number'?{value:temperature,unit:policy.temperatureUnit}:temperature} : {}),
        ...(params.co2Percent !== undefined ? {co2Percent:params.co2Percent} : {}),
        ...(typeof params.instrument === 'string' ? {instrument:params.instrument} : {}),
        ...(params.rpm !== undefined ? {rpm:params.rpm} : {}),
        ...(params.atmosphere ? {atmosphere:params.atmosphere} : {}),
        ...(Array.isArray(params.wells) ? {wells:params.wells} : {}),
      },
      ...(typeof labware==='string'?{labwareId:labware}:{}),
    }];
  },
};

/**
 * mix: single mix event.
 */
export const mixExpander: BiologyVerbExpander = {
  verb: 'mix',
  expand(input) {
    const { params } = input;
    const volume = params.volume as string | undefined;
    const cycles = params.cycles as number | undefined;
    const policy=parse(readFileSync(new URL('../../../../../config/drafting/labware-operations.yaml',import.meta.url),'utf8')) as {temperatureUnit:string};
    
    return [{
      eventId: makeEventId('mix'),
      event_type: 'mix',
      details: {
        ...(volume ? { volume } : {}),
        ...(cycles !== undefined ? { cycles } : {}),
        ...(params.duration !== undefined ? {duration:params.duration} : {}),
        ...(params.rpm !== undefined ? {rpm:params.rpm} : {}),
        ...(params.temperature !== undefined ? {temperature:typeof params.temperature === 'number' ? {value:params.temperature,unit:policy.temperatureUnit} : params.temperature} : {}),
        ...(Array.isArray(params.wells) ? {wells:params.wells} : {}),
      },
      labwareId: params.labware_id as string | undefined,
    }];
  },
};

/**
 * resuspend: single mix event (same as mix).
 */
export const resuspendExpander: BiologyVerbExpander = {
  verb: 'resuspend',
  expand(input) {
    const { params } = input;
    const volume = params.volume as string | undefined;
    const cycles = params.cycles ?? 10; // default many cycles for resuspend
    
    return [{
      eventId: makeEventId('resuspend'),
      event_type: 'mix',
      details: {
        ...(volume ? { volume } : {}),
        cycles,
      },
      labwareId: params.labware_id as string | undefined,
    }];
  },
};

/**
 * dilute: add_material (diluent) then mix.
 */
export const diluteExpander: BiologyVerbExpander = {
  verb: 'dilute',
  expand(input) {
    const { params } = input;
    const diluentVolume = params.diluent_volume as string | undefined;
    const material = params.diluent || 'diluent';
    const cycles = params.cycles ?? 5;
    
    return [
      {
        eventId: makeEventId('dilute_add'),
        event_type: 'add_material',
        details: {
          material,
          ...(diluentVolume ? { volume: diluentVolume } : {}),
        },
        labwareId: params.labware_id as string | undefined,
      },
      {
        eventId: makeEventId('dilute_mix'),
        event_type: 'mix',
        details: {
          cycles,
        },
        labwareId: params.labware_id as string | undefined,
      },
    ];
  },
};

/**
 * count: single read event with readout='cell_count'.
 */
export const countExpander: BiologyVerbExpander = {
  verb: 'count',
  expand(input) {
    const { params } = input;
    return [{
      eventId: makeEventId('count'),
      event_type: 'read',
      details: {
        readout: 'cell_count',
        ...(params.value ? { value: params.value } : {}),
      },
      labwareId: params.labware_id as string | undefined,
    }];
  },
};

/**
 * stain: add_material (stain) then incubate.
 */
export const stainExpander: BiologyVerbExpander = {
  verb: 'stain',
  expand(input) {
    return addMaterialAndIncubate('stain', input, 'PT15M', 37);
  },
};

/**
 * fix: add_material (fixative) then incubate.
 */
export const fixExpander: BiologyVerbExpander = {
  verb: 'fix',
  expand(input) {
    return addMaterialAndIncubate('fix', input, 'PT15M', 4);
  },
};

/**
 * permeabilize: add_material (permeabilization_buffer) then incubate.
 */
export const permeabilizeExpander: BiologyVerbExpander = {
  verb: 'permeabilize',
  expand(input) {
    return addMaterialAndIncubate('permeabilize', input, 'PT15M', 37);
  },
};

/**
 * block: add_material (blocking_buffer) then incubate.
 */
export const blockExpander: BiologyVerbExpander = {
  verb: 'block',
  expand(input) {
    return addMaterialAndIncubate('block', input, 'PT1H', 20);
  },
};

/**
 * quench: add_material (quencher) then incubate.
 */
export const quenchExpander: BiologyVerbExpander = {
  verb: 'quench',
  expand(input) {
    return addMaterialAndIncubate('quench', input, 'PT10M', 20);
  },
};

/**
 * label: add_material (label_reagent) then incubate.
 */
export const labelExpander: BiologyVerbExpander = {
  verb: 'label',
  expand(input) {
    return addMaterialAndIncubate('label', input, 'PT30M', 37);
  },
};

/**
 * transfect: add_material (transfection_reagent+DNA complex) then incubate.
 */
export const transfectExpander: BiologyVerbExpander = {
  verb: 'transfect',
  expand(input) {
    return addMaterialAndIncubate('transfect', input, 'PT24H', 37);
  },
};

/**
 * read: single read event with instrument metadata.
 * When an assayId is provided, looks up the assay-spec to populate
 * channelMap and analysisRules from the resolved assay definition.
 */
export const readExpander: BiologyVerbExpander = {
  verb: 'read',
  expand(input) {
    const { params } = input;
    const instrument = params.instrument as string | undefined;
    const assayId = params.assayId as string | undefined;
    const well = params.well as string | undefined;
    const wells = params.wells as string[] | undefined;
    const mode = params.mode as string | undefined;
    const wavelengthNm = params.wavelengthNm as number | undefined;
    const integrationMs = params.integrationMs as number | undefined;
    const simulate = params.simulate as boolean | undefined;

    const details: Record<string, unknown> = {
      ...(instrument ? { instrument } : {}),
      ...(well ? { well } : {}),
      ...(wells ? { wells } : {}),
      ...(mode ? { mode } : {}),
      ...(wavelengthNm !== undefined ? { wavelengthNm } : {}),
      ...(integrationMs !== undefined ? { integrationMs } : {}),
      ...(simulate !== undefined ? { simulate } : {}),
    };

    // Optional: resolve assay-spec to populate channelMap and analysisRules
    if (assayId) {
      const assaySpec = getAssaySpecRegistry().get(assayId);
      if (assaySpec) {
        if (assaySpec.channelMaps) {
          details.channelMap = assaySpec.channelMaps;
        }
        if (assaySpec.analysisRules) {
          details.analysisRules = assaySpec.analysisRules;
        }
      }
      // If assay-spec not found, emit read with just instrument (non-fatal)
    }

    return [{
      eventId: makeEventId('read'),
      event_type: 'read',
      details,
      labwareId: params.labware_id as string | undefined,
    }];
  },
};

/**
 * SHORTHAND-COMP-3 (Part I task 3): a mixture the scientist names arrives as
 * `params.composition` — one entry per component. Emit it as the event's
 * `composition_snapshot` (one ledger line per component; the store-write
 * normalization in AddMaterialSupport mints a material record per component
 * and one complex_composition material-spec for the mixture). A `cells`
 * component carries a COUNT, never a volume — no code path here derives a
 * count from a volume or a density.
 *
 * OQ1 ruling (a): the mixture ITSELF gets a draft `material_ref`
 * ({kind:'draft', id:'mint:<label>', label}) so the existing store-write
 * chain (upsertProposedMaterialSpecFromComposition requires details.material_ref
 * at AddMaterialSupport.ts:215) can mint the one composition spec. The label
 * is the model's own mixture name when it gave one, else the joined component
 * labels — the same data-driven naming idiom the chain itself uses
 * (componentLabels.join(' + '), AddMaterialSupport.ts:224-228). No noun
 * literals: every string here comes from the document.
 *
 * Defensive drops (OQ2 ruling): entries without a non-empty string component
 * name are SKIPPED; a non-string role becomes 'other' (the role enum lives in
 * composition-entry.schema.yaml, not in a TS table); fewer than two valid
 * entries ⇒ null (a single component is a plain add).
 */
function compositionSnapshotFromParams(
  composition: unknown,
  declaredMixtureLabel: unknown,
): {
  snapshot: Record<string, unknown>[];
  materialRef: Record<string, unknown>;
  formulationKind: string;
  count?: number;
  counterDensity?: Record<string, unknown>;
} | null {
  if (!Array.isArray(composition) || composition.length < 2) return null;
  // MIXFRAC-1: the convention DATA is loaded PER call (the mixture-cue
  // discipline — never process-cached, so a convention edit needs no restart
  // and tests never need a reload). Absent file ⇒ OFF — LOUD (one console.warn
  // naming the path) and the declared fractions pass through unchanged.
  const fractionConvention = loadFractionConvention(FRACTION_CONVENTION_PATH);
  const snapshot: Record<string, unknown>[] = [];
  const componentLabels: string[] = [];
  let count: number | undefined;
  let counterDensity: Record<string, unknown> | undefined;
  for (const raw of composition) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const label = typeof entry.material === 'string' ? entry.material.trim() : '';
    if (!label) continue;
    const role = typeof entry.role === 'string' && entry.role.trim() ? entry.role.trim() : 'other';
    // A component with no CURIE is a DRAFT ref — the exact shape
    // MaterialGrounding.ensureLocalMaterialForDraft mints into a MAT- record.
    const componentRef: Record<string, unknown> = { kind: 'draft', id: `mint:${label}`, label };
    // MIXFRAC-1 (§14.2, Brad's OQ-1 ruling): a declared entry that carries its
    // OWN composition (the ONE additive composition-entry property, §14.1) is
    // an in-house formulation — the snapshot emits the FLAT DERIVED view: each
    // child line takes parentShare x childShare / total as its final-of-mixture
    // fraction, and the parent line is NOT emitted (the nested form never
    // rides a snapshot entry; the declared truth stays in the document/record
    // layer). Flattening fires ONLY when the parent fraction AND every child
    // fraction parses under the DATA patterns — an unparseable declared value
    // passes through verbatim, never guessed.
    const nested = Array.isArray(entry.composition) ? entry.composition : undefined;
    const parentParsed = fractionConvention && typeof entry.fraction === 'string'
      ? parseFractionValue(entry.fraction, fractionConvention.fractionPatterns)
      : undefined;
    if (nested && nested.length > 0 && parentParsed !== undefined && fractionConvention) {
      const childLines = nested.flatMap((childRaw) => {
        if (!childRaw || typeof childRaw !== 'object' || Array.isArray(childRaw)) return [];
        const child = childRaw as Record<string, unknown>;
        const childLabel = typeof child.material === 'string' ? child.material.trim() : '';
        const childFraction = typeof child.fraction === 'string' ? child.fraction.trim() : '';
        const childParsed = childFraction ? parseFractionValue(childFraction, fractionConvention.fractionPatterns) : undefined;
        if (!childLabel || childParsed === undefined) return [];
        const childRole = typeof child.role === 'string' && child.role.trim() ? child.role.trim() : role;
        return [{ childLabel, childRole, childParsed }];
      });
      if (childLines.length === nested.length) {
        for (const child of childLines) {
          const finalPercent = (parentParsed * child.childParsed) / fractionConvention.total;
          snapshot.push({
            component_ref: { kind: 'draft', id: `mint:${child.childLabel}`, label: child.childLabel },
            role: child.childRole,
            source: mixtureSourceString(formatFractionString(finalPercent, fractionConvention)),
          });
          componentLabels.push(child.childLabel);
        }
        continue;
      }
    }
    snapshot.push({
      component_ref: componentRef,
      role,
      ...(entry.concentration !== undefined ? { concentration: entry.concentration } : {}),
      ...(typeof entry.fraction === 'string'
        ? { source: mixtureSourceString(conventionAppliedFraction(entry.fraction, fractionConvention)) }
        : {}),
    });
    componentLabels.push(label);
    if (role === 'cells') {
      // CELLRATE-1 (§5.2): route the DECLARED count shape — the compiler
      // performs NO arithmetic (THE WALL): a rate leg produces counter_density
      // and NO count; a declared-absolute leg passes count through unchanged.
      // Precedence (pinned in simpleVerbsCountRate.test.ts, bait 11): an entry
      // carrying BOTH counterDensity and a rate-arm count keeps the dedicated
      // counterDensity slot — the rate arm is never coerced into `count`.
      const density = entry.counterDensity;
      if (density && typeof density === 'object' && !Array.isArray(density)) {
        counterDensity = density as Record<string, unknown>;
      }
      if (typeof entry.count === 'number' && Number.isFinite(entry.count)) {
        count = entry.count;
      } else if (entry.count && typeof entry.count === 'object' && !Array.isArray(entry.count)) {
        const declared = entry.count as Record<string, unknown>;
        const declaredValue = typeof declared.value === 'number' && Number.isFinite(declared.value)
          ? declared.value
          : undefined;
        if (declared.basis === 'count_per_volume') {
          // The declared rate rides the event's EXISTING counter_density slot
          // (plate-event.add-material declares counter_density as the
          // concentration datatype). `count_per_volume` is the existing
          // concentration.schema.yaml enum term — registration, not policy;
          // the unit set is schema DATA, never a TS list.
          if (!counterDensity && declaredValue !== undefined) counterDensity = declared;
        } else if (declared.basis === 'count' && declaredValue !== undefined) {
          // Absolute arm: the value lands in the ledger's absolute slot; the
          // controlled unit term loses no information there.
          count = declaredValue;
        }
      }
    }
  }
  if (snapshot.length < 2) return null;
  const mixtureLabel =
    typeof declaredMixtureLabel === 'string' && declaredMixtureLabel.trim()
      ? declaredMixtureLabel.trim()
      : componentLabels.join(' + ');
  return {
    snapshot,
    materialRef: { kind: 'draft', id: `mint:${mixtureLabel}`, label: mixtureLabel },
    formulationKind: 'complex_composition',
    ...(count !== undefined ? { count } : {}),
    ...(counterDensity ? { counterDensity } : {}),
  };
}

/**
 * add_material: single add_material event.
 * Supports params: labware_id, well, material (object with kind/materialId/volumeUl),
 * or legacy params: labware, material (string), wells (array).
 * Also supports materialKind as a top-level param for role-based events.
 */
export const addMaterialExpander: BiologyVerbExpander = {
  verb: 'add_material',
  expand(input) {
    const { params } = input;
    const labwareId = (params.labware_id ?? params.labware) as string | undefined;
    const well = params.well as string | undefined;
    const material = params.material as Record<string, unknown> | string | undefined;
    // SHORTHAND-COMP-1 Task 15 (Part III D3): the lowered shorthand candidate
    // can carry `wells` as a compact ADDRESS RANGE string ("A1:H12" — the
    // scalar `targetWells` form; add_material declares no kind:wells arg, so
    // SPINE-7's symbolic-label branch never fires for it). Expand it through
    // the ONE range parser (server/src/ai/wellRange.ts expandWellTokens — the
    // same parser the raw path's expandEventWells uses) BEFORE the
    // Array.isArray branch, so the existing per-well loop fires. A scalar on a
    // DECLARED kind:wells arg is a symbolic label and routes to the spine
    // (normalizeScientistIntent); a range string on an undeclared key is a
    // literal address range and routes here. No second range parser.
    // L2-LABSTATE-CONTENTS-1 fix run 3 (ruling l2t1050 Q-A; Brad card (A)
    // 2026-11-02): the ARRAY form — the lowered `targetWells: [A1:H1]`
    // shorthand carrier — must pass the SAME one parser as the scalar form,
    // element by element. Left unexpanded, a range string inside the array
    // would ship as ONE non-address well key and key the lab_state contents
    // ledger by a RANGE string (wellCount wrong, column-aligned channel
    // shape dead). expandWellTokens is idempotent on concrete wells and
    // dedupes, so a purely concrete array is byte-unchanged. Non-string
    // elements (outside the declared string[] contract) ride through
    // unexpanded, as before — mirroring expandArrayField's own string[]
    // guard (wellRange.ts:74).
    const rawWells = params.wells as string[] | string | undefined;
    const wells = Array.isArray(rawWells)
      ? rawWells.every((w) => typeof w === 'string')
        ? expandWellTokens(rawWells)
        : rawWells
      : typeof rawWells === 'string' && rawWells.trim()
        ? expandWellTokens([rawWells])
        : rawWells;
    const materialKind = params.materialKind as string | undefined;
    const volumeUl =
      typeof params.volume_uL === 'number'
        ? params.volume_uL
        : typeof params.volume_ul === 'number'
          ? params.volume_ul
          : typeof params.volume === 'number'
            // The wire contract declares `volume` a quantity (schema
            // scientist-intent.schema.yaml `volume: {}`); a bare NUMBER
            // reaches here unexpanded. The serial-dilution lowering already
            // normalizes a numeric wire `volume` as uL (normalizeScientist-
            // Intent serialDilutionPattern) — same rule here, so "add 100ul
            // DMEM" never compiles an amount-less add_material.
            ? params.volume
            : typeof material === 'object' && material !== null && typeof material.volume_uL === 'number'
              ? material.volume_uL
              : undefined;
    // SHORTHAND-COMP-1 Task 14 (Part III D2): the DECLARED quantity object
    // `{value, unit}` rides the candidate as `volume` (normalizeScientistIntent
    // maps ['volume', ['volume']]). It was silently dropped here while
    // transferExpander (below) already reads the exact same shape. Honor it in
    // BOTH emit branches; an explicit object overrides the scalar forms.
    // Unit honesty: NO conversion — `volumeUl` is derived only when the
    // declared unit is literally 'uL'; {value:0.05, unit:'mL'} carries
    // `volume` with no `volumeUl` (the Quantity datatype has no arithmetic).
    const declaredVolume =
      params.volume && typeof params.volume === 'object'
        ? (params.volume as { value: number; unit: string })
        : undefined;
    const resolvedVolumeUl =
      declaredVolume && typeof declaredVolume.value === 'number' && declaredVolume.unit === 'uL'
        ? declaredVolume.value
        : typeof volumeUl === 'number'
          ? volumeUl
          : undefined;
    const volumeDetails: Record<string, unknown> =
      typeof resolvedVolumeUl === 'number'
        ? { volumeUl: resolvedVolumeUl, volume: declaredVolume ?? { value: resolvedVolumeUl, unit: 'uL' } }
        : declaredVolume
          ? { volume: declaredVolume }
          : {};
    // SHORTHAND-COMP-3 (Part I task 3): the declared components ride the open
    // params slot (normalizeScientistIntent carries them; ChatbotCompilePasses
    // hands the whole candidate as `params`). Compute the snapshot ONCE, add it
    // to BOTH emit branches below. A document without params.composition gets
    // `undefined` here and emits byte-identically to before (the spreads are
    // gated on the value).
    const composition = compositionSnapshotFromParams(params.composition, params.material);

    const events: PlateEventPrimitive[] = [];

    if (wells && Array.isArray(wells)) {
      // Legacy shape: material is a string, wells is an array
      for (const w of wells) {
        events.push({
          eventId: makeEventId('add_material'),
          event_type: 'add_material',
          details: {
            well: w,
            material: typeof material === 'string' ? material : undefined,
            ...(typeof material === 'object' && material !== null ? material : {}),
            ...(materialKind ? { materialKind } : {}),
            ...volumeDetails,
            ...plannedCountDetails(params),
            ...(composition
              ? {
                  composition_snapshot: composition.snapshot,
                  formulation_kind: composition.formulationKind,
                  material_ref: composition.materialRef,
                  ...(composition.count !== undefined ? { count: composition.count } : {}),
                  ...(composition.counterDensity ? { counter_density: composition.counterDensity } : {}),
                }
              : {}),
          },
          ...(labwareId ? { labwareId } : {}),
        });
      }
    } else {
      // Modern shape: single event with well and material object
      events.push({
        eventId: makeEventId('add_material'),
        event_type: 'add_material',
        details: {
          ...(well ? { well } : {}),
          ...(typeof material === 'object' && material !== null ? material : {}),
          ...(typeof material === 'string' ? { material } : {}),
          ...(materialKind ? { materialKind } : {}),
          ...volumeDetails,
          ...plannedCountDetails(params),
          ...(composition
            ? {
                composition_snapshot: composition.snapshot,
                formulation_kind: composition.formulationKind,
                material_ref: composition.materialRef,
                ...(composition.count !== undefined ? { count: composition.count } : {}),
                ...(composition.counterDensity ? { counter_density: composition.counterDensity } : {}),
              }
            : {}),
        },
        ...(labwareId ? { labwareId } : {}),
      });
    }

    return events;
  },
};

/**
 * create_container: single create_container event.
 */
export const createContainerExpander: BiologyVerbExpander = {
  verb: 'create_container',
  expand(input) {
    const { params } = input;
    return [{
      eventId: makeEventId('create_container'),
      event_type: 'create_container',
      details: {
        slot: params.slot as string | undefined ?? 'target',
        labwareType: params.labwareType as string | undefined ?? params.labware_type as string | undefined ?? '96-well-plate',
      },
    }];
  },
};

/**
 * transfer: single transfer event.
 *
 * Lowers a high-level "transfer N uL of {source} to {wells} in {labware}" verb
 * into a primitive `transfer` event. Source can be a labware (when the user
 * specifies a source plate) or a material reference (when the user pulls from
 * an aliquot/tube/material mention) — the event details capture whichever was
 * supplied.
 */
export const transferExpander: BiologyVerbExpander = {
  verb: 'transfer',
  expand(input) {
    const { params } = input;

    const targetLabware =
      (params.labware_id ?? params.target_labware_id ?? params.destination_labware ?? params.labware) as string | undefined;
    const sourceLabware =
      (params.source_labware_id ?? params.source_labware) as string | undefined;
    const targetWell = params.well as string | undefined;
    const targetWells = (params.wells ?? params.target_wells) as string[] | undefined;
    const sourceWell = params.source_well as string | undefined;
    const sourceWells = params.source_wells as string[] | undefined;
    // SPINE-7: a scalar well-LABEL lowered by normalizeScientistIntent rides
    // the candidate as `wellRole` (a scientist-intent producer key); the
    // resolve_roles seam (ChatbotCompilePasses :2390/:2410) consumes
    // details.role against the resolve_nouns slot. Passive carrier only: the
    // chatbot chain has no wellRole producer => chatbot lowering byte-identical
    // (a chatbot candidate's own `role` param is NOT lowered into details).
    const wellRole = typeof params.wellRole === 'string' && params.wellRole.trim() ? params.wellRole : undefined;
    const volume_uL = (params.volume_uL ?? params.volume_ul) as number | undefined;
    const volume = params.volume as { value: number; unit: string } | undefined;
    const materialRef = (params.material_ref ?? params.source_material_ref) as
      | { kind?: string; id?: string } | string | undefined;

    return [{
      eventId: makeEventId('transfer'),
      event_type: 'transfer',
      details: {
        ...(sourceLabware ? { source_labware: sourceLabware } : {}),
        ...(targetLabware ? { destination_labware: targetLabware } : {}),
        ...(sourceWell ? { source_well: sourceWell } : {}),
        ...(sourceWells ? { source_wells: sourceWells } : {}),
        ...(params.channels !== undefined ? {channels:params.channels} : {}),
        ...(targetWell ? { well: targetWell } : {}),
        ...(targetWells ? { wells: targetWells } : {}),
        ...(wellRole ? { role: wellRole } : {}),
        ...(typeof volume_uL === 'number' ? { volumeUl: volume_uL, volume: { value: volume_uL, unit: 'uL' } } : {}),
        ...(volume && typeof volume === 'object' ? { volume } : {}),
        ...(materialRef ? { source_material_ref: materialRef } : {}),
      },
      ...(targetLabware ? { labwareId: targetLabware } : {}),
    }];
  },
};

export const shakeExpander: BiologyVerbExpander = {
  verb: 'shake',
  expand(input) {
    const { params } = input;
    return [{
      eventId: makeEventId('shake'),
      event_type: 'mix',
      details: {
        mode: 'orbital_shaking',
        rpm: (params.rpm as number) ?? 600,
        duration: (params.duration as string) ?? 'PT5M',
        ...(params.temperature !== undefined
          ? { temperature: params.temperature as number }
          : {}),
      },
      ...(params.labware_id ? { labwareId: params.labware_id as string } : {}),
      t_offset: (params.duration as string) ?? 'PT5M',
    }];
  },
};

/**
 * bead_beat: single mix event (mechanical bead-beating disruption).
 */
export const beadBeatExpander: BiologyVerbExpander = {
  verb: 'bead_beat',
  expand(input) {
    const { params } = input;
    return [{
      eventId: makeEventId('bead_beat'),
      event_type: 'mix',
      details: {
        mode: 'bead_beating',
        ...(params.cycles !== undefined ? { cycles: params.cycles as number } : {}),
        ...(params.temperature !== undefined
          ? { temperature: params.temperature as number }
          : {}),
      },
      ...(params.labware_id ? { labwareId: params.labware_id as string } : {}),
    }];
  },
};

// Register all expanders at module import time
registerVerbExpander(seedExpander);
registerVerbExpander(incubateExpander);
registerVerbExpander({
  verb: 'move_labware',
  expand({params}) {
    const labwareId = params.labware_id ?? params.labware;
    return [{eventId: makeEventId('move_labware'), event_type: 'move_labware',
      details: {labwareId, from: params.from, to: params.to,
        ...((params.from==='equipment'||params.to==='equipment') && typeof params.instrument==='string'
          ? {instrument:params.instrument} : {})}}];
  },
});
registerVerbExpander(mixExpander);
registerVerbExpander(resuspendExpander);
registerVerbExpander(diluteExpander);
registerVerbExpander(countExpander);
registerVerbExpander(stainExpander);
registerVerbExpander(fixExpander);
registerVerbExpander(permeabilizeExpander);
registerVerbExpander(blockExpander);
registerVerbExpander(quenchExpander);
registerVerbExpander(labelExpander);
registerVerbExpander(transfectExpander);
registerVerbExpander(addMaterialExpander);
registerVerbExpander(createContainerExpander);
registerVerbExpander(readExpander);
registerVerbExpander(transferExpander);
registerVerbExpander(shakeExpander);
registerVerbExpander(beadBeatExpander);

function plannedCountDetails(params:Record<string,unknown>):Record<string,unknown>{
 return {...(typeof params.count==='number'?{count:params.count}:{}),
  ...(params.counter_density && typeof params.counter_density==='object'?{counter_density:params.counter_density}:{}),
  ...(typeof params.counter_density_origin==='string'?{counter_density_origin:params.counter_density_origin}:{}),
  ...(typeof params.cell_growth_mode==='string'?{cell_growth_mode:params.cell_growth_mode}:{})};
}
