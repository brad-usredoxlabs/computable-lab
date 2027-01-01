import { it, expect, vi } from 'vitest';
import { chatRead, compactRead } from './chatRead.js';
import { formatCll } from './index.js';
import type { ReadView } from '../security/SourceReadService.js';

const ref = (id: string) => ({ kind: 'record', id });
const term = { kind: 'ontology', id: 'NCIT:C185409', label: "Dulbecco's Modified Eagle Medium" };
const ontology_links = [{ role: 'identity', ref: term }];
const material = (id: string, name: string) => ({ id, name, kind: 'material' });
function fixture(data: { kind: string; id: string; [field: string]: unknown }[]) {
  const map = new Map(data.map((p) => [p.id, p]));
  const records = vi.fn(async (ids: string[]) =>
    ids.map((recordId) => ({
      recordId,
      payload: map.get(recordId),
      meta: { contentSha: 'rev-' + recordId },
    })),
  );
  const view = {
    entries: map,
    ids: new Set([...map.keys()].filter((id) => !id.startsWith('hidden'))),
    records,
    commit: 'snapshot',
  } as unknown as ReadView;
  const pin = vi.fn(async () => {});
  const query = (s: string, limit = 100) => chatRead(s, limit, async () => view, pin);
  return { query, pin, records };
}
it('groups before LIMIT, follows direct and indirect references and keeps ingredients separate', async () => {
  const { query, pin, records } = fixture([
    { ...material('a', term.label + ' (DMEM)'), ontology_links },
    { ...material('b', 'Other label'), ontology_links, synonyms: ['alias'] },
    ...Array.from({ length: 15 }, (_, i) => ({
      id: 'p' + i,
      kind: 'vendor-product',
      name: 'Brand ' + i,
      vendor: 'Vendor',
      catalog_number: 'sku-' + i,
      material_ref: i === 0 ? term : ref(i % 2 ? 'a' : 'b'),
    })),
    { id: 's', kind: 'material-spec', material_ref: ref('b') },
    { id: 'i', kind: 'material-instance', vendor_product_ref: ref('p3') },
    { id: 'j', kind: 'material-instance', material_spec_ref: ref('s') },
    { id: 'k', kind: 'material-instance', material_ref: ref('a'), vendor_product_ref: ref('p1') },
    material('m', 'DMEM plus FBS'),
    {
      id: 'mix',
      name: 'Mixture',
      kind: 'material-spec',
      material_ref: ref('m'),
      formulation: { composition: [{ component_ref: ref('a') }, { component_ref: term }] },
    },
    { id: 'other-stock', kind: 'material-instance', material_spec_ref: ref('mix') },
    { id: 'hidden-1', kind: 'vendor-product', material_ref: ref('a') },
  ]);
  const result = await query(formatCll('SEARCH concepts FOR "dmem" LIMIT 1;'));
  expect(result).toMatchObject({
    snapshot: 'snapshot',
    partial: false,
    rows: [{ id: term.id, materials: 2, products: 15, formulations: 1, instances: 3, ingredientIn: 1 }],
  });
  expect(records.mock.calls[0]![0]).not.toContain('hidden-1');
  expect(pin).toHaveBeenCalledWith(expect.arrayContaining([{ recordId: 'p0', revision: 'rev-p0' }]));
  for (const q of ['DMEM', 'alias', 'sku-4', term.id])
    expect((await query('SEARCH concepts FOR "' + q + '"')).rows).toEqual(result.rows);
  const detail = await query('DESCRIBE CONCEPT @"NCIT:C185409";', 2);
  expect(detail.partial).toBe(true);
  expect(detail.hint).toBe('DESCRIBE CONCEPT @"NCIT:C185409" OFFSET 2;');
  const next = await query(String(detail.hint));
  expect(compactRead(next)).toMatchObject({
    partial: false,
    rows: [
      {
        records: expect.arrayContaining([
          {
            recordId: 'mix',
            revision: 'rev-mix',
            kind: 'material-spec',
            name: 'Mixture',
            relation: 'ingredient-in',
          },
        ]),
      },
    ],
  });
  expect(JSON.stringify(next)).not.toContain('other-stock');
  expect((await query('DESCRIBE CONCEPT @"b"')).rows).toMatchObject([{ id: term.id, products: 15 }]);
  expect((await query('SEARCH concepts FOR "DMEM plus FBS"')).rows).toMatchObject([
    { id: 'm', instances: 1, products: 0 },
  ]);
});
it('never groups by name or class, exposes no hidden concept and supports standalone ontology references', async () => {
  const { query } = fixture([
    { ...material('x', 'same'), class: [term] },
    { ...material('y', 'same'), class: [term] },
    material('hidden-z', 'secret'),
    { id: 'orphan', kind: 'vendor-product', name: 'Invisible link', material_ref: ref('hidden-z') },
    { id: 'v', kind: 'vendor-product', material_ref: term },
    { id: 'plate', kind: 'vendor-product', name: 'same', labware_definition_ref: ref('x') },
  ]);
  expect((await query('SEARCH concepts FOR "same"')).rows).toMatchObject([
    { id: 'x', identity: null },
    { id: 'y', identity: null },
  ]);
  expect(await query('SEARCH concepts FOR "same" LIMIT 1')).toMatchObject({ partial: true });
  expect((await query('SEARCH concepts FOR "Dulbecco"')).rows).toMatchObject([
    { id: term.id, products: 1, materials: 0 },
  ]);
  expect((await query('SEARCH concepts FOR "Invisible"')).rows).toEqual([]);
  expect((await query('DESCRIBE CONCEPT @"hidden-z"')).error).toBe(
    (await query('DESCRIBE CONCEPT @"missing"')).error,
  );
  expect((await query('DESCRIBE CONCEPT "x"')).error).toBeTruthy();
});
