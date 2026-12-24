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
    volumeUl: { responsibility: 'derived', unit: 'uL', dependsOn: ['finalWellVolumeUl', 'factor'] },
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
