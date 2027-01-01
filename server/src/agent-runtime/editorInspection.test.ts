import { expect, it } from 'vitest';
import { deckInspection, draftInspection } from './editorInspection.js';

const p = {
  id: 'a',
  name: 'Plate',
  rows: 8,
  columns: 12,
  wells: [{ well: 'C3', volume_uL: 80, materials: [{ name: 'X', concentration: null }] }],
};
const plates = [p, { ...p, id: 'b', wells: [] }];
const labwares = plates.map((item) => ({ ...item, labwareId: item.id, labwareType: 'plate' }));
it('uses the active deck IDs, disambiguates plates and rejects writes', () => {
  const deck = deckInspection({ plates }, labwares)!;
  expect(deck.read('list_plates', {})).toMatchObject({ kind: 'deck', total: 2 });
  expect(deck.read('inspect_well', { well: 'C3' })).toMatchObject({ status: 'choose_plate' });
  expect(deck.choice('choose_plate')).toMatchObject({
    inspectionChoice: 'plate',
    options: [{ id: 'a', label: 'Plate (a)' }, { id: 'b', label: 'Plate (b)' }],
  });
  expect(deck.choice('unknown_plate')).toBeUndefined();
  expect(deck.read('inspect_well', { well: 'c3', plateId: 'a' })).toMatchObject({
    status: 'calculated_deck',
    volume_uL: 80,
  });
  expect(deck.read('inspect_well', { well: 'C3', plateId: 'b' })).toMatchObject({ status: 'empty' });
  expect(deck.read('inspect_well', { well: 'Z2', plateId: 'a' })).toMatchObject({ status: 'outside_plate' });
  expect(deck.read('inspect_well', { well: 'C3', plateId: 'a', write: true })).toMatchObject({
    status: 'invalid_arguments',
  });
  expect(deckInspection({ plates }, [])).toBeUndefined();
  expect(deckInspection({ plates: [p, p] }, labwares)).toBeUndefined();
});
it('distinguishes missing composition from unassigned and keeps unselected maps separate', () => {
  const entries = Array.from({ length: 40 }, (_, i) => ({ well: 'A' + (i + 1), name: 'Sample ' + i }));
  const draft = draftInspection(
    {
      messageId: 'turn',
      inspection: {
        plates: [{ ...p, assignments: [{ well: 'B1', sourceWell: 'A1' }] }],
        library: {
          name: 'Collection',
          column: '1',
          selectedId: null,
          maps: [{ id: 'map', title: 'Map', entries }],
        },
      },
    },
    'turn',
  )!;
  expect(draft.read('inspect_well', { well: 'B1' })).toMatchObject({
    status: 'composition_pending',
    sourceWell: 'A1',
  });
  expect(draft.read('inspect_well', { well: 'B2' })).toMatchObject({ status: 'unassigned' });
  expect(draft.read('inspect_library', { column: 1 })).toMatchObject({ status: 'choose_source_map' });
  expect(draft.read('inspect_library', { mapId: 'map' })).toMatchObject({ selected: false, nextOffset: 32 });
  expect(draft.read('inspect_library', { mapId: 'map', offset: 32 })).toMatchObject({
    items: entries.slice(32),
    nextOffset: null,
  });
  expect(draft.read('inspect_library', { mapId: 'other' })).toMatchObject({ status: 'unknown_map' });
});
