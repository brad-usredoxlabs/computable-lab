import { expect, it } from 'vitest';
import { catalog, installedContext } from './author.js';
import { parameterSemantics, sourceTools } from './source.js';
import * as parser from './index.js';
import * as resolver from './resolve.js';

it('separates design inputs from verified preview inputs', () => {
  const context = installedContext(false);
  const operation = context.operations.get('serial_dilution')!;
  expect(Object.fromEntries(operation.parameters!)).toMatchObject({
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

it('projects a bounded layout independently of inventory, calculations and event limits', () => {
  const context = installedContext(false);
  const check = (options: string) => {
    const o = sourceTools(parser, resolver).resolveSource(
      'DESIGN d USING serial_dilution FROM column_of(library("L"),?column) ON ?plate WITH factor=?ratio, instrument=pipette(channels=8), ' +
        options +
        ';',
      context,
    ).objectives[0]!;
    return resolver.planObjective(o);
  };
  const reverse = check('targetFormat="384-well", direction=right_to_left, points=14, replicates=2');
  expect(reverse.review.layout).toMatchObject({
    rows: 16,
    columns: 24,
    lanes: 8,
    replicates: 2,
    sourceColumn: null,
    pointColumns: [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
  });
  expect(reverse.review.readiness).toMatchObject({ layout: true, simulation: false, execution: false });
  expect(reverse.action).toBeNull();
  for (const [options, reason] of [
    ['targetFormat="96-well", points=8', 'direction'],
    ['targetFormat="custom", direction=left_to_right, points=8', 'dimensions'],
    ['targetFormat="96-well", direction=left_to_right, points=?n', 'points'],
    ['targetFormat="96-well", direction=left_to_right, points=99999999', 'columns'],
    ['targetFormat="96-well", direction=left_to_right, points=8, replicates=2', 'rows'],
    ['targetFormat="96-well", direction=left_to_right, points=8, replicates=0', 'invalid'],
  ] as const) {
    const { review } = check(options);
    expect(review.layout).toBeNull();
    expect(review.readiness.layout).toBe(false);
    expect(review.stageBlockers.layout.join(' ')).toContain(reason);
  }
});

it('publishes checked roles for every installed operation field without expanding preview support', () => {
  const ctx = installedContext(false);
  const entries = catalog(ctx);
  expect(entries.map((e) => e.name)).toEqual([...ctx.operations.keys()]);
  for (const entry of entries) {
    expect(Object.keys(entry.parameters).sort()).toEqual(Object.keys(entry.fields).sort());
    expect(entry.parameters).toEqual(Object.fromEntries(ctx.operations.get(entry.name)!.parameters!));
  }
  expect(entries.find((e) => e.name === 'transfer')).toMatchObject({
    layoutProjection: 'plate',
    parameters: {
      source: { responsibility: 'resource-requirement' },
      target: { responsibility: 'provision-or-select', dependsOn: ['targetFormat'] },
      volumeUl: { responsibility: 'scientist-decision', unit: 'uL' },
    },
  });
  expect(entries.find((e) => e.name === 'read')).toMatchObject({
    layoutProjection: null,
    parameters: {
      mode: { responsibility: 'scientist-decision' },
      labware: { responsibility: 'resource-requirement' },
    },
  });
  expect(ctx.operations.get('transfer')?.preview).toBeNull();
});
