import { expect, it } from 'vitest';
import type { AppContext } from '../server.js';
import { modelProposal } from '../cll/chat.js';
import { inventoryOffer, selectedPlate } from './DesignInventory.js';

it('filters stock and rechecks access, availability and both revisions when linking', async () => {
  const { cllDesign: design } = await modelProposal({
    cll: 'DESIGN sample USING serial_dilution ON ?dest WITH factor=10, points=8, finalWellVolumeUl=100[uL], targetFormat="96-well";',
  });
  if (!design) throw new Error('Expected a draft');
  const spec = {
    recordId: 'spec',
    meta: { contentSha: 's1' },
    payload: { kind: 'labware', labwareType: 'plate', format: { rows: 8, cols: 12 } },
  };
  const stock = (recordId: string, state = 'available', studyId = 'study') => ({
    recordId,
    meta: { contentSha: 'p1' },
    payload: { kind: 'labware-instance', recordId, labwareId: 'spec', state, links: { studyId } },
  });
  const plate = stock('ok');
  const denied = new Set(['hidden']);
  const ctx = {
    store: {
      list: async () => [
        plate,
        stock('hidden'),
        stock('busy', 'in-use'),
        stock('foreign', 'available', 'other'),
      ],
      get: async (id: string) => (id === 'spec' ? spec : plate),
    },
    authorizationService: {
      canAccess: async (_actor: string, _action: string, r: { recordId: string }) => !denied.has(r.recordId),
    },
  } as unknown as AppContext;
  const offer = () => inventoryOffer(ctx, 'actor', 'study', design, 'turn');
  const inventory = await offer();
  expect(inventory?.plates.map((p) => p.recordId)).toEqual(['ok']);
  if (!inventory) throw new Error('Expected an offer');
  const select = () => selectedPlate(ctx, 'actor', 'study', { ...design, inventory }, 'ok');
  expect(await select()).toEqual(inventory.plates[0]);
  plate.meta.contentSha = 'p2';
  expect(await select()).toBeUndefined();
  plate.meta.contentSha = 'p1';
  spec.meta.contentSha = 's2';
  expect(await select()).toBeUndefined();
  spec.meta.contentSha = 's1';
  denied.add('spec');
  expect(await select()).toBeUndefined();
  denied.clear();
  spec.payload.format.cols = 8;
  expect((await offer())?.plates).toEqual([]);
  spec.payload.format.cols = 12;
  plate.payload.state = 'retired';
  expect(await select()).toBeUndefined();
});
