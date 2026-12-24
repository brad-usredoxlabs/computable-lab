import { expect, it } from 'vitest';
import { installedContext } from './author.js';
import { parameterSemantics, sourceTools } from './source.js';
import * as parser from './index.js';
import * as resolver from './resolve.js';

it('separates design inputs from verified preview inputs', () => {
  const context = installedContext(false);
  const operation = context.operations.get('serial_dilution')!;
  expect(Object.fromEntries(operation.parameters!)).toEqual({
    factor: { responsibility: 'scientist-decision' },
    points: { responsibility: 'scientist-decision' },
    finalWellVolumeUl: { responsibility: 'scientist-decision', unit: 'uL' },
    volumeUl: {
      responsibility: 'derived',
      calculation: 'retained-volume-transfer',
      unit: 'uL',
      dependsOn: ['finalWellVolumeUl', 'factor'],
    },
    targetFormat: { responsibility: 'resource-requirement', suggestions: ['96-well', '384-well'] },
    target: { responsibility: 'provision-or-select', dependsOn: ['targetFormat'] },
    replicates: { responsibility: 'deferred-decision' },
  });
  const doc = sourceTools(parser, resolver).resolveSource(
    'DESIGN draft USING serial_dilution WITH finalWellVolumeUl = ?final_volume, targetFormat = ?format;',
    context,
  );
  const objective = doc.objectives[0]!;
  expect(objective.slots.map((s) => s.name)).toEqual(expect.arrayContaining(['final_volume', 'format']));
  expect(operation.preview?.required).toEqual(expect.arrayContaining(['target', 'volumeUl', 'replicates']));
  expect(operation.preview?.fields).not.toHaveProperty('finalWellVolumeUl');
  expect(operation.preview?.fields).not.toHaveProperty('targetFormat');
});

it('rejects malformed responsibilities, units and dependency graphs', () => {
  const fields = new Map([
    ['a', 'quantity'],
    ['b', 'text'],
  ]);
  const derived = (key: string) => ({ responsibility: 'derived', dependsOn: [key] });
  for (const rules of [
    { typo: { responsibility: 'scientist-decision' } },
    { a: { responsibility: 'guess' } },
    { b: { responsibility: 'scientist-decision', unit: 'uL' } },
    { a: { responsibility: 'derived' } },
    { a: derived('missing') },
    { a: derived('b'), b: derived('a') },
    { a: { responsibility: 'deferred-decision', default: 1 } },
  ])
    expect(() => parameterSemantics(rules, fields)).toThrow(/CLL parameter/);
});

it('derives exact design volumes and rejects invalid or contradictory inputs', () => {
  const context = installedContext(false);
  const check = (inputs: string) => {
    const o = sourceTools(parser, resolver).resolveSource(
      'DESIGN d USING serial_dilution WITH points=8, ' + inputs + ';',
      context,
    ).objectives[0]!;
    return resolver.planObjective(o);
  };
  const plan = check('factor=2.5, finalWellVolumeUl=0.3[uL]');
  expect(plan.review.derivations[0]?.result).toEqual({ numerator: '1', denominator: '5', display: '0.2' });
  expect(plan.action).toBeNull();
  expect(plan.blockers.some((b) => b.field === 'volumeUl' && b.code === 'CLL_PRECONDITION')).toBe(false);
  for (const fields of [
    'factor=1, finalWellVolumeUl=100',
    'factor=10, finalWellVolumeUl=0',
    'factor=10, finalWellVolumeUl=1[mL]',
    'factor=10, finalWellVolumeUl=100, volumeUl=10[uL]',
  ]) {
    const invalid = check(fields);
    expect(invalid.review.readiness.planning).toBe(false);
    expect(invalid.review.derivations).toEqual([]);
  }
  expect(check('factor=3, finalWellVolumeUl=100, volumeUl=50[uL]').review.readiness.planning).toBe(true);
  expect(check('factor=?scale, finalWellVolumeUl=100').review.derivations).toEqual([]);
});
