import { expect, it } from 'vitest';
import { MemoryRecordStore } from '../test-support/MemoryRecordStore.js';
import { compileShorthandDeterministically, parseShorthandForChat } from './shorthandChat.js';
import { createLabwareLookup } from './compiler/labwareLookup.js';

const schema = (kind: string) => `https://computable-lab.com/schema/computable-lab/${kind}.schema.yaml`;
const material = { recordId: 'MAT-dmem', schemaId: schema('material'), payload: { kind: 'material', name: "Dulbecco's Modified Eagle Medium", synonyms: ['DMEM'] } };
const plate = { recordId: 'LAB-plate', schemaId: schema('labware'), payload: { kind: 'labware', name: 'Plate' } };

it('reuses the lab abbreviation for a new block of wells and a fresh session, without carrying previous answers or checkpoint state', async () => {
  for (const [intent, wells] of [['first-add', '[A1]'], ['second-add', '[B2, B3, C2, C3]']]) {
    // Fresh stores/compilers represent a reload or another session: only the
    // saved vocabulary survives, with no answer/reuseBindings input at all.
    const store = new MemoryRecordStore(structuredClone([material, plate]));
    const doc = parseShorthandForChat(`intentId: ${intent}\nactions:\n  - action: add_material\n    labware: Plate\n    material: DMEM\n    volumeUl: 100\n    targetWells: ${wells}\n`);
    const result = await compileShorthandDeterministically(doc, { store, searchLabwareByHint: createLabwareLookup(store) });
    expect(result?.outcome).toBe('complete');
    expect(result?.clarifications).toEqual([]);
    const events = result!.terminalArtifacts.events as Array<{ details: { material_ref: { id: string }; well: string } }>;
    expect(events.length).toBe(intent === 'first-add' ? 1 : 4);
    expect(events.every(event => event.details.material_ref.id === material.recordId)).toBe(true);
    expect(events.map(event => event.details.well)).toEqual(intent === 'first-add' ? ['A1'] : ['B2', 'B3', 'C2', 'C3']);
  }
});

it('keeps clarification when two saved materials carry the same lab abbreviation', async () => {
  const store = new MemoryRecordStore([material, plate, { ...material, recordId: 'MAT-other-medium', payload: { ...material.payload, name: 'Another medium' } }]);
  const doc = parseShorthandForChat('intentId: competing-lab-names\nactions:\n  - action: add_material\n    labware: Plate\n    material: DMEM\n    volumeUl: 100\n    targetWells: [A1]\n');
  const result = await compileShorthandDeterministically(doc, { store, searchLabwareByHint: createLabwareLookup(store) });
  expect(result?.outcome).toBe('needs-clarification');
  expect(result?.terminalArtifacts.events).toEqual([]);
  expect(result?.clarifications.some(fact => fact.label === 'DMEM' && fact.reason === 'ambiguous-noun')).toBe(true);
});
