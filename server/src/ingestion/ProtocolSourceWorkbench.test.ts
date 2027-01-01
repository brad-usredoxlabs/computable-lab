import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recordHarness, create } from '../contracts/recordHarness.js';
import { ProtocolSourceWorkbench, WORKBENCH_SCHEMA, type SourceRequest } from './ProtocolSourceWorkbench.js';
import { createHash } from 'node:crypto';

let harness: Awaited<ReturnType<typeof recordHarness>>;
beforeEach(async () => { harness = await recordHarness(); });
afterEach(async () => { await harness.close(); });
const request: SourceRequest = { method: 'url', url: 'https://vendor.example/manual.pdf', query: 'lipid staining' };
async function source() {
  return create(harness.ctx, 'vendor-pdf', {
    kind: 'vendor-pdf', recordId: 'VPDF-ABC123', title: 'Vendor manual', state: 'ingested',
    source: { engine: 'exa', url: request.url, ingestedAt: '2026-11-18T12:00:00Z' },
    file: { file_name: 'manual.pdf', media_type: 'application/pdf', stored_path: 'documents/manual.pdf', sha256: 'a'.repeat(64) },
    extractedText: [{ pageNumber: 1, text: 'Source text' }],
  });
}
function service() { return new ProtocolSourceWorkbench(harness.ctx.store); }
it('loads the workbench schema and native UI specification through the normal registries', () => {
  expect(harness.ctx.schemaRegistry.getById(WORKBENCH_SCHEMA)).toBeDefined();
  expect(harness.ctx.uiSpecLoader.get(WORKBENCH_SCHEMA)?.form?.sections?.[0]?.fields.map(field => field.path)).toEqual(['$.runId', '$.status', '$.sourceId']);
});
it('replays a completed acquisition after service restart without another download', async () => {
  const acquire = vi.fn(async () => { await source(); return { recordedArtifact: { recordId: 'VPDF-ABC123' } }; });
  const saved = await service().acquire('USR-CONTRACT', 'RUN-ONE', request, acquire);
  expect(saved.status).toBe('ready');
  const restarted = service();
  expect((await restarted.get('USR-CONTRACT', 'RUN-ONE'))?.sourceId).toBe('VPDF-ABC123');
  expect((await restarted.acquire('USR-CONTRACT', 'RUN-ONE', request, acquire)).sourceId).toBe('VPDF-ABC123');
  expect(acquire).toHaveBeenCalledTimes(1);
  expect(await restarted.get('USR-OTHER', 'RUN-ONE')).toBeNull();
});
it('joins concurrent retries and rejects a different selection while acquiring', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const acquire = vi.fn(async () => { await gate; await source(); return { recordedArtifact: { recordId: 'VPDF-ABC123' } }; });
  const workbench = service();
  const first = workbench.acquire('USR-CONTRACT', 'RUN-ONE', request, acquire);
  const second = workbench.acquire('USR-CONTRACT', 'RUN-ONE', request, acquire);
  await expect(workbench.acquire('USR-CONTRACT', 'RUN-ONE', { ...request, url: 'https://other.example/doc.pdf' }, acquire)).rejects.toThrow('already in progress');
  release();
  expect((await first).sourceId).toBe('VPDF-ABC123');
  expect((await second).sourceId).toBe('VPDF-ABC123');
  expect(acquire).toHaveBeenCalledTimes(1);
});
it('retains a failed selection, then recovers a document written before the receipt', async () => {
  const workbench = service();
  expect((await workbench.acquire('USR-CONTRACT', 'RUN-ONE', request, async () => { await source(); throw new Error('Disconnected after saving document'); })).status).toBe('failed');
  const retry = vi.fn(async () => { throw new Error('must not fetch again'); });
  const saved = await service().acquire('USR-CONTRACT', 'RUN-ONE', request, retry);
  expect(saved.sourceId).toBe('VPDF-ABC123');
  expect(retry).not.toHaveBeenCalled();
});
it('keeps a blocked download selected for same-source upload without selecting Exa fallback text', async () => {
  const saved = await service().acquire('USR-CONTRACT', 'RUN-ONE', request, async () => ({
    recordedArtifact: { recordId: 'VPDF-FALLBACK' }, diagnostics: [{ code: 'EXA_TEXT_FALLBACK', message: 'Vendor blocked download' }],
  }));
  expect(saved.status).toBe('needs-upload');
  expect(saved.selection.url).toBe(request.url);
  expect(saved.sourceId).toBeUndefined();
});

it('replays an upload by content hash and stores no copy of its base64 bytes in the checkpoint', async () => {
  const bytes = Buffer.from('Source upload text');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const id = `VPDF-${sha256.slice(0, 12).toUpperCase()}`;
  const uploaded: SourceRequest = { method: 'upload', fileName: 'source.txt', contentBase64: bytes.toString('base64') };
  const acquire = vi.fn(async () => {
    await create(harness.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: id, title: 'Local source', state: 'ingested', source: { engine: 'upload', ingestedAt: '2026-11-18T12:00:00Z' }, file: { file_name: 'source.txt', media_type: 'text/plain', sha256, stored_path: 'documents/source.txt' } });
    return { recordedArtifact: { recordId: id } };
  });
  const saved = await service().acquire('USR-CONTRACT', 'RUN-ONE', uploaded, acquire);
  expect(saved).toMatchObject({ status: 'ready', sourceId: id, selection: { method: 'upload', sha256 } });
  expect(saved.selection).not.toHaveProperty('contentBase64');
  expect((await service().acquire('USR-CONTRACT', 'RUN-ONE', { ...uploaded, fileName: 'renamed.txt' }, acquire)).sourceId).toBe(id);
  expect(acquire).toHaveBeenCalledTimes(1);
});

it('recovers a saved upload after interruption using its hash without requiring a source URL', async () => {
  const bytes = Buffer.from('Interrupted upload');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const id = `VPDF-${sha256.slice(0, 12).toUpperCase()}`;
  await create(harness.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: id, title: 'Upload', state: 'ingested', source: { engine: 'upload', ingestedAt: '2026-11-18T12:00:00Z' }, file: { file_name: 'source.txt', media_type: 'text/plain', sha256, stored_path: 'documents/source.txt' } });
  const acquire = vi.fn(async () => { throw new Error('must not reacquire'); });
  const saved = await service().acquire('USR-CONTRACT', 'RUN-ONE', { method: 'upload', fileName: 'source.txt', contentBase64: bytes.toString('base64') }, acquire);
  expect(saved.sourceId).toBe(id);
  expect(acquire).not.toHaveBeenCalled();
});

it('does not replay a source whose read permission has been revoked', async () => {
  await service().acquire('USR-CONTRACT', 'RUN-ONE', request, async () => { await source(); return { recordedArtifact: { recordId: 'VPDF-ABC123' } }; });
  const denied = new ProtocolSourceWorkbench(harness.ctx.store, async () => false);
  const restored = await denied.get('USR-CONTRACT', 'RUN-ONE');
  expect(restored).toMatchObject({ status: 'failed' });
  expect(restored?.sourceId).toBeUndefined();
});

it('reuses a visible document without a download and keeps the checkpoint on denied reuse', async () => {
  await source()
  const input: SourceRequest = {method:'existing',existingId:'VPDF-ABC123'}
  const download = vi.fn()
  const owner = service()
  const saved = await owner.acquire('USR-CONTRACT','RUN-ONE',input,download)
  expect(saved).toMatchObject({status:'ready',sourceId:input.existingId})
  const denied = new ProtocolSourceWorkbench(harness.ctx.store, async () => false)
  await expect(denied.acquire('USR-OTHER','RUN-TWO',input,download)).rejects.toThrow(/unavailable/)
  expect(await denied.get('USR-OTHER','RUN-TWO')).toBeNull()
  expect(await owner.get('USR-CONTRACT','RUN-ONE')).toEqual(saved)
  expect(download).not.toHaveBeenCalled()
})
