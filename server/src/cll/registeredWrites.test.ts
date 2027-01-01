import { it, expect, afterEach, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { recordHarness } from '../contracts/recordHarness.js';
import { resolvePiSelection } from '../agent-runtime/PiSelection.js';
import { InsertReviewService } from '../agent-runtime/InsertReviewService.js';
import { author, installedContext } from './author.js';
const actor = 'USR-CONTRACT';
let h: Awaited<ReturnType<typeof recordHarness>>;
afterEach(async () => {
  vi.restoreAllMocks();
  await h?.close();
});
const context = installedContext(false);
async function setup() {
  h = await recordHarness();
  const service = new InsertReviewService(h.ctx, actor, async () => actor);
  async function review(source: string, attested = false) {
    const report = await author({ kind: 'source', source }, context, () => undefined);
    return service.prepare({
      source,
      revision: report.document.revision,
      attested,
      requestKey: randomUUID(),
    });
  }
  const save = async (r: Awaited<ReturnType<typeof review>>) => {
    const result = await service.decide({ ...r.review, decision: 'approve' });
    expect(result).toMatchObject({ status: 'committed', recordId: r.writes[0]!.recordId });
    return r.writes[0]!.recordId;
  };
  return { service, review, save };
}
it('reviews project, experiment and run links and guards updates by revision and permission', async () => {
  const { service, review, save } = await setup();
  const p = await save(
    await review('INSERT INTO project(title) VALUES ("Test project") RETURNING recordId;'),
  );
  expect(await resolvePiSelection(h.ctx, actor, {kind:'study',recordId:p})).toMatchObject({ label:'Test project' });
  const source =
    'INSERT INTO experiment(title,studyId,scientificQuestion) VALUES ("Trial","' +
    p +
    '","Is this repeatable?");';
  const e = await review(source);
  expect(e.dependencies).toHaveProperty(p);
  const id = e.writes[0]!.recordId;
  expect(await h.ctx.store.get(id)).toBeFalsy();
  const acl = vi.spyOn(h.ctx.authorizationService, 'canAccess').mockResolvedValue(false);
  await expect(service.decide({ ...e.review, decision: 'approve' })).rejects.toThrow();
  acl.mockRestore();
  await save(e);
  const child = 'INSERT INTO run(title,experimentId) VALUES ("One",?parent) AS child;';
  const pending = await author({ kind: 'source', source: child }, context, () => undefined);
  expect(pending.diagnostics).toMatchObject([{ code: 'CLL_DECISION', slot: 'parent' }]);
  const bound = await author(
    {
      kind: 'bind',
      source: child,
      revision: pending.document.revision,
      objective: 'child',
      slot: 'parent',
      value: JSON.stringify(id),
    },
    context,
    () => undefined,
  );
  const run = await review(bound.document.source);
  expect(run.writes[0]?.payload).toMatchObject({ status: 'planned', experimentId: id, studyId: p });
  expect(run.dependencies).toHaveProperty(p);
  const runId = await save(run);
  for (const [type, record] of [
    ['project', p],
    ['run', runId],
  ]) {
    const { revision } = await service.history({ source: `SHOW HISTORY OF @"${record}";` });
    await save(
      await review(
        `UPDATE ${type} @"${record}" EXPECT REVISION "${revision}" SET title = "Edited" RETURNING title;`,
      ),
    );
    expect((await h.ctx.store.get(record!))?.payload).toMatchObject({ title: 'Edited' });
  }
  const history = await service.history({ source: 'SHOW HISTORY OF @"' + id + '";' });
  const edit =
    'UPDATE experiment @"' + id + '" EXPECT REVISION "' + history.revision + '" SET title = "Revised";';
  await save(await review(edit));
  expect((await h.ctx.store.get(id))?.payload).toMatchObject({
    title: 'Revised',
    studyId: p,
    scientificQuestion: 'Is this repeatable?',
  });
  await expect(review(edit)).rejects.toThrow();
  await expect(review(source.replace(p, 'STU-missing'))).rejects.toThrow();
  await expect(review(edit.replace('title', 'studyId'))).rejects.toThrow();
  await expect(review(edit.replace('title', 'createdBy'))).rejects.toThrow();
}, 90000);
it('round trips public writable declarations through the shared review path', async () => {
  const { service, review, save } = await setup();
  const material = await save(await review('INSERT INTO material(name,domain) VALUES ("Fixture","media");'));
  const samples: Record<string, Record<string, string>> = {
    library_document: { title: 'Book', documentType: 'textbook', originNote: 'Lab shelf' },
    library_collection: { title: 'Reading list', members: '[]' },
    claim: { statement: 'Test claim', paperStatement: 'true' },
    assertion: { statement: 'Review draft', scope: 'global' },
    measurement: { title: 'Test', assayType: 'other' },
    labware: { name: 'Test', labwareType: 'other' },
    material_instance: { name: 'Test', material_ref: material },
    aliquot: { name: 'Test' },
    material_lot: { lot_number: 'Fixture', material_ref: material },
    vendor_product: { name: 'Test', vendor: 'Test', catalog_number: '123', material_ref: material },
    protocol: {
      title: 'Draft',
      steps: JSON.stringify([
        {
          stepId: 'a',
          label: 'Example',
          ordinal: 1,
          kind: 'other',
          intent: { semanticVerb: { canonical: 'prepare' } },
        },
      ]),
    },
  };
  expect([...context.creations!.keys()].sort()).toEqual(
    [
      ...Object.keys(samples),
      'material_derivation',
      'material_spec',
      'vendor_offer',
      'procurement_manifest',
      'budget',
      'evidence',
      'study',
      'experiment',
      'run',
      'equipment',
      'material',
    ].sort(),
  );
  const errors: string[] = [];
  for (const [type, fields] of Object.entries(samples)) {
    const contract = context.creations!.get(type);
    try {
      const src =
        'INSERT INTO ' +
        type +
        '(' +
        Object.keys(fields).join(',') +
        ') VALUES (' +
        Object.values(fields)
          .map((x) => JSON.stringify(x))
          .join(',') +
        ');';
      const id = await save(await review(src, contract!.physical));
      if (type === 'material_instance') samples.aliquot!.parent_material_instance_ref = id;
      const { revision } = await service.history({ source: 'SHOW HISTORY OF @"' + id + '";' });
      await save(
        await review(
          'UPDATE ' +
            type +
            ' @"' +
            id +
            '" EXPECT REVISION "' +
            revision +
            '" SET ' +
            Object.keys(fields)[0] +
            ' = "Updated";',
        ),
      );
    } catch (err) {
      errors.push(type + ': ' + String(err));
    }
  }
  expect(errors).toEqual([]);
}, 150000);
it('rejects incorrect claim constants and malformed nested protocol steps before review', async () => {
  const check = (source: string) => author({ kind: 'source', source }, context, () => undefined);
  await expect(check('INSERT INTO claim(statement,paperStatement) VALUES ("test","{}");')).rejects.toThrow(
    /must equal true/,
  );
  await expect(check('INSERT INTO protocol(title,steps) VALUES ("test","[{}]");')).rejects.toThrow(/steps/);
  await expect(
    check('INSERT INTO claim(statement,paperStatement) VALUES ("test",?flag) AS x; BIND x.flag = "false";'),
  ).rejects.toThrow(/must equal true/);
});

it('commits price observations and pins the selected price in each separately reviewed budget', async () => {
  const { review, save, service } = await setup();
  const entries = new Map<string, { kind: string }>();
  const store = h.ctx.store;
  const view = {
    entries,
    ids: new Set<string>(),
    records: (keys: string[]) => Promise.all(keys.map((k) => store.get(k))),
  };
  h.ctx.sourceReads = {
    view: async () => view,
  } as unknown as import('../security/SourceReadService.js').SourceReadService;
  const insert = (type: string, params: Record<string, unknown>) =>
    review(
      'INSERT INTO ' +
        type +
        '(' +
        Object.keys(params).join(',') +
        ') VALUES (' +
        Object.values(params)
          .map((v) => JSON.stringify(typeof v === 'string' ? v : JSON.stringify(v)))
          .join(',') +
        ');',
    );
  const add = async (type: string, params: Record<string, unknown>) => {
    const id = await save(await insert(type, params));
    entries.set(id, { kind: type.replaceAll('_', '-') });
    view.ids.add(id);
    return id;
  };
  const material = await add('material', { name: 'Medium', domain: 'media' });
  const sku = { vendor: 'Example', catalog_number: '001' };
  const product = await add('vendor_product', { name: 'Sample', material_ref: material, ...sku });
  const offer = {
    vendorProductRef: product,
    ...sku,
    currency: 'USD',
    price_type: 'quote',
    quote_number: 'Q1',
    price: 38,
    captured_at: '2026-01-01T00:00:00Z',
    package: { quantity: 500, unit: 'mL', count: 1 },
  };
  await expect(insert('vendor_offer', { ...offer, catalog_number: 'wrong' })).rejects.toThrow();
  const first = await add('vendor_offer', offer);
  const project = await add('project', { title: 'Testing' });
  const run = await add('run', { title: 'A', studyId: project });
  const sourceRef = await add('procurement_manifest', {
    title: 'Materials',
    sourceRef: run,
    lines: [
      {
        lineId: 'a',
        quantity: { value: 75, unit: 'mL' },
        materialRef: { kind: 'record', type: 'material', id: material },
        vendorProductRef: { kind: 'record', type: 'vendor-product', id: product },
      },
    ],
  });
  const budget = {
    title: 'Forecast',
    sourceRef,
    asOf: '2026-01-10T00:00:00Z',
    currency: 'USD',
    inventory: 'none',
  };
  const id = await add('budget', budget);
  const check = async () =>
    expect((await store.get(id))?.payload).toMatchObject({
      state: 'draft',
      costing: {
        consumptionCost: 5.7,
        procurementCost: 38,
        requirements: [{ offer: { recordId: first, revision: expect.any(String) } }],
      },
      lines: [{ unitPrice: 38, approved: false }],
    });
  await check();
  const stale = await insert('budget', budget);
  await add('vendor_offer', { ...offer, price: 42, captured_at: '2026-01-05T00:00:00Z' });
  await expect(service.decide({ ...stale.review, decision: 'approve' })).rejects.toThrow();
  expect((await insert('budget', budget)).writes[0]?.payload).toMatchObject({
    costing: { procurementCost: 42 },
  });
  await check();
}, 120000);

it('reviews structured claims, assertions, specifications and derivations with typed links', async () => {
  const { review, save, service } = await setup();
  const insert = (type: string, params: Record<string, unknown>, physical = false) =>
    review(
      'INSERT INTO ' +
        type +
        '(' +
        Object.keys(params).join(',') +
        ') VALUES (' +
        Object.values(params)
          .map((v) => JSON.stringify(typeof v === 'string' ? v : JSON.stringify(v)))
          .join(',') +
        ');',
      physical,
    );
  const term = (id: string, label: string) => ({ kind: 'ontology', id, label, namespace: id.split(':')[0] });
  const claim = {
    statement: 'Clofibrate has the PPARα agonist role.',
    subject: term('CHEBI:3750', 'clofibrate'),
    predicate: term('RO:0000087', 'has role'),
    object: term('CHEBI:70782', 'PPARα agonist'),
    ontologySource: { url: 'https://www.ebi.ac.uk/chebi/CHEBI%3A3750', accessed: '2026-01-01' },
  };
  await expect(insert('claim', { ...claim, predicate: term('CL:missing', 'unknown') })).rejects.toThrow();
  const claim_ref = await save(await insert('claim', claim));
  expect((await h.ctx.store.get(claim_ref))?.payload).toMatchObject(claim);
  await expect(insert('assertion', { claim_ref, scope: 'comparison' })).rejects.toThrow();
  await save(await insert('assertion', { claim_ref, scope: 'global', statement: claim.statement }));
  const material_ref = await save(await insert('material', { name: 'Example', domain: 'media' }));
  const { revision } = await service.history({ source: 'SHOW HISTORY OF @"' + material_ref + '";' });
  const activities = [{ relation: 'targets', term: term('TEST:1', 'Example') }];
  await save(
    await review(
      'UPDATE material @"' +
        material_ref +
        '" EXPECT REVISION "' +
        revision +
        '" SET activities = ' +
        JSON.stringify(JSON.stringify(activities)) +
        ';',
    ),
  );
  expect((await h.ctx.store.get(material_ref))?.payload).toMatchObject({ activities });
  const spec = await save(
    await insert('material_spec', {
      name: 'Example formulation',
      material_ref,
      formulation: { grade: 'example' },
    }),
  );
  const instance = await save(
    await insert('material_instance', { name: 'Output', material_ref, material_spec_ref: spec }, true),
  );
  const derivation = {
    name: 'Preparation',
    derivation_type: 'preparation',
    inputs: [{ kind: 'record', type: 'material', id: material_ref }],
    outputs: [{ kind: 'record', type: 'material-instance', id: instance }],
  };
  await expect(
    insert('material_derivation', { ...derivation, inputs: derivation.outputs }, true),
  ).rejects.toThrow();
  await save(await insert('material_derivation', derivation, true));
}, 120000);
