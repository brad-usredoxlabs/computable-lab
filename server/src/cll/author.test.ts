import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import Fastify from 'fastify';
import { registerCllRoutes } from '../api/routes/cll.js';
import { normalizedPlan } from './author.js';
import { planObjective } from './resolve.js';
import { resolutionContext, resolveSource } from '../../scripts/cll-resolution.mjs';
import { permanentPrompt } from '../ai/universalPrompt.js';

function harness() {
  const app = Fastify();
  const identity = vi.fn(async () => 'local');
  const complete = vi.fn();
  const getModel = vi.fn(() => ({ model: 'test', client: { complete } }));
  registerCllRoutes(app, identity, getModel);
  const post = async (data: object, status = 200) => {
    const response = await app.inject({
      method: 'POST',
      url: '/cll/author',
      payload: { profile: 'fixture', ...data },
    });
    expect(response.statusCode, response.body.slice(0, 220)).toBe(status);
    return response.json();
  };
  const propose = (source: string) =>
    complete.mockResolvedValueOnce({ choices: [{ message: { content: JSON.stringify({ source }) } }] });
  return { app, post, getModel, identity, complete, propose };
}
const read = {
  kind: 'form',
  name: 'inspect_plate',
  operation: 'read',
  fields: { mode: '"alpha"', labware: '@assay_plate' },
};
const example = (file: string) =>
  readFileSync(new URL('../../../examples/cll/' + file + '.cll', import.meta.url), 'utf8');
const screen = {
  kind: 'form',
  name: 'screening',
  operation: 'serial_dilution',
  fields: {
    source: 'column_of(library("Cayman Natural Compounds Library"), ?source_column)',
    target: '?target',
    direction: 'left_to_right',
    environment: 'manual_bench',
    operator: 'biologist',
    instrument: 'pipette(channels = 8)',
    medium: 'material("RPMI")',
  },
  requirements: [
    {
      each: 'well',
      collection: 'wells(?target)',
      predicate: 'cell_count(well, "HepG2") = 30000',
      at: '?milestone',
    },
  ],
};
describe('CLL authoring', () => {
  for (const [file, form] of [
    ['read-preview', read],
    ['screening', screen],
  ] as const) {
    it('uses the same logical plan as the CLI for ' + file, async () => {
      const { post, getModel, complete, propose } = harness();
      const source = example(file);
      const cli = resolveSource(source, resolutionContext({ fixture: true }));
      const expected = normalizedPlan(planObjective(cli.objectives[0]));
      const direct = await post({ kind: 'source', source });
      expect(direct.document.revision).toBe(cli.revision);
      const native = await post(form);
      expect(getModel).not.toHaveBeenCalled();
      propose(source.slice(source.indexOf('DESIGN'), source.indexOf(';', source.indexOf('DESIGN')) + 1));
      const model = await post({ kind: 'model', prompt: 'Draft the objective.' });
      expect(complete.mock.calls[0][0].messages[0].content).toBe(permanentPrompt);
      for (const report of [direct, native, model]) {
        expect(report.results[0].entries.normalized).toEqual(expected);
        expect(report.authoring.applied).toBe(false);
        expect(report.results[0].entries.plan.ready).toBe(file === 'read-preview');
        if (file === 'read-preview') {
          const { readiness, stageBlockers } = report.results[0].entries.plan.review;
          expect(readiness).toMatchObject({ layout: false, simulation: true, execution: false });
          expect(stageBlockers.simulation).toEqual([]);
        }
      }
    });
  }
  it('denies the same inaccessible reference and refuses authority from input', async () => {
    const { post, propose, getModel, identity } = harness();
    const source = 'DESIGN draft USING read(labware=@private_plate);';
    propose(source);
    for (const input of [
      { kind: 'source', source },
      { ...read, fields: { labware: '@private_plate' } },
      { kind: 'model', prompt: 'read' },
    ]) {
      expect((await post(input, 403)).code).toBe('CLL_UNAVAILABLE');
    }
    await post({ ...read, bindings: '/tmp/test' }, 400);
    await post({ ...read, fields: { mode: '"a"; OPEN plate_layout;' } }, 400);
    identity.mockResolvedValueOnce('');
    await post({ kind: 'model', prompt: 'test' }, 401);
    expect(getModel).toHaveBeenCalledTimes(1);
  });
  it('revalidates bound decisions against the draft and context without inference', async () => {
    const { post, getModel } = harness();
    const original = example('screening');
    const { document } = await post({ kind: 'source', source: original });
    const input = {
      kind: 'bind',
      objective: 'screening',
      slot: 'target',
      value: '@assay_plate',
      source: original,
      revision: document.revision,
    };
    const revised = await post(input);
    expect(revised.document.source.startsWith(original)).toBe(true);
    expect(revised.diagnostics.some((d: { slot: string }) => d.slot === 'target')).toBe(false);
    await post({ ...input, source: original + ' ' }, 409);
    await post({ ...input, profile: 'offline' }, 409);
    await post({ ...input, value: '@not_accessible' }, 403);
    await post({ ...input, value: '42' }, 422);
    expect(getModel).not.toHaveBeenCalled();
  });
  it('fails closed on model commands, missing inference and changed identity', async () => {
    const { post, propose, getModel, identity } = harness();
    const input = { kind: 'model', prompt: 'test' };
    propose('OPEN plate_layout;');
    await post(input, 422);
    getModel.mockReturnValueOnce(undefined);
    await post(input, 503);
    identity.mockResolvedValueOnce('one').mockResolvedValueOnce('two');
    await post(read, 403);
  });
});

it('plans a provisional concept identically from form and source without a model', async () => {
  const { post, getModel } = harness();
  const form = {
    kind: 'insert',
    provisional: true,
    target: 'material',
    name: 'medium',
    fields: { name: '"Adipocyte-conditioned medium"', domain: '"media"' },
    returning: ['id', 'name'],
  };
  const native = await post(form);
  const source = await post({ kind: 'source', source: example('provisional-material') });
  expect(native.results[0].entries.normalized).toEqual(source.results[0].entries.normalized);
  expect(native.results[0].entries.plan).toMatchObject({
    action: null,
    applied: false,
    target: 'material',
    operation: 'INSERT PROVISIONAL',
  });
  await post({ ...form, authority: 'admin' }, 400);
  await post({ ...form, fields: { name: '"x"; INSERT INTO equipment(name) VALUES ("x")' } }, 400);
  await post({ ...form, fields: { ...form.fields, state: '"approved"' } }, 400);
  expect(getModel).not.toHaveBeenCalled();
});

it.each(['material', 'equipment'])('keeps %s proposal parity without model approval', async (target) => {
  const { post, propose, getModel } = harness();
  const fields =
    target === 'material'
      ? { name: '"Medium"', domain: '"media"' }
      : { name: '"Reader"', serialNumber: '"001"' };
  const form = await post({ kind: 'insert', provisional: false, target, fields });
  const source = form.document.source;
  const direct = await post({ kind: 'source', source });
  expect(getModel).not.toHaveBeenCalled();
  propose(source);
  const model = await post({ kind: 'model', prompt: 'Register this item.' });
  for (const report of [direct, model]) {
    expect(report.results[0].entries.normalized).toEqual(form.results[0].entries.normalized);
    expect(report.authoring.applied).toBe(false);
  }
  propose(source + source);
  await post({ kind: 'model', prompt: 'batch' }, 422);
  await post({ kind: 'model', prompt: 'test', approved: true }, 400);
});

it('publishes the same roles for every operation through HTTP and the offline catalog', async () => {
  const { app } = harness();
  const response = await app.inject({ method: 'GET', url: '/cll/catalog' });
  expect(response.statusCode).toBe(200);
  const entries = response.json();
  const { operations } = resolutionContext();
  expect(entries).toHaveLength(operations.size);
  for (const entry of entries) {
    const contract = operations.get(entry.name)!;
    expect(entry.parameters).toEqual(Object.fromEntries(contract.parameters!));
    expect(entry.layoutProjection).toBe(contract.layout ?? null);
  }
});
