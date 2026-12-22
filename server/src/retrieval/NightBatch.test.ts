import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';

/**
 * Night-batch measurement: marker recall and coverage around indexing batch
 * boundaries when a source ends with a SHORT FINAL BATCH.
 *
 * Shape under test (projection arithmetic: page 1 marker + blank page 2 +
 * filler pages + terminal marker page => N pages project to N-1 passages):
 *   - printer manual of B+2 pages projects B+1 passages => one FULL batch of B
 *     plus a final batch of exactly 1 row;
 *   - camera manual of B+1 pages projects exactly B => one full batch, no remainder.
 *
 * The test observes the real batch budget from the loaded policy (never a
 * hardcoded batch size), plants deterministic single-token markers around the
 * boundary (last passage of the full batch, the short final batch's single row)
 * and asserts marker recall, exact passage/FTS counts, the current pointer
 * (manifest_key + header_hash) and repeated-rebuild stability, including the
 * generation semantics of publish(): re-publication of the manifest a record
 * already points at leaves `generation` unchanged.
 *
 * All fixtures are synthetic and deterministic; only the real SQLite/FTS5 index
 * is touched. No live inference, no external services.
 */
const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);

type F = Awaited<ReturnType<typeof fixture>>;

// Filler short enough to stay one passage per page (chunkChars=1800).
const FILLER = 'harbour walk '.repeat(20) + '\n';

/** Page pattern: page 1 FIRST marker, page 2 blank (no fabricated passage),
 * page `boundaryPage` BND marker (skipped when it coincides with the final
 * page), final page LAST marker. Projection: pageCount - 1 passages. */
const manualPages = (id: string, pageCount: number, boundaryPage: number): Array<{ pageNumber: number; text: string }> => {
    const pages: Array<{ pageNumber: number; text: string }> = [];
    for (let page = 1; page <= pageCount; page++) {
        let text = FILLER;
        if (page === 1)
            text = `First marker ${id}-FIRST ink cartridge.`;
        else if (page === 2)
            text = ''; // blank page: original numbering must survive; no fabricated passage
        else if (page === boundaryPage && boundaryPage !== pageCount)
            text = `Boundary marker ${id}-BND paper tray.`;
        else if (page === pageCount)
            text = `Last marker ${id}-LAST service contact.`;
        pages.push({ pageNumber: page, text });
    }
    return pages;
};

const manual = (id: string, title: string, pageCount: number, boundaryPage: number) => ({
    kind: 'vendor-pdf' as const, recordId: id, title, state: 'extracted' as const,
    source: { engine: 'upload', url: `https://example.test/${id.toLowerCase()}.pdf`, ingestedAt: '2026-12-17T00:00:00Z' },
    extractedText: manualPages(id, pageCount, boundaryPage),
});

async function saveManual(f: F, id: string, title: string, pageCount: number, boundaryPage: number) {
    await create(f.ctx, 'vendor-pdf', manual(id, title, pageCount, boundaryPage));
    await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get(id))!, 'USR-CONTRACT');
}

/** Current-generation passage/FTS row counts for one source, straight from SQLite. */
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

const markerHit = (hits: Array<{ citation: { excerpt: string } }>, marker: string) => hits.find(h => h.citation.excerpt.includes(marker));

describe('night batch boundaries: recall, coverage, pointer, repeated rebuild', () => {
    let f: F;
    let batch: number;
    let printerPages: number;
    let cameraPages: number;
    let genBefore: string | undefined;
    let genAfterFirst: string | undefined;

    beforeAll(async () => {
        f = await fixture();
        // Observe the real batch budget from the loaded policy; every expectation
        // below is derived from it, never hardcoded.
        batch = f.service.policy.budgets.maxIndexBatchRows;
        expect(Number.isInteger(batch)).toBe(true);
        expect(batch).toBeGreaterThan(0);
        // Printer manual: B+2 pages => B+1 passages => full batch + final batch of 1.
        // Camera manual: B+1 pages => B passages => exactly one full batch.
        printerPages = batch + 2;
        cameraPages = batch + 1;
        genBefore = f.service.index.state('generation');
        await saveManual(f, 'VPDF-PRT-BND', 'Synthetic PRT-BND printer manual', printerPages, batch + 1);
        await saveManual(f, 'VPDF-CAM-BND', 'Synthetic CAM-BND camera manual', cameraPages, batch + 1);
        await f.refresh();
        genAfterFirst = f.service.index.state('generation');
        console.log(`[night-batch] observed maxIndexBatchRows=${batch}; printer pages=${printerPages} (projects ${printerPages - 1} = full batch ${batch} + final batch 1); camera pages=${cameraPages} (projects ${cameraPages - 1}); generation before=${String(genBefore)} after-first-rebuild=${String(genAfterFirst)}`);
    }, 240000);

    afterAll(async () => {
        await f?.close();
    });

    it('measured batch budget and projection shape', () => {
        expect(batch).toBeGreaterThan(0);
        expect(printerPages).toBe(batch + 2);
        expect(cameraPages).toBe(batch + 1);
        // The printer source necessarily spans a full batch plus a short final batch.
        expect(printerPages - 1).toBe(batch + 1);
    });

    it('A: marker recall and exact coverage across the batch boundary with a short final batch', async () => {
        // Exact counts per record: passages === FTS === projected, nothing staged, no attempts left.
        expect(indexedRows(f, 'VPDF-PRT-BND'), 'printer').toMatchObject({ state: 'ready', passages: batch + 1, fts: batch + 1, staged: 0, attempts: 0 });
        expect(indexedRows(f, 'VPDF-CAM-BND'), 'camera').toMatchObject({ state: 'ready', passages: batch, fts: batch, staged: 0, attempts: 0 });
        expect(leftoverWork(f)).toEqual({ staged: 0, attempts: 0 });
        // Blank page 2 fabricated nothing for either record.
        for (const id of ['VPDF-PRT-BND', 'VPDF-CAM-BND']) {
            const pages = f.service.index.db.prepare('SELECT citation FROM passages p JOIN current_sources c ON c.manifest_key=p.manifest_key WHERE c.record_id=?').all(id) as Array<{ citation: string }>;
            expect(pages, id).toHaveLength(id === 'VPDF-PRT-BND' ? batch + 1 : batch);
            expect(pages.some(row => JSON.parse(row.citation).locator.anchor?.pageNumber === 2), id).toBe(false);
        }
        // Marker recall around the boundary: FIRST (page 1), BND (page B+1, last
        // passage of the full batch), LAST (final page = the short final batch's
        // single row for the printer; last passage of the full batch for the camera).
        for (const [id, page, marker] of [
            ['VPDF-PRT-BND', 1, 'VPDF-PRT-BND-FIRST'],
            ['VPDF-PRT-BND', batch + 1, 'VPDF-PRT-BND-BND'],
            ['VPDF-PRT-BND', batch + 2, 'VPDF-PRT-BND-LAST'],
            ['VPDF-CAM-BND', 1, 'VPDF-CAM-BND-FIRST'],
            ['VPDF-CAM-BND', batch + 1, 'VPDF-CAM-BND-LAST'],
        ] as const) {
            const result = await asOwner(() => f.service.search({ query: marker, scope: { recordIds: [id] } }));
            expect(result.completeness, `${id}/${marker}`).toBe('complete');
            expect(result.gaps, `${id}/${marker}`).toEqual([]);
            const hit = markerHit(result.hits, marker);
            expect(hit, `${id}/${marker}`).toBeTruthy();
            expect(hit!.citation.locator.anchor, `${id}/${marker}`).toMatchObject({ kind: 'page', pageNumber: page });
        }
    }, 120000);

    it('B: current pointer carries the ready manifest key and the metadata header hash; generation bumped for the initial visible publication', async () => {
        const entries = await f.metadata.query({});
        for (const id of ['VPDF-PRT-BND', 'VPDF-CAM-BND']) {
            const pointer = f.service.index.db.prepare('SELECT manifest_key, header_hash FROM current_sources WHERE record_id=?').get(id) as { manifest_key: string; header_hash: string } | undefined;
            expect(pointer, id).toBeTruthy();
            const manifest = f.service.index.manifest(pointer!.manifest_key);
            expect(manifest, id).toMatchObject({ state: 'ready', recordId: id });
            expect(pointer!.header_hash, id).toBe(entries.find(e => e.recordId === id)?.hash ?? '');
        }
        // Relative generation semantics: the initial visible publication moved the
        // generation forward (two fresh sources became current). Observed values are
        // recorded in NightBatch.md; the absolute value is intentionally not asserted.
        expect(Number(genAfterFirst ?? 0)).toBeGreaterThan(Number(genBefore ?? 0));
    }, 120000);

    it('C: two more rebuilds leave counts, pointer, header hash and generation unchanged with no leftover work', async () => {
        const snapshot = () => ({
            printer: indexedRows(f, 'VPDF-PRT-BND'),
            camera: indexedRows(f, 'VPDF-CAM-BND'),
            leftover: leftoverWork(f),
            generation: f.service.index.state('generation'),
            pointers: ['VPDF-PRT-BND', 'VPDF-CAM-BND'].map(id => f.service.index.db.prepare('SELECT manifest_key, header_hash FROM current_sources WHERE record_id=?').get(id)),
            distinct: ['VPDF-PRT-BND', 'VPDF-CAM-BND'].map(id => (f.service.index.db.prepare('SELECT COUNT(*) AS n FROM (SELECT DISTINCT citation FROM passages p JOIN current_sources c ON c.manifest_key=p.manifest_key WHERE c.record_id=?)').get(id) as { n: number }).n),
        });
        const before = snapshot();
        expect(before.printer).toMatchObject({ state: 'ready', passages: batch + 1, fts: batch + 1, staged: 0, attempts: 0 });
        expect(before.camera).toMatchObject({ state: 'ready', passages: batch, fts: batch, staged: 0, attempts: 0 });
        await f.refresh();
        await f.refresh();
        const after = snapshot();
        expect(after.printer, 'printer').toEqual(before.printer);
        expect(after.camera, 'camera').toEqual(before.camera);
        expect(after.leftover, 'leftover').toEqual({ staged: 0, attempts: 0 });
        expect(after.pointers).toEqual(before.pointers);
        expect(after.distinct).toEqual(before.distinct);
        expect(after.distinct[0]).toBe(batch + 1);
        expect(after.distinct[1]).toBe(batch);
        // publish() semantics: re-publication of the manifest a record already
        // points at (same state) leaves the generation untouched.
        expect(after.generation).toBe(before.generation);
        console.log(`[night-batch] generation after two more rebuilds=${String(after.generation)} (unchanged); pointers=${JSON.stringify(after.pointers)}`);
    }, 240000);
});