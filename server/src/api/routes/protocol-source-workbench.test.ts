import Fastify from 'fastify';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { recordHarness, create } from '../../contracts/recordHarness.js';
import { registerProtocolSourceWorkbenchRoutes } from './protocol-source-workbench.js';
import type { VendorSearchHandlers } from '../handlers/VendorSearchHandlers.js';
import type { AppContext } from '../../server.js';

let h: Awaited<ReturnType<typeof recordHarness>>;
let app: ReturnType<typeof Fastify>;
let download: ReturnType<typeof vi.fn>;
beforeEach(async () => {
  h = await recordHarness();
  const run = await create(h.ctx, 'run', { kind: 'run', recordId: 'RUN-ONE', title: 'Target run', status: 'planned' });
  await h.ctx.authorizationService.ensureOwnerPolicy(run, 'USR-CONTRACT');
  h.ctx.localIdentityService = { resolveRequestUser: async (request: { headers: Record<string, string> }) => ({ userId: request.headers['x-user-id'] ?? null, isSystem: false }) } as unknown as AppContext['localIdentityService'];
  download = vi.fn(async () => {
    const source = await create(h.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: 'VPDF-ONE', title: 'Source', state: 'ingested', source: { engine: 'exa', url: 'https://vendor.example/doc.pdf', ingestedAt: '2026-11-18T00:00:00Z' } });
    return { recordedArtifact: { recordId: source.recordId } };
  });
  app = Fastify();
  registerProtocolSourceWorkbenchRoutes(app, h.ctx, { acquireGraphLemurPdfSource: download, ingestGraphLemurPdfUpload: download } as unknown as VendorSearchHandlers);
});
afterEach(async () => { await app.close(); await h.close(); });
const headers = { 'x-user-id': 'USR-CONTRACT' };
const payload = { method: 'url', url: 'https://vendor.example/doc.pdf' };
it('validates the source request through Ajv before acquisition', async () => {
  for (const body of [{ method: 'url', url: 'file:///etc/passwd' }, { method: 'upload', fileName: 'x.pdf' }, { ...payload, runId: 'RUN-OTHER' }]) {
    expect((await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-source', headers, payload: body })).statusCode).toBe(400);
  }
  expect(download).not.toHaveBeenCalled();
});
it('requires a resolved actor and a visible real run', async () => {
  expect((await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-source', payload })).statusCode).toBe(401);
  expect((await app.inject({ method: 'POST', url: '/runs/MISSING/protocol-source', headers, payload })).statusCode).toBe(404);
  expect((await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-source', headers: { 'x-user-id': 'USR-OTHER' }, payload })).statusCode).toBe(404);
  expect(download).not.toHaveBeenCalled();
});
it('persists and replays the selected source without modifying the run or creating a protocol', async () => {
  const before = await h.ctx.store.get('RUN-ONE');
  const response = await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-source', headers, payload });
  expect(response.statusCode).toBe(200);
  expect(response.json().workbench).toMatchObject({ runId: 'RUN-ONE', status: 'ready', sourceId: 'VPDF-ONE' });
  expect((await app.inject({ method: 'GET', url: '/runs/RUN-ONE/protocol-source', headers })).json().workbench.sourceId).toBe('VPDF-ONE');
  expect((await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-source', headers, payload })).statusCode).toBe(200);
  expect(download).toHaveBeenCalledTimes(1);
  expect((await h.ctx.store.get('RUN-ONE'))?.payload).toEqual(before?.payload);
  expect(await h.ctx.store.list({ kind: 'protocol' })).toEqual([]);
});
