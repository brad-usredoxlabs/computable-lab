import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { stringify } from 'yaml';
import Fastify from 'fastify';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { installedBundles, loadBundles } from './bundles.js';
import { capabilityDiscovery } from '../ai/capabilityDiscovery.js';
import { retrieve } from '../ai/discoveryReads.js';
import { ToolRegistry } from '../ai/ToolRegistry.js';
import { createToolBridge } from '../ai/ToolBridge.js';
import { chatRead } from '../cll/chatRead.js';
import { registerComponentCatalogueTool } from '../mcp/tools/componentCatalogueTool.js';
import { registerComponentDiscoveryRoutes } from '../api/routes/component-discovery.js';
import { recordHarness } from '../contracts/recordHarness.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});
const operation = 'bundle_percent_change';
const inputs = { baseline: 80, reading: 60 };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'cl-bundles-'));
  dirs.push(root);
  function install(id = 'distance') {
    const path = join(root, id);
    mkdirSync(path);
    const put = (file: string, body: unknown) =>
      writeFileSync(join(path, file), typeof body === 'string' ? body : stringify(body));
    const op = {
      name: 'bundle_length',
      inputs: 'inputs.yaml',
      outputs: 'outputs.yaml',
      rules: 'rules.yaml',
      handler: 'handler.mjs',
    };
    const manifest = {
      id,
      owner: 'Test',
      format: 1,
      version: '1.0.0',
      title: 'Length',
      description: 'Test',
      terms: ['length'],
      operations: [op],
    };
    put('component.yaml', manifest);
    put('inputs.yaml', { x: { type: 'number', label: 'X' }, y: { type: 'number', label: 'Y' } });
    put('outputs.yaml', { length: { type: 'number', label: 'Length' } });
    put('rules.yaml', { bindings: { a: 'x', b: 'y' } });
    put('handler.mjs', 'export default ({a,b})=>({length:Math.hypot(a,b)})');
    return { path, put, manifest, op };
  }
  return { root, install, ...install() };
}

it('installs a new module without registry edits and pins its implementation', async () => {
  const f = fixture(),
    catalog = loadBundles(f.root);
  const revision = catalog.list()[0]!.revision;
  const request = { operation: 'bundle_length', inputs: { x: 3, y: 4 }, revision };
  expect(await catalog.request(request)).toMatchObject({ output: { length: 5 }, revision });
  f.put('handler.mjs', 'export default ()=>({length:"invalid"})');
  const updated = loadBundles(f.root);
  expect(await updated.request(request)).toMatchObject({ diagnostics: [{ code: 'stale_revision' }] });
  expect(await updated.request({ ...request, revision: undefined })).toMatchObject({
    diagnostics: [{ code: 'implementation_failed' }],
  });
  expect(await catalog.request(request)).toMatchObject({ output: { length: 5 } });
});

it('refuses duplicate names, traversal and symlinks', () => {
  const f = fixture();
  f.install('other');
  expect(() => loadBundles(f.root)).toThrow(/Duplicate operation/);
  f.op.inputs = '../inputs.yaml';
  f.put('component.yaml', f.manifest);
  expect(() => loadBundles(f.root)).toThrow(/Invalid component distance/);
  symlinkSync('inputs.yaml', join(f.path, 'linked.yaml'));
  f.op.inputs = 'linked.yaml';
  f.put('component.yaml', f.manifest);
  expect(() => loadBundles(f.root)).toThrow(/links/);
});

it('refuses missing and forward references before publishing any contract', () => {
  const f = fixture();
  f.put('rules.yaml', {
    steps: [{ as: 'answer', op: 'add', left: 'answer', right: 1 }],
    bindings: { x: 'answer' },
  });
  expect(() => loadBundles(f.root)).toThrow(/operand/);
  f.put('rules.yaml', { bindings: { x: 'missing' } });
  expect(() => loadBundles(f.root)).toThrow(/source/);
});

it('returns diagnostics for invalid inputs, constraints, overflow and attempted escalation', async () => {
  const bundles = installedBundles();
  for (const [raw, code] of [
    [{ operation, inputs: { baseline: 0, reading: 1 } }, 'positive_baseline'],
    [{ operation, inputs: { baseline: '10' } }, 'invalid_inputs'],
    [{ operation, inputs: { ...inputs, extra: 1 } }, 'invalid_inputs'],
    [{ operation, inputs: { baseline: 1, reading: Number.MAX_VALUE } }, 'arithmetic'],
    [{ operation, inputs, execute: true }, 'invalid_request'],
    [{ operation: 'missing', inputs }, 'unknown_operation'],
  ] as const)
    expect(await bundles.request(raw)).toMatchObject({ executionAuthorized: false, diagnostics: [{ code }] });
});

it('exposes the same revision and preview through CLL, chat, browser HTTP and MCP', async () => {
  const f = await recordHarness(),
    app = Fastify(),
    registry = new ToolRegistry(),
    mcp = new McpServer({ name: 'test', version: '1' });
  try {
    registerComponentDiscoveryRoutes(app, f.ctx);
    registerComponentCatalogueTool(mcp, f.ctx, registry);
    const contract = await installedBundles().request({ operation });
    const request = { operation, inputs };
    const expected = await installedBundles().request(request);
    expect(expected).toMatchObject({ output: { change: -25 }, executionAuthorized: false });
    const cli = (...args: string[]) =>
      JSON.parse(execFileSync(process.execPath, ['scripts/cll.mjs', ...args], { encoding: 'utf8' }));
    expect(
      cli('query', '--format', 'json', 'DESCRIBE OPERATION ' + operation + ';').results[0].entries[0].details,
    ).toEqual(contract);
    expect(cli('preview', operation, JSON.stringify(inputs))).toEqual(expected);
    const noRecords = async () => {
      throw Error('Unexpected record access');
    };
    expect((await chatRead('DESCRIBE OPERATION ' + operation, 1, noRecords, noRecords)).rows).toEqual([
      contract,
    ]);
    const inventory = cli('query', '--format', 'json', 'SHOW COMPONENTS;').results[0].entries;
    expect(inventory).toContainEqual(expect.objectContaining({ id: 'reference-comparison', source: 'preview', executionAuthorized: false }));
    expect(inventory).toContainEqual(
      expect.objectContaining({ id: "material-costing", source: "preview", executionAuthorized: false }),
    );
    expect(inventory).toContainEqual(
      expect.objectContaining({
        id: 'gc-analysis',
        source: 'native',
        operations: expect.arrayContaining([
          expect.objectContaining({ id: 'bundle_gc_retention_time', acceptance: 'preview' }),
          expect.objectContaining({ id: 'execute-gc-analysis', acceptance: 'native-run' }),
        ]),
      }),
    );
    expect(inventory.filter((c: { source: string }) => c.source === 'native')).toHaveLength(17);
    expect(inventory.filter((c: { source: string }) => c.source === 'reserved')).toHaveLength(3);
    expect(inventory).toContainEqual(
      expect.objectContaining({ source: 'preview', executionAuthorized: false }),
    );
    expect((await chatRead('SHOW COMPONENTS', 100, noRecords, noRecords)).rows).toEqual(inventory);
    expect((await app.inject('/agent/components?view=inventory')).json()).toEqual(inventory);
    const result = await createToolBridge(registry, ['component_catalogue']).executeTool(
      'component_catalogue',
      { view: 'inventory' },
    );
    expect(JSON.parse(result.content)).toEqual(inventory);
    const menu = (allowed: string[]) =>
      capabilityDiscovery({
        context: { labwares: [], availableVerbs: [], eventSummary: '' },
        tools: [],
        allowed,
        limit: 5,
      });
    expect((await menu(['preview_component']).search({ query: 'relative change' })).matches[0]?.id).toBe(
      operation,
    );
    expect((await menu([]).search({ ids: [operation] })).matches).toEqual([]);
    expect((await retrieve('preview_component', request, undefined, 2, 4096)).results).toEqual([expected]);
    expect((await app.inject('/agent/component-bundles')).json()).toContainEqual(contract);
    const url = '/agent/component-bundles/preview';
    expect((await app.inject({ method: 'POST', url, payload: request })).json()).toEqual(expected);
    expect(
      (await app.inject({ method: 'POST', url, payload: { ...request, execute: true } })).statusCode,
    ).toBe(422);
    const reply = await createToolBridge(registry, ['preview_component']).executeTool(
      'preview_component',
      request,
    );
    expect(JSON.parse(reply.content)).toEqual(expected);
  } finally {
    await app.close();
    await mcp.close();
    await f.close();
  }
}, 30000);

it('shares GC arithmetic while keeping the preview separate from native evidence', async () => {
  const { retentionForward } = await import('../analysis/GcRetentionAlignment.js');
  const operation = 'bundle_gc_retention_time';
  for (const standard of [30, 33.6, 35.1, 36.6]) {
    const inputs = { slope: 1.02, intercept: -0.4, standard };
    expect(await installedBundles().request({ operation, inputs })).toEqual({
      operation,
      revision: expect.any(String),
      inputHash: expect.any(String),
      executionAuthorized: false,
      output: { sample: retentionForward(inputs, standard) },
    });
  }
  expect(
    await installedBundles().request({ operation, inputs: { standard: 30, slope: 0, intercept: 0 } }),
  ).toMatchObject({ executionAuthorized: false, diagnostics: [{ code: 'positive_slope' }] });
});
