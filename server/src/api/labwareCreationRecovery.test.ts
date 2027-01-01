import Fastify from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { LintEngine } from '../lint/LintEngine.js';
import { createLocalRepoAdapter } from '../repo/LocalRepoAdapter.js';
import { loadAllSchemas } from '../schema/SchemaLoader.js';
import { createSchemaRegistry } from '../schema/SchemaRegistry.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import { createValidator } from '../validation/AjvValidator.js';
import { createRecordHandlers } from './handlers/RecordHandlers.js';

it('reads the original definition and product from disk after a restart and a competing create', async () => {
  const loaded = await loadAllSchemas({ basePath: fileURLToPath(new URL('../../../schema', import.meta.url)), recursive: true });
  expect(loaded.errors).toEqual([]);
  const registry = createSchemaRegistry();
  registry.addSchemas(loaded.entries);
  const validator = createValidator();
  for (const id of registry.getTopologicalOrder()) validator.addSchema(registry.getById(id)!.schema, id);
  const root = await mkdtemp(join(tmpdir(), 'cl-labware-recovery-'));
  const open = () => {
    const app = Fastify();
    const store = createRecordStore(createLocalRepoAdapter({ basePath: root }), validator, new LintEngine());
    const handlers = createRecordHandlers(store);
    app.post('/api/records', handlers.createRecord);
    app.get('/api/records/:id', handlers.getRecord);
    app.put('/api/records/:id', handlers.updateRecord);
    return app;
  };
  let app = open();
  const schema = (kind: string) => `https://computable-lab.com/schema/computable-lab/${kind}.schema.yaml`;
  const create = (payload: { kind: string; [key: string]: unknown }) => app.inject({
    method: 'POST', url: '/api/records', payload: { schemaId: schema(payload.kind), payload },
  });
  const read = async (id: string) => {
    const response = await app.inject({ method: 'GET', url: `/api/records/${id}` });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().record;
  };
  const definition = {
    id: 'LW-TEST-RECOVERY', kind: 'labware-definition', display_name: '384-well imaging plate',
    topology: { addressing: 'grid', rows: 16, columns: 24 },
    unanchored_reason: 'No matching ontology term in fixture.',
  };
  try {
    const first = await create(definition);
    expect(first.statusCode, first.body).toBe(201);
    await app.close(); // discard the response and all record-store caches
    app = open();
    expect((await read(definition.id)).payload).toMatchObject(definition);
    expect((await create(definition)).statusCode).toBeGreaterThanOrEqual(400);
    const product = {
      id: 'VPR-TEST-A58941', kind: 'vendor-product', name: 'Thermo A58941', vendor: 'Thermo', catalog_number: 'A58941',
      labware_definition_ref: { kind: 'record', type: 'labware', id: definition.id },
    };
    const responses = await Promise.all([create(product), create(product)]);
    expect(responses.filter(response => response.statusCode === 201)).toHaveLength(1);
    await app.close();
    app = open();
    const saved = await read(product.id);
    expect(saved.payload).toMatchObject(product);
    const savedDefinition = await read(saved.payload.labware_definition_ref.id);
    expect(savedDefinition.payload).toMatchObject(definition);

    const instance = {
      recordId: 'LAB-INST-RECOVERY', kind: 'labware-instance', labwareId: definition.id,
      vendorProductRef: { kind: 'record', type: 'vendor-product', id: product.id },
    };
    expect((await create(instance)).statusCode).toBe(201);
    const graph = {
      id: 'EVG-journey-recovery', kind: 'event-graph', events: [], labwares: [{
        labwareId: 'placed-recovery', labwareType: 'plate_384', sourceRecordId: definition.id, instanceRecordId: instance.recordId,
        productBinding: {
          productId: product.id, productRevision: saved.meta.contentSha,
          definitionId: definition.id, definitionRevision: savedDefinition.meta.contentSha,
        },
      }],
    };
    const placed = await create(graph);
    expect(placed.statusCode, placed.body).toBe(201);
    expect((await create(graph)).statusCode).toBe(409);
    const graphRevision = (await read(graph.id)).meta.contentSha;
    const changedProduct = await app.inject({ method: 'PUT', url: `/api/records/${product.id}`, payload: {
      expectedSha: saved.meta.contentSha, payload: { ...product, name: 'Revised product' },
    } });
    expect(changedProduct.statusCode, changedProduct.body).toBe(200);
    const stale = await create({ ...graph, id: 'EVG-stale-inputs' });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().error).toBe('STALE_PLACEMENT_INPUT');

    // Historical references remain editable. Competing graph writes still
    // compare the exact graph revision so unrelated work cannot be overwritten.
    const graphEdit = { ...graph, name: 'Previously placed plate' };
    const edit = await app.inject({ method: 'PUT', url: `/api/records/${graph.id}`, payload: { expectedSha: graphRevision, payload: graphEdit } });
    expect(edit.statusCode, edit.body).toBe(200);
    const competing = await app.inject({ method: 'PUT', url: `/api/records/${graph.id}`, payload: { expectedSha: graphRevision, payload: graph } });
    expect(competing.statusCode, competing.body).toBe(409);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
