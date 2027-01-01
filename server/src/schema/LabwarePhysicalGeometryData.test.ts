import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load as yamlLoad } from 'js-yaml';
import { loadSchemasFromContent } from './SchemaLoader.js';
import { createValidator } from '../validation/AjvValidator.js';

// Cross-package test-only import (same pattern as seeds/labwareDefinition.parity.test.ts).
// @ts-expect-error cross-package import is test-only and outside rootDir
import { LABWARE_DEFINITIONS } from '../../../app/src/types/labwareDefinition';

const here = fileURLToPath(import.meta.url);
// server/src/schema/ -> server/src -> server -> repoRoot
const repoRoot = resolve(here, '..', '..', '..', '..');
const registryDir = resolve(repoRoot, 'schema', 'registry', 'labware-definitions');
const seedDir = resolve(repoRoot, 'records', 'seed', 'labware-definition');

const SCHEMA_ID = 'https://computable-lab.com/schema/computable-lab/labware-definition.schema.yaml';

const SBS_DIMS = { length: 127, width: 85 } as const;

type YDoc = Record<string, unknown>;

function yamlFiles(dir: string): Array<{ file: string; path: string }> {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.yaml'))
    .sort()
    .map((f) => ({ file: f, path: resolve(dir, f) }));
}

function loadDoc(path: string): YDoc {
  return yamlLoad(readFileSync(path, 'utf8')) as YDoc;
}

/**
 * SBS-family rule (mechanical, read from topology — never from filenames):
 *   grid  8×12  @ pitch 9            (96-well SBS plates / tipracks)
 *   grid  16×24 @ pitch 4.5          (384-well SBS plates / tipracks)
 *   grid  1×12  or 1×8 @ pitch 9     (single-row SBS reservoirs)
 *   linear count 12 or 8 + reservoir profile (12-/8-channel SBS reservoirs)
 * Exclusions declared by the rule: tubeset/rack profiles and any
 * `tubeset_*` legacy type (covers the 96×0.2 mL PCR rack, corning 24-well
 * @13.5, 5×10/5×16/4×50/6×15/mixed racks) even when their grid matches.
 */
export function isSbsFamily(doc: YDoc): boolean {
  const t = (doc.topology ?? {}) as Record<string, number | string | undefined>;
  const hints = (doc.render_hints ?? {}) as Record<string, string | undefined>;
  const legacy = (doc.legacy_labware_types as string[] | undefined) ?? [];
  const profile = hints.profile;
  if (profile === 'tubeset' || legacy.some((l) => l.startsWith('tubeset'))) return false;

  if (t.addressing === 'grid') {
    const pitch =
      t.well_pitch_mm ??
      (t.row_pitch_mm !== undefined && t.row_pitch_mm === t.col_pitch_mm ? t.row_pitch_mm : undefined);
    const rows = t.rows;
    const cols = t.columns;
    if (rows === 8 && cols === 12 && pitch === 9) return true;
    if (rows === 16 && cols === 24 && pitch === 4.5) return true;
    if (rows === 1 && (cols === 12 || cols === 8) && pitch === 9) return true;
    return false;
  }
  if (t.addressing === 'linear') {
    return (t.linear_count === 12 || t.linear_count === 8) && profile === 'reservoir';
  }
  return false;
}

async function labwareDefinitionValidator() {
  const schemaRoot = resolve(repoRoot, 'schema');
  const contents = new Map<string, string>();
  contents.set(
    'workflow/labware-definition.schema.yaml',
    readFileSync(resolve(schemaRoot, 'workflow', 'labware-definition.schema.yaml'), 'utf8'),
  );
  const result = await loadSchemasFromContent(contents);
  expect(result.errors).toEqual([]);
  const validator = createValidator({ strict: false });
  for (const entry of result.entries) {
    validator.addSchema(entry.schema, entry.id);
  }
  return validator;
}

/**
 * Pre-existing data/schema drift on these files, outside this task's
 * ownership (schema/workflow/labware-definition.schema.yaml declares neither
 * `$schema` nor `specificity`, models `source` as an object while the
 * seed/registry YAML carry `source: generic` as a string, omits
 * `topology.linear_axis` and `aspiration_hints.multichannel_source_mode`
 * despite carrying them in TS/records, and one file carries a `tags` list).
 * Stripped ONLY for the structural-validation pass so this test can guard
 * the physical_geometry additions without editing the schema. Listed in the
 * task's open_issues.
 */
function stripKnownDrift(doc: YDoc): YDoc {
  const copy: YDoc = { ...doc };
  delete copy['$schema'];
  delete copy['specificity'];
  delete copy['tags'];
  if (typeof copy['source'] === 'string') delete copy['source'];
  if (copy['topology'] && typeof copy['topology'] === 'object') {
    const t: YDoc = { ...(copy['topology'] as YDoc) };
    delete t['linear_axis'];
    copy['topology'] = t;
  }
  if (copy['aspiration_hints'] && typeof copy['aspiration_hints'] === 'object') {
    const a: YDoc = { ...(copy['aspiration_hints'] as YDoc) };
    delete a['multichannel_source_mode'];
    copy['aspiration_hints'] = a;
  }
  return copy;
}

describe('labware-definition physical geometry data', () => {
  it('every registry and seed labware-definition YAML validates against the labware-definition schema', async () => {
    const validator = await labwareDefinitionValidator();
    const dirs = [registryDir, seedDir];
    for (const dir of dirs) {
      for (const { file, path } of yamlFiles(dir)) {
        const doc = stripKnownDrift(loadDoc(path));
        const result = validator.validate(doc, SCHEMA_ID);
        expect(result.valid, `${dir}/${file} invalid: ${JSON.stringify(result.errors)}`).toBe(true);
      }
    }
  });

  it('Ajv rejects a typo\'d key inside physical_geometry (in-memory canary)', async () => {
    const validator = await labwareDefinitionValidator();
    const base = stripKnownDrift(
      loadDoc(resolve(seedDir, 'lbw-def-generic-96-well-plate.yaml')),
    ) as YDoc & { physical_geometry?: Record<string, unknown> };
    base.physical_geometry = {
      overall_dimensions_mm: { ...SBS_DIMS },
      // The typo: a key that is NOT in the schema's physical_geometry block.
      overall_dimensions_length: 127,
    };
    const result = validator.validate(base, SCHEMA_ID);
    expect(result.valid).toBe(false);

    // And the well-formed block is accepted (positive control for the canary).
    base.physical_geometry = { overall_dimensions_mm: { ...SBS_DIMS } };
    expect(validator.validate(base, SCHEMA_ID).valid).toBe(true);
  });

  const allDocs = [
    ...yamlFiles(registryDir).map(({ file, path }) => ({ dir: 'registry', file, doc: loadDoc(path) })),
    ...yamlFiles(seedDir).map(({ file, path }) => ({ dir: 'seed', file, doc: loadDoc(path) })),
  ];
  const sbsDocs = allDocs.filter((d) => isSbsFamily(d.doc));

  it('SBS-family set is non-empty and spans both directories', () => {
    expect(sbsDocs.length).toBeGreaterThan(0);
    expect(sbsDocs.some((d) => d.dir === 'registry')).toBe(true);
    expect(sbsDocs.some((d) => d.dir === 'seed')).toBe(true);
  });

  it('every SBS-family definition stamps physical_geometry.overall_dimensions_mm = 127×85 (no height)', () => {
    const offenders: string[] = [];
    for (const { dir, file, doc } of sbsDocs) {
      const geom = doc.physical_geometry as
        | { overall_dimensions_mm?: { length?: number; width?: number; height?: number } }
        | undefined;
      const dims = geom?.overall_dimensions_mm;
      if (!dims || dims.length !== SBS_DIMS.length || dims.width !== SBS_DIMS.width || 'height' in dims) {
        offenders.push(`${dir}/${file}: ${JSON.stringify(geom ?? null)}`);
      }
    }
    expect(offenders, `unstamped/incorrect SBS files:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('non-SBS files carry no blanket 127×85 stamp unless their own data already declared it', () => {
    // Guards the rule from being applied by filename: any file NOT matching
    // the SBS topology must not have gained the stamp from this change.
    const offenders: string[] = [];
    for (const { dir, file, doc } of allDocs) {
      if (isSbsFamily(doc)) continue;
      const dims = (doc.physical_geometry as Record<string, unknown> | undefined)?.[
        'overall_dimensions_mm'
      ] as Record<string, unknown> | undefined;
      if (dims && dims.length === 127 && dims.width === 85) {
        offenders.push(`${dir}/${file}`);
      }
    }
    expect(offenders, `non-SBS files carrying 127×85:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('app TS mirror carries the same physical_geometry as the stamped seed records', () => {
    const mirrorById = new Map<string, { physical_geometry?: Record<string, unknown> }>(
      LABWARE_DEFINITIONS.map((d: { id: string; physical_geometry?: Record<string, unknown> }) => [d.id, d]),
    );

    const checked: string[] = [];
    for (const { file, doc } of yamlFiles(seedDir).map(({ file, path }) => ({ file, doc: loadDoc(path) }))) {
      if (!isSbsFamily(doc)) continue;
      const id = String(doc.id);
      const mirror = mirrorById.get(id);
      if (!mirror) continue; // seed-only definition with no app mirror entry
      expect(
        mirror.physical_geometry,
        `TS mirror entry ${id} missing physical_geometry stamped in ${file}`,
      ).toEqual(doc.physical_geometry);
      checked.push(id);
    }
    expect(checked.length).toBeGreaterThan(0);

    // No mirror entry may invent geometry its seed record does not carry.
    for (const def of LABWARE_DEFINITIONS as Array<{ id: string; physical_geometry?: Record<string, unknown> }>) {
      if (!def.physical_geometry) continue;
      const recordId = `lbw-def-${def.id.replace(/[\/_@]/g, '-').toLowerCase()}`;
      const seedPath = resolve(seedDir, `${recordId}.yaml`);
      const seedDoc = loadDoc(seedPath);
      expect(
        seedDoc.physical_geometry,
        `TS mirror ${def.id} stamps physical_geometry absent from ${recordId}.yaml`,
      ).toEqual(def.physical_geometry);
    }
  });
});
