import { expect, it } from 'vitest';
import { projectDraftLayout } from './draftLayout.js';
import { createEmptyScientistIntent } from './types.js';

it('keeps coordinates scoped to their role and never fills a rejected field or a symbolic selection', () => {
  const doc = createEmptyScientistIntent();
  doc.actions.push(
    {
      action: 'transfer',
      source: 'Rack',
      expectedSourceDomain: 'labware',
      target: 'Plate',
      sourceWells: ['A1'],
      targetWells: ['B2'],
    },
    { action: 'add_material', labware: 'Plate', material: 'Blue', targetWells: 'left side' },
  );
  const containers = projectDraftLayout(doc, [
    {
      label: 'A1',
      reason: 'unrealized-declared-argument',
      actionLocation: { actionIndex: 0, action: 'transfer', argument: 'sourceWells' },
    },
  ]);
  expect(containers).toMatchObject([
    { label: 'Rack', mentions: [{ role: 'source', positions: [], unresolved: ['A1'] }] },
    {
      label: 'Plate',
      mentions: [
        { role: 'target', positions: ['B2'] },
        { role: 'labware', positions: [], unresolved: ['left side'], contents: 'Blue' },
      ],
    },
  ]);
});

it('does not promote a material or an ambiguous source into a container', () => {
  const doc = createEmptyScientistIntent();
  doc.actions.push({ action: 'transfer', source: 'Collection', target: 'Destination' });
  expect(projectDraftLayout(doc, []).map((c) => c.label)).toEqual(['Destination']);
  doc.actions[0]!.expectedSourceDomain = 'material';
  expect(projectDraftLayout(doc, []).map((c) => c.label)).toEqual(['Destination']);
});
