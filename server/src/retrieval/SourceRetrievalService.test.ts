import { describe, it, expect, vi } from 'vitest';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import {gitCommand} from '../repo/GitObjectRepository.js';
import { recordHarness, create } from '../contracts/recordHarness.js';
import { IndexManager } from '../index/IndexManager.js';
import { SourceReadService, withReadActor } from '../security/SourceReadService.js';
import { RecordRevisionService, contentHash, token } from '../revisions/RecordRevisionService.js';
import { createSourceRetrievalService } from './SourceRetrievalService.js';
import { createGraphQueryService } from '../graph-query/service.js';
import { JsonLdIndex } from '../jsonld-index/index.js';
import { JsonLdProjector } from '../jsonld/JsonLdProjector.js';
import type { SourcePin } from '../provenance/ActionContext.js';
const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);
async function fixture() {
    const h = await recordHarness();
    const empty = join(h.root, 'empty');
    await mkdir(empty);
    const metadata = new IndexManager(h.ctx.repoAdapter, { cachePath: join(h.root, 'metadata.sqlite') });
    await metadata.rebuild(empty);
    const reads = new SourceReadService(h.ctx.store, metadata);
    const jsonLd = new JsonLdIndex({ dbPath: join(h.root, 'jsonld.sqlite') }), projector = new JsonLdProjector();
    const graph = await createGraphQueryService({ ...h.ctx, indexManager: metadata, sourceReads: reads, jsonLdIndex: jsonLd });
    const service = createSourceRetrievalService({ ...h.ctx, indexManager: metadata, sourceReads: reads, graphQueryService: graph }, join(h.root, 'passages.sqlite'));
    const refresh = async () => { await metadata.rebuild(empty); for (const entry of await metadata.query({})) {
        const record = !['analysis-output-artifact', 'sequence', 'sequence-record'].includes(entry.kind ?? '') ? await h.ctx.store.get(entry.recordId) : { recordId: entry.recordId, schemaId: entry.schemaId, payload: { kind: entry.kind, title: entry.title } };
        if (record)
            jsonLd.upsert(projector.project(record));
    } await graph.rebuild(); await service.rebuild(); };
    return { ...h, metadata, reads, service, refresh, async close() { await service.close(); await graph.close(); jsonLd.close(); metadata.close(); await h.close(); } };
}
const document = (id: string, body: string) => ({ kind: 'controlled-document', id, title: 'GC solvent SOP', state: 'draft', lifecycleId: 'document-controlled-signing', body });
async function saveDoc(f: Awaited<ReturnType<typeof fixture>>, id: string, body: string) {
    const doc = await create(f.ctx, 'controlled-document', document(id, body));
    await f.ctx.authorizationService.ensureOwnerPolicy(doc, 'USR-CONTRACT');
    return doc;
}
describe('authorized versioned passage retrieval', () => {
    it('discovers decimals and phrases, reopens exact committed text after edits, and never publishes while reading', async () => {
        const f = await fixture();
        try {
            let doc = await saveDoc(f, 'DOC-PASSAGES', '<h2 id="solvent">Solvent</h2><p>Exclude 4.22 through 6.85 min.</p>');
            await f.refresh();
            const before = await f.ctx.repoAdapter.captureSnapshot!();
            const found = await asOwner(() => f.service.search({ query: '"4.22 through 6.85"' }));
            expect(found.hits.length).toBeGreaterThan(0);
            expect(found.completeness).toBe('complete');
            const citation = found.hits[0]!.citation;
            expect(citation.locator.kind).toBe('record-commit');
            expect(await asOwner(() => f.service.readSource({ locator: citation.locator }))).toMatchObject({ excerpt: citation.excerpt });
            expect(await f.ctx.repoAdapter.captureSnapshot!()).toEqual(before);
            const result = await f.ctx.store.update({ envelope: { ...doc, payload: document(doc.recordId, 'Exclude 5.00 to 7.00 min.') }, expectedSha: token(doc)! });
            expect(result.success).toBe(true);
            await f.refresh();
            expect((await asOwner(() => f.service.search({ query: '6.85' }))).hits).toEqual([]);
            const historic = await asOwner(() => f.service.readSource({ locator: citation.locator }));
            expect(historic.excerpt).toContain('6.85');
            expect(historic.sourceState).toBe('historical');
            expect((await asOwner(() => f.service.search({ query: '5.00' }))).hits.length).toBeGreaterThan(0);
            await expect(withReadActor({ userId: 'USR-OTHER' }, () => f.service.readSource({ locator: citation.locator }))).rejects.toThrow('Source unavailable');
            expect(JSON.stringify(await withReadActor({ userId: 'USR-OTHER' }, () => f.service.search({ query: 'solvent' })))).not.toContain('DOC-PASSAGES');
        }
        finally {
            await f.close();
        }
    }, 90000);
    it('searches actual action-bound revisions without substituting current text', async () => {
        const f = await fixture();
        try {
            let doc = await saveDoc(f, 'DOC-ACTION', 'Exclude 4.22 through 6.85 min.');
            const rev = await new RecordRevisionService(f.ctx.store).capture(doc, 'USR-CONTRACT', 'research-use');
            const pin: SourcePin = { kind: 'record', type: 'controlled-document', id: doc.recordId, revisionRef: { kind: 'record', type: 'record-revision', id: rev.recordId }, contentHash: contentHash(doc.payload) };
            const input = parse(await readFile(new URL('../../../test-prompts/provenance-retrieval-contracts.yaml', import.meta.url), 'utf8')).requests.chat;
            input.actor.id = 'USR-CONTRACT';
            const req = await create(f.ctx, 'action-request', input);
            await f.ctx.authorizationService.ensureOwnerPolicy(req, 'USR-CONTRACT');
            const reqRev = await new RecordRevisionService(f.ctx.store).capture(req, 'USR-CONTRACT', 'research-use');
            const reqPin = { kind: 'record', type: 'action-request', id: req.recordId, revisionRef: { kind: 'record', type: 'record-revision', id: reqRev.recordId }, contentHash: contentHash(req.payload) };
            await create(f.ctx, 'audit-event', { kind: 'audit-event', recordId: 'EVT-PASSAGES', actor: 'USR-CONTRACT', action: 'provenance_succeeded', subjectType: 'action', subjectId: 'ACT-PASSAGES', occurredAt: new Date().toISOString(), data: { schemaVersion: 1, requestRefs: [reqPin], operation: { component: 'source-test', id: 'inspect' }, inputs: [pin], outputs: [], execution: { kind: 'read-result', resultHash: contentHash('read fixture') } } });
            await f.ctx.store.update({ envelope: { ...doc, payload: document(doc.recordId, 'New solvent setting 5.00 min.') }, expectedSha: token(doc)! });
            await f.refresh();
            const linked = await asOwner(() => f.service.search({ query: '"synthetic standard"' }));
            expect(linked.hits.some(h => h.citation.locator.kind === 'record-commit' && h.citation.locator.recordId === doc.recordId && h.connections.some(c => c.relation === 'used_input'))).toBe(true);
            const result = await asOwner(() => f.service.search({ query: '6.85', version: { mode: 'action-bound', actionId: 'ACT-PASSAGES' } }));
            expect(result.hits.some(h => h.citation.locator.kind === 'record' && h.citation.locator.ref.id === pin.id)).toBe(true);
            expect(result.hits.every(h => h.citation.locator.kind === 'record')).toBe(true);
            expect((await asOwner(() => f.service.search({ query: '5.00', version: { mode: 'action-bound', actionId: 'ACT-PASSAGES' } }))).hits).toEqual([]);
            const old = result.hits.find(h => h.citation.locator.kind === 'record' && h.citation.locator.ref.id === pin.id)!.citation;
            const revisionEntry = (await f.metadata.query({})).find(e => e.recordId === rev.recordId)!;
            const revisionFile = await f.ctx.repoAdapter.getFile(revisionEntry.path);
            const removed = await f.ctx.repoAdapter.deleteFile({ path: revisionEntry.path, sha: revisionFile!.sha, message: 'Synthetic unavailable revision fixture' });
            expect(removed.success).toBe(true);
            await f.refresh();
            await expect(asOwner(() => f.service.readSource({ locator: old.locator }))).rejects.toThrow('Source unavailable');
            const missing = await asOwner(() => f.service.search({ query: '6.85', version: { mode: 'action-bound', actionId: 'ACT-PASSAGES' } }));
            expect(missing.gaps.some(g => g.diagnostic.code === 'version-unavailable')).toBe(true);
        }
        finally {
            await f.close();
        }
    }, 90000);
    it('resumes derived indexes, preserves redaction and diagnoses failed extraction without indexing signal bodies', async () => {
        const f = await fixture();
        try {
            await saveDoc(f, 'DOC-REDACT', 'Set 4.22 min; password=synthetic-secret');
            await create(f.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: 'VPDF-PASSAGES', title: 'Empty extracted PDF', state: 'ingested', source: { engine: 'upload', url: 'https://example.test/fixture.pdf', ingestedAt: new Date().toISOString() }, extractedText: [] });
            await f.refresh();
            const spy = vi.spyOn(f.ctx.store, 'get');
            const result = await asOwner(() => f.service.search({ query: '4.22' }));
            expect(JSON.stringify(result)).not.toContain('synthetic-secret');
            expect(result.completeness).toBe('partial');
            expect(result.gaps.some(g => g.diagnostic.code === 'extraction-unavailable')).toBe(true);
            expect(spy.mock.calls.every(([id]) => !id.startsWith('AOUT-'))).toBe(true);
            const citation = result.hits[0]!.citation;
            await expect(asOwner(() => f.service.readSource({ locator: { ...citation.locator, textHash: '0'.repeat(64) } }))).rejects.toThrow('Source unavailable');
            await expect(asOwner(() => f.service.readSource({locator: {...citation.locator, adapter: {...citation.locator.adapter, version: 'unavailable-version'}}}))).rejects.toThrow('Source unavailable');
            await expect(asOwner(() => f.service.search({ query: '4.22', cursor: Buffer.from('{}').toString('base64url') }))).rejects.toThrow(/cursor/i);
        }
        finally {
            await f.close();
        }
    }, 90000);
    it('reports unavailable original attachments and allows a sliced citation to reopen exactly', async () => {
        const f = await fixture();
        try {
            await create(f.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: 'VPDF-MISSING', title: 'Retained PDF text', state: 'extracted', source: { engine: 'upload', url: 'https://example.test/source.pdf', ingestedAt: new Date().toISOString() }, file: { file_name: 'source.pdf', media_type: 'application/pdf', stored_path: 'attachments/missing.pdf', sha256: contentHash('absent synthetic attachment') }, extractedText: [{ pageNumber: 4, text: 'Keep 4.22 through 6.85 min.' }] });
            await f.refresh();
            const found = await asOwner(() => f.service.search({ query: '6.85' }));
            const citation = found.hits[0]!.citation;
            const read = await asOwner(() => f.service.readSource({ locator: citation.locator, offset: 5, length: 10 }));
            expect(read.diagnostics?.some(d => d.code === 'unavailable-source')).toBe(true);
            expect((await asOwner(() => f.service.readSource({ locator: read.locator }))).excerpt).toBe(read.excerpt);
        }
        finally {
            await f.close();
        }
    }, 90000);
    it('resolves controlled aliases locally and follows recorded references to passages', async () => {
        const f = await fixture();
        try {
            const doc = await saveDoc(f, 'DOC-ALIASED', 'Exclude the solvent interval before integration.');
            await create(f.ctx, 'term', { kind: 'other', id: 'TERM-solvent-abcd', preferredLabel: 'Solvent settings', aliases: ['front cut'], status: 'active', root_ref: { kind: 'record', type: 'controlled-document', id: doc.recordId } });
            await f.refresh();
            const result = await asOwner(() => f.service.search({ query: 'front cut' }));
            expect(result.hits.some(h => h.citation.excerpt.includes('solvent interval') && h.connections.some(c => c.relation === 'refers_to'))).toBe(true);
        }
        finally {
            await f.close();
        }
    }, 90000);
    it('supports authorized pagination and invalidates a cursor after access changes', async () => {
        const f = await fixture();
        try {
            for (const id of ['DOC-PAGE-A', 'DOC-PAGE-B', 'DOC-PRIVATE'])
                await saveDoc(f, id, 'Keep 4.22 through 6.85 min.');
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-OTHER', username: 'other-reader', displayName: 'Other reader', email: 'other@example.test', status: 'active' });
            await f.refresh();
            const request = { query: '4.22', limit: 1 };
            const first = await asOwner(() => f.service.search(request));
            expect(first.nextCursor).toBeTruthy();
            const second = await asOwner(() => f.service.search({ ...request, cursor: first.nextCursor! }));
            expect(second.hits[0]?.citation.id).not.toBe(first.hits[0]?.citation.id);
            await expect(withReadActor({ userId: 'USR-OTHER' }, () => f.service.search({ ...request, cursor: first.nextCursor! }))).rejects.toThrow(/cursor/);
            const acl = (await f.ctx.store.list({ kind: 'access-policy' })).find(r => (r.payload as any).resourceRef.id === 'DOC-PAGE-A')!;
            const changed = await f.ctx.store.update({ envelope: { ...acl, payload: { ...acl.payload as object, ownerUserId: 'USR-OTHER' } }, expectedSha: token(acl)! });
            expect(changed.success).toBe(true);
            await f.refresh();
            await expect(asOwner(() => f.service.search({ ...request, cursor: first.nextCursor! }))).rejects.toThrow(/cursor/);
            const gone = await asOwner(() => f.service.search({ query: '4.22', scope: { recordIds: ['DOC-PAGE-A'] } }));
            expect(gone.hits).toEqual([]);
            expect(JSON.stringify(gone)).not.toContain('DOC-PAGE-A');
        }
        finally {
            await f.close();
        }
    }, 90000);
    it('backfills only admitted document fields and never opens numeric signal artifacts', async () => {
        const f = await fixture();
        try {
            await saveDoc(f, 'DOC-BOUNDED', 'Set 4.22 min.');
            await create(f.ctx, 'analysis-output-artifact', { kind: 'analysis-output-artifact', id: 'AOUT-BOUNDED', title: 'Numeric GC signal', runRef: { kind: 'record', type: 'analysis-run', id: 'ANR-SYNTHETIC' }, name: 'signal', dataKind: 'signal', inlineValue: { signal: new Array(100000).fill(42) } });
            await f.refresh();
            const entry = (await f.metadata.query({})).find(e => e.recordId === 'AOUT-BOUNDED')!;
            const original = f.ctx.repoAdapter.getFile.bind(f.ctx.repoAdapter);
            const read = vi.spyOn(f.ctx.repoAdapter, 'getFile');
            read.mockImplementation(async (path, snapshot) => { if (path === entry.path)
                throw new Error('Unbounded signal read'); return original(path, snapshot); });
            f.service.index.db.exec('DELETE FROM current_sources');
            await f.service.rebuild();
            expect((await asOwner(() => f.service.search({ query: '4.22' }))).hits.length).toBeGreaterThan(0);
            expect(read.mock.calls.some(([path]) => path === entry.path)).toBe(false);
        }
        finally {
            await f.close();
        }
    }, 90000);
    it('marks unindexed and oversized sources partial without opening a large source body', async () => {
        const f = await fixture();
        try {
            await saveDoc(f, 'DOC-LIMIT', 'x'.repeat(f.service.policy.maxSourceBytes + 1));
            await f.metadata.rebuild(join(f.root, 'empty'));
            const entry = (await f.metadata.query({})).find(e => e.recordId === 'DOC-LIMIT')!;
            const original = f.ctx.repoAdapter.getFile.bind(f.ctx.repoAdapter);
            const get = vi.spyOn(f.ctx.repoAdapter, 'getFile').mockImplementation(async (path, snapshot) => {
                if (path === entry.path) throw new Error('Oversized source body must not be opened');
                return original(path, snapshot);
            });
            const pending = await asOwner(() => f.service.search({query: 'x', scope: {recordIds: [entry.recordId]}}));
            expect(pending.completeness).toBe('partial');
            expect(pending.gaps.some(g => g.diagnostic.code === 'index-not-current')).toBe(true);
            await f.service.rebuild();
            const bounded = await asOwner(() => f.service.search({query: 'x', scope: {recordIds: [entry.recordId]}}));
            expect(bounded.completeness).toBe('partial');
            expect(bounded.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
            expect(get.mock.calls.some(([path]) => path === entry.path)).toBe(false);
        } finally { await f.close(); }
    }, 90000);

    it('rejects an existing Git object outside the published source history', async () => {
        const f = await fixture();
        try {
            await saveDoc(f, 'DOC-FORK', 'Published source text.');
            await f.refresh();
            const entry = (await f.metadata.query({})).find(e => e.recordId === 'DOC-FORK')!;
            const published = await f.ctx.repoAdapter.captureSnapshot!();
            const file = (await f.ctx.repoAdapter.getFile(entry.path))!;
            const update = await f.ctx.repoAdapter.updateFile({path: entry.path, sha: file.sha, content: file.content.replace('Published source text.', 'Unpublished fork text.'), message: 'Synthetic fork fixture'});
            expect(update.success).toBe(true);
            const fork = await f.ctx.repoAdapter.captureSnapshot!();
            const version = await f.service.versions.header(entry);
            await gitCommand(join(f.root, 'repository', 'repos', 'main.git'), ['update-ref', 'refs/heads/main', published.commit, fork.commit]);
            await expect(f.service.versions.committed(version)).rejects.toThrow('Source unavailable');
        } finally { await f.close(); }
    }, 90000);

});
