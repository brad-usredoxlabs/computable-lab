/**
 * Phase A — the surfaces registry is validated by Ajv (rule #3: Ajv is the
 * single validation authority) and the registry itself is the membership
 * test (no hardcoded id allow-list in TS).
 *
 * RED behaviors:
 *  1. A fixture registry with a duplicate id must FAIL validation (today the
 *     hand-rolled loader accepts duplicates).
 *  2. A fixture registry with an unknown-format id must FAIL Ajv validation.
 *  3. A fixture registry with a required field missing must FAIL Ajv.
 *  4. An arbitrary 9th valid surface must LOAD and be served by
 *     GET /api/surfaces (today the hardcoded allow-list rejects it).
 *  5. The shipped registry contains every legacy app surface (A3).
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { loadDefaultSurfacesRegistry, loadSurfacesRegistry } from './surfaces.js';
import { registerSurfacesRoutes } from '../api/routes/surfaces.js';
import type { AppContext } from '../server.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_DIR = resolve(join(__dirname, '../../../schema'));
import { resolve } from 'node:path';

const SURFACE_SCHEMA_PATH = join(SCHEMA_DIR, 'registry/surfaces/surfaces.schema.yaml');

/** Write a fixture registry into a temp schemaDir (schema + surfaces.yaml). */
function fixtureSchemaDir(surfacesYaml: string): string {
  const root = mkdtempSync(join(tmpdir(), 'surfaces-fixture-'));
  const dir = join(root, 'registry/surfaces');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'surfaces.schema.yaml'), readFileSync(SURFACE_SCHEMA_PATH, 'utf8'));
  writeFileSync(join(dir, 'surfaces.yaml'), surfacesYaml);
  return root;
}

function registryDoc(entries: string): string {
  return `version: 1\nsurfaces:\n${entries}`;
}

const GOOD_ENTRY = (id: string): string =>
  `  - id: ${id}\n    label: "Surface ${id}"\n    path: "/${id}"\n`;

describe('surfaces registry — Ajv validation', () => {
  it('ships a surfaces.schema.yaml discoverable by the schema loader ($id set)', () => {
    const raw = readFileSync(SURFACE_SCHEMA_PATH, 'utf8');
    expect(raw).toMatch(/\$id/);
  });

  it('rejects a registry with a duplicate id', () => {
    const dir = fixtureSchemaDir(registryDoc(GOOD_ENTRY('alpha') + GOOD_ENTRY('alpha')));
    expect(() => loadDefaultSurfacesRegistry(dir)).toThrow(/alpha/);
  });

  it('rejects an unknown-format id (Ajv pattern ^[a-z][a-z0-9-]*$)', () => {
    const dir = fixtureSchemaDir(registryDoc(GOOD_ENTRY('Bad_Id')));
    expect(() => loadDefaultSurfacesRegistry(dir)).toThrow();
  });

  it('rejects a surface missing a required field (path)', () => {
    const dir = fixtureSchemaDir(
      registryDoc('  - id: alpha\n    label: "Surface alpha"\n'),
    );
    expect(() => loadDefaultSurfacesRegistry(dir)).toThrow();
  });

  it('rejects an unknown property on a surface entry', () => {
    const dir = fixtureSchemaDir(
      registryDoc(GOOD_ENTRY('alpha') + '    bogusField: true\n'),
    );
    expect(() => loadDefaultSurfacesRegistry(dir)).toThrow();
  });

  it('loads a fixture registry with an arbitrary 9th valid surface', () => {
    const dir = fixtureSchemaDir(
      registryDoc(
        GOOD_ENTRY('alpha') +
          GOOD_ENTRY('beta') +
          `  - id: widget-lab\n    label: "Widget Lab"\n    path: "/widget-lab/:widgetId"\n    objectTypes: [widget]\n    selectableKinds: [widget]\n    aiRole: "widget wrangling"\n`,
      ),
    );
    const registry = loadDefaultSurfacesRegistry(dir);
    expect(registry.get('widget-lab')).toMatchObject({
      id: 'widget-lab',
      label: 'Widget Lab',
      path: '/widget-lab/:widgetId',
      objectTypes: ['widget'],
      selectableKinds: ['widget'],
      aiRole: 'widget wrangling',
    });
    expect(registry.list()).toHaveLength(3);
  });

  it('loadSurfacesRegistry(path) validates the file at an explicit path', () => {
    const dir = fixtureSchemaDir(registryDoc(GOOD_ENTRY('alpha')));
    const registry = loadSurfacesRegistry(join(dir, 'registry/surfaces/surfaces.yaml'));
    expect(registry.get('alpha')).not.toBeNull();
  });
});

describe('GET /api/surfaces serves registry-declared surfaces', () => {
  it('serves an arbitrary surface that no TS allow-list knows', async () => {
    const dir = fixtureSchemaDir(
      registryDoc(GOOD_ENTRY('alpha') + `  - id: widget-lab\n    label: "Widget Lab"\n    path: "/widget-lab/:widgetId"\n`),
    );
    const app = Fastify();
    const ctx = { schemaDir: dir } as unknown as AppContext;
    registerSurfacesRoutes(app, ctx);
    const res = await app.inject({ method: 'GET', url: '/surfaces' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { surfaces: Array<{ id: string; objectTypes: string[] }> };
    expect(body.surfaces.map((s) => s.id)).toEqual(expect.arrayContaining(['alpha', 'widget-lab']));
    await app.close();
  });
});

describe('shipped registry — supported app surfaces', () => {
  const registry = loadDefaultSurfacesRegistry(SCHEMA_DIR);

  it('keeps the original 8 surfaces', () => {
    const ids = registry.list().map((s) => s.id);
    expect(ids).toEqual(
      expect.arrayContaining(['find', 'run-plan', 'run-design', 'run-execute', 'results', 'analysis', 'knowledge', 'project']),
    );
  });

  it('registers the current workspace and collection surfaces', () => {
    expect(registry.list().map((s) => s.id)).toEqual(expect.arrayContaining([
      'protocol-workbench', 'material-acquisition', 'formulation-create', 'ingestion',
      'paper-intake', 'protocol-review', 'protocol-handoff', 'record-create',
    ]));
  });

  it('maps run execution to the run workspace', () => {
    const spec = registry.get('run-execute');
    expect(spec?.label).toBe('Run · Execute');
    expect(spec?.path).toBe('/runs/:runId');
    expect(spec?.objectTypes).toContain('run');
  });

  it('every declared surface has label + path starting with /', () => {
    for (const spec of registry.list()) {
      expect(spec.label.length).toBeGreaterThan(0);
      expect(spec.path.startsWith('/')).toBe(true);
      for (const p of spec.paths ?? []) expect(p.startsWith('/')).toBe(true);
    }
  });
});
