import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify, parse } from 'yaml';
import { initializeApp, createServer, type AppContext } from '../../server.js';
import type { FastifyInstance } from 'fastify';
import { hashPassword } from '../../security/CredentialStore.js';
import { loadConfig } from '../../config/loader.js';

describe('policy bundle authorization through the production server', () => {
  let root: string;
  let app: FastifyInstance;
  let ctx: AppContext;
  let adminToken: string;
  const previousConfig = process.env.CONFIG_PATH;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'cl-qms-auth-'));
    const configPath = join(root, 'config.yaml');
    await writeFile(configPath, stringify({
      server: { port: 3398, host: '127.0.0.1', dataDir: join(root, 'data'), workspaceDir: join(root, 'workspaces') },
      schemas: { source: 'bundled', bundledDir: './schema' },
      execution: { mode: 'local' },
      repositories: [{ id: 'main', default: true, mode: 'embedded-git', git: { url: '', branch: 'main', auth: { type: 'none' } },
        namespace: { baseUri: 'http://localhost:3398/records/', prefix: 'qms-test' }, jsonld: { context: 'default' },
        sync: { mode: 'manual', autoCommit: true, autoPush: false }, records: { directory: 'records' } }],
      lab: { policyBundleId: 'POL-SANDBOX', materialTracking: { mode: 'relaxed', allowAdHocEventInstances: true } },
    }));
    // initializeApp permits a fallback on malformed configuration. Refuse it
    // before initialization so an invalid fixture can never reach user data.
    const loaded = await loadConfig({ configPath });
    expect(loaded.server.dataDir).toBe(join(root, 'data'));
    process.env.CONFIG_PATH = configPath;
    const worktree = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../');
    ctx = await initializeApp(worktree, { port: 3398, host: '127.0.0.1' });
    const created = await ctx.store.create({ envelope: {
      recordId: 'USR-LOCAL-ADMIN', schemaId: 'https://computable-lab.com/schema/computable-lab/user.schema.yaml',
      payload: { kind: 'user', recordId: 'USR-LOCAL-ADMIN', username: 'local-admin', displayName: 'Fixture admin', email: 'admin@example.invalid', status: 'active' },
    } });
    expect(created.success, JSON.stringify(created)).toBe(true);
    expect((await ctx.localIdentityService.resolveRequestUser({ headers: {} } as never)).userId).toBe('USR-LOCAL-ADMIN');
    adminToken = await ctx.sessionStore.create('USR-LOCAL-ADMIN');
    app = await createServer(ctx, { port: 3398, host: '127.0.0.1' });
  }, 120000);
  afterAll(async () => {
    await app?.close();
    if (previousConfig === undefined) delete process.env.CONFIG_PATH;
    else process.env.CONFIG_PATH = previousConfig;
    if (root) await rm(root, { recursive: true, force: true });
  });

  const routes = ['/api/config', '/api/settings/lab'];
  const payloadFor = (route: string, id: string) => route === '/api/config' ? { lab: { policyBundleId: id } } : { policyBundleId: id };
  for (const route of routes) {
    for (const [name, headers] of [
      ['absent identity', {}], ['empty identity', { 'x-user-id': '' }],
      ['invalid session', { 'x-cl-session': 'cl-sess-invalid' }],
      ['invalid session with an admin header', { 'x-cl-session': 'cl-sess-invalid', 'x-user-id': 'USR-LOCAL-ADMIN' }],
    ] as const) {
      it(`${route} rejects ${name} without changing the file or auditing a change`, async () => {
        const before = await readFile(join(root, 'config.yaml'), 'utf8');
        const audits = await ctx.store.list({ kind: 'audit-event' });
        const response = await app.inject({ method: 'PATCH', url: route, headers, payload: payloadFor(route, 'POL-REGULATED') });
        expect(response.statusCode).toBe(403);
        expect(await readFile(join(root, 'config.yaml'), 'utf8')).toBe(before);
        expect(await ctx.store.list({ kind: 'audit-event' })).toHaveLength(audits.length);
      });
    }
    it(`${route} accepts a valid admin session and updates the same-process settings and file`, async () => {
      const response = await app.inject({ method: 'PATCH', url: route, headers: { 'x-cl-session': adminToken }, payload: payloadFor(route, 'POL-TRACKED') });
      expect(response.statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/api/settings/lab' })).json().policyBundleId).toBe('POL-TRACKED');
      expect(parse(await readFile(join(root, 'config.yaml'), 'utf8')).lab.policyBundleId).toBe('POL-TRACKED');
    });
  }
  it('rejects a closed bootstrap header through both routes while retaining session access', async () => {
    await ctx.credentialStore.setVerifier('USR-LOCAL-ADMIN', hashPassword('fixture-password'));
    for (const route of routes) {
      const response = await app.inject({ method: 'PATCH', url: route, headers: { 'x-user-id': 'USR-LOCAL-ADMIN' }, payload: payloadFor(route, 'POL-REGULATED') });
      expect(response.statusCode).toBe(403);
    }
    expect(ctx.appConfig?.lab?.policyBundleId).toBe('POL-TRACKED');
  });
  it('rejects a valid session belonging to a non-admin through both routes', async () => {
    const created = await ctx.store.create({ envelope: {
      recordId: 'USR-OPERATOR', schemaId: 'https://computable-lab.com/schema/computable-lab/user.schema.yaml',
      payload: { kind: 'user', recordId: 'USR-OPERATOR', username: 'operator', displayName: 'Fixture operator', email: 'operator@example.invalid', status: 'active' },
    } });
    expect(created.success).toBe(true);
    const token = await ctx.sessionStore.create('USR-OPERATOR');
    for (const route of routes) {
      const response = await app.inject({ method: 'PATCH', url: route, headers: { 'x-cl-session': token }, payload: payloadFor(route, 'POL-REGULATED') });
      expect(response.statusCode).toBe(403);
    }
    expect(ctx.appConfig?.lab?.policyBundleId).toBe('POL-TRACKED');
  });
});
