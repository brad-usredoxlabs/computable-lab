import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { token } from '../revisions/RecordRevisionService.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';
import { PassageIndex, StagedBudgetExceeded, type Manifest } from './PassageIndex.js';
import { loadPassagePolicy } from './policy.js';
import type { Citation } from './types.js';

/**
 * D1 final-repair regressions for the four independently reported defects:
 *
 * (1) a transient second-batch staging failure during the AUTOMATIC worker must
 *     not be acknowledged as terminal: the owned attempt is cleaned, the prior
 *     visible generation is preserved and the work is retried by the worker and
 *     an explicit rebuild WITHOUT any test-side manual enqueue;
 * (2) a tokenizer change across close/reopen must rebuild the FTS index under
 *     the active tokenizer instead of retaining the old FTS5 table;
 * (3) `generation` moves only when the visible current generation changes:
 *     non-current and failed publications never invalidate search cursors;
 * (4) row AND byte bounds are enforced for every indexing write path, including
 *     `put()`, single-citation batches and keyset-paged publication; a single
 *     citation that cannot fit the byte bound yields an honest partial
 *     `budget-exceeded` result, never an oversized write.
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
    const attempts = db.prepare('SELECT COUNT(*) AS n FROM index_attempts WHERE record_id=?').get(recordId) as { n: number };
    return { state: manifest?.state, diagnostic: manifest?.diagnostic?.code, passages, fts, staged: staged.n, attempts: attempts.n };
}

const leftoverWork = (f: F) => {
    const db = f.service.index.db;
    return {
        staged: (db.prepare('SELECT COUNT(*) AS n FROM staging_passages').get() as { n: number }).n,
        attempts: (db.prepare('SELECT COUNT(*) AS n FROM index_attempts').get() as { n: number }).n,
    };
};

/** The automatic worker body (`start()` runs exactly this on every timer tick):
 * reconcile plus drain, with no manual enqueue anywhere. */
const workerTick = async (f: F) => { await (f.service as unknown as { run: (reconcile?: boolean) => Promise<void> }).run.call(f.service, true); };

const FILLER = 'harbour walk '.repeat(20) + '\n';
const guidePages = (pageCount: number, id: string, firstText?: string): Array<{ pageNumber: number; text: string }> => {
    const pages: Array<{ pageNumber: number; text: string }> = [];
    for (let page = 1; page <= pageCount; page++) {
        let text = FILLER;
        if (page === 1)
            text = firstText ?? `First marker ${id}-FIRST harbour crossing.`;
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
const guide = (id: string, pageCount: number, firstText?: string) => ({ kind: 'vendor-pdf', recordId: id, title: `Synthetic ${id} travel guide`, state: 'extracted', source: { engine: 'upload', url: `https://example.test/${id}.pdf`, ingestedAt: '2026-12-17T00:00:00Z' }, extractedText: guidePages(pageCount, id, firstText) });
async function saveGuide(f: F, id: string, pageCount: number, firstText?: string) {
    await create(f.ctx, 'vendor-pdf', guide(id, pageCount, firstText));
    await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get(id))!, 'USR-CONTRACT');
}

/** One-shot injection of a transient PUBLISH failure after staging: the Nth
 * publish() call for one record fails, mimicking a real write error at
 * publication time. The wrapper only counts publications for that record. */
function injectTransientPublishFailure(index: PassageIndex, recordId: string, callNumber: number) {
    const original = index.publish.bind(index);
    let calls = 0;
    (index as { publish: typeof index.publish }).publish = ((manifest: Parameters<typeof original>[0], ...rest: Parameters<typeof original>[1]) => {
        if (manifest.recordId === recordId) {
            calls += 1;
            if (calls === callNumber)
                throw new Error('injected transient publication failure');
        }
        return original(manifest, ...rest);
    }) as typeof index.publish;
    return () => { (index as { publish: typeof index.publish }).publish = original; };
}

/** One-shot injection of a transient failure on the Nth `stage()` call for one
 * record, mimicking a real write error between batches. The returned restore
 * function also carries `sizes`: the row count of every intercepted batch, so a
 * test can prove WHICH stage (intermediate or final) the failure hit. */
function injectTransientStageFailure(index: PassageIndex, recordId: string, callNumber: number) {
    const original = index.stage.bind(index);
    let calls = 0;
    const sizes: number[] = [];
    (index as { stage: typeof index.stage }).stage = ((key: string, attempt: string, id: string, citations: Parameters<typeof original>[3]) => {
        if (id === recordId) {
            calls += 1;
            sizes.push(citations.length);
            if (calls === callNumber)
                throw new Error('injected transient between-batch failure');
        }
        return original(key, attempt, id, citations);
    }) as typeof index.stage;
    const restore = () => { (index as { stage: typeof index.stage }).stage = original; };
    (restore as { sizes: number[] }).sizes = sizes;
    return restore;
}

describe('D1 final repair: transient retry, tokenizer upgrades, generations, write bounds', () => {
    it('(1) a transient failure on the FINAL batch of an exact-2B source retries via the automatic worker without manual enqueue', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            // EXACTLY 2B projected passages: 2B+1 pages with blank page 2 means
            // 2B non-blank pages, one chunk each. The projector flushes the first
            // B-row batch before appending row B+1, so the SECOND stage call is
            // the FINAL staging flush of the remaining B rows — this is the case
            // that falsifies the final-flush diagnosis. (A 2B+2-page fixture would
            // project 2B+1 passages and turn the second stage into an intermediate
            // flush, which the try/catch already handles: see the control below.)
            await saveGuide(f, 'VPDF-WTRANS', 2 * batch + 1);
            await f.metadata.rebuild(join(f.root, 'empty'));
            expect(f.service.index.jobs(10), 'a fresh source has no queued work yet').toEqual([]);
            const restore = injectTransientStageFailure(f.service.index, 'VPDF-WTRANS', 2);
            // First automatic worker tick: reconcile enqueues the fresh source,
            // drain stages its first batch and then hits the injected failure on
            // the FINAL flush. No manual enqueue, rebuild or acknowledgment.
            await workerTick(f);
            restore();
            // Precondition proof: the projection made exactly two stage calls,
            // each carrying a full B-row batch, and the injected failure hit the
            // second (final) one. (The pre-fix defect path appends its own
            // intercepted 0-row put(), so only the first two calls are asserted
            // here; the defect itself is caught by the assertions that follow.)
            expect((restore as { sizes: number[] }).sizes.slice(0, 2)).toEqual([batch, batch]);
            // The failure is transient: no terminal diagnosis, no published
            // generation, and the abandoned attempt (including the already
            // staged first batch) is fully cleaned up.
            expect(indexedRows(f, 'VPDF-WTRANS')).toMatchObject({ state: undefined, passages: 0, fts: 0, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            expect(f.service.index.db.prepare('SELECT COUNT(*) AS n FROM manifests WHERE record_id=?').get('VPDF-WTRANS')).toEqual({ n: 0 });
            // The work was NOT acknowledged: the job is still queued for retry.
            expect(f.service.index.jobs(10).map(j => j.record_id)).toContain('VPDF-WTRANS');
            // Second automatic worker tick: the same queued job retries and
            // completes with exact counts. No manual enqueue happened anywhere.
            await workerTick(f);
            expect(indexedRows(f, 'VPDF-WTRANS')).toMatchObject({ state: 'ready', passages: 2 * batch, fts: 2 * batch, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            expect(f.service.index.jobs(10)).toEqual([]);
            // No duplicate passage rows: the retried generation holds exactly 2B
            // rows and exactly 2B matching FTS entries for distinct passages.
            const current = f.service.index.db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-WTRANS') as { manifest_key: string };
            expect((f.service.index.db.prepare('SELECT COUNT(DISTINCT id) AS n FROM passages WHERE manifest_key=?').get(current.manifest_key) as { n: number }).n).toBe(2 * batch);
            // The completed generation is searchable through the FTS index.
            const hits = f.service.index.search([current.manifest_key], 'VPDF-WTRANS-LAST', 10);
            expect(hits.length).toBeGreaterThan(0);
            expect(hits[0]!.citation.excerpt).toContain('VPDF-WTRANS-LAST');
            // A subsequent explicit rebuild over the healthy source is a no-op.
            await f.service.rebuild();
            expect(indexedRows(f, 'VPDF-WTRANS')).toMatchObject({ state: 'ready', passages: 2 * batch, fts: 2 * batch, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('(1-control) the SAME second-stage injection with 2B+1 passages hits an INTERMEDIATE flush and retries cleanly', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            // Counterexample control: 2B+2 pages with blank page 2 project 2B+1
            // passages, so the stage calls are B, B and a FINAL batch of 1. The
            // second-stage injection therefore lands on an INTERMEDIATE flush,
            // inside the projection try/catch. This control cannot falsify the
            // final-flush diagnosis; only the exact-2B case above can.
            await saveGuide(f, 'VPDF-WCTRL', 2 * batch + 2);
            await f.metadata.rebuild(join(f.root, 'empty'));
            const restore = injectTransientStageFailure(f.service.index, 'VPDF-WCTRL', 2);
            await workerTick(f);
            restore();
            expect((restore as { sizes: number[] }).sizes).toEqual([batch, batch]);
            expect(indexedRows(f, 'VPDF-WCTRL')).toMatchObject({ state: undefined, passages: 0, fts: 0, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            expect(f.service.index.jobs(10).map(j => j.record_id)).toContain('VPDF-WCTRL');
            await workerTick(f);
            expect(indexedRows(f, 'VPDF-WCTRL')).toMatchObject({ state: 'ready', passages: 2 * batch + 1, fts: 2 * batch + 1, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            expect(f.service.index.jobs(10)).toEqual([]);
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('(1-counterexample) an exact-2B final-stage failure at B=137 survives close/reopen with exact counts and a unique last marker', async () => {
        const root = mkdtempSync(join(tmpdir(), 'cl-d1-final137-'));
        let f = await fixture(root);
        try {
            // Independent challenge: the SAME final-stage repair must hold at a
            // different batch size. B=137 with 2B+1 pages and blank page 2 gives
            // exactly 2B passages and two B-row stage calls; the injection hits
            // the FINAL flush again. A pass only at the default B=500 would be
            // insufficient.
            const batch = 137;
            f.service.policy.budgets.maxIndexBatchRows = batch;
            const marker = 'VPDF-R137-LAST unique marker zq7x4m';
            const pages: Array<{ pageNumber: number; text: string }> = [];
            for (let page = 1; page <= 2 * batch + 1; page++) {
                let text = FILLER;
                if (page === 1)
                    text = 'First marker VPDF-R137-FIRST harbour crossing.';
                else if (page === 2)
                    text = '';
                else if (page === 2 * batch + 1)
                    text = marker + ' ferry timetable.';
                else if (page === Math.ceil((2 * batch + 1) / 2))
                    text = 'Middle marker VPDF-R137-MIDDLE tram transfer.';
                pages.push({ pageNumber: page, text });
            }
            await create(f.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: 'VPDF-R137', title: 'Synthetic VPDF-R137 travel guide', state: 'extracted', source: { engine: 'upload', url: 'https://example.test/vpdf-r137.pdf', ingestedAt: '2026-12-17T00:00:00Z' }, extractedText: pages });
            await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get('VPDF-R137'))!, 'USR-CONTRACT');
            await f.metadata.rebuild(join(f.root, 'empty'));
            const restore = injectTransientStageFailure(f.service.index, 'VPDF-R137', 2);
            await workerTick(f);
            restore();
            expect((restore as { sizes: number[] }).sizes.slice(0, 2)).toEqual([batch, batch]);
            // Failed FINAL batch at B=137: nothing published, nothing orphaned,
            // and the job stays queued for the automatic worker.
            expect(indexedRows(f, 'VPDF-R137')).toMatchObject({ state: undefined, passages: 0, fts: 0, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            expect(f.service.index.jobs(10).map(j => j.record_id)).toContain('VPDF-R137');
            // Automatic retry publishes the exact generation. No manual enqueue.
            await workerTick(f);
            expect(indexedRows(f, 'VPDF-R137')).toMatchObject({ state: 'ready', passages: 2 * batch, fts: 2 * batch, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            expect(f.service.index.jobs(10)).toEqual([]);
            const db = f.service.index.db;
            const current = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-R137') as { manifest_key: string };
            expect((db.prepare('SELECT COUNT(DISTINCT id) AS n FROM passages WHERE manifest_key=?').get(current.manifest_key) as { n: number }).n).toBe(2 * batch);
            await f.close();
            // Reopen the SAME store with a fresh index: the published generation,
            // exact row/FTS counts and the unique last-page marker are durable.
            const index = new PassageIndex(join(root, 'passages.sqlite'), loadPassagePolicy());
            try {
                const currentAfter = index.db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-R137') as { manifest_key: string };
                expect(currentAfter.manifest_key).toBe(current.manifest_key);
                expect((index.db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get(current.manifest_key) as { n: number }).n).toBe(2 * batch);
                expect((index.db.prepare('SELECT COUNT(*) AS n FROM passage_fts f JOIN passages p ON p.id=f.rowid WHERE p.manifest_key=?').get(current.manifest_key) as { n: number }).n).toBe(2 * batch);
                expect((index.db.prepare('SELECT COUNT(*) AS n FROM staging_passages').get() as { n: number }).n).toBe(0);
                expect((index.db.prepare('SELECT COUNT(*) AS n FROM index_attempts').get() as { n: number }).n).toBe(0);
                const hits = index.search([current.manifest_key], marker, 10);
                expect(hits.length).toBeGreaterThan(0);
                expect(hits[0]!.citation.excerpt).toContain(marker);
            }
            finally {
                index.close();
            }
        }
        finally {
            await f.close();
            rmSync(root, { recursive: true, force: true });
        }
    }, 240000);

    it('(P1) a publish failure on the failed-projection path preserves the prior ready generation and retries automatically', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            // Independent challenge: a prior READY generation exists, the edit
            // makes the NEW version's projection fail deterministically (all pages
            // blank -> extraction-unavailable), and the one-shot publish failure
            // hits the failed-projection publication itself. A fresh-source
            // staging test cannot validate this repair.
            await saveGuide(f, 'VPDF-PUBFAIL', 2 * batch + 1);
            await f.refresh();
            const db = f.service.index.db;
            const before = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-PUBFAIL') as { manifest_key: string };
            expect(indexedRows(f, 'VPDF-PUBFAIL')).toMatchObject({ state: 'ready', passages: 2 * batch, fts: 2 * batch, staged: 0, attempts: 0 });
            const record = (await f.ctx.store.get('VPDF-PUBFAIL'))!;
            const failing = { ...guide('VPDF-PUBFAIL', 3), extractedText: [{ pageNumber: 1, text: '' }, { pageNumber: 2, text: '' }, { pageNumber: 3, text: '' }] };
            const update = await f.ctx.store.update({ envelope: { ...record, payload: failing }, expectedSha: token(record)! });
            expect(update.success).toBe(true);
            await f.metadata.rebuild(join(f.root, 'empty'));
            const restore = injectTransientPublishFailure(f.service.index, 'VPDF-PUBFAIL', 1);
            // First automatic worker tick: the failed-projection publication hits
            // the injected one-shot failure. No manual enqueue, rebuild or ack.
            await workerTick(f);
            restore();
            // The prior visible generation survives untouched: same current
            // pointer, same ready manifest, same exact rows, and NO new or terminal
            // manifest for the record (the failed publication wrote nothing).
            const during = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-PUBFAIL') as { manifest_key: string };
            expect(during.manifest_key).toBe(before.manifest_key);
            expect(f.service.index.manifest(during.manifest_key)).toMatchObject({ state: 'ready' });
            expect((db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get(during.manifest_key) as { n: number }).n).toBe(2 * batch);
            expect((db.prepare('SELECT COUNT(*) AS n FROM manifests WHERE record_id=?').get('VPDF-PUBFAIL') as { n: number }).n).toBe(1);
            expect(indexedRows(f, 'VPDF-PUBFAIL')).toMatchObject({ state: 'ready', passages: 2 * batch, fts: 2 * batch, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            // The work was NOT acknowledged: the job is still queued for retry.
            expect(f.service.index.jobs(10).map(j => j.record_id)).toContain('VPDF-PUBFAIL');
            // Restore good content through a normal edit; reconcile picks up the
            // new revision on the next automatic tick.
            const revised = (await f.ctx.store.get('VPDF-PUBFAIL'))!;
            const payload = { ...guide('VPDF-PUBFAIL', 2 * batch + 1, 'First marker VPDF-PUBFAIL-FIRST revised boarding gate.'), extractedText: guidePages(2 * batch + 1, 'VPDF-PUBFAIL', 'First marker VPDF-PUBFAIL-FIRST revised boarding gate.') };
            const revert = await f.ctx.store.update({ envelope: { ...revised, payload }, expectedSha: token(revised)! });
            expect(revert.success).toBe(true);
            await f.metadata.rebuild(join(f.root, 'empty'));
            // Second automatic worker tick: the queued job retries and publishes
            // exactly 2B passages and 2B FTS entries.
            await workerTick(f);
            expect(indexedRows(f, 'VPDF-PUBFAIL')).toMatchObject({ state: 'ready', passages: 2 * batch, fts: 2 * batch, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            expect(f.service.index.jobs(10)).toEqual([]);
            const after = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-PUBFAIL') as { manifest_key: string };
            expect(after.manifest_key).not.toBe(before.manifest_key);
            const hits = f.service.index.search([after.manifest_key], 'VPDF-PUBFAIL-LAST', 10);
            expect(hits.length).toBeGreaterThan(0);
            expect(hits[0]!.citation.excerpt).toContain('VPDF-PUBFAIL-LAST');
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('(P2) a publish failure on the ready-projection path preserves the prior generation and retries automatically', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            await saveGuide(f, 'VPDF-PUBREADY', 2 * batch + 1);
            // Index through the worker itself, then edit to a new 2B-passage
            // revision so the retry lands on exactly 2B rows again.
            await f.metadata.rebuild(join(f.root, 'empty'));
            await workerTick(f);
            const db = f.service.index.db;
            const before = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-PUBREADY') as { manifest_key: string };
            expect(indexedRows(f, 'VPDF-PUBREADY')).toMatchObject({ state: 'ready', passages: 2 * batch, fts: 2 * batch, staged: 0, attempts: 0 });
            const record = (await f.ctx.store.get('VPDF-PUBREADY'))!;
            const payload = { ...guide('VPDF-PUBREADY', 2 * batch + 1, 'First marker VPDF-PUBREADY-FIRST revised boarding gate.'), extractedText: guidePages(2 * batch + 1, 'VPDF-PUBREADY', 'First marker VPDF-PUBREADY-FIRST revised boarding gate.') };
            const update = await f.ctx.store.update({ envelope: { ...record, payload }, expectedSha: token(record)! });
            expect(update.success).toBe(true);
            await f.metadata.rebuild(join(f.root, 'empty'));
            const restore = injectTransientPublishFailure(f.service.index, 'VPDF-PUBREADY', 1);
            await workerTick(f);
            restore();
            // The prior visible generation survives: same pointer, same ready
            // manifest, same exact rows, one manifest total, no leftovers, and the
            // job stays queued.
            const during = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-PUBREADY') as { manifest_key: string };
            expect(during.manifest_key).toBe(before.manifest_key);
            expect((db.prepare('SELECT COUNT(*) AS n FROM manifests WHERE record_id=?').get('VPDF-PUBREADY') as { n: number }).n).toBe(1);
            expect(indexedRows(f, 'VPDF-PUBREADY')).toMatchObject({ state: 'ready', passages: 2 * batch, fts: 2 * batch, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            expect(f.service.index.jobs(10).map(j => j.record_id)).toContain('VPDF-PUBREADY');
            await workerTick(f);
            expect(indexedRows(f, 'VPDF-PUBREADY')).toMatchObject({ state: 'ready', passages: 2 * batch, fts: 2 * batch, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            expect(f.service.index.jobs(10)).toEqual([]);
            const after = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-PUBREADY') as { manifest_key: string };
            expect(after.manifest_key).not.toBe(before.manifest_key);
            expect((db.prepare('SELECT COUNT(DISTINCT id) AS n FROM passages WHERE manifest_key=?').get(after.manifest_key) as { n: number }).n).toBe(2 * batch);
            await f.refresh();
            const revisionHits = (await asOwner(() => f.service.search({ query: 'VPDF-PUBREADY-FIRST', scope: { recordIds: ['VPDF-PUBREADY'] } }))).hits;
            expect(revisionHits.some(h => h.citation.excerpt.includes('revised boarding gate'))).toBe(true);
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('(P3) put() discards the owned attempt when publication fails after staging', () => {
        const policy = loadPassagePolicy();
        const index = new PassageIndex(':memory:', policy);
        try {
            const manifest = (id: string): Manifest => ({ key: id, recordId: id, adapterId: 'record-descriptions', adapterVersion: '1', extractorVersion: policy.extractorVersion, sourceHash: 'a'.repeat(64), headerHash: 'header', state: 'ready', sourceState: 'current' });
            const citation = (id: string, text: string): Citation => ({ id, excerpt: text, sourceClass: 'record', meaning: 'document', sourceState: 'current', locator: { kind: 'record-commit', recordId: id, schemaId: 'schema', repositoryId: 'repo', commit: 'a'.repeat(40), path: 'records/source.yaml', blobHash: 'b'.repeat(40), contentHash: 'c'.repeat(64), fieldPath: '$.notes', adapter: { id: 'record-descriptions', version: '1' }, anchor: { kind: 'text-range', quality: 'observed', span: { start: 0, end: text.length, representation: 'source-text', offsetUnit: 'utf16-code-units' } } }, textHash: 'd'.repeat(64) });
            // A prior visible generation exists and must survive the failure.
            index.put(manifest('prior'), [citation('prior', 'prior generation marker passage.')], true);
            const generationBefore = index.state('generation');
            const db = index.db;
            // One-shot publication failure AFTER staging succeeded.
            const original = index.publish.bind(index);
            (index as { publish: typeof index.publish }).publish = ((m: Parameters<typeof original>[0], ...rest: Parameters<typeof original>[1]) => {
                (index as { publish: typeof index.publish }).publish = original;
                if (m.key === 'failpub')
                    throw new Error('injected transient publication failure');
                return original(m, ...rest);
            }) as typeof index.publish;
            expect(() => index.put(manifest('failpub'), [citation('failpub', 'failpub marker passage.')], true)).toThrow(/injected transient publication failure/);
            // The failed publication left NOTHING behind: no staged rows, no
            // attempt registration, no live rows; the prior generation is intact.
            expect((db.prepare('SELECT COUNT(*) AS n FROM staging_passages').get() as { n: number }).n).toBe(0);
            expect((db.prepare('SELECT COUNT(*) AS n FROM index_attempts').get() as { n: number }).n).toBe(0);
            expect((db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get('failpub') as { n: number }).n).toBe(0);
            expect(index.state('generation')).toBe(generationBefore);
            expect(index.current().map(c => c.manifest_key)).toEqual(['prior']);
            expect(index.search(['prior'], 'prior generation marker', 10).length).toBeGreaterThan(0);
            // With the attempt fully cleaned, a retry for the same key succeeds.
            index.put(manifest('failpub'), [citation('failpub', 'failpub marker passage.')], true);
            expect((db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get('failpub') as { n: number }).n).toBe(1);
            expect((db.prepare('SELECT COUNT(*) AS n FROM index_attempts').get() as { n: number }).n).toBe(0);
        }
        finally {
            index.close();
        }
    });

    it('(P4) a one-shot abandon failure on the failed-projection path preserves the prior generation and retries automatically', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            // Independent abandon-only counterexample, ported from the review:
            // a prior READY generation exists, the edit makes the NEW version's
            // projection fail deterministically (all pages blank ->
            // extraction-unavailable), and a one-shot failure hits the
            // failed-projection cleanup write (index.abandon) itself. A
            // staging-only or publication-only test cannot validate this path.
            await saveGuide(f, 'VPDF-ABANDON', 2 * batch + 1);
            await f.refresh();
            const db = f.service.index.db;
            const before = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-ABANDON') as { manifest_key: string };
            expect(indexedRows(f, 'VPDF-ABANDON')).toMatchObject({ state: 'ready', passages: 2 * batch, fts: 2 * batch, staged: 0, attempts: 0 });
            const record = (await f.ctx.store.get('VPDF-ABANDON'))!;
            const failing = { ...guide('VPDF-ABANDON', 3), extractedText: [{ pageNumber: 1, text: '' }, { pageNumber: 2, text: '' }, { pageNumber: 3, text: '' }] };
            const update = await f.ctx.store.update({ envelope: { ...record, payload: failing }, expectedSha: token(record)! });
            expect(update.success).toBe(true);
            await f.metadata.rebuild(join(f.root, 'empty'));
            const original = f.service.index.abandon.bind(f.service.index);
            let calls = 0;
            (f.service.index as { abandon: typeof f.service.index.abandon }).abandon = ((key: string, attempt: string) => {
                calls += 1;
                if (calls === 1)
                    throw new Error('injected transient abandon failure');
                return original(key, attempt);
            }) as typeof f.service.index.abandon;
            // First automatic worker tick: the failed-projection cleanup hits the
            // injected one-shot abandon failure. No manual enqueue, rebuild or ack.
            await workerTick(f);
            (f.service.index as { abandon: typeof f.service.index.abandon }).abandon = original;
            expect(calls, 'the injected failure hit the failed-projection abandon write').toBe(1);
            // The prior visible generation survives untouched: same current
            // pointer, same ready manifest, same exact rows, ONE manifest total,
            // and no staged or attempt leftovers.
            const after = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-ABANDON') as { manifest_key: string };
            expect(after.manifest_key).toBe(before.manifest_key);
            expect(f.service.index.manifest(after.manifest_key)).toMatchObject({ state: 'ready' });
            expect((db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get(after.manifest_key) as { n: number }).n).toBe(2 * batch);
            expect((db.prepare('SELECT COUNT(*) AS n FROM manifests WHERE record_id=?').get('VPDF-ABANDON') as { n: number }).n).toBe(1);
            expect(indexedRows(f, 'VPDF-ABANDON')).toMatchObject({ state: 'ready', passages: 2 * batch, fts: 2 * batch, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            // The work was NOT acknowledged: the job is still queued for retry.
            expect(f.service.index.jobs(10).map(j => j.record_id)).toContain('VPDF-ABANDON');
            // Restore good content through a normal edit; reconcile picks up the
            // new revision on the next automatic tick.
            const revised = (await f.ctx.store.get('VPDF-ABANDON'))!;
            const payload = { ...guide('VPDF-ABANDON', 2 * batch + 1, 'First marker VPDF-ABANDON-FIRST revised boarding gate.'), extractedText: guidePages(2 * batch + 1, 'VPDF-ABANDON', 'First marker VPDF-ABANDON-FIRST revised boarding gate.') };
            const revert = await f.ctx.store.update({ envelope: { ...revised, payload }, expectedSha: token(revised)! });
            expect(revert.success).toBe(true);
            await f.metadata.rebuild(join(f.root, 'empty'));
            // Second automatic worker tick: the queued job retries and publishes
            // exactly 2B passages and 2B FTS entries with zero leftovers.
            await workerTick(f);
            expect(indexedRows(f, 'VPDF-ABANDON')).toMatchObject({ state: 'ready', passages: 2 * batch, fts: 2 * batch, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            expect(f.service.index.jobs(10)).toEqual([]);
            const retried = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-ABANDON') as { manifest_key: string };
            expect(retried.manifest_key).not.toBe(before.manifest_key);
            expect((db.prepare('SELECT COUNT(DISTINCT id) AS n FROM passages WHERE manifest_key=?').get(retried.manifest_key) as { n: number }).n).toBe(2 * batch);
            const hits = f.service.index.search([retried.manifest_key], 'VPDF-ABANDON-LAST', 10);
            expect(hits.length).toBeGreaterThan(0);
            expect(hits[0]!.citation.excerpt).toContain('VPDF-ABANDON-LAST');
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('(1) a transient failure preserves the prior visible generation while the edit retries', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            await saveGuide(f, 'VPDF-PRESERVE', 2 * batch + 2);
            await f.refresh();
            const db = f.service.index.db;
            const before = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-PRESERVE') as { manifest_key: string };
            expect(indexedRows(f, 'VPDF-PRESERVE')).toMatchObject({ state: 'ready', passages: 2 * batch + 1, fts: 2 * batch + 1, staged: 0 });
            // A new revision with the same passage count: the retry must land on
            // exactly 2B+1 passages/FTS rows again.
            const record = (await f.ctx.store.get('VPDF-PRESERVE'))!;
            const payload = { ...guide('VPDF-PRESERVE', 2 * batch + 2, 'First marker VPDF-PRESERVE-FIRST revised boarding gate.'), extractedText: guidePages(2 * batch + 2, 'VPDF-PRESERVE', 'First marker VPDF-PRESERVE-FIRST revised boarding gate.') };
            const update = await f.ctx.store.update({ envelope: { ...record, payload }, expectedSha: token(record)! });
            expect(update.success).toBe(true);
            await f.metadata.rebuild(join(f.root, 'empty'));
            const restore = injectTransientStageFailure(f.service.index, 'VPDF-PRESERVE', 2);
            await workerTick(f);
            restore();
            // The prior visible generation survives untouched: same current
            // pointer, same ready manifest, same exact rows. Nothing partial or
            // failed replaced it, and the abandoned attempt is cleaned up.
            const during = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-PRESERVE') as { manifest_key: string };
            expect(during.manifest_key).toBe(before.manifest_key);
            expect(f.service.index.manifest(during.manifest_key)).toMatchObject({ state: 'ready' });
            expect((db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get(during.manifest_key) as { n: number }).n).toBe(2 * batch + 1);
            expect(indexedRows(f, 'VPDF-PRESERVE')).toMatchObject({ state: 'ready', passages: 2 * batch + 1, fts: 2 * batch + 1, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            // The retry is still queued: the worker retries it without manual enqueue.
            expect(f.service.index.jobs(10).map(j => j.record_id)).toContain('VPDF-PRESERVE');
            await workerTick(f);
            expect(indexedRows(f, 'VPDF-PRESERVE')).toMatchObject({ state: 'ready', passages: 2 * batch + 1, fts: 2 * batch + 1, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            expect(f.service.index.jobs(10)).toEqual([]);
            const after = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-PRESERVE') as { manifest_key: string };
            expect(after.manifest_key).not.toBe(before.manifest_key);
            // The new revision is current and searchable: the revised first-page
            // marker is served. (Search also expands the seed source into its other
            // passages as graph candidates, so marker hits are selected by excerpt.)
            await f.refresh();
            const revisionHits = (await asOwner(() => f.service.search({ query: 'VPDF-PRESERVE-FIRST', scope: { recordIds: ['VPDF-PRESERVE'] } }))).hits;
            expect(revisionHits.some(h => h.citation.excerpt.includes('revised boarding gate'))).toBe(true);
            expect(revisionHits.every(h => !h.citation.excerpt.includes('harbour crossing'))).toBe(true);
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('(2) a tokenizer change across close/reopen rebuilds the FTS under the active tokenizer', async () => {
        const root = mkdtempSync(join(tmpdir(), 'cl-d1-tokenizer-'));
        let f = await fixture(root);
        try {
            await saveGuide(f, 'VPDF-TOKEN', 3);
            // Replace the first page marker with a diacritic word so the FTS
            // tokenizer choice is observable through search behaviour.
            const record = (await f.ctx.store.get('VPDF-TOKEN'))!;
            const payload = { ...guide('VPDF-TOKEN', 3), extractedText: [{ pageNumber: 1, text: 'First marker VPDF-TOKEN-FIRST café harbour.' }, { pageNumber: 2, text: '' }, { pageNumber: 3, text: 'Last marker VPDF-TOKEN-LAST ferry timetable.' }] };
            const update = await f.ctx.store.update({ envelope: { ...record, payload }, expectedSha: token(record)! });
            expect(update.success).toBe(true);
            await f.refresh();
            expect(indexedRows(f, 'VPDF-TOKEN')).toMatchObject({ state: 'ready', passages: 2, fts: 2, staged: 0 });
            // Baseline under the shipped tokenizer (remove_diacritics 2): 'cafe'
            // matches the indexed 'café'.
            const db = f.service.index.db;
            const current = db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get('VPDF-TOKEN') as { manifest_key: string };
            expect(f.service.index.search([current.manifest_key], 'cafe', 10).length).toBeGreaterThan(0);
            const manifestBefore = f.service.index.manifest(current.manifest_key)!;
            await f.close();
            // Reopen the same store under a DIFFERENT FTS tokenizer. FTS5 cannot
            // change a table's tokenizer in place, so the index must rebuild the
            // FTS rows under the active tokenizer while retaining history.
            const policy = loadPassagePolicy();
            policy.tokenizer = 'unicode61 remove_diacritics 0';
            const index = new PassageIndex(join(root, 'passages.sqlite'), policy);
            try {
                // Historical manifests, passages and stable citation IDs survive.
                expect(index.manifest(current.manifest_key)).toEqual(manifestBefore);
                expect((index.db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get(current.manifest_key) as { n: number }).n).toBe(2);
                // The FTS content was rebuilt under remove_diacritics 0: 'cafe'
                // no longer matches the diacritic-bearing text.
                expect(index.search([current.manifest_key], 'cafe', 10)).toEqual([]);
                expect(index.search([current.manifest_key], 'café', 10).length).toBeGreaterThan(0);
                // Publishing fresh text under the new policy behaves identically.
                index.put({ ...manifestBefore, key: current.manifest_key, headerHash: 'new-header' }, [{ ...index.passages([current.manifest_key], 10)[0]!.citation, excerpt: 'fresh café passage' }], true);
                expect(index.search([current.manifest_key], 'cafe', 10)).toEqual([]);
                expect(index.search([current.manifest_key], 'café', 10).length).toBeGreaterThan(0);
                expect(index.state('fts_tokenizer')).toBe(policy.tokenizer);
            }
            finally {
                index.close();
            }
        }
        finally {
            await f.close();
            rmSync(root, { recursive: true, force: true });
        }
    }, 240000);

    it('(3) generation moves only when the visible current generation changes', () => {
        const policy = loadPassagePolicy();
        const index = new PassageIndex(':memory:', policy);
        try {
            const manifest = (id: string, header = 'header', recordId = id): Manifest => ({ key: id, recordId, adapterId: 'record-descriptions', adapterVersion: '1', extractorVersion: policy.extractorVersion, sourceHash: 'a'.repeat(64), headerHash: header, state: 'ready', sourceState: 'current' });
            const citation = (id: string, text: string): Citation => ({ id, excerpt: text, sourceClass: 'record', meaning: 'document', sourceState: 'current', locator: { kind: 'record-commit', recordId: id, schemaId: 'schema', repositoryId: 'repo', commit: 'a'.repeat(40), path: 'records/source.yaml', blobHash: 'b'.repeat(40), contentHash: 'c'.repeat(64), fieldPath: '$.notes', adapter: { id: 'record-descriptions', version: '1' }, anchor: { kind: 'text-range', quality: 'observed', span: { start: 0, end: text.length, representation: 'source-text', offsetUnit: 'utf16-code-units' } }, textHash: 'd'.repeat(64) } });
            // Non-current publications never create or move a visible generation.
            index.put(manifest('hist-1'), [citation('hist-1', 'Exclude 4.22 through 6.85 min.')], false);
            expect(index.state('generation')).toBe(undefined);
            expect(index.current()).toEqual([]);
            index.put(manifest('hist-2'), [citation('hist-2', 'Exclude 5.00 to 7.00 min.')], false);
            expect(index.state('generation')).toBe(undefined);
            // A failed non-current publication is invisible to cursors too.
            index.put({ ...manifest('hist-3'), state: 'failed', diagnostic: { code: 'version-unavailable', message: 'x' } }, [], false);
            expect(index.state('generation')).toBe(undefined);
            // The first current publication creates the visible generation.
            index.put(manifest('cur-1', 'header-1', 'REC-GEN'), [citation('cur-1', 'Exclude 4.22 through 6.85 min.')], true);
            expect(index.state('generation')).toBe('1');
            expect(index.current()).toHaveLength(1);
            // Re-publishing the SAME manifest as current changes nothing visible.
            index.put(manifest('cur-1', 'header-1', 'REC-GEN'), [citation('cur-1', 'Exclude 4.22 through 6.85 min.')], true);
            expect(index.state('generation')).toBe('1');
            // A failed re-publication of the current manifest keeps the pointer
            // but invalidates cursors because its passages disappeared.
            index.put({ ...manifest('cur-1', 'header-1', 'REC-GEN'), state: 'failed', diagnostic: { code: 'budget-exceeded', message: 'x' } }, [], true);
            expect(index.state('generation')).toBe('2');
            expect(index.current()).toHaveLength(1);
            // Switching to another manifest invalidates cursors again.
            index.put(manifest('cur-2', 'header-2', 'REC-GEN'), [citation('cur-2', 'Exclude 5.00 to 7.00 min.')], true);
            expect(index.state('generation')).toBe('3');
            expect(index.current()).toHaveLength(1);
        }
        finally {
            index.close();
        }
    });

    it('(4) put() enforces the row and byte bounds for every write batch', () => {
        const policy = loadPassagePolicy();
        policy.budgets.maxIndexBatchBytes = 4000;
        policy.budgets.maxIndexBatchRows = 500;
        const index = new PassageIndex(':memory:', policy);
        try {
            const manifest = (id: string): Manifest => ({ key: id, recordId: id, adapterId: 'record-descriptions', adapterVersion: '1', extractorVersion: policy.extractorVersion, sourceHash: 'a'.repeat(64), headerHash: 'header', state: 'ready', sourceState: 'current' });
            const citation = (id: string, text: string): Citation => ({ id, excerpt: text, sourceClass: 'record', meaning: 'document', sourceState: 'current', locator: { kind: 'record-commit', recordId: id, schemaId: 'schema', repositoryId: 'repo', commit: 'a'.repeat(40), path: 'records/source.yaml', blobHash: 'b'.repeat(40), contentHash: 'c'.repeat(64), fieldPath: '$.notes', adapter: { id: 'record-descriptions', version: '1' }, anchor: { kind: 'text-range', quality: 'observed', span: { start: 0, end: text.length, representation: 'source-text', offsetUnit: 'utf16-code-units' } }, textHash: 'd'.repeat(64) } });
            // Observe every staging write transaction: each must stay within BOTH
            // bounds. The row bound alone would allow all ten citations in one
            // batch; the 4000-byte bound must split them into several writes.
            const db = index.db as unknown as { prepare: typeof index.db.prepare; transaction: typeof index.db.transaction };
            const realPrepare = index.db.prepare.bind(index.db);
            const realTransaction = index.db.transaction.bind(index.db);
            let maxBatchRows = 0, maxBatchBytes = 0, batches = 0, batchRows = 0, batchBytes = 0, inTransaction = false, transactionHasStaging = false, depth = 0;
            db.prepare = ((sql: string) => {
                const stmt = realPrepare(sql);
                if (sql.startsWith('INSERT INTO staging_passages')) {
                    const realRun = stmt.run.bind(stmt);
                    (stmt as { run: typeof stmt.run }).run = ((...args: unknown[]) => {
                        batchRows += 1;
                        batchBytes += Number(args[4]);
                        transactionHasStaging = true;
                        return realRun(...args);
                    }) as typeof stmt.run;
                }
                return stmt;
            }) as typeof index.db.prepare;
            db.transaction = ((fn: (...args: never[]) => unknown) => realTransaction((...args: never[]) => {
                depth += 1;
                const topLevel = depth === 1;
                if (topLevel) { batchRows = 0; batchBytes = 0; transactionHasStaging = false; }
                try {
                    return fn(...args);
                }
                finally {
                    depth -= 1;
                    if (topLevel && transactionHasStaging) {
                        batches += 1;
                        maxBatchRows = Math.max(maxBatchRows, batchRows);
                        maxBatchBytes = Math.max(maxBatchBytes, batchBytes);
                    }
                }
            })) as typeof index.db.transaction;
            // Ten ~1.4 KB serialized citations: the 4000-byte bound must split
            // them into several bounded batches.
            const citations = Array.from({ length: 10 }, (_, i) => citation('batched', 'word '.repeat(280) + ` row ${i}`));
            index.put(manifest('bounded'), citations, true);
            db.prepare = realPrepare;
            db.transaction = realTransaction;
            expect((index.db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get('bounded') as { n: number }).n).toBe(10);
            expect(batches).toBeGreaterThan(1);
            expect(maxBatchRows).toBeLessThanOrEqual(500);
            expect(maxBatchBytes).toBeLessThanOrEqual(4000);
            // A single citation larger than the byte bound is never written: the
            // write is refused with an honest budget error and nothing is staged.
            const oversized = citation('huge', 'x'.repeat(9000));
            expect(Buffer.byteLength(JSON.stringify(oversized), 'utf8')).toBeGreaterThan(4000);
            expect(() => index.put(manifest('oversized'), [oversized], true)).toThrow(StagedBudgetExceeded);
            expect((index.db.prepare('SELECT COUNT(*) AS n FROM staging_passages').get() as { n: number }).n).toBe(0);
            expect((index.db.prepare('SELECT COUNT(*) AS n FROM index_attempts').get() as { n: number }).n).toBe(0);
            expect((index.db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get('oversized') as { n: number }).n).toBe(0);
        }
        finally {
            index.close();
        }
    });

    it('(4) a single oversized citation fails honestly with a permanent budget diagnosis', async () => {
        const f = await fixture();
        try {
            f.service.policy.budgets.maxIndexBatchBytes = 1000;
            // One page projecting to a citation whose serialized form exceeds the
            // 1000-byte write bound: the source must fail with an honest partial
            // budget-exceeded diagnosis, never an oversized write.
            await saveGuide(f, 'VPDF-TOOBIG', 3, 'First marker VPDF-TOOBIG-FIRST ' + 'x'.repeat(2000));
            await f.refresh();
            expect(indexedRows(f, 'VPDF-TOOBIG')).toMatchObject({ state: 'failed', diagnostic: 'budget-exceeded', passages: 0, fts: 0, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
            const result = await asOwner(() => f.service.search({ query: 'VPDF-TOOBIG-FIRST', scope: { recordIds: ['VPDF-TOOBIG'] } }));
            expect(result.completeness).toBe('partial');
            expect(result.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
            expect(result.hits).toEqual([]);
            // The deterministic failure is not retried by reconciliation or by a
            // further rebuild: no futile loop, no leftover work.
            await (f.service as unknown as { reconcile: () => Promise<void> }).reconcile.call(f.service);
            expect(f.service.index.jobs(10)).toEqual([]);
            await f.service.rebuild();
            expect(indexedRows(f, 'VPDF-TOOBIG')).toMatchObject({ state: 'failed', diagnostic: 'budget-exceeded', passages: 0, fts: 0, staged: 0, attempts: 0 });
            expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
        }
        finally {
            await f.close();
        }
    }, 240000);

    it('(4) keyset-paged publication never reads a page beyond the row or byte bound', async () => {
        const f = await fixture();
        try {
            const batch = f.service.policy.budgets.maxIndexBatchRows;
            // 300000 bytes: a full 500-row page of ~700-byte rows (350 KB) would
            // exceed the byte bound, so publication must split pages by bytes too.
            f.service.policy.budgets.maxIndexBatchBytes = 300000;
            await saveGuide(f, 'VPDF-PAGEBYTE', 3);
            await f.refresh();
            expect(indexedRows(f, 'VPDF-PAGEBYTE')).toMatchObject({ state: 'ready', passages: 2, fts: 2, staged: 0 });
            const db = f.service.index.db;
            // 1200 rows of ~700 serialized bytes: far beyond one bounded page.
            // (A distinct key keeps the source's real current generation intact.)
            const key = 'pagebyte-publication-key', recordId = 'VPDF-PAGEBYTE';
            const attempt = f.service.index.beginAttempt(key, recordId);
            const citations: Citation[] = Array.from({ length: 1200 }, (_, i) => ({ id: `page-${i}`, excerpt: 'publication page marker ' + i + ' '.repeat(600), sourceClass: 'record', meaning: 'document', sourceState: 'current', locator: { kind: 'record-commit', recordId, schemaId: 'schema', repositoryId: 'repo', commit: 'a'.repeat(40), path: 'records/source.yaml', blobHash: 'b'.repeat(40), contentHash: 'c'.repeat(64), fieldPath: '$.x', adapter: { id: 'extracted-documents', version: '1' }, anchor: { kind: 'page', quality: 'observed', pageNumber: (i % 3) + 1 } }, textHash: 'd'.repeat(64) }));
            // stage() splits the oversized input into bounded write transactions
            // (verified in the put() test); here we just need all rows staged.
            f.service.index.stage(key, attempt, recordId, citations);
            expect((db.prepare('SELECT COUNT(*) AS n FROM staging_passages WHERE manifest_key=?').get(key) as { n: number }).n).toBe(1200);
            // Record the order of keyset page reads and passage inserts during
            // publication: each consecutive write batch (the inserts between two
            // page reads) is the unit publication actually moves, and it must
            // respect BOTH the row and the byte bound.
            const realPrepare = db.prepare.bind(db);
            const events: Array<{ kind: 'page'; rows: number; bytes: number } | { kind: 'insert' }> = [];
            (db as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
                const stmt = realPrepare(sql);
                if (sql.includes('FROM staging_passages') && sql.includes('id>?')) {
                    const realAll = stmt.all.bind(stmt);
                    (stmt as { all: typeof stmt.all }).all = ((...args: unknown[]) => {
                        const rows = realAll(...args) as Array<{ citation: string }>;
                        events.push({ kind: 'page', rows: rows.length, bytes: rows.reduce((n, r) => n + Buffer.byteLength(r.citation, 'utf8'), 0) });
                        return rows;
                    }) as typeof stmt.all;
                }
                if (sql.startsWith('INSERT INTO passages')) {
                    const realRun = stmt.run.bind(stmt);
                    (stmt as { run: typeof stmt.run }).run = ((...args: unknown[]) => {
                        events.push({ kind: 'insert' });
                        return realRun(...args);
                    }) as typeof stmt.run;
                }
                return stmt;
            }) as typeof db.prepare;
            const published = f.service.index.publish({ key, recordId, adapterId: 'extracted-documents', adapterVersion: '1', extractorVersion: 'x', sourceHash: 'a'.repeat(64), headerHash: '', state: 'ready', sourceState: 'current' }, attempt, { rows: 1200, bytes: citations.reduce((n, c) => n + Buffer.byteLength(JSON.stringify(c), 'utf8'), 0) }, false);
            (db as { prepare: typeof db.prepare }).prepare = realPrepare;
            expect(published).toBe(true);
            const pageReads = events.filter(e => e.kind === 'page') as Array<{ kind: 'page'; rows: number; bytes: number }>;
            const inserts = events.filter(e => e.kind === 'insert').length;
            // Publication moved every staged row exactly once, in several pages.
            expect(inserts).toBe(1200);
            expect(pageReads.length).toBeGreaterThan(1);
            // Every keyset page read — the unit publication moves — stays within
            // BOTH bounds: a row-only 500-row page of ~700-byte rows (350 KB)
            // would overflow the 300000-byte bound, so pages must be smaller.
            expect(pageReads.every(p => p.rows <= 500)).toBe(true);
            expect(pageReads.every(p => p.bytes <= 300000)).toBe(true);
            expect(pageReads.some(p => p.rows > 0 && p.rows < 500)).toBe(true);
            expect((db.prepare('SELECT COUNT(*) AS n FROM passages WHERE manifest_key=?').get(key) as { n: number }).n).toBe(1200);
            expect((db.prepare('SELECT COUNT(*) AS n FROM staging_passages WHERE manifest_key=?').get(key) as { n: number }).n).toBe(0);
        }
        finally {
            await f.close();
        }
    }, 240000);
});