import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';
import { PassageIndex } from './PassageIndex.js';
import { loadPassagePolicy } from './policy.js';

/**
 * D1 repair-cycle regressions for the three independently reported defects:
 *
 * (a) concurrent same-key staging race: a projection suspended after its first
 *     staged batch must never abandon, publish or re-point the generation of a
 *     completed newer projection of the same manifest key;
 * (b) recovery loops: automatic reconciliation must not requeue unchanged
 *     failed manifests (timer loop), and explicit rebuild must not loop over
 *     genuine per-source ceiling violations or canonical maxSourceBytes
 *     rejections whose source and policy have not changed;
 * (c) write-byte enforcement: staging batches must respect the configured
 *     `maxIndexBatchBytes` in addition to `maxIndexBatchRows`.
 *
 * All fixtures are synthetic; only the real SQLite/FTS5 index is touched.
 */
const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);

type F = Awaited<ReturnType<typeof fixture>>;

function indexedRows(f: F, recordId: string) {
    const db = f.service.index.db;
    const current = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get(recordId) as { manifest_key: string } | undefined;
    const manifest = current && f.service.index.manifest(current.manifest_key);
    const passages = current ? (db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get(current.manifest_key) as { n: number }).n : 0;
    const fts = current ? (db.prepare('SELECT COUNT(*) AS n FROM passage_fts f JOIN passages p ON p.id=f.rowid WHERE p.manifest_key=?').get(current.manifest_key) as { n: number }).n : 0;
    const staged = db.prepare('SELECT COUNT(*) AS n FROM staging_passages WHERE record_id=?').get(recordId) as { n: number };
    return { state: manifest?.state, diagnostic: manifest?.diagnostic?.code, passages, fts, staged: staged.n };
}

const FILLER = 'harbour walk '.repeat(20) + '\n';
const guidePages = (pageCount: number, id: string): Array<{ pageNumber: number; text: string }> => {
    const pages: Array<{ pageNumber: number; text: string }> = [];
    for (let page = 1; page <= pageCount; page++) {
        let text = FILLER;
        if (page === 1)
            text = `First marker ${id}-FIRST harbour crossing.`;
        else if (page === 2)
            text = '';
        else if (page === pageCount)
            text = `Last marker ${id}-LAST ferry timetable.`;
        else if (page === Math.ceil(pageCount / 2))
            text = `Middle marker ${id}-MIDDLE tram transfer.`;
        pages.push({ pageNumber: page, text });
    }
    return pages;
};
const guide = (id: string, pageCount: number) => ({ kind: 'vendor-pdf', recordId: id, title: `Synthetic ${id} travel guide`, state: 'extracted', source: { engine: 'upload', url: `https://example.test/${id}.pdf`, ingestedAt: '2026-12-17T00:00:00Z' }, extractedText: guidePages(pageCount, id) });
async function saveGuide(f: F, id: string, pageCount: number) {
    await create(f.ctx, 'vendor-pdf', guide(id, pageCount));
    await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get(id))!, 'USR-CONTRACT');
}

/** The private projection entry point, used to drive two overlapping projections
 * of one manifest key exactly as drain/search would. */
type ProjectFn = (version: unknown, payload: Record<string, unknown>, adapterId: string, headerHash?: string, current?: boolean) => Promise<{ key: string; state: string }>;
const projectOf = (f: F): ProjectFn => (f.service as unknown as { project: ProjectFn }).project.bind(f.service);

describe('D1 repair cycle: races, recovery and write-byte batches', () => {
    it('(a) a projection superseded after its first staged batch cannot abandon, publish or re-point the newer generation', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            await saveGuide(f, 'VPDF-RACE', batch + 2);
            await f.refresh();
            expect(indexedRows(f, 'VPDF-RACE')).toMatchObject({ state: 'ready', passages: batch + 1, fts: batch + 1, staged: 0 });
            const entry = (await f.metadata.query({})).find(e => e.recordId === 'VPDF-RACE')!;
            const version = await f.service.versions.header(entry);
            const payload = await f.service.versions.committed(version);
            const adapterId = f.service.versions.adapter(entry.schemaId)!;
            const project = projectOf(f);
            // Gate projection A's post-staging header recheck so A stays suspended
            // after its batches are staged while B re-projects the same key.
            const realQuery = f.metadata.query.bind(f.metadata);
            let armed = true, gateSeen = 0, releaseGate: (() => void) | undefined;
            (f.metadata as unknown as { query: (q?: unknown) => Promise<unknown> }).query = (async (q?: unknown) => {
                const result = await realQuery(q);
                if (armed && gateSeen === 0) {
                    gateSeen += 1;
                    await new Promise<void>(resolve => { releaseGate = resolve; });
                }
                return result;
            }) as typeof f.metadata.query;
            const pa = project(version, payload, adapterId, entry.hash ?? '', true);
            // Let the gated call suspend; give A's microtask chain a chance to run.
            await new Promise(resolve => setImmediate(resolve));
            expect(gateSeen, 'projection A must be suspended after staging').toBe(1);
            // Projection B of the same manifest key runs to completion.
            const pb = await project(version, payload, adapterId, entry.hash ?? '', true);
            expect(pb.state).toBe('ready');
            expect(indexedRows(f, 'VPDF-RACE')).toMatchObject({ state: 'ready', passages: batch + 1, fts: batch + 1, staged: 0 });
            const generationAfterB = f.service.index.state('generation');
            // Resume A. It must not abandon B's rows, publish a ready partial
            // manifest, overwrite B's current pointer or bump the generation.
            releaseGate!();
            const ra = await pa;
            expect(ra.state).toBe('ready');
            expect(f.service.index.state('generation'), 'a superseded publication must not bump the generation').toBe(generationAfterB);
            expect(indexedRows(f, 'VPDF-RACE')).toMatchObject({ state: 'ready', passages: batch + 1, fts: batch + 1, staged: 0 });
            // The surviving generation is still complete and searchable.
            const found = await asOwner(() => f.service.search({ query: 'VPDF-RACE-LAST', scope: { recordIds: ['VPDF-RACE'] } }));
            expect(found.completeness).toBe('complete');
            expect(found.hits.find(h => h.citation.excerpt.includes('VPDF-RACE-LAST'))).toBeTruthy();
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('(a) superseded attempt identity is rejected by staging and publication even when rows remain staged', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            await saveGuide(f, 'VPDF-OWN', batch + 2);
            await f.refresh();
            const entry = (await f.metadata.query({})).find(e => e.recordId === 'VPDF-OWN')!;
            const version = await f.service.versions.header(entry);
            const payload = await f.service.versions.committed(version);
            const adapterId = f.service.versions.adapter(entry.schemaId)!;
            const key = (f.service as unknown as { keyFor: (v: unknown, a: string) => string }).keyFor.call(f.service, version, adapterId);
            const attemptA = f.service.index.beginAttempt(key, 'VPDF-OWN');
            const citation: { id: string } = { id: 'orphan-citation' };
            f.service.index.stage(key, attemptA, 'VPDF-OWN', [citation as never]);
            expect(f.service.index.db.prepare('SELECT COUNT(*) AS n FROM staging_passages WHERE manifest_key=?').get(key)).toMatchObject({ n: 1 });
            // A newer attempt supersedes A for the same key and completes.
            const attemptB = f.service.index.beginAttempt(key, 'VPDF-OWN');
            expect(attemptB).not.toBe(attemptA);
            const pb = await projectOf(f)(version, payload, adapterId, entry.hash ?? '', true);
            expect(pb.state).toBe('ready');
            // A's late staging is rejected: it cannot append rows to anyone's attempt.
            expect(() => f.service.index.stage(key, attemptA, 'VPDF-OWN', [citation as never])).toThrow();
            // A's late publication is a no-op: no rows move, no pointer changes, no
            // generation bump, and B's ready manifest survives.
            const generation = f.service.index.state('generation');
            const published = f.service.index.publish({ key, recordId: 'VPDF-OWN', adapterId, adapterVersion: 'x', extractorVersion: 'x', sourceHash: 'y'.repeat(64), headerHash: entry.hash ?? '', state: 'ready', sourceState: 'current' }, attemptA, { rows: 99, bytes: 99 }, true);
            expect(published).toBe(false);
            expect(f.service.index.state('generation')).toBe(generation);
            expect(indexedRows(f, 'VPDF-OWN')).toMatchObject({ state: 'ready', passages: batch + 1, fts: batch + 1, staged: 0 });
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('(b) automatic reconciliation never requeues unchanged failures and rebuild does not loop over genuine violations', async () => {
        const f = await fixture();
        try {
            // Genuine per-source row ceiling violation: canonical body stays small.
            const rows = f.service.policy.maxIndexSourceRows;
            const pages = Array.from({ length: rows + 1 }, (_, i) => ({ pageNumber: i + 1, text: `p${i + 1} x` }));
            await create(f.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: 'VPDF-CEILING2', title: 'Synthetic ceiling fixture', state: 'extracted', source: { engine: 'upload', url: 'https://example.test/ceiling2.pdf', ingestedAt: '2026-12-17T00:00:00Z' }, extractedText: pages });
            await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get('VPDF-CEILING2'))!, 'USR-CONTRACT');
            // Canonical maxSourceBytes rejection: the body is never opened for indexing.
            await create(f.ctx, 'controlled-document', { kind: 'controlled-document', id: 'DOC-TOOLARGE', title: 'Synthetic oversized SOP', state: 'draft', lifecycleId: 'document-controlled-signing', body: 'x'.repeat(f.service.policy.maxSourceBytes + 1) });
            await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get('DOC-TOOLARGE'))!, 'USR-CONTRACT');
            await f.refresh();
            expect(indexedRows(f, 'VPDF-CEILING2')).toMatchObject({ state: 'failed', diagnostic: 'budget-exceeded', passages: 0, fts: 0, staged: 0 });
            expect(indexedRows(f, 'DOC-TOOLARGE')).toMatchObject({ state: 'failed', diagnostic: 'budget-exceeded', passages: 0, fts: 0, staged: 0 });
            // The worker timer path (automatic reconciliation) must leave both
            // unchanged failures alone: no requeue, no repeated projection loop.
            await (f.service as unknown as { reconcile: () => Promise<void> }).reconcile.call(f.service);
            expect(f.service.index.jobs(f.service.policy.budgets.maxIndexBatchRows)).toEqual([]);
            // An explicit rebuild retries nothing that cannot change: both stay
            // honestly failed without repeated work.
            await f.service.rebuild();
            expect(indexedRows(f, 'VPDF-CEILING2')).toMatchObject({ state: 'failed', diagnostic: 'budget-exceeded', passages: 0, fts: 0, staged: 0 });
            expect(indexedRows(f, 'DOC-TOOLARGE')).toMatchObject({ state: 'failed', diagnostic: 'budget-exceeded', passages: 0, fts: 0, staged: 0 });
            await (f.service as unknown as { reconcile: () => Promise<void> }).reconcile.call(f.service);
            expect(f.service.index.jobs(f.service.policy.budgets.maxIndexBatchRows)).toEqual([]);
            // Negative searches over the fully indexed remainder stay complete.
            await saveGuide(f, 'VPDF-AFTERFAIL', 3);
            await f.refresh();
            const negative = await asOwner(() => f.service.search({ query: 'zzz-absent-marker', scope: { recordIds: ['VPDF-AFTERFAIL'] } }));
            expect(negative.completeness).toBe('complete');
            expect(negative.hits).toEqual([]);
            // The failed sources still report their honest partial diagnosis.
            const ceilingSearch = await asOwner(() => f.service.search({ query: 'p25001', scope: { recordIds: ['VPDF-CEILING2'] } }));
            expect(ceilingSearch.completeness).toBe('partial');
            expect(ceilingSearch.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('(c) staging batches respect the configured write-byte bound as well as the row bound', async () => {
        const f = await fixture();
        try {
            f.service.policy.budgets.maxIndexBatchBytes = 20000;
            // Each page stays under chunkChars (1800) so it projects to exactly one
            // passage, while the serialized citation exceeds 20000/60 bytes so the
            // configured write-byte bound must flush before the row bound.
            const pages = Array.from({ length: 60 }, (_, i) => ({ pageNumber: i + 1, text: `byte-bound marker ${i + 1} ${('wide passage text '.repeat(85))}` }));
            await create(f.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: 'VPDF-BYTE', title: 'Synthetic byte-bounded guide', state: 'extracted', source: { engine: 'upload', url: 'https://example.test/byte.pdf', ingestedAt: '2026-12-17T00:00:00Z' }, extractedText: pages });
            await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get('VPDF-BYTE'))!, 'USR-CONTRACT');
            await f.refresh();
            const expected = 60;
            expect(indexedRows(f, 'VPDF-BYTE')).toMatchObject({ state: 'ready', passages: expected, fts: expected, staged: 0 });
            const diag = f.service.lastIndexBatch as { recordId: string; rows: number; bytes: number; largestBatch: number; largestBatchBytes?: number } | undefined;
            expect(diag?.recordId).toBe('VPDF-BYTE');
            expect(diag?.rows).toBe(expected);
            expect(diag?.largestBatch, 'the byte bound must force batches smaller than the row bound').toBeLessThan(f.service.policy.budgets.maxIndexBatchRows);
            expect(diag?.largestBatchBytes, 'no staged batch may exceed maxIndexBatchBytes').toBeLessThanOrEqual(20000);
            const found = await asOwner(() => f.service.search({ query: 'byte-bound marker 60', scope: { recordIds: ['VPDF-BYTE'] } }));
            expect(found.completeness).toBe('complete');
            expect(found.hits.find(h => h.citation.excerpt.includes('byte-bound marker 60'))).toBeTruthy();
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('(a) two concurrent HTML projections of one key interleave without a partial ready generation', async () => {
        const f = await fixture();
        try {
            // A rich-text HTML source with many heading sections exercises the
            // adapter's awaited extraction batches between emitted segments.
            const sections = Array.from({ length: 12 }, (_, i) => `<h2 id="s${i + 1}">Section ${i + 1}</h2><p>HTML interleave marker ${i + 1} ${('safe body text '.repeat(80))}</p>`);
            const body = `<h1 id="top">Synthetic HTML guide</h1>${sections.join('')}`;
            const doc = await create(f.ctx, 'controlled-document', { kind: 'controlled-document', id: 'DOC-HTMLRACE', title: 'Synthetic HTML race guide', state: 'draft', lifecycleId: 'document-controlled-signing', body });
            await f.ctx.authorizationService.ensureOwnerPolicy(doc, 'USR-CONTRACT');
            await f.refresh();
            const indexed = indexedRows(f, 'DOC-HTMLRACE');
            expect(indexed.state).toBe('ready');
            expect(indexed.passages).toBe(indexed.fts);
            expect(indexed.passages).toBeGreaterThan(1);
            expect(indexed.staged).toBe(0);
            const entry = (await f.metadata.query({})).find(e => e.recordId === 'DOC-HTMLRACE')!;
            const version = await f.service.versions.header(entry);
            const payload = await f.service.versions.committed(version);
            const adapterId = f.service.versions.adapter(entry.schemaId)!;
            const project = projectOf(f);
            // Gate projection A's post-staging header recheck, as in the vendor-pdf
            // counterexample, then let projection B of the same key finish first.
            const realQuery = f.metadata.query.bind(f.metadata);
            let armed = true, gateSeen = 0, releaseGate: (() => void) | undefined;
            (f.metadata as unknown as { query: (q?: unknown) => Promise<unknown> }).query = (async (q?: unknown) => {
                const result = await realQuery(q);
                if (armed && gateSeen === 0) {
                    gateSeen += 1;
                    await new Promise<void>(resolve => { releaseGate = resolve; });
                }
                return result;
            }) as typeof f.metadata.query;
            const pa = project(version, payload, adapterId, entry.hash ?? '', true);
            await new Promise(resolve => setImmediate(resolve));
            expect(gateSeen, 'HTML projection A must be suspended after staging').toBe(1);
            const pb = await project(version, payload, adapterId, entry.hash ?? '', true);
            expect(pb.state).toBe('ready');
            const generationAfterB = f.service.index.state('generation');
            releaseGate!();
            const ra = await pa;
            expect(ra.state).toBe('ready');
            expect(f.service.index.state('generation'), 'superseded HTML publication must not bump the generation').toBe(generationAfterB);
            expect(indexedRows(f, 'DOC-HTMLRACE')).toMatchObject({ state: 'ready', passages: indexed.passages, fts: indexed.fts, staged: 0 });
            const found = await asOwner(() => f.service.search({ query: 'HTML interleave marker 12', scope: { recordIds: ['DOC-HTMLRACE'] } }));
            expect(found.completeness).toBe('complete');
            expect(found.hits.some(h => h.citation.excerpt.includes('HTML interleave marker 12'))).toBe(true);
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('(b) a policy fingerprint change preserves historical manifests and citations instead of erasing them', async () => {
        const root = mkdtempSync(join(tmpdir(), 'cl-d1-fingerprint-'));
        let f = await fixture(root);
        try {
            await saveGuide(f, 'VPDF-FINGERPRINT', 3);
            await f.refresh();
            expect(indexedRows(f, 'VPDF-FINGERPRINT')).toMatchObject({ state: 'ready', passages: 2, fts: 2, staged: 0 });
            const db = f.service.index.db;
            const current = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-FINGERPRINT') as { manifest_key: string };
            const manifestBefore = f.service.index.manifest(current.manifest_key)!;
            const passagesBefore = (db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get(current.manifest_key) as { n: number }).n;
            const found = await asOwner(() => f.service.search({ query: 'VPDF-FINGERPRINT-LAST', scope: { recordIds: ['VPDF-FINGERPRINT'] } }));
            const citation = found.hits.find(h => h.citation.excerpt.includes('VPDF-FINGERPRINT-LAST'))!.citation;
            await f.close();
            // Reopen the same index file with a different policy fingerprint (ranking
            // change only: tokenizer and chunking stay identical). The old code
            // erased every derived row here; the repair keeps history intact.
            const policy = loadPassagePolicy();
            policy.ranking = { ...policy.ranking, token: policy.ranking.token + 1 };
            const index = new PassageIndex(join(root, 'passages.sqlite'), policy);
            try {
                expect(index.manifest(current.manifest_key)).toEqual(manifestBefore);
                expect((index.db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get(current.manifest_key) as { n: number }).n).toBe(passagesBefore);
                // Historical passages remain resolvable for earlier generations...
                expect(index.passages([current.manifest_key], 10)).toHaveLength(passagesBefore);
                // ...while only the current generation and queue are invalidated so
                // reconciliation re-projects under the new policy.
                expect(index.current()).toEqual([]);
                expect(index.jobs(10)).toEqual([]);
                expect(index.db.prepare('SELECT COUNT(*) AS n FROM staging_passages').get()).toEqual({ n: 0 });
                expect(index.db.prepare('SELECT COUNT(*) AS n FROM index_attempts').get()).toEqual({ n: 0 });
                expect(index.state('policy')).not.toBe(undefined);
            }
            finally {
                index.close();
            }
            expect(citation.locator.recordId).toBe('VPDF-FINGERPRINT');
        }
        finally {
            await f.close();
            rmSync(root, { recursive: true, force: true });
        }
    }, 240000);

    it('(b) an explicit rebuild retries a legacy unmarked failed manifest exactly once', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            await saveGuide(f, 'VPDF-RETRY', batch + 2);
            await f.refresh();
            const entry = (await f.metadata.query({})).find(e => e.recordId === 'VPDF-RETRY')!;
            // Simulate a legacy whole-source rejection from before bounded indexing.
            f.service.index.put({ key: 'legacy-retry-manifest', recordId: 'VPDF-RETRY', adapterId: 'extracted-documents', adapterVersion: f.service.policy.version, extractorVersion: f.service.policy.extractorVersion, sourceHash: '', headerHash: entry.hash ?? '', state: 'failed', sourceState: 'current', diagnostic: { code: 'budget-exceeded', message: 'legacy rejection' } }, [], true);
            await (f.service as unknown as { reconcile: () => Promise<void> }).reconcile.call(f.service);
            expect(f.service.index.jobs(f.service.policy.budgets.maxIndexBatchRows), 'automatic reconciliation must not retry legacy failures').toEqual([]);
            // Explicit rebuild is the sanctioned one-shot recovery.
            await f.service.rebuild();
            expect(indexedRows(f, 'VPDF-RETRY')).toMatchObject({ state: 'ready', passages: batch + 1, fts: batch + 1, staged: 0 });
            // A second rebuild over an unchanged healthy source does nothing.
            await f.service.rebuild();
            expect(indexedRows(f, 'VPDF-RETRY')).toMatchObject({ state: 'ready', passages: batch + 1, fts: batch + 1, staged: 0 });
        }
        finally {
            await f.close();
        }
    }, 240000);
});