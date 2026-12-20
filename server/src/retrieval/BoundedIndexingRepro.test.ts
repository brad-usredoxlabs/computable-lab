import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { token } from '../revisions/RecordRevisionService.js';
import { forEachPassage, projectPassages } from './PassageAdapters.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';

/**
 * D1 regression: complete indexing under a bounded write budget.
 *
 * Desired behavior (the previous diagnostic asserted the old whole-source
 * rejection; these assertions are the fixed behavior): sources whose projection
 * stays within the finite per-source ceilings (`maxIndexSourceRows` /
 * `maxIndexSourceBytes`) are indexed COMPLETELY across bounded write batches of
 * `maxIndexBatchRows`, with exact passage/FTS counts. Only a genuine per-source
 * ceiling violation produces a failed `budget-exceeded` manifest with partial
 * coverage.
 *
 * Fixtures are synthetic travel guides with explicit original page numbers, a
 * blank page (page 2) and distinct first/middle/last markers so original page
 * numbering stays observable.
 */
const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);

// Filler short enough to stay one passage per page (chunkChars=1800) while keeping
// multi-batch canonical payloads well below maxSourceBytes (1 MiB).
const FILLER = 'harbour walk '.repeat(20) + '\n';
const guidePages = (pageCount: number, id: string): Array<{ pageNumber: number; text: string }> => {
    const pages: Array<{ pageNumber: number; text: string }> = [];
    for (let page = 1; page <= pageCount; page++) {
        let text = FILLER;
        if (page === 1)
            text = `First marker ${id}-FIRST harbour crossing.`;
        else if (page === 2)
            text = ''; // blank page: original numbering must survive; no fabricated passage
        else if (page === pageCount)
            text = `Last marker ${id}-LAST ferry timetable.`;
        else if (page === Math.ceil(pageCount / 2))
            text = `Middle marker ${id}-MIDDLE tram transfer.`;
        pages.push({ pageNumber: page, text });
    }
    return pages;
};
const guide = (id: string, pageCount: number) => ({ kind: 'vendor-pdf', recordId: id, title: `Synthetic ${id} travel guide`, state: 'extracted', source: { engine: 'upload', url: `https://example.test/${id}.pdf`, ingestedAt: '2026-12-17T00:00:00Z' }, extractedText: guidePages(pageCount, id) });
type F = Awaited<ReturnType<typeof fixture>>;

/** Projection arithmetic: page 1 marker + pages 2..N-1 except blank page 2 + terminal
 * marker page N => N-1 passages. So N = B+1 projects exactly B, N = B+2 projects B+1. */
const projected = (id: string, pageCount: number) => pageCount - 1;

/** Current-generation passage/FTS row counts for one source, straight from SQLite. */
function indexedRows(f: F, recordId: string) {
    const db = f.service.index.db;
    const current = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get(recordId) as { manifest_key: string } | undefined;
    const manifest = current && f.service.index.manifest(current.manifest_key);
    const passages = current ? (db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get(current.manifest_key) as { n: number }).n : 0;
    const fts = current ? (db.prepare('SELECT COUNT(*) AS n FROM passage_fts f JOIN passages p ON p.id=f.rowid WHERE p.manifest_key=?').get(current.manifest_key) as { n: number }).n : 0;
    const staged = db.prepare('SELECT COUNT(*) AS n FROM staging_passages WHERE record_id=?').get(recordId) as { n: number };
    return { state: manifest?.state, diagnostic: manifest?.diagnostic?.code, passages, fts, staged: staged.n };
}

async function saveGuide(f: F, id: string, pageCount: number) {
    await create(f.ctx, 'vendor-pdf', guide(id, pageCount));
    await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get(id))!, 'USR-CONTRACT');
}

describe('D1 bounded long-document indexing', () => {
    it('indexes B-1, B, B+1 and >2B projected counts completely with exact passage/FTS counts', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            expect(batch).toBe(500);
            // B-1 passages: N-1 = B-1 -> N = B. B: N = B+1. B+1: N = B+2. 2B+1: N = 2B+2.
            await saveGuide(f, 'VPDF-LT', batch);
            await saveGuide(f, 'VPDF-EQ', batch + 1);
            await saveGuide(f, 'VPDF-GT', batch + 2);
            await saveGuide(f, 'VPDF-MULTI', 2 * batch + 2);
            await f.refresh();
            for (const [id, count] of [['VPDF-LT', batch - 1], ['VPDF-EQ', batch], ['VPDF-GT', batch + 1], ['VPDF-MULTI', 2 * batch + 1]] as const) {
                expect(indexedRows(f, id), id).toMatchObject({ state: 'ready', passages: count, fts: count, staged: 0 });
            }
            // Every source needed more than one write batch and none was rejected.
            expect(f.service.lastIndexBatch?.largestBatch).toBeLessThanOrEqual(batch);
            // Reader-visible surface: complete coverage, exact identity, correct pages.
            // (Search expands a lexical seed record into its passages as graph candidates,
            // so the marker hit is selected by excerpt rather than by position.)
            const markerHit = (hits: Array<{ citation: { excerpt: string } }>, marker: string) => hits.find(h => h.citation.excerpt.includes(marker));
            for (const [id, page, marker] of [['VPDF-LT', 1, 'FIRST'], ['VPDF-EQ', 1, 'FIRST'], ['VPDF-GT', 1, 'FIRST'], ['VPDF-MULTI', 1, 'FIRST']] as const) {
                const result = await asOwner(() => f.service.search({ query: `${id}-${marker}`, scope: { recordIds: [id] } }));
                expect(result.completeness, id).toBe('complete');
                expect(result.gaps, id).toEqual([]);
                const hit = markerHit(result.hits, `${id}-${marker}`);
                expect(hit, id).toBeTruthy();
                expect(hit!.citation.locator.anchor).toMatchObject({ kind: 'page', pageNumber: page });
                const read = await asOwner(() => f.service.readSource({ locator: hit!.citation.locator }));
                expect(read.excerpt).toContain(`${id}-${marker}`);
            }
            // The multi-batch source keeps first/middle/last identity and blank-page numbering.
            const last = await asOwner(() => f.service.search({ query: 'VPDF-MULTI-LAST', scope: { recordIds: ['VPDF-MULTI'] } }));
            const lastHit = markerHit(last.hits, 'VPDF-MULTI-LAST');
            expect(lastHit).toBeTruthy();
            expect(lastHit!.citation.locator.anchor).toMatchObject({ kind: 'page', pageNumber: 2 * batch + 2 });
            const middle = await asOwner(() => f.service.search({ query: 'VPDF-MULTI-MIDDLE', scope: { recordIds: ['VPDF-MULTI'] } }));
            const middleHit = markerHit(middle.hits, 'VPDF-MULTI-MIDDLE');
            expect(middleHit).toBeTruthy();
            expect(middleHit!.citation.locator.anchor).toMatchObject({ kind: 'page', pageNumber: batch + 1 });
            // Blank page 2 fabricated nothing: no indexed passage carries page anchor 2.
            const pages = f.service.index.db.prepare('SELECT citation FROM passages p JOIN current_sources c ON c.manifest_key=p.manifest_key WHERE c.record_id=?').all('VPDF-MULTI') as Array<{ citation: string }>;
            expect(pages).toHaveLength(2 * batch + 1);
            expect(pages.some(row => JSON.parse(row.citation).locator.anchor?.pageNumber === 2)).toBe(false);
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('survives close/reopen and a different batch size with identical complete counts', async () => {
        const root = mkdtempSync(join(tmpdir(), 'cl-d1-reopen-'));
        let f = await fixture(root);
        const batch = f.service.policy.budgets.maxIndexBatchRows;
        try {
            await saveGuide(f, 'VPDF-REOPEN', 2 * batch + 2);
            await f.refresh();
            const before = indexedRows(f, 'VPDF-REOPEN');
            expect(before).toMatchObject({ state: 'ready', passages: 2 * batch + 1, fts: 2 * batch + 1, staged: 0 });
            await f.close();
            // Reopen the same store and index with a DIFFERENT batch size: completeness
            // must not depend on the batch knob.
            f = await fixture(root);
            f.service.policy.budgets.maxIndexBatchRows = 137;
            f.service.index.db.exec('DELETE FROM current_sources');
            await f.service.rebuild();
            const after = indexedRows(f, 'VPDF-REOPEN');
            expect(after).toMatchObject({ state: 'ready', passages: 2 * batch + 1, fts: 2 * batch + 1, staged: 0 });
            expect(f.service.lastIndexBatch?.largestBatch).toBeLessThanOrEqual(137);
            const found = await asOwner(() => f.service.search({ query: 'VPDF-REOPEN-LAST', scope: { recordIds: ['VPDF-REOPEN'] } }));
            expect(found.completeness).toBe('complete');
            const foundHit = found.hits.find(h => h.citation.excerpt.includes('VPDF-REOPEN-LAST'));
            expect(foundHit).toBeTruthy();
            expect(foundHit!.citation.locator.anchor).toMatchObject({ kind: 'page', pageNumber: 2 * batch + 2 });
        }
        finally {
            await f.close();
            rmSync(root, { recursive: true, force: true });
        }
    }, 240000);

    it('recovers a previously failed budget-exceeded source through rebuild without deleting the store', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            await saveGuide(f, 'VPDF-RECOVER', batch + 2);
            await f.refresh();
            // Simulate the legacy whole-source failure: a failed budget-exceeded manifest
            // current for an unchanged source.
            const record = (await f.ctx.store.get('VPDF-RECOVER'))!;
            const entry = (await f.metadata.query({})).find(e => e.recordId === 'VPDF-RECOVER')!;
            const key = 'legacy-failed-manifest';
            f.service.index.put({ key, recordId: 'VPDF-RECOVER', adapterId: 'extracted-documents', adapterVersion: f.service.policy.version, extractorVersion: f.service.policy.extractorVersion, sourceHash: '', headerHash: entry.hash ?? '', state: 'failed', sourceState: 'current', diagnostic: { code: 'budget-exceeded', message: 'legacy rejection' } }, [], true);
            const before = await asOwner(() => f.service.search({ query: 'VPDF-RECOVER-LAST', scope: { recordIds: ['VPDF-RECOVER'] } }));
            expect(before.completeness).toBe('partial');
            expect(before.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
            expect(before.hits).toEqual([]);
            // Rebuild retries the failed source through the job queue; the store is intact.
            expect((await f.ctx.store.get('VPDF-RECOVER'))?.recordId).toBe('VPDF-RECOVER');
            expect(record.recordId).toBe('VPDF-RECOVER');
            await f.service.rebuild();
            expect(indexedRows(f, 'VPDF-RECOVER')).toMatchObject({ state: 'ready', passages: batch + 1, fts: batch + 1, staged: 0 });
            const after = await asOwner(() => f.service.search({ query: 'VPDF-RECOVER-LAST', scope: { recordIds: ['VPDF-RECOVER'] } }));
            expect(after.completeness).toBe('complete');
            const afterHit = after.hits.find(h => h.citation.excerpt.includes('VPDF-RECOVER-LAST'));
            expect(afterHit).toBeTruthy();
            expect(afterHit!.citation.locator.anchor).toMatchObject({ kind: 'page', pageNumber: batch + 2 });
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('leaves no ready partial generation when a batch write fails between batches, and the queued retry completes without manual enqueue', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            await saveGuide(f, 'VPDF-FAILINJ', 2 * batch + 2);
            await saveGuide(f, 'VPDF-OK', batch);
            // Make the fresh records visible to the worker's reconcile WITHOUT
            // indexing them yet: no prior generation exists for the failed source.
            await f.metadata.rebuild(join(f.root, 'empty'));
            // Inject a failure in the middle of staging the multi-batch source.
            const original = f.service.index.stage.bind(f.service.index);
            let calls = 0;
            (f.service.index as { stage: typeof f.service.index.stage }).stage = ((key: string, attempt: string, recordId: string, citations: Parameters<typeof original>[3]) => {
                calls += 1;
                if (calls === 2)
                    throw new Error('injected between-batch failure');
                return original(key, attempt, recordId, citations);
            }) as typeof f.service.index.stage;
            // First rebuild: the worker-side reconcile enqueues the fresh sources;
            // VPDF-FAILINJ stages its first batch and then hits the injected
            // failure. The transient failure is NOT terminal: rebuild surfaces it,
            // the owned attempt is cleaned, the prior visible generation is
            // preserved, and the work stays queued. No manual enqueue anywhere.
            await expect(f.service.rebuild()).rejects.toThrow('Passage indexing unavailable.');
            (f.service.index as { stage: typeof f.service.index.stage }).stage = original;
            // No ready or partial generation exists for the failed source: no
            // current pointer, no failed manifest, no partial rows, and the
            // abandoned attempt is fully cleaned up.
            expect(f.service.index.current().some(c => c.record_id === 'VPDF-FAILINJ')).toBe(false);
            expect((f.service.index.db.prepare('SELECT COUNT(*) AS n FROM manifests WHERE record_id=?').get('VPDF-FAILINJ') as { n: number }).n).toBe(0);
            expect((f.service.index.db.prepare('SELECT COUNT(*) AS n FROM staging_passages').get() as { n: number }).n).toBe(0);
            expect((f.service.index.db.prepare('SELECT COUNT(*) AS n FROM index_attempts').get() as { n: number }).n).toBe(0);
            // The failed source is honestly reported as not-current, never absent.
            const during = await asOwner(() => f.service.search({ query: 'VPDF-FAILINJ-LAST', scope: { recordIds: ['VPDF-FAILINJ'] } }));
            expect(during.completeness).toBe('partial');
            expect(during.gaps.some(g => g.diagnostic.code === 'index-not-current')).toBe(true);
            // The retry re-enters through the still-queued job: an explicit rebuild
            // (with NO manual enqueue) completes both sources with exact counts.
            await f.service.rebuild();
            expect(indexedRows(f, 'VPDF-FAILINJ')).toMatchObject({ state: 'ready', passages: 2 * batch + 1, fts: 2 * batch + 1, staged: 0 });
            expect(indexedRows(f, 'VPDF-OK')).toMatchObject({ state: 'ready', passages: batch - 1, fts: batch - 1, staged: 0 });
            const distinct = f.service.index.db.prepare('SELECT COUNT(*) AS n FROM (SELECT DISTINCT citation FROM passages p JOIN current_sources c ON c.manifest_key=p.manifest_key WHERE c.record_id=?)').get('VPDF-FAILINJ') as { n: number };
            expect(distinct.n).toBe(2 * batch + 1);
            await f.refresh();
            const found = await asOwner(() => f.service.search({ query: 'VPDF-FAILINJ-LAST', scope: { recordIds: ['VPDF-FAILINJ'] } }));
            expect(found.completeness).toBe('complete');
            expect(found.hits.find(h => h.citation.excerpt.includes('VPDF-FAILINJ-LAST'))).toBeTruthy();
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('serves a replaced revision only historically while the current generation stays exact', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            await saveGuide(f, 'VPDF-REV', batch + 2);
            await f.refresh();
            const before = await asOwner(() => f.service.search({ query: 'VPDF-REV-FIRST', scope: { recordIds: ['VPDF-REV'] } }));
            const citation = before.hits[0]!.citation;
            const record = (await f.ctx.store.get('VPDF-REV'))!;
            const payload = { ...guide('VPDF-REV', batch + 2), extractedText: guidePages(batch + 2, 'VPDF-REV').map(p => p.pageNumber === 1 ? { pageNumber: 1, text: 'First marker VPDF-REV-FIRST revised boarding gate.' } : p) };
            const update = await f.ctx.store.update({ envelope: { ...record, payload }, expectedSha: token(record)! });
            expect(update.success).toBe(true);
            await f.refresh();
            // Old text is no longer current.
            expect((await asOwner(() => f.service.search({ query: 'harbour crossing', scope: { recordIds: ['VPDF-REV'] } }))).hits).toEqual([]);
            const current = await asOwner(() => f.service.search({ query: 'VPDF-REV-FIRST', scope: { recordIds: ['VPDF-REV'] } }));
            expect(current.completeness).toBe('complete');
            const currentHit = current.hits.find(h => h.citation.excerpt.includes('VPDF-REV-FIRST'));
            expect(currentHit).toBeTruthy();
            expect(currentHit!.citation.excerpt).toContain('revised boarding gate');
            expect(indexedRows(f, 'VPDF-REV')).toMatchObject({ state: 'ready', passages: batch + 1, fts: batch + 1, staged: 0 });
            // The historical citation still reopens its exact committed text.
            const historic = await asOwner(() => f.service.readSource({ locator: citation.locator }));
            expect(historic.excerpt).toContain('harbour crossing');
            expect(historic.sourceState).toBe('historical');
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('returns partial budget-exceeded for a genuine per-source ceiling violation and never establishes absence', async () => {
        const f = await fixture();
        try {
            // Many tiny pages keep the canonical payload below maxSourceBytes while the
            // projection exceeds the finite per-source row ceiling.
            const rows = f.service.policy.maxIndexSourceRows;
            const pages = Array.from({ length: rows + 1 }, (_, i) => ({ pageNumber: i + 1, text: `p${i + 1} x` }));
            await create(f.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: 'VPDF-CEILING', title: 'Synthetic ceiling fixture', state: 'extracted', source: { engine: 'upload', url: 'https://example.test/ceiling.pdf', ingestedAt: '2026-12-17T00:00:00Z' }, extractedText: pages });
            await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get('VPDF-CEILING'))!, 'USR-CONTRACT');
            const record = (await f.ctx.store.get('VPDF-CEILING'))!;
            expect(Buffer.byteLength(JSON.stringify(record.payload), 'utf8')).toBeLessThan(f.service.policy.maxSourceBytes);
            await f.refresh();
            expect(indexedRows(f, 'VPDF-CEILING')).toMatchObject({ state: 'failed', diagnostic: 'budget-exceeded', passages: 0, fts: 0, staged: 0 });
            const result = await asOwner(() => f.service.search({ query: `p${rows + 1}`, scope: { recordIds: ['VPDF-CEILING'] } }));
            expect(result.completeness).toBe('partial');
            expect(result.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
            expect(result.hits).toEqual([]);
            // A fully indexed collection elsewhere still answers completely.
            await saveGuide(f, 'VPDF-FULL', 3);
            await f.refresh();
            const negative = await asOwner(() => f.service.search({ query: 'zzz-absent-marker', scope: { recordIds: ['VPDF-FULL'] } }));
            expect(negative.completeness).toBe('complete');
            expect(negative.hits).toEqual([]);
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('projects one long page into more chunks than the batch budget from a small canonical payload, surviving reopen at another batch size', async () => {
        const root = mkdtempSync(join(tmpdir(), 'cl-d1-longpage-'));
        let f = await fixture(root);
        try {
            const policy = f.service.policy;
            // Counterexample calibration: a SINGLE page emitting exactly B+1 chunks
            // (B = maxIndexBatchRows) from a canonical file below maxSourceBytes (1 MiB).
            // 38,950 x 23-char segments = 895,854 chars -> 501 chunks (verified).
            const pageText = ('unique marker segment. '.repeat(38950)) + 'TAIL-MARKER-UNIQUE-9317';
            const payload = { kind: 'vendor-pdf', extractedText: [{ pageNumber: 7, text: pageText }] };
            expect(Buffer.byteLength(JSON.stringify(payload), 'utf8')).toBeLessThan(policy.maxSourceBytes);
            const chunks: Array<{ text: string; anchor: { pageNumber?: number } }> = [];
            const outcome = await forEachPassage(payload, 'extracted-documents', policy, p => chunks.push({ text: p.text, anchor: p.anchor }));
            expect(outcome.state).toBe('ready');
            expect(chunks.length).toBe(policy.budgets.maxIndexBatchRows + 1);
            expect(chunks.at(-1)!.text).toContain('TAIL-MARKER-UNIQUE-9317');
            expect(chunks.every(c => c.anchor.pageNumber === 7)).toBe(true);
            // And it indexes completely through the real service.
            await create(f.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: 'VPDF-LONGPAGE', title: 'Synthetic long page', state: 'extracted', source: { engine: 'upload', url: 'https://example.test/long.pdf', ingestedAt: '2026-12-17T00:00:00Z' }, extractedText: [{ pageNumber: 7, text: pageText }] });
            await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get('VPDF-LONGPAGE'))!, 'USR-CONTRACT');
            await f.refresh();
            expect(indexedRows(f, 'VPDF-LONGPAGE')).toMatchObject({ state: 'ready', passages: chunks.length, fts: chunks.length, staged: 0 });
            const found = await asOwner(() => f.service.search({ query: 'TAIL-MARKER-UNIQUE-9317', scope: { recordIds: ['VPDF-LONGPAGE'] } }));
            expect(found.completeness).toBe('complete');
            const tailHit = found.hits.find(h => h.citation.excerpt.includes('TAIL-MARKER-UNIQUE-9317'));
            expect(tailHit).toBeTruthy();
            expect(tailHit!.citation.locator.anchor).toMatchObject({ kind: 'page', pageNumber: 7 });
            // Counterexample guard: close/reopen with a different batch size and query
            // only the final-chunk marker. Completeness must key to the chunk count, not
            // to page count, canonical size or fixture identity.
            await f.close();
            f = await fixture(root);
            f.service.policy.budgets.maxIndexBatchRows = 64;
            f.service.index.db.exec('DELETE FROM current_sources');
            await f.service.rebuild();
            expect(indexedRows(f, 'VPDF-LONGPAGE')).toMatchObject({ state: 'ready', passages: chunks.length, fts: chunks.length, staged: 0 });
            const reopened = await asOwner(() => f.service.search({ query: 'TAIL-MARKER-UNIQUE-9317', scope: { recordIds: ['VPDF-LONGPAGE'] } }));
            expect(reopened.completeness).toBe('complete');
            const reopenedHit = reopened.hits.find(h => h.citation.excerpt.includes('TAIL-MARKER-UNIQUE-9317'));
            expect(reopenedHit).toBeTruthy();
            expect(reopenedHit!.citation.locator).toMatchObject({ recordId: 'VPDF-LONGPAGE' });
            expect(reopenedHit!.citation.locator.anchor).toMatchObject({ kind: 'page', pageNumber: 7 });
        }
        finally {
            await f.close();
            rmSync(root, { recursive: true, force: true });
        }
    }, 240000);

    it('denies unauthorized readers before and after revocation and keeps oversized canonical bodies unopened', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            await saveGuide(f, 'VPDF-ACL', batch + 2);
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-OUTSIDER', username: 'outsider-reader', displayName: 'Outsider', email: 'outsider@example.test', status: 'active' });
            await f.refresh();
            const outsiderResult = await withReadActor({ userId: 'USR-OUTSIDER' }, () => f.service.search({ query: 'VPDF-ACL-LAST' }));
            expect(outsiderResult.hits).toEqual([]);
            expect(JSON.stringify(outsiderResult)).not.toContain('VPDF-ACL');
            // Revoke: hand the source to another owner, then the previous owner loses access.
            const acl = (await f.ctx.store.list({ kind: 'access-policy' })).find(r => (r.payload as any).resourceRef.id === 'VPDF-ACL')!;
            const changed = await f.ctx.store.update({ envelope: { ...acl, payload: { ...acl.payload as object, ownerUserId: 'USR-OUTSIDER' } }, expectedSha: token(acl)! });
            expect(changed.success).toBe(true);
            await f.refresh();
            const gone = await asOwner(() => f.service.search({ query: 'VPDF-ACL-LAST', scope: { recordIds: ['VPDF-ACL'] } }));
            expect(gone.hits).toEqual([]);
            expect(JSON.stringify(gone)).not.toContain('VPDF-ACL');
            // Oversized canonical source bodies are still never opened (existing protection).
            await create(f.ctx, 'controlled-document', { kind: 'controlled-document', id: 'DOC-D1-OVERSIZED', title: 'Synthetic oversized SOP', state: 'draft', lifecycleId: 'document-controlled-signing', body: 'x'.repeat(f.service.policy.maxSourceBytes + 1) });
            await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get('DOC-D1-OVERSIZED'))!, 'USR-CONTRACT');
            await f.metadata.rebuild(join(f.root, 'empty'));
            const entry = (await f.metadata.query({})).find(e => e.recordId === 'DOC-D1-OVERSIZED')!;
            const original = f.ctx.repoAdapter.getFile.bind(f.ctx.repoAdapter);
            let opened = false;
            const get = (f.ctx.repoAdapter as unknown as { getFile: (path: string, snapshot?: unknown) => Promise<unknown> });
            const real = get.getFile;
            (f.ctx.repoAdapter as unknown as { getFile: typeof real }).getFile = (async (path: string, snapshot?: unknown) => {
                if (path === entry.path) {
                    opened = true;
                    throw new Error('Oversized source body must not be opened');
                }
                return real(path, snapshot);
            }) as typeof real;
            await f.service.rebuild();
            expect(opened).toBe(false);
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('keeps the collecting projection contract for read-path and paper-evidence callers', async () => {
        const f = await fixture();
        try {
            const policy = f.service.policy;
            const payload = { kind: 'vendor-pdf', extractedText: [{ pageNumber: 3, text: 'Exclude 4.22 through 6.85 min for GCSTD-ONE.' }] };
            const projected = await projectPassages(payload, 'extracted-documents', policy);
            expect(projected.state).toBe('ready');
            expect(projected.passages).toHaveLength(1);
            expect(projected.passages[0]!.anchor).toMatchObject({ kind: 'page', pageNumber: 3 });
            expect(projected.passages[0]!.text).toContain('4.22 through 6.85');
        }
        finally {
            await f.close();
        }
    });
});