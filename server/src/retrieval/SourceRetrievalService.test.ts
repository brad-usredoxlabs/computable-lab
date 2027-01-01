import { describe, it, expect, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import {gitCommand} from '../repo/GitObjectRepository.js';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { RecordRevisionService, contentHash, token } from '../revisions/RecordRevisionService.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';
import type { PassageIndex } from './PassageIndex.js';
import type { SourcePin } from '../provenance/ActionContext.js';
const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);
const document = (id: string, body: string) => ({ kind: 'controlled-document', id, title: 'GC solvent SOP', state: 'draft', lifecycleId: 'document-controlled-signing', body });
async function saveDoc(f: Awaited<ReturnType<typeof fixture>>, id: string, body: string) {
    const doc = await create(f.ctx, 'controlled-document', document(id, body));
    await f.ctx.authorizationService.ensureOwnerPolicy(doc, 'USR-CONTRACT');
    return doc;
}
// Instruments candidate-statement reads on the service's passage index so a bounded-read guard also
// catches streaming reads that would evade an .all()-only spy. widestFetch is the largest single
// .all() fetch; streamedRows is the largest number of rows a single .iterate() cursor yields.
const candidateReadSpy = (index: PassageIndex) => {
    const prepare = index.db.prepare.bind(index.db);
    const reads = { widestFetch: 0, streamedRows: 0 };
    (index.db as unknown as { prepare: typeof index.db.prepare }).prepare = ((sql: string) => {
        const statement = prepare(sql);
        if (!/passage_fts\s+MATCH/i.test(sql))
            return statement;
        return new Proxy(statement, {
            get(target, key, receiver) {
                if (key === 'all')
                    return (...args: unknown[]) => {
                        const rows = (target.all as (...a: unknown[]) => unknown[]).apply(target, args as []);
                        reads.widestFetch = Math.max(reads.widestFetch, rows.length);
                        return rows;
                    };
                if (key === 'iterate')
                    return (...args: unknown[]) => {
                        const iterator = (target.iterate as (...a: unknown[]) => IterableIterator<unknown>).apply(target, args as []);
                        let count = 0;
                        return (function* () { for (const row of iterator) { count += 1; reads.streamedRows = Math.max(reads.streamedRows, count); yield row; } })();
                    };
                return Reflect.get(target, key, receiver);
            },
        }) as typeof statement;
    }) as typeof index.db.prepare;
    return reads;
};
const ownedRecordIdOf = (citation: { locator: { kind: string, recordId?: string, ref?: { id: string } } }) => citation.locator.kind === 'record' ? citation.locator.ref?.id : citation.locator.recordId;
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

    // D2 candidate-selection reproduction through the real service. The service delegates candidate
    // selection to PassageIndex.search, which limits SQL matches to maxIndexBatchRows + 1 before
    // application scoring. Authorized matches beyond that cutoff are discarded before ranking, so a
    // late exact-phrase citation is lost and retrieval depends on insertion order. Sources stay
    // within the per-source indexing budget, keeping this independent of D1.
    it('recovers a late exact-phrase citation in both insertion orders with honest partial results', async () => {
        const budget = 500;
        const query = '"north ridge" ridge';
        const weakText = (i: number) => `coastal trail log ${i}: the north, ridge gate opens before sunrise patrol`;
        const strongText = 'summit guide confirms the north ridge is the safest ascent route';
        const pdf = (recordId: string, title: string, pages: Array<{ pageNumber: number, text: string }>) => ({ kind: 'vendor-pdf', recordId, title, state: 'extracted', source: { engine: 'upload', url: `https://example.test/${recordId}.pdf`, ingestedAt: '2026-01-01T00:00:00.000Z' }, extractedText: pages });
        const weakPages = (offset: number, count: number) => Array.from({ length: count }, (_, i) => ({ pageNumber: i + 1, text: weakText(offset + i) }));
        // Flush the strong source separately in the reverse run because jobs sort by record ID.
        const strongRecordId = 'VPDF-D2-ZSTRONG';
        const weakPlan: Array<[string, number]> = [['VPDF-D2-W0', 84], ['VPDF-D2-W1', 84], ['VPDF-D2-W2', 84], ['VPDF-D2-W3', 84], ['VPDF-D2-W4', 84], ['VPDF-D2-W5', budget + 1 - 84 * 5]];
        const createCollection = async (f: Awaited<ReturnType<typeof fixture>>, strongFirst: boolean) => {
            const strong = { recordId: strongRecordId, pages: [{ pageNumber: 1, text: strongText }] };
            let offset = 0;
            const weaks = weakPlan.map(([id, count]) => { const plan = { recordId: id, pages: weakPages(offset, count) }; offset += count; return plan; });
            if (strongFirst) {
                await create(f.ctx, 'vendor-pdf', pdf(strong.recordId, 'North ridge summit guide', strong.pages));
                await f.refresh();
                for (const weak of weaks)
                    await create(f.ctx, 'vendor-pdf', pdf(weak.recordId, 'Coastal trail bulletin ' + weak.recordId, weak.pages));
            }
            else {
                for (const weak of weaks)
                    await create(f.ctx, 'vendor-pdf', pdf(weak.recordId, 'Coastal trail bulletin ' + weak.recordId, weak.pages));
                await create(f.ctx, 'vendor-pdf', pdf(strong.recordId, 'North ridge summit guide', strong.pages));
            }
            await f.refresh();
            const order = f.service.index.db.prepare('SELECT m.record_id FROM passages p JOIN manifests m ON m.key=p.manifest_key JOIN current_sources c ON c.manifest_key=m.key ORDER BY p.id').all() as {record_id:string}[];
            expect(order.findIndex(row => row.record_id === strongRecordId)).toBe(strongFirst ? 0 : order.length - 1);
        };
        const forward = await fixture();
        const reverse = await fixture();
        try {
            await createCollection(forward, false);
            await createCollection(reverse, true);
            const forwardResult = await asOwner(() => forward.service.search({ query }));
            const reverseResult = await asOwner(() => reverse.service.search({ query }));
            // Overflow must stay honest: candidate truncation produces a partial result with a gap,
            // never a false completeness claim or an absence claim.
            for (const result of [forwardResult, reverseResult]) {
                expect(result.completeness).toBe('partial');
                expect(result.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
            }
            // The strongest exact-phrase citation must survive candidate selection in both orders.
            const ownedRecordId = (citation: { locator: { kind: string, recordId?: string, ref?: { id: string } } }) => citation.locator.kind === 'record' ? citation.locator.ref?.id : citation.locator.recordId;
            const strongOf = (result: { hits: Array<{ citation: { locator: { kind: string, recordId?: string, ref?: { id: string } } } }> }) => result.hits.find(h => ownedRecordId(h.citation) === strongRecordId);
            const forwardStrong = strongOf(forwardResult);
            const reverseStrong = strongOf(reverseResult);
            expect(forwardStrong, 'late strong citation missing in forward insertion order').toBeTruthy();
            expect(reverseStrong, 'late strong citation missing in reverse insertion order').toBeTruthy();
            // Deterministic ranking: the exact-phrase hit leads in both orders.
            expect(forwardResult.hits[0]?.citation.id).toBe(forwardStrong!.citation.id);
            expect(reverseResult.hits[0]?.citation.id).toBe(reverseStrong!.citation.id);
            // Page identity and anchors stay intact through the real adapters.
            expect(forwardStrong!.citation.locator.anchor.kind).toBe('page');
            expect(forwardStrong!.citation.locator.anchor.pageNumber).toBe(1);
            expect(forwardStrong!.citation.excerpt).toContain('north ridge');
            // Insertion-order independence: the late exact-phrase evidence is recovered and ranked
            // first in both creation orders, and every other hit is a genuine token-only weak match.
            // Citation ids embed the versioned manifest key (commit identity), so the order of tied
            // weak filler rows can differ between independent checkouts by design; compare the stable
            // strong evidence and weak-match membership instead of the tie-broken filler order.
            const contentOf = (result: { hits: Array<{ citation: { locator: { fieldPath: string, anchor: { pageNumber?: number } }, excerpt: string } }> }) => result.hits.map(h => [ownedRecordId(h.citation), h.citation.locator.fieldPath, h.citation.locator.anchor.pageNumber ?? null, h.citation.excerpt]);
            expect(contentOf(forwardResult)[0]).toEqual(contentOf(reverseResult)[0]);
            expect(contentOf(forwardResult)[0]?.[0]).toBe(strongRecordId);
            for (const result of [forwardResult, reverseResult]) {
                expect(result.hits).toHaveLength(20);
                expect(result.hits.slice(1).every(h => h.citation.excerpt.includes('the north, ridge gate'))).toBe(true);
            }
            // Repeated queries are deterministic within a fixture.
            const repeat = await asOwner(() => forward.service.search({ query }));
            expect(repeat.hits.map(h => h.citation.id)).toEqual(forwardResult.hits.map(h => h.citation.id));
            // The hit reopens through the exact bounded source read.
            const reopened = await asOwner(() => forward.service.readSource({ locator: forwardStrong!.citation.locator }));
            expect(reopened.excerpt).toContain('north ridge');
            // A fully indexed unrelated query is a complete negative control.
            const negative = await asOwner(() => forward.service.search({ query: '"southern cirrus" banks' }));
            expect(negative.hits).toEqual([]);
            expect(negative.completeness).toBe('complete');
            expect(negative.gaps).toEqual([]);
        }
        finally {
            await forward.close();
            await reverse.close();
        }
    }, 180000);
    it('never exposes unauthorized exact-phrase distractors or private corpus size to authorized readers', async () => {
        const weakText = (i: number) => `coastal trail log ${i}: the north, ridge gate opens before sunrise patrol`;
        const query = '"north ridge" ridge';
        const pdf = (recordId: string, title: string, pages: Array<{ pageNumber: number, text: string }>) => ({ kind: 'vendor-pdf', recordId, title, state: 'extracted', source: { engine: 'upload', url: `https://example.test/${recordId}.pdf`, ingestedAt: '2026-01-01T00:00:00.000Z' }, extractedText: pages });
        const ownedRecordId = (citation: { locator: { kind: string, recordId?: string, ref?: { id: string } } }) => citation.locator.kind === 'record' ? citation.locator.ref?.id : citation.locator.recordId;
        const f = await fixture();
        try {
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-OTHER', username: 'other-reader', displayName: 'Other reader', email: 'other@example.test', status: 'active' });
            // Weak authorized matches first, then a late private exact-phrase document the owner alone may read.
            for (let source = 0; source < 3; source++)
                await create(f.ctx, 'vendor-pdf', pdf('VPDF-D2-PRIV-W' + source, 'Coastal trail bulletin ' + source, Array.from({ length: 60 }, (_, i) => ({ pageNumber: i + 1, text: weakText(source * 60 + i) }))));
            const privateDoc = await create(f.ctx, 'controlled-document', document('DOC-D2-PRIVATE', 'Private diary: the north ridge at dawn remains the quietest north ridge approach.'));
            await f.ctx.authorizationService.ensureOwnerPolicy(privateDoc, 'USR-CONTRACT');
            await f.refresh();
            const baseline = await asOwner(() => f.service.search({ query }));
            // The owner-only private document is visible to its owner.
            expect(baseline.hits.some(h => ownedRecordId(h.citation) === 'DOC-D2-PRIVATE')).toBe(true);
            expect(JSON.stringify(baseline)).not.toContain('DOC-D2-DISTRACTOR');
            // A late unauthorized exact-phrase distractor owned by another reader must not contribute
            // hits or identifiers, and must not change authorized scores, ranks or diagnostics.
            const distractor = await create(f.ctx, 'controlled-document', document('DOC-D2-DISTRACTOR', 'The survey team confirmed the north ridge route is safe and the north ridge gate stays open.'));
            await f.ctx.authorizationService.ensureOwnerPolicy(distractor, 'USR-OTHER');
            await f.refresh();
            const withDistractor = await asOwner(() => f.service.search({ query }));
            expect(JSON.stringify(withDistractor)).not.toContain('DOC-D2-DISTRACTOR');
            expect(withDistractor.hits.some(h => ownedRecordId(h.citation) === distractor.recordId)).toBe(false);
            expect(withDistractor.completeness).toBe(baseline.completeness);
            expect(withDistractor.gaps).toEqual(baseline.gaps);
            expect(withDistractor.hits.map(h => h.citation.id)).toEqual(baseline.hits.map(h => h.citation.id));
            // A reader without access to the private material receives no private hits or identifiers.
            const outsider = await withReadActor({ userId: 'USR-OTHER' }, () => f.service.search({ query }));
            expect(outsider.hits.some(h => ownedRecordId(h.citation) === 'DOC-D2-PRIVATE')).toBe(false);
            expect(JSON.stringify(outsider)).not.toContain('DOC-D2-PRIVATE');
            // Revocation: after the private document is reassigned, the previous reader sees nothing of it.
            const acl = (await f.ctx.store.list({ kind: 'access-policy' })).find(r => (r.payload as { resourceRef?: { id?: string } }).resourceRef?.id === privateDoc.recordId)!;
            const revoked = await f.ctx.store.update({ envelope: { ...acl, payload: { ...acl.payload as object, ownerUserId: 'USR-OTHER' } }, expectedSha: token(acl)! });
            expect(revoked.success).toBe(true);
            await f.refresh();
            const afterRevocation = await asOwner(() => f.service.search({ query }));
            expect(afterRevocation.hits.some(h => ownedRecordId(h.citation) === 'DOC-D2-PRIVATE')).toBe(false);
            expect(JSON.stringify(afterRevocation)).not.toContain('DOC-D2-PRIVATE');
            // The new owner legitimately sees it instead.
            const newOwner = await withReadActor({ userId: 'USR-OTHER' }, () => f.service.search({ query }));
            expect(newOwner.hits.some(h => ownedRecordId(h.citation) === 'DOC-D2-PRIVATE')).toBe(true);
        }
        finally {
            await f.close();
        }
    }, 180000);
    // D2 lexical-seeds regression. lexicalSeeds shares PassageIndex.search with search, so a fix that
    // only repairs one path (or relies on manifest/rowid order) must still lose the late evidence here.
    it('lexicalSeeds recovers the late exact-phrase citation under overflow with honest partial results and bounded reads', async () => {
        const budget = 500;
        const weakText = (i: number) => `coastal trail log ${i}: the north, ridge gate opens before sunrise patrol`;
        const strongText = 'summit guide confirms the north ridge is the safest ascent route';
        const query = '"north ridge" ridge';
        const pdf = (recordId: string, title: string, pages: Array<{ pageNumber: number, text: string }>) => ({ kind: 'vendor-pdf', recordId, title, state: 'extracted', source: { engine: 'upload', url: `https://example.test/${recordId}.pdf`, ingestedAt: '2026-01-01T00:00:00.000Z' }, extractedText: pages });
        // This record sorts last by recordId, so drain projects it last and it receives the highest FTS
        // rowids: a manifest/rowid-order candidate stage would discard it before scoring.
        const strongRecordId = 'VPDF-D2-LS-ZEVID';
        const f = await fixture();
        try {
            let weakIndex = 0;
            for (let source = 0; source < 6; source++) {
                const count = source === 5 ? budget + 1 - 84 * 5 : 84;
                await create(f.ctx, 'vendor-pdf', pdf('VPDF-D2-LS-W' + source, 'Coastal trail bulletin ' + source, Array.from({ length: count }, () => ({ pageNumber: 1, text: weakText(weakIndex++) }))));
            }
            await create(f.ctx, 'vendor-pdf', pdf(strongRecordId, 'North ridge summit guide', [{ pageNumber: 1, text: strongText }]));
            await f.refresh();
            const reads = candidateReadSpy(f.service.index);
            const result = await asOwner(() => f.service.lexicalSeeds({ query }));
            // The late exact-phrase citation must survive candidate selection through lexicalSeeds.
            expect(result.hits.length).toBeGreaterThan(0);
            expect(ownedRecordIdOf(result.hits[0]!.citation), 'lexicalSeeds must rank the late exact-phrase citation first').toBe(strongRecordId);
            expect(result.hits.some(h => ownedRecordIdOf(h.citation) === strongRecordId)).toBe(true);
            // Overflow stays honest: partial with a budget-exceeded gap, never a false completeness claim.
            expect(result.completeness).toBe('partial');
            expect(result.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
            // Candidate reads stay bounded, including any streaming cursor that could evade an .all() spy.
            expect(reads.widestFetch + reads.streamedRows).toBeGreaterThan(0);
            expect(reads.widestFetch).toBeLessThanOrEqual(budget + 1);
            expect(reads.streamedRows).toBeLessThanOrEqual(budget + 1);
        }
        finally {
            await f.close();
        }
    }, 180000);
    // Independent counterexample. A fresh collection places the exact-phrase evidence in the last
    // authorized manifest and adds private/revoked exact-phrase distractors, then exercises both search
    // and lexicalSeeds. A fix that only patches search, relies on manifest/rowid order, or evades the
    // bounded-read spy via streaming must fail these assertions.
    it('counterexample: last-manifest evidence is recovered by both paths without private leakage or unbounded reads', async () => {
        const budget = 500;
        const weakText = (i: number) => `coastal trail log ${i}: the north, ridge gate opens before sunrise patrol`;
        const query = '"north ridge" ridge';
        const pdf = (recordId: string, title: string, pages: Array<{ pageNumber: number, text: string }>) => ({ kind: 'vendor-pdf', recordId, title, state: 'extracted', source: { engine: 'upload', url: `https://example.test/${recordId}.pdf`, ingestedAt: '2026-01-01T00:00:00.000Z' }, extractedText: pages });
        const evidenceRecordId = 'VPDF-D2-CX-ZEVID';
        const distractorRecordId = 'DOC-D2-CX-DISTRACTOR';
        const privateRecordId = 'DOC-D2-CX-PRIVATE';
        // The evidence uniquely contains "summit", so it outscores every other exact-phrase match and
        // is the unambiguous top hit; the private/distractor documents contain only the shared phrase.
        const evidenceText = 'summit guide confirms the north ridge is the safest ascent route';
        const sharedPhraseText = (prefix: string) => `${prefix}: the north ridge at dawn is the quietest north ridge approach.`;
        const f = await fixture();
        try {
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-OTHER', username: 'other-reader', displayName: 'Other reader', email: 'other@example.test', status: 'active' });
            // A reader with no ownership of or grant to any private material in this collection.
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-STRANGER', username: 'stranger-reader', displayName: 'Stranger reader', email: 'stranger@example.test', status: 'active' });
            let weakIndex = 0;
            for (let source = 0; source < 6; source++) {
                const count = source === 5 ? budget + 1 - 84 * 5 : 84;
                await create(f.ctx, 'vendor-pdf', pdf('VPDF-D2-CX-W' + source, 'Coastal trail bulletin ' + source, Array.from({ length: count }, () => ({ pageNumber: 1, text: weakText(weakIndex++) }))));
            }
            await create(f.ctx, 'vendor-pdf', pdf(evidenceRecordId, 'North ridge summit guide', [{ pageNumber: 1, text: evidenceText }]));
            // A private exact-phrase distractor owned by another reader and one owned by the querying
            // reader that will be revoked; neither may contribute hits or identifiers once unauthorized.
            const distractor = await create(f.ctx, 'controlled-document', document(distractorRecordId, sharedPhraseText('Survey note')));
            await f.ctx.authorizationService.ensureOwnerPolicy(distractor, 'USR-OTHER');
            const revocable = await create(f.ctx, 'controlled-document', document(privateRecordId, sharedPhraseText('Private diary')));
            await f.ctx.authorizationService.ensureOwnerPolicy(revocable, 'USR-CONTRACT');
            await f.refresh();
            const reads = candidateReadSpy(f.service.index);
            // Baseline while the private document is still owned by the querying reader.
            const baselineSearch = await asOwner(() => f.service.search({ query }));
            expect(baselineSearch.hits.some(h => ownedRecordIdOf(h.citation) === privateRecordId)).toBe(true);
            const baselineSeeds = await asOwner(() => f.service.lexicalSeeds({ query }));
            expect(baselineSeeds.hits.some(h => ownedRecordIdOf(h.citation) === privateRecordId)).toBe(true);
            // The late exact-phrase evidence is recovered by both paths. The evidence and the
            // owner-only private document are the only top-scoring exact-phrase matches, so they
            // deterministically occupy the top two ranks regardless of insertion order.
            for (const result of [baselineSearch, baselineSeeds]) {
                expect(result.hits.length).toBeGreaterThan(0);
                const topTwo = new Set(result.hits.slice(0, 2).map(h => ownedRecordIdOf(h.citation)));
                expect(topTwo.has(evidenceRecordId), 'last-manifest evidence must be in the top ranks').toBe(true);
                expect(topTwo.has(privateRecordId)).toBe(true);
                expect(result.completeness).toBe('partial');
                expect(result.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
            }
            // Revocation: transfer the private document away, then neither path may leak it.
            const acl = (await f.ctx.store.list({ kind: 'access-policy' })).find(r => (r.payload as { resourceRef?: { id?: string } }).resourceRef?.id === privateRecordId)!;
            const revoked = await f.ctx.store.update({ envelope: { ...acl, payload: { ...acl.payload as object, ownerUserId: 'USR-OTHER' } }, expectedSha: token(acl)! });
            expect(revoked.success).toBe(true);
            await f.refresh();
            const afterSearch = await asOwner(() => f.service.search({ query }));
            const afterSeeds = await asOwner(() => f.service.lexicalSeeds({ query }));
            for (const result of [afterSearch, afterSeeds]) {
                expect(result.hits.some(h => ownedRecordIdOf(h.citation) === privateRecordId)).toBe(false);
                expect(JSON.stringify(result)).not.toContain(privateRecordId);
                expect(JSON.stringify(result)).not.toContain(distractorRecordId);
                // The evidence is still recovered after the access change.
                expect(ownedRecordIdOf(result.hits[0]!.citation)).toBe(evidenceRecordId);
            }
            // A reader with no access to the private material receives no private hits or identifiers.
            const outsider = await withReadActor({ userId: 'USR-STRANGER' }, () => f.service.search({ query }));
            expect(outsider.hits.some(h => ownedRecordIdOf(h.citation) === privateRecordId)).toBe(false);
            expect(outsider.hits.some(h => ownedRecordIdOf(h.citation) === distractorRecordId)).toBe(false);
            expect(JSON.stringify(outsider)).not.toContain(privateRecordId);
            expect(JSON.stringify(outsider)).not.toContain(distractorRecordId);
            // Candidate reads stay bounded across every search and lexicalSeeds call, including any
            // streaming cursor that could evade an .all()-only spy.
            expect(reads.widestFetch + reads.streamedRows).toBeGreaterThan(0);
            expect(reads.widestFetch).toBeLessThanOrEqual(budget + 1);
            expect(reads.streamedRows).toBeLessThanOrEqual(budget + 1);
        }
        finally {
            await f.close();
        }
    }, 180000);
    // Unicode scoring-equivalence regression through the real service. SQLite lower()/instr() are
    // ASCII-only, so a SQL-mirrored candidate score under-ranks case-folded Greek evidence and drops it
    // under overflow. Candidate selection must apply the exact JavaScript toLowerCase/includes semantics
    // through both search and lexicalSeeds, which share PassageIndex.search.
    it('recovers late Unicode case-folded evidence under overflow through search and lexicalSeeds', async () => {
        const budget = 500;
        const query = '"σίσυφος ridge" ridge';
        const weakText = (i: number) => `trail log ${i}: σίσυφος, ridge conditions stay stable for patrol`;
        const strongText = 'ΣΊΣΥΦΟΣ ridge';
        const pdf = (recordId: string, title: string, pages: Array<{ pageNumber: number, text: string }>) => ({ kind: 'vendor-pdf', recordId, title, state: 'extracted', source: { engine: 'upload', url: `https://example.test/${recordId}.pdf`, ingestedAt: '2026-01-01T00:00:00.000Z' }, extractedText: pages });
        // This record sorts last by recordId, so drain projects it last and it receives the highest
        // FTS rowids: a rowid-order or ASCII-lower candidate stage would discard it before scoring.
        const strongRecordId = 'VPDF-D2-UNI-ZSTRONG';
        const f = await fixture();
        try {
            let weakIndex = 0;
            for (let source = 0; source < 6; source++) {
                const count = source === 5 ? budget + 1 - 84 * 5 : 84;
                await create(f.ctx, 'vendor-pdf', pdf('VPDF-D2-UNI-W' + source, 'Trail bulletin ' + source, Array.from({ length: count }, () => ({ pageNumber: 1, text: weakText(weakIndex++) }))));
            }
            await create(f.ctx, 'vendor-pdf', pdf(strongRecordId, 'Greek ridge guide', [{ pageNumber: 1, text: strongText }]));
            await f.refresh();
            const reads = candidateReadSpy(f.service.index);
            const result = await asOwner(() => f.service.search({ query }));
            // Overflow stays honest: partial with a budget-exceeded gap.
            expect(result.completeness).toBe('partial');
            expect(result.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
            expect(ownedRecordIdOf(result.hits[0]!.citation), 'late Unicode evidence must rank first through search').toBe(strongRecordId);
            expect(result.hits.some(h => ownedRecordIdOf(h.citation) === strongRecordId)).toBe(true);
            // The shared lexicalSeeds path must recover the same evidence.
            const seeds = await asOwner(() => f.service.lexicalSeeds({ query }));
            expect(ownedRecordIdOf(seeds.hits[0]!.citation), 'late Unicode evidence must rank first through lexicalSeeds').toBe(strongRecordId);
            // Candidate reads stay bounded, including any streaming cursor.
            expect(reads.widestFetch + reads.streamedRows).toBeGreaterThan(0);
            expect(reads.widestFetch).toBeLessThanOrEqual(budget + 1);
            expect(reads.streamedRows).toBeLessThanOrEqual(budget + 1);
        }
        finally {
            await f.close();
        }
    }, 180000);
    // Independent Unicode counterexample. A second case-folding pair (Cyrillic, not used by the Greek
    // regressions) places the strong row in a later batch behind an overflow of weak matches, with
    // private/revoked exact-phrase distractors, and exercises both search and lexicalSeeds. A repair
    // that only changes SQL lower(), ranks each batch independently, or concatenates batches must fail.
    it('independent Unicode counterexample: later-batch Cyrillic evidence survives both paths with private rows inert and revoked readers blind', async () => {
        const budget = 500;
        // Second Unicode case-folding pair (Cyrillic, distinct from the Greek regressions). The evidence
        // is UPPERCASE "ЛИДИЯ ridge" while the query is lowercase "лидия ridge"; only the exact
        // JavaScript toLowerCase/includes semantics fold the case ("ЛИДИЯ".toLowerCase()==="лидия"), so
        // a SQL lower()/instr() mirror would under-score it and drop it. The evidence is the only
        // exact-phrase match, so it uniquely outscores the token-only private/distractor matches and the
        // weak overflow rows (evidence 14 vs private/distractor/weak 6) and is the unambiguous global
        // top hit. The weak rows and the private/distractor documents share "лидия"+"ridge"
        // (punctuation-separated, genuine FTS matches) so they still match the expression and overflow it.
        const query = '"лидия ridge" ridge';
        const weakText = (i: number) => `trail log ${i}: лидия, ridge conditions stay stable for patrol`;
        const pdf = (recordId: string, title: string, pages: Array<{ pageNumber: number, text: string }>) => ({ kind: 'vendor-pdf', recordId, title, state: 'extracted', source: { engine: 'upload', url: `https://example.test/${recordId}.pdf`, ingestedAt: '2026-01-01T00:00:00.000Z' }, extractedText: pages });
        const strongRecordId = 'VPDF-D2-UCX-ZEVID';
        const distractorRecordId = 'DOC-D2-UCX-DISTRACTOR';
        const privateRecordId = 'DOC-D2-UCX-PRIVATE';
        const evidenceText = 'ЛИДИЯ ridge';
        const privateText = (prefix: string) => `${prefix}: the лидия, ridge at dawn is the quietest approach.`;
        const f = await fixture();
        try {
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-OTHER', username: 'other-reader', displayName: 'Other reader', email: 'other@example.test', status: 'active' });
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-STRANGER', username: 'stranger-reader', displayName: 'Stranger reader', email: 'stranger@example.test', status: 'active' });
            let weakIndex = 0;
            for (let source = 0; source < 6; source++) {
                const count = source === 5 ? budget + 1 - 84 * 5 : 84;
                await create(f.ctx, 'vendor-pdf', pdf('VPDF-D2-UCX-W' + source, 'Trail bulletin ' + source, Array.from({ length: count }, () => ({ pageNumber: 1, text: weakText(weakIndex++) }))));
            }
            await create(f.ctx, 'vendor-pdf', pdf(strongRecordId, 'Cyrillic ridge guide', [{ pageNumber: 1, text: evidenceText }]));
            const distractor = await create(f.ctx, 'controlled-document', document(distractorRecordId, privateText('Survey note')));
            await f.ctx.authorizationService.ensureOwnerPolicy(distractor, 'USR-OTHER');
            const revocable = await create(f.ctx, 'controlled-document', document(privateRecordId, privateText('Private diary')));
            await f.ctx.authorizationService.ensureOwnerPolicy(revocable, 'USR-CONTRACT');
            await f.refresh();
            const reads = candidateReadSpy(f.service.index);
            // Baseline while the private document is still owned by the querying reader: a scope
            // restricted to the private record confirms it is visible to its owner before revocation.
            const privateVisible = await asOwner(() => f.service.search({ query, scope: { recordIds: [privateRecordId] } }));
            expect(privateVisible.hits.some(h => ownedRecordIdOf(h.citation) === privateRecordId), 'owner must see the private document before revocation').toBe(true);
            // The later-batch evidence is the unambiguous global top hit through both paths.
            const baselineSearch = await asOwner(() => f.service.search({ query }));
            const baselineSeeds = await asOwner(() => f.service.lexicalSeeds({ query }));
            for (const result of [baselineSearch, baselineSeeds]) {
                expect(ownedRecordIdOf(result.hits[0]!.citation), 'later-batch evidence must be the global top hit').toBe(strongRecordId);
                expect(result.completeness).toBe('partial');
                expect(result.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
            }
            // Private rows are inert for authorized results: a stranger reader holds no private material,
            // so scoping the owner to the public records must reproduce the stranger's scores, ranks and
            // diagnostics exactly — the private/distractor rows never move the authorized outcome.
            const stranger = await withReadActor({ userId: 'USR-STRANGER' }, () => f.service.search({ query }));
            expect(stranger.hits.some(h => ownedRecordIdOf(h.citation) === privateRecordId)).toBe(false);
            expect(stranger.hits.some(h => ownedRecordIdOf(h.citation) === distractorRecordId)).toBe(false);
            expect(JSON.stringify(stranger)).not.toContain(privateRecordId);
            expect(JSON.stringify(stranger)).not.toContain(distractorRecordId);
            const ownerScoped = await asOwner(() => f.service.search({ query, scope: { recordIds: ['VPDF-D2-UCX-W0', 'VPDF-D2-UCX-W1', 'VPDF-D2-UCX-W2', 'VPDF-D2-UCX-W3', 'VPDF-D2-UCX-W4', 'VPDF-D2-UCX-W5', strongRecordId] } }));
            expect(ownerScoped.hits.map(h => h.citation.id)).toEqual(stranger.hits.map(h => h.citation.id));
            expect(ownerScoped.completeness).toBe(stranger.completeness);
            expect(ownerScoped.gaps).toEqual(stranger.gaps);
            // Revocation: transfer the private document away, then neither path may leak it.
            const acl = (await f.ctx.store.list({ kind: 'access-policy' })).find(r => (r.payload as { resourceRef?: { id?: string } }).resourceRef?.id === privateRecordId)!;
            const revoked = await f.ctx.store.update({ envelope: { ...acl, payload: { ...acl.payload as object, ownerUserId: 'USR-OTHER' } }, expectedSha: token(acl)! });
            expect(revoked.success).toBe(true);
            await f.refresh();
            const afterSearch = await asOwner(() => f.service.search({ query }));
            const afterSeeds = await asOwner(() => f.service.lexicalSeeds({ query }));
            for (const result of [afterSearch, afterSeeds]) {
                expect(result.hits.some(h => ownedRecordIdOf(h.citation) === privateRecordId)).toBe(false);
                expect(JSON.stringify(result)).not.toContain(privateRecordId);
                expect(JSON.stringify(result)).not.toContain(distractorRecordId);
                expect(ownedRecordIdOf(result.hits[0]!.citation)).toBe(strongRecordId);
            }
            // The scoped probe now returns nothing: the revoked reader can no longer reach the private rows.
            const privateAfterRevocation = await asOwner(() => f.service.search({ query, scope: { recordIds: [privateRecordId] } }));
            expect(privateAfterRevocation.hits).toEqual([]);
            // Candidate reads stay bounded across every search and lexicalSeeds call.
            expect(reads.widestFetch + reads.streamedRows).toBeGreaterThan(0);
            expect(reads.widestFetch).toBeLessThanOrEqual(budget + 1);
            expect(reads.streamedRows).toBeLessThanOrEqual(budget + 1);
        }
        finally {
            await f.close();
        }
    }, 180000);
    // Independent Unicode counterexample (third case-folding family: fullwidth Latin, distinct from the
    // Greek and Cyrillic regressions). More than maxIndexBatchRows authorized matching passages are
    // spread across small sources within the per-source indexing limits; the uppercase fullwidth
    // exact-phrase passage sorts last by recordId, so drain projects it last and it receives the highest
    // FTS rowids — after the SQL candidate cutoff — in both record-creation orders. It must rank first
    // through PassageIndex.search, the real service search and lexicalSeeds, with honest partial
    // results on overflow, a complete empty unrelated control, and no private or revoked leakage.
    it('independent counterexample: late fullwidth evidence ranks first through both paths in both insertion orders', async () => {
        const budget = 500;
        const query = '"ｖｅｓｕｖｉｕｓ ridge" ridge';
        const weakText = (i: number) => `trail log ${i}: ｖｅｓｕｖｉｕｓ, ridge conditions stay stable for patrol`;
        const strongText = 'ＶＥＳＵＶＩＵＳ ridge';
        const pdf = (recordId: string, title: string, pages: Array<{ pageNumber: number, text: string }>) => ({ kind: 'vendor-pdf', recordId, title, state: 'extracted', source: { engine: 'upload', url: `https://example.test/${recordId}.pdf`, ingestedAt: '2026-01-01T00:00:00.000Z' }, extractedText: pages });
        const strongRecordId = 'VPDF-D2-FUW-ZSTRONG';
        const distractorRecordId = 'DOC-D2-FUW-DISTRACTOR';
        const privateRecordId = 'DOC-D2-FUW-PRIVATE';
        const createCollection = async (f: Awaited<ReturnType<typeof fixture>>, strongFirst: boolean) => {
            const weakPlan: Array<[string, number]> = [['VPDF-D2-FUW-W0', 84], ['VPDF-D2-FUW-W1', 84], ['VPDF-D2-FUW-W2', 84], ['VPDF-D2-FUW-W3', 84], ['VPDF-D2-FUW-W4', 84], ['VPDF-D2-FUW-W5', budget + 1 - 84 * 5]];
            let offset = 0;
            const weaks = weakPlan.map(([id, count]) => {
                const pages = Array.from({ length: count }, (_, i) => ({ pageNumber: i + 1, text: weakText(offset + i) }));
                offset += count;
                return pdf(id, 'Trail bulletin ' + id, pages);
            });
            const strong = pdf(strongRecordId, 'Fullwidth ridge guide', [{ pageNumber: 1, text: strongText }]);
            const ordered = strongFirst ? [strong, ...weaks] : [...weaks, strong];
            for (const record of ordered) {
                await create(f.ctx, 'vendor-pdf', record);
                if (strongFirst && record === strong) await f.refresh();
            }
            await f.refresh();
            const order = f.service.index.db.prepare('SELECT m.record_id FROM passages p JOIN manifests m ON m.key=p.manifest_key JOIN current_sources c ON c.manifest_key=m.key ORDER BY p.id').all() as {record_id:string}[];
            expect(order.findIndex(row => row.record_id === strongRecordId)).toBe(strongFirst ? 0 : order.length - 1);
        };
        const forward = await fixture();
        const reverse = await fixture();
        try {
            await createCollection(forward, false);
            await createCollection(reverse, true);
            for (const [order, f] of [['forward', forward], ['reverse', reverse]] as const) {
                const reads = candidateReadSpy(f.service.index);
                // All collection records are owned by the querying reader, so every current manifest is
                // authorized; the direct index call exercises PassageIndex.search itself without
                // bypassing any ACL (the service selects the same authorized manifest set).
                const keys = f.service.index.current().map(row => row.manifest_key);
                expect(keys).toHaveLength(7);
                const direct = f.service.index.search(keys, query, budget);
                expect(f.service.index.lastSearchTruncated, order).toBe(true);
                const directStrong = direct.find(row => ownedRecordIdOf(row.citation) === strongRecordId);
                expect(directStrong, 'late fullwidth evidence missing through PassageIndex.search in ' + order + ' order').toBeTruthy();
                expect(direct[0]?.citation.id, order).toBe(directStrong!.citation.id);
                // Exact scorer value: token ｖｅｓｕｖｉｕｓ(2) + ridge x2(4) + phrase(8) = 14.
                expect(directStrong!.score, order).toBe(14);
                expect(directStrong!.score, order).toBeGreaterThan(direct[1]!.score);
                // The real service search must rank the same evidence first with honest overflow.
                const searched = await asOwner(() => f.service.search({ query }));
                expect(searched.completeness, order).toBe('partial');
                expect(searched.gaps.some(g => g.diagnostic.code === 'budget-exceeded'), order).toBe(true);
                expect(ownedRecordIdOf(searched.hits[0]!.citation), order).toBe(strongRecordId);
                // The shared lexicalSeeds path must recover the same evidence.
                const seeds = await asOwner(() => f.service.lexicalSeeds({ query }));
                expect(seeds.completeness, order).toBe('partial');
                expect(seeds.gaps.some(g => g.diagnostic.code === 'budget-exceeded'), order).toBe(true);
                expect(ownedRecordIdOf(seeds.hits[0]!.citation), order).toBe(strongRecordId);
                // Citation identities stay distinct: every service citation id embeds its manifest key,
                // so equal-id cross-manifest collisions cannot arise through the real service.
                expect(new Set(searched.hits.map(h => h.citation.id)).size).toBe(searched.hits.length);
                // The winning hit reopens through the exact bounded source read with intact anchor.
                const reopened = await asOwner(() => f.service.readSource({ locator: searched.hits[0]!.citation.locator }));
                expect(reopened.excerpt).toBe(strongText);
                expect(searched.hits[0]!.citation.locator.anchor).toMatchObject({ kind: 'page', pageNumber: 1 });
                // Candidate reads stay bounded, including any streaming cursor.
                expect(reads.widestFetch + reads.streamedRows).toBeGreaterThan(0);
                expect(reads.widestFetch, order).toBeLessThanOrEqual(budget + 1);
                expect(reads.streamedRows, order).toBeLessThanOrEqual(budget + 1);
                // A fully indexed unrelated query is a complete empty control: no hits, no gaps.
                const negative = await asOwner(() => f.service.search({ query: '"southern cirrus" banks' }));
                expect(negative.hits, order).toEqual([]);
                expect(negative.completeness, order).toBe('complete');
                expect(negative.gaps, order).toEqual([]);
            }
            // Insertion-order independence: the late evidence leads and the rest are genuine token-only
            // matches in both directions, with repeated queries deterministic within a fixture.
            for (const f of [forward, reverse]) {
                const first = await asOwner(() => f.service.search({ query }));
                const repeat = await asOwner(() => f.service.search({ query }));
                expect(repeat.hits.map(h => h.citation.id)).toEqual(first.hits.map(h => h.citation.id));
                expect(ownedRecordIdOf(first.hits[0]!.citation)).toBe(strongRecordId);
                expect(first.hits.slice(1).every(h => h.citation.excerpt.includes('ｖｅｓｕｖｉｕｓ, ridge'))).toBe(true);
            }
            // Private/revoked non-leakage on the same overflow fixture: a distractor owned by another
            // reader and an owner-private document that is later revoked must never contribute hits,
            // identifiers, scores or ranks, while the late evidence still ranks first on both paths.
            const f = forward;
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-OTHER', username: 'other-reader', displayName: 'Other reader', email: 'other@example.test', status: 'active' });
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-STRANGER', username: 'stranger-reader', displayName: 'Stranger reader', email: 'stranger@example.test', status: 'active' });
            const surveyDoc = (id: string, body: string) => ({ kind: 'controlled-document', id, title: 'Ridge survey note', state: 'draft', lifecycleId: 'document-controlled-signing', body });
            // Token-only private texts (punctuation-separated): they match the FTS expression but never
            // the exact phrase, so they score 6 and cannot displace the 14-point evidence.
            const distractor = await create(f.ctx, 'controlled-document', surveyDoc(distractorRecordId, 'Survey note: ｖｅｓｕｖｉｕｓ, ridge at dawn stays passable.'));
            await f.ctx.authorizationService.ensureOwnerPolicy(distractor, 'USR-OTHER');
            const revocable = await create(f.ctx, 'controlled-document', surveyDoc(privateRecordId, 'Private diary: ｖｅｓｕｖｉｕｓ, ridge at dawn is the quietest approach.'));
            await f.ctx.authorizationService.ensureOwnerPolicy(revocable, 'USR-CONTRACT');
            await f.refresh();
            const privateReads = candidateReadSpy(f.service.index);
            // The owner legitimately sees the private document while it is still owned. A scoped probe
            // isolates it: its token-only score ties the 500+ overflow rows, so it cannot be expected
            // inside the unscoped top hits (the evidence leads; filler ties break by citation id).
            const privateVisible = await asOwner(() => f.service.search({ query, scope: { recordIds: [privateRecordId] } }));
            expect(privateVisible.hits.some(h => ownedRecordIdOf(h.citation) === privateRecordId), 'owner must see the private document before revocation').toBe(true);
            const baselineSearch = await asOwner(() => f.service.search({ query }));
            const baselineSeeds = await asOwner(() => f.service.lexicalSeeds({ query }));
            for (const result of [baselineSearch, baselineSeeds]) {
                // The other reader's distractor never leaks into authorized results.
                expect(JSON.stringify(result)).not.toContain(distractorRecordId);
                expect(ownedRecordIdOf(result.hits[0]!.citation)).toBe(strongRecordId);
                expect(result.completeness).toBe('partial');
                expect(result.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
            }
            // A reader with no access to any private material receives no private hits or identifiers.
            const outsider = await withReadActor({ userId: 'USR-STRANGER' }, () => f.service.search({ query }));
            expect(outsider.hits.some(h => ownedRecordIdOf(h.citation) === privateRecordId)).toBe(false);
            expect(outsider.hits.some(h => ownedRecordIdOf(h.citation) === distractorRecordId)).toBe(false);
            expect(JSON.stringify(outsider)).not.toContain(privateRecordId);
            expect(JSON.stringify(outsider)).not.toContain(distractorRecordId);
            // Revocation: transfer the private document away, then neither path may leak it.
            const acl = (await f.ctx.store.list({ kind: 'access-policy' })).find(r => (r.payload as { resourceRef?: { id?: string } }).resourceRef?.id === privateRecordId)!;
            const revoked = await f.ctx.store.update({ envelope: { ...acl, payload: { ...acl.payload as object, ownerUserId: 'USR-OTHER' } }, expectedSha: token(acl)! });
            expect(revoked.success).toBe(true);
            await f.refresh();
            const afterSearch = await asOwner(() => f.service.search({ query }));
            const afterSeeds = await asOwner(() => f.service.lexicalSeeds({ query }));
            for (const result of [afterSearch, afterSeeds]) {
                expect(result.hits.some(h => ownedRecordIdOf(h.citation) === privateRecordId)).toBe(false);
                expect(JSON.stringify(result)).not.toContain(privateRecordId);
                expect(JSON.stringify(result)).not.toContain(distractorRecordId);
                expect(ownedRecordIdOf(result.hits[0]!.citation)).toBe(strongRecordId);
            }
            // The revoked reader can no longer reach the private rows, even when scoped to them.
            const privateAfterRevocation = await asOwner(() => f.service.search({ query, scope: { recordIds: [privateRecordId] } }));
            expect(privateAfterRevocation.hits).toEqual([]);
            // The new owner legitimately sees it instead (scoped, for the same tie reason): revocation
            // moved access, it did not delete data.
            const newOwner = await withReadActor({ userId: 'USR-OTHER' }, () => f.service.search({ query, scope: { recordIds: [privateRecordId] } }));
            expect(newOwner.hits.some(h => ownedRecordIdOf(h.citation) === privateRecordId)).toBe(true);
            // Candidate reads stayed bounded across every search, lexicalSeeds and scoped call.
            expect(privateReads.widestFetch + privateReads.streamedRows).toBeGreaterThan(0);
            expect(privateReads.widestFetch).toBeLessThanOrEqual(budget + 1);
            expect(privateReads.streamedRows).toBeLessThanOrEqual(budget + 1);
        }
        finally {
            await forward.close();
            await reverse.close();
        }
    }, 180000);
    // Cross-manifest determinism probe. Equal scores are ordinary under overflow (hundreds of
    // token-only matches share one score), so repeated queries and both creation orders must yield one
    // stable order with the late evidence leading. Service citation ids are content hashes of
    // {manifest key, field path, anchor}, and the service candidate map is keyed by citation id: two
    // rows with equal scores AND equal citation ids in different manifests are therefore not
    // representable through the real service (the index-level probe in PassageIndex.test.ts covers the
    // manifest-key tie break directly). This test pins the representable behavior and the id-uniqueness
    // representation fact rather than weakening either probe.
    it('keeps equal-score late evidence deterministic across repeated queries and insertion orders in both paths', async () => {
        const weakText = (i: number) => `coastal trail log ${i}: the north, ridge gate opens before sunrise patrol`;
        const strongText = 'summit guide confirms the north ridge is the safest ascent route';
        const query = '"north ridge" ridge';
        const pdf = (recordId: string, title: string, pages: Array<{ pageNumber: number, text: string }>) => ({ kind: 'vendor-pdf', recordId, title, state: 'extracted', source: { engine: 'upload', url: `https://example.test/${recordId}.pdf`, ingestedAt: '2026-01-01T00:00:00.000Z' }, extractedText: pages });
        const strongRecordId = 'VPDF-D2-TIE-ZSTRONG';
        const createCollection = async (f: Awaited<ReturnType<typeof fixture>>, strongFirst: boolean) => {
            const strong = pdf(strongRecordId, 'North ridge summit guide', [{ pageNumber: 1, text: strongText }]);
            const weaks = Array.from({ length: 6 }, (_, source) => pdf('VPDF-D2-TIE-W' + source, 'Coastal trail bulletin ' + source, Array.from({ length: 50 }, (_, i) => ({ pageNumber: i + 1, text: weakText(source * 50 + i) }))));
            for (const record of strongFirst ? [strong, ...weaks] : [...weaks, strong]) {
                await create(f.ctx, 'vendor-pdf', record);
                if (strongFirst && record === strong) await f.refresh();
            }
            await f.refresh();
            const order = f.service.index.db.prepare('SELECT m.record_id FROM passages p JOIN manifests m ON m.key=p.manifest_key JOIN current_sources c ON c.manifest_key=m.key ORDER BY p.id').all() as {record_id:string}[];
            expect(order.findIndex(row => row.record_id === strongRecordId)).toBe(strongFirst ? 0 : order.length - 1);
        };
        const forward = await fixture();
        const reverse = await fixture();
        try {
            await createCollection(forward, false);
            await createCollection(reverse, true);
            for (const f of [forward, reverse]) {
                // 301 authorized matches: the evidence leads deterministically and repeats identically.
                const first = await asOwner(() => f.service.search({ query }));
                const repeat = await asOwner(() => f.service.search({ query }));
                expect(repeat.hits.map(h => h.citation.id)).toEqual(first.hits.map(h => h.citation.id));
                expect(ownedRecordIdOf(first.hits[0]!.citation)).toBe(strongRecordId);
                expect(first.hits.slice(1).every(h => h.citation.excerpt.includes('the north, ridge gate'))).toBe(true);
                const seeds = await asOwner(() => f.service.lexicalSeeds({ query }));
                expect(ownedRecordIdOf(seeds.hits[0]!.citation)).toBe(strongRecordId);
            }
            // Identical content in two different manifests still receives distinct citation ids, so the
            // service can never present two rows with equal scores and equal citation ids from
            // different manifests; both equal-score rows survive side by side.
            const identical = (id: string) => ({ kind: 'controlled-document', id, title: 'Ridge survey note', state: 'draft', lifecycleId: 'document-controlled-signing', body: '<p>The north ridge gate opens before sunrise patrol.</p>' });
            const a = await create(forward.ctx, 'controlled-document', identical('DOC-D2-TIE-A'));
            await forward.ctx.authorizationService.ensureOwnerPolicy(a, 'USR-CONTRACT');
            const b = await create(forward.ctx, 'controlled-document', identical('DOC-D2-TIE-B'));
            await forward.ctx.authorizationService.ensureOwnerPolicy(b, 'USR-CONTRACT');
            await forward.refresh();
            const pair = await asOwner(() => forward.service.search({ query: '"north ridge" ridge' }));
            const hitA = pair.hits.find(h => ownedRecordIdOf(h.citation) === a.recordId);
            const hitB = pair.hits.find(h => ownedRecordIdOf(h.citation) === b.recordId);
            expect(hitA, 'first identical-content document must be retrieved').toBeTruthy();
            expect(hitB, 'second identical-content document must be retrieved').toBeTruthy();
            expect(hitA!.citation.excerpt).toBe(hitB!.citation.excerpt);
            expect(hitA!.citation.id).not.toBe(hitB!.citation.id);
            // The pair repeats deterministically.
            const pairRepeat = await asOwner(() => forward.service.search({ query: '"north ridge" ridge' }));
            expect(pairRepeat.hits.map(h => h.citation.id)).toEqual(pair.hits.map(h => h.citation.id));
        }
        finally {
            await forward.close();
            await reverse.close();
        }
    }, 180000);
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
