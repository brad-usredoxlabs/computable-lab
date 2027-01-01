import { expect, it } from 'vitest';
import { bindMaterialAnswersToEvents } from './materialBinding.js';

it('keeps a same-identity single snapshot at the selected product layer while preserving its canonical label', () => {
  const events = [{ event_type: 'add_material', details: {
    material_ref: { kind: 'record', type: 'material', id: 'VPR-dmem', label: 'DMEM - high glucose' },
    composition_snapshot: [{ component_ref: { kind: 'record', type: 'material', id: 'VPR-dmem', label: 'DMEM - high glucose' }, role: 'other' }],
  } }];
  const result = bindMaterialAnswersToEvents(events, [{ requestId: 'material-1', ref: { kind: 'record', type: 'vendor-product', id: 'VPR-dmem' } }]);
  expect(result.events[0]!.details).toMatchObject({
    vendor_product_ref: { kind: 'record', type: 'vendor-product', id: 'VPR-dmem' },
    composition_snapshot: [{ component_ref: { kind: 'record', type: 'vendor-product', id: 'VPR-dmem', label: 'DMEM - high glucose' } }],
  });
  expect(result.events[0]!.details).not.toHaveProperty('material_ref');
  expect(events[0]!.details.composition_snapshot[0]!.component_ref.type).toBe('material');
});
it('preserves an independently declared component concept inside a selected product', () => {
  const snapshot = [{ component_ref: { kind: 'record', type: 'material', id: 'MAT-dmem', label: 'DMEM' }, role: 'other' }];
  const result = bindMaterialAnswersToEvents([{ event_type: 'add_material', details: { composition_snapshot: snapshot } }], [{ requestId: 'material-1', ref: { kind: 'record', type: 'vendor-product', id: 'VPR-dmem' } }]);
  expect(result.events[0]!.details.composition_snapshot).toEqual(snapshot);
});

it('binds the selected record across one plate even when its canonical product name differs from the scientist’s noun', () => {
  const events = ['A2', 'A3'].map(well => ({ event_type: 'add_material', details: {
    labwareId: 'plate1', wells: [well], material: 'DMEM',
    material_ref: { kind: 'record', type: 'material', id: 'VPR-dmem', label: 'DMEM - high glucose' },
  } }));
  const result = bindMaterialAnswersToEvents(events, [{ requestId: 'unresolved-material-fact', label: 'DMEM', ref: { kind: 'record', type: 'vendor-product', id: 'VPR-dmem' } }]);
  expect(result.unbound).toEqual([]);
  expect(result.bound[0]?.eventIndexes).toEqual([0, 1]);
  expect(result.events.every(event => 'vendor_product_ref' in event.details)).toBe(true);
});

it('keeps the same product on two plates ambiguous without a request-to-event join', () => {
  const events = ['plate1', 'plate2'].map(labwareId => ({ event_type: 'add_material', details: {
    labwareId, material_ref: { kind: 'record', type: 'material', id: 'VPR-dmem', label: 'DMEM - high glucose' },
  } }));
  const result = bindMaterialAnswersToEvents(events, [{ requestId: 'unresolved-material-fact', label: 'DMEM', ref: { kind: 'record', type: 'vendor-product', id: 'VPR-dmem' } }]);
  expect(result.bound).toEqual([]);
  expect(result.unbound).toHaveLength(1);
});
