import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import {
  loadDefaultMaterialProfileRegistry,
  loadMaterialProfileRegistry,
  type ClarificationLayerId,
} from './MaterialProfileRegistry.js';
import { MATERIAL_LAYER_FIELD } from '../ai/materialRefFields.js';

/** The repo's schema dir, so the test reads the REAL registry. */
const SCHEMA_DIR = resolve(__dirname, '../../..', 'schema');

describe('the clarification policy is declared as data', () => {
  const registry = loadDefaultMaterialProfileRegistry(SCHEMA_DIR);

  it('declares a policy for every layer the gate can ask about', () => {
    const policy = registry.clarificationPolicy();
    const ids: ClarificationLayerId[] = ['material', 'material-spec', 'material-instance', 'aliquot', 'vendor-product'];
    for (const id of ids) {
      const entry = registry.clarificationForLayer(id);
      expect(entry, `layer ${id}`).not.toBeNull();
      expect(entry!.label.length).toBeGreaterThan(0);
      expect(entry!.question).toContain('{label}');
    }
  });

  it('names the SAME canonical field as the reference table (no second vocabulary)', () => {
    // The E1 disease was two places disagreeing about which field carries a
    // material. The registry and the code table must not drift apart.
    for (const [layer, field] of Object.entries(MATERIAL_LAYER_FIELD)) {
      const entry = registry.clarificationForLayer(layer as ClarificationLayerId);
      expect(entry, `layer ${layer}`).not.toBeNull();
      expect(entry!.field).toBe(field);
    }
  });

  it('says what each layer still owes — a formulation owes a volume, an aliquot nothing', () => {
    expect(registry.requirementsForLayer('material-spec')).toEqual(['volume']);
    expect(registry.requirementsForLayer('aliquot')).toEqual([]);
    expect(registry.requirementsForLayer('material-instance')).toEqual([]);
    expect(registry.requirementsForLayer('material')).toEqual(['concentration', 'volume']);
  });

  it('returns null (never a guess) for a layer the registry does not declare', () => {
    expect(registry.requirementsForLayer('nonsense' as ClarificationLayerId)).toBeNull();
    expect(registry.clarificationForLayer('nonsense' as ClarificationLayerId)).toBeNull();
  });

  it('refuses a malformed policy rather than loading it silently', () => {
    const path = resolve(__dirname, 'tmpClarification.registry.yaml');
    const broken = [
      'version: 1',
      'clarification:',
      '  layers:',
      '    material:',
      '      label: "the compound"',
      '      question: "Which material?"',   // no `field`
      'profiles:',
      '  chemical: { applies_when: { domain: [chemical] }, layers: [concept], fields: [], quick_add: [] }',
    ].join('\n');
    const { writeFileSync, unlinkSync } = require('node:fs') as typeof import('node:fs');
    writeFileSync(path, broken);
    try {
      expect(() => loadMaterialProfileRegistry(path)).toThrow(/field/);
    } finally {
      unlinkSync(path);
    }
  });
});

describe('per-TYPE rules: the same layer owes different things by domain', () => {
  const registry = loadDefaultMaterialProfileRegistry(SCHEMA_DIR);
  it('a CELL LINE concept owes a count, not a concentration', () => {
    // Brad's case: cells seeded 4–24 h earlier, adhered, medium aspirated —
    // "a plate with zero volume that has 10,000 HepG2 cells per well" is complete.
    expect(registry.requirementsForLayer('material', 'cell_line')).toEqual(['count']);
    const entry = registry.clarificationForLayer('material', 'cell_line');
    expect(entry!.question).toContain('{label}');
    expect(entry!.question.toLowerCase()).toContain('how many');
  });

  it('a CHEMICAL concept still owes a concentration and a volume (the default)', () => {
    expect(registry.requirementsForLayer('material', 'chemical')).toEqual(['concentration', 'volume']);
    // and with no profile named, the default table applies
    expect(registry.requirementsForLayer('material')).toEqual(['concentration', 'volume']);
  });

  it('an override touches only the layer it names', () => {
    // cell_line overrides `material`; its formulation layer keeps the default.
    expect(registry.requirementsForLayer('material-spec', 'cell_line')).toEqual(['volume']);
  });

  it('resolves the governing profile from a domain', () => {
    expect(registry.profileForDomain('cell_line')?.id).toBe('cell_line');
    expect(registry.profileForDomain('chemical')?.id).toBe('chemical');
    expect(registry.profileForDomain('nonsense')).toBeNull();
    expect(registry.profileForDomain(undefined)).toBeNull();
  });
});
