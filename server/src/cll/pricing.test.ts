import { expect, it } from 'vitest';
import { chatRead } from './chatRead.js';
import type { ReadView } from '../security/SourceReadService.js';
import { prices, validateOffer } from '../procurement/Costing.js';

const material = {
  kind: 'material',
  name: 'Example',
  ontology_links: [{ role: 'identity', ref: { kind: 'ontology', id: 'TEST:1' } }],
};
const product = {
  kind: 'vendor-product',
  name: 'Product',
  vendor: 'Seller',
  catalog_number: '001',
  material_ref: { kind: 'record', id: 'm' },
};
const offer = {
  kind: 'vendor-offer',
  vendorProductRef: { kind: 'record', id: 'p' },
  vendor: 'Seller',
  catalog_number: '001',
  price: 38,
  currency: 'USD',
  package: { quantity: 500, unit: 'mL', count: 1 },
  price_type: 'list',
  captured_at: '2026-01-01T00:00:00Z',
};
const conditions = { asOf: '2026-01-10T00:00:00Z', currency: 'USD', inventory: 'none' as const };
const line = {
  lineId: '1',
  materialRef: { kind: 'record', id: 'm' },
  vendorProductRef: { kind: 'record', id: 'p' },
  quantity: { value: 75, unit: 'mL' },
};
const stock = {
  kind: 'material-instance',
  status: 'available',
  volume: { value: 0.1, unit: 'L' },
  vendor_product_ref: { kind: 'record', id: 'p' },
};
const asOf = ' AS OF "2026-01-10T00:00:00Z"';
function fixture(extra: Record<string, any> = {}) {
  const rows: Record<string, any> = { m: material, p: product, o: offer, ...extra };
  const ids = new Set(Object.keys(rows).filter((id) => id !== 'private'));
  const entries = new Map(Object.entries(rows).map(([id, p]) => [id, { recordId: id, kind: p.kind }]));
  const view = {
    ids,
    entries,
    records: async (keys: string[]) =>
      keys.map((recordId) => ({
        recordId,
        payload: rows[recordId],
        meta: { contentSha: recordId + '-rev' },
      })),
  } as unknown as ReadView;
  return async (s: string) =>
    chatRead(
      s,
      50,
      async () => view,
      async (refs) => {
        expect(refs.map((r) => r.recordId)).not.toContain('private');
      },
    );
}
it('separates consumption from procurement, aggregates duplicate needs and deducts available stock once', async () => {
  const read = fixture({
    i: stock,
    private: stock,
    expired: { ...stock, lot: { expiration_date: '2000-01-01' } },
    reserved: { ...stock, status: 'reserved' },
    manifest: { kind: 'procurement-manifest', lines: [line, { ...line, lineId: '2' }] },
  });
  expect(await read('SHOW COSTS FOR @"p" QUANTITY 75000 "uL"' + asOf)).toMatchObject({
    rows: [{ consumptionCost: 5.7, procurementCost: 38 }],
  });
  expect(await read('SHOW COSTS FOR @"p" QUANTITY 75 "mL"' + asOf + ' INVENTORY "current"')).toMatchObject({
    rows: [{ consumptionCost: 5.7, procurementCost: 0 }],
  });
  expect(await read('SHOW COSTS FOR @"manifest"' + asOf + ' INVENTORY "current"')).toMatchObject({
    rows: [
      {
        consumptionCost: 11.4,
        procurementCost: 38,
        requirements: [{ quantity: 150, available: 100, shortage: 50, packagesToBuy: 1 }],
      },
    ],
  });
});
it('separates latest from applicable, excludes hidden, expired, future, wrong currency and scoped prices', async () => {
  const recent = { ...offer, captured_at: '2026-01-05T00:00:00Z', price: 42 };
  const read = fixture({
    recent,
    foreign: { ...recent, currency: 'EUR' },
    private: { ...recent, price: 1 },
    contract: { ...recent, price_type: 'contract', account: 'A', price: 29 },
    expired: { ...recent, captured_at: '2026-01-07T00:00:00Z', expires_at: conditions.asOf },
    future: { ...offer, captured_at: '2026-01-15T00:00:00Z' },
  });
  const query = 'SHOW PRICES FOR CONCEPT @"TEST:1"' + asOf;
  expect(await read(query)).toMatchObject({
    rows: [
      {
        latest: { recordId: 'expired', reason: 'expired' },
        selected: { recordId: 'recent', normalizedPrice: 0.084 },
      },
    ],
  });
  expect(await read(query + ' CURRENCY "USD" ACCOUNT "A"')).toMatchObject({
    rows: [{ selected: { recordId: 'contract' } }],
  });
  expect(await read(query + ' CURRENCY "EUR"')).toMatchObject({
    rows: [{ selected: { recordId: 'foreign' } }],
  });
  expect((await read('SHOW OFFERS FOR @"p"' + asOf)).rows).toHaveLength(5);
  expect(await read('SHOW OFFERS FOR @"p" AS OF "2026-01-03T00:00:00Z"')).toMatchObject({
    rows: [{ price: 38, selected: true }],
  });
});
it('keeps unknown totals null and cannot substitute incompatible packages or assume a supplier', async () => {
  const read = fixture({
    manifest: {
      kind: 'procurement-manifest',
      lines: [line, { ...line, lineId: '2', vendorProductRef: null }],
    },
  });
  for (const query of [
    'SHOW COSTS FOR @"manifest"' + asOf,
    'SHOW COSTS FOR @"p" QUANTITY 1 "g"' + asOf,
    'SHOW COSTS FOR @"p" QUANTITY 1 "mL" AS OF "2026-10-01T00:00:00Z"',
  ]) {
    expect(await read(query)).toMatchObject({ rows: [{ consumptionCost: null, procurementCost: null }] });
  }
  expect((await read('SHOW COSTS FOR @"p" QUANTITY 1 "mL" AS OF "yesterday"')).error).toBeTruthy();
});
it('supports minimum orders, multipacks and price tiers, validates identity, and never uses receipts as quotes', async () => {
  const bulk = {
    ...offer,
    package: { quantity: 250, unit: 'mL', count: 2 },
    minimum_order_quantity: 2,
    tiers: [{ min_packages: 3, price: 30 }],
  };
  const read = fixture({ o: bulk });
  expect(await read('SHOW COSTS FOR @"p" QUANTITY 0.5 "L"' + asOf)).toMatchObject({
    rows: [{ consumptionCost: 38, procurementCost: 76 }],
  });
  expect(await read('SHOW COSTS FOR @"p" QUANTITY 1500 "mL"' + asOf)).toMatchObject({
    rows: [{ procurementCost: 90 }],
  });
  expect(() => validateOffer({ ...offer, catalog_number: '1' }, product)).toThrow();
  expect(() => validateOffer({ ...offer, price_type: 'purchase' }, product)).toThrow();
  const receipt = {
    recordId: 'receipt',
    revision: 'rev',
    payload: { ...offer, price_type: 'purchase', source_ref: 'invoice' },
  };
  expect(
    prices({ recordId: 'p', revision: 'rev', payload: product }, [receipt], conditions).selected,
  ).toBeNull();
});

it('retains legacy quotes as evidence without guessing how many units a package contains', async () => {
  const read = fixture({ o: { ...offer, package: undefined, package_size: 'bottle' } });
  expect(await read('SHOW OFFERS FOR @"p"' + asOf)).toMatchObject({
    rows: [
      { package_size: 'bottle', price: 38, selected: false, reason: expect.stringContaining('package') },
    ],
  });
  expect(await read('SHOW COSTS FOR @"p" QUANTITY 1 "L"' + asOf)).toMatchObject({
    rows: [{ consumptionCost: null, procurementCost: null }],
  });
});
it('reports stored estimates, rejects conflicting quotes and avoids binary rounding on money', async () => {
  const stored = { asOf: conditions.asOf, procurementCost: 7 };
  const read = fixture({ b: { kind: 'budget', costing: stored }, ambiguous: { ...offer, price: 40 } });
  expect((await read('SHOW COSTS FOR @"b"')).rows).toEqual([stored]);
  expect((await read('SHOW COSTS FOR @"b"' + asOf)).error).toBeTruthy();
  expect(await read('SHOW COSTS FOR @"p" QUANTITY 2 "mL"' + asOf)).toMatchObject({
    rows: [{ procurementCost: null, requirements: [{ reason: 'ambiguous package or price' }] }],
  });
  expect(
    await fixture({ o: { ...offer, price: 1.005 } })('SHOW COSTS FOR @"p" QUANTITY 500 "mL"' + asOf),
  ).toMatchObject({ rows: [{ procurementCost: 1.01 }] });
});

it('respects explicit offers and never substitutes for an expired or inaccessible choice', async () => {
  const manifest = (id: string) => ({
    kind: 'procurement-manifest',
    lines: [{ ...line, quoteRef: { kind: 'record', type: 'vendor-offer', id } }],
  });
  const read = fixture({
    recent: { ...offer, price: 42, captured_at: '2026-01-05T00:00:00Z' },
    expired: { ...offer, expires_at: '2026-01-03T00:00:00Z' },
    private: offer,
    a: manifest('o'),
    b: manifest('expired'),
    c: manifest('private'),
  });
  expect(await read('SHOW COSTS FOR @"a"' + asOf)).toMatchObject({ rows: [{ procurementCost: 38 }] });
  for (const id of ['b', 'c'])
    expect(await read('SHOW COSTS FOR @"' + id + '"' + asOf)).toMatchObject({
      rows: [{ procurementCost: null }],
    });
});

it('qualifies before costing and preserves unknown, refuted and supported evidence separately', async () => {
  const ref = (type: string, id: string) => ({ kind: 'record', type, id });
  const claimRef = ref('claim', 'claim');
  const manifest = {
    kind: 'procurement-manifest',
    lines: [{ ...line, materialSpecRef: ref('material-spec', 'spec'), requiredClaimRefs: [claimRef] }],
  };
  const spec = {
    kind: 'material-spec',
    status: 'active',
    vendor_product_ref: ref('vendor-product', 'p'),
    material_ref: ref('material', 'm'),
  };
  const claim = {
    kind: 'claim',
    subject: ref('vendor-product', 'p'),
    predicate: { id: 'predicate' },
    object: { id: 'object' },
  };
  const sources = [
    { type: 'context', ref: ref('context', 'ctx') },
    { type: 'result', ref: ref('analysis-output-artifact', 'result') },
  ];
  const evidence = { kind: 'evidence', supports: [claimRef], sources };
  const base = {
    manifest,
    spec,
    claim,
    ctx: { kind: 'context' },
    result: { kind: 'analysis-output-artifact' },
  };
  const query = async (extra: Record<string, unknown>) =>
    fixture({ ...base, ...extra })('SHOW COSTS FOR @"manifest"' + asOf);
  expect(await query({})).toMatchObject({
    rows: [{ procurementCost: null, qualifications: [{ status: 'satisfied' }, { status: 'unknown' }] }],
  });
  expect(await query({ evidence })).toMatchObject({
    rows: [{ procurementCost: 38, qualifications: [{ status: 'satisfied' }, { status: 'satisfied' }] }],
  });
  expect(await query({ evidence: { kind: 'evidence', refutes: [claimRef], sources } })).toMatchObject({
    rows: [{ procurementCost: null, qualifications: [{ status: 'satisfied' }, { status: 'contradicted' }] }],
  });
  for (const changes of [
    { spec: { ...spec, status: 'proposed' } },
    { claim: { ...claim, status: 'retracted' } },
    { counter: { kind: 'evidence', refutes: [claimRef], sources } },
    {
      evidence: {
        ...evidence,
        sources: [sources[0], { type: 'result', ref: ref('analysis-output-artifact', 'private') }],
      },
    },
  ])
    expect(await query({ evidence, ...changes })).toMatchObject({ rows: [{ procurementCost: null }] });
});
