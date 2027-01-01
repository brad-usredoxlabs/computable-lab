import { describe, it, expect } from 'vitest';
import { getCompoundClassRegistry } from './CompoundClassRegistry.js';

describe('CompoundClassRegistry', () => {
  it('loads all seed entries and list() returns them sorted by id', () => {
    const registry = getCompoundClassRegistry();
    const entries = registry.list();

    const ids = entries.map((e) => e.id);
    expect(ids).toEqual([
      'AhR-activator',
      'AhR-antagonist',
      'fame-medium-chain',
      'PPARa-activator',
      'PPARa-antagonist',
      'restek-35077',
    ]);
  });

  it('exposes the Restek 35077 GC-FID standard library as declared data', () => {
    const library = getCompoundClassRegistry().get('restek-35077');
    expect(library).toBeDefined();
    // gcLibrary marks it as an offerable GC standard.
    expect(library!.gcLibrary).toBe(true);
    expect(library!.candidates).toHaveLength(37);
    expect(library!.standard?.fractionBasis).toBe('percent-by-weight');
    // C4:0 is DECLARED unavailable (solvent interference) — never a zero.
    expect(library!.unavailable).toEqual(
      expect.arrayContaining([expect.objectContaining({ chain: 'C4:0', reason: 'solvent-interference' })]),
    );
    // The elution order is an explicit ASSUMPTION, not inferred from line order.
    expect(library!.elutionOrderAssumption).toBe('certificate-line-order');
    expect(library!.suggestedElutionOrder).toHaveLength(37);
    // Composition carries the certificate fractions as data.
    const butyrate = library!.candidates.find((c) => c.compoundId === 'FAME-LOCAL:methyl-butyrate-n4');
    expect(butyrate).toMatchObject({ chain: 'C4:0', cas: '623-42-7', fractionPercent: 4 });
  });

  it('each entry has all required fields', () => {
    const registry = getCompoundClassRegistry();
    const entries = registry.list();

    for (const entry of entries) {
      expect(entry.id).toBeDefined();
      expect(entry.id.length).toBeGreaterThan(0);
      expect(entry.name).toBeDefined();
      expect(entry.name.length).toBeGreaterThan(0);
      expect(entry.candidates).toBeDefined();
      expect(Array.isArray(entry.candidates)).toBe(true);
      expect(entry.candidates.length).toBeGreaterThan(0);
      for (const candidate of entry.candidates) {
        expect(candidate.compoundId).toBeDefined();
        expect(candidate.name).toBeDefined();
      }
    }
  });

  it('IDs match filenames (without .yaml)', () => {
    const registry = getCompoundClassRegistry();
    const entries = registry.list();

    const expectedIds = [
      'AhR-activator',
      'AhR-antagonist',
      'PPARa-activator',
      'PPARa-antagonist',
      'fame-medium-chain',
    ];

    for (const id of expectedIds) {
      const entry = registry.get(id);
      expect(entry).toBeDefined();
      expect(entry!.id).toBe(id);
    }
  });

  it('get("AhR-activator") returns correct candidates', () => {
    const registry = getCompoundClassRegistry();
    const entry = registry.get('AhR-activator');

    expect(entry).toBeDefined();
    expect(entry!.id).toBe('AhR-activator');
    expect(entry!.name).toBe('AhR activator');
    expect(entry!.candidates.length).toBeGreaterThanOrEqual(3);
    expect(entry!.candidates.map((c) => c.compoundId)).toContain('TCDD');
    expect(entry!.candidates.map((c) => c.compoundId)).toContain('FICZ');
  });

  it('get("PPARa-activator") returns correct candidates', () => {
    const registry = getCompoundClassRegistry();
    const entry = registry.get('PPARa-activator');

    expect(entry).toBeDefined();
    expect(entry!.id).toBe('PPARa-activator');
    expect(entry!.name).toBe('PPARa activator');
    expect(entry!.candidates.length).toBe(3);
  });

  it('get("AhR-antagonist") returns correct candidates', () => {
    const registry = getCompoundClassRegistry();
    const entry = registry.get('AhR-antagonist');

    expect(entry).toBeDefined();
    expect(entry!.id).toBe('AhR-antagonist');
    expect(entry!.name).toBe('AhR antagonist');
    expect(entry!.candidates.length).toBe(2);
  });

  it('get("PPARa-antagonist") returns correct candidates', () => {
    const registry = getCompoundClassRegistry();
    const entry = registry.get('PPARa-antagonist');

    expect(entry).toBeDefined();
    expect(entry!.id).toBe('PPARa-antagonist');
    expect(entry!.name).toBe('PPARa antagonist');
    expect(entry!.candidates.length).toBe(1);
  });

  it('get("fame-medium-chain") returns the eight methyl-ester standards (GC-2 F)', () => {
    const registry = getCompoundClassRegistry();
    const entry = registry.get('fame-medium-chain');

    expect(entry).toBeDefined();
    expect(entry!.id).toBe('fame-medium-chain');
    expect(entry!.name).toBe('FAME medium chain (6:0-10:0 methyl esters)');
    expect(entry!.candidates.map((c) => c.compoundId)).toEqual([
      'FAME-LOCAL:methyl-hexanoate-n6',
      'FAME-LOCAL:methyl-octanoate-n8',
      'FAME-LOCAL:methyl-decanoate-n10',
      'FAME-LOCAL:methyl-myristate-n14',
      'FAME-LOCAL:methyl-pentadecanoate-n15',
      'FAME-LOCAL:methyl-palmitate-n16',
      'FAME-LOCAL:methyl-heptadecanoate-n17',
      'FAME-LOCAL:methyl-arachidate-n20',
    ]);
    expect(entry!.chebi_ids).toEqual(['CHEBI:77322', 'CHEBI:87432', 'CHEBI:143577']);
  });
});
