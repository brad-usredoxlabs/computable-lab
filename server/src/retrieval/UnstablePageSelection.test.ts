import { describe, it, expect } from 'vitest';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';
import type { Citation } from './types.js';

const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);
type F = Awaited<ReturnType<typeof fixture>>;

/** Repeated header token: present on every page of every manual. */
const HEADER = 'zebraquay';
/** Negative query: matches no passage of any fixture. */
const ABSENT = 'qqzznotterm';

/** Synthetic ferry-manual pages. Every page carries the repeated header; when
 * `distinct`, each page additionally carries unique berth text. Pages stay far
 * below `chunkChars`, so each page projects to exactly one passage with a page
 * anchor. */
function manualPages(doc: string, pageCount: number, distinct: boolean): Array<{ pageNumber: number; text: string }> {
    return Array.from({ length: pageCount }, (_, i) => {
        const page = i + 1;
        const body = distinct
            ? `Berth ${doc}-${page}: departure 0${(page % 9) + 1}:00 from Harbour Quay to North Pier, cargo manifest ${doc}${page}.`
            : '';
        return { pageNumber: page, text: `${HEADER} ferry timetable, edition 3, deck plan. ${body}` };
    });
}

async function saveManual(f: F, id: string, pages: Array<{ pageNumber: number; text: string }>) {
    await create(f.ctx, 'vendor-pdf', {
        kind: 'vendor-pdf',
        recordId: id,
        title: `Synthetic ${HEADER} ferry manual ${id}`,
        state: 'extracted',
        source: { engine: 'upload', url: `https://example.test/${id.toLowerCase()}.pdf`, ingestedAt: '2026-12-17T00:00:00Z' },
        extractedText: pages,
    });
    await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get(id))!, 'USR-CONTRACT');
}


const recordIdOf = (c: Citation): string => {
    const locator = c.locator as { recordId?: string; ref?: { id?: string } };
    return locator.recordId ?? locator.ref?.id ?? '';
};
const pageOf = (c: Citation): number | undefined => (c.locator.anchor as { pageNumber?: number }).pageNumber;

/** Guards that must hold in every variant, independent of the diagnosis. */
async function guards(f: F, expectedSources: string[]) {
    // Permission filtering: an unauthorized actor receives no hits at all.
    const stranger = await withReadActor({ userId: 'USR-STRANGER' }, () => f.service.search({ query: HEADER }));
    expect(stranger.hits, 'an unauthorized actor receives no hits').toHaveLength(0);
    // Correct negatives: an absent term returns zero hits.
    const negative = await asOwner(() => f.service.search({ query: ABSENT }));
    expect(negative.hits, 'a negative query returns zero hits').toHaveLength(0);
    // Versioned citations: every hit carries sourceState and a versioned adapter
    // locator with an observed page anchor.
    const result = await asOwner(() => f.service.search({ query: HEADER }));
    expect(result.hits.length, 'the probe query hits the corpus').toBeGreaterThan(0);
    for (const hit of result.hits) {
        expect(hit.citation.sourceState, 'citations carry sourceState').toBeTruthy();
        expect(hit.citation.locator.adapter.version, 'citations carry a versioned adapter').toBeTruthy();
        expect(hit.citation.locator.anchor.kind).toBe('page');
        expect(pageOf(hit.citation)).toBeGreaterThan(0);
        if (expectedSources.length)
            expect(expectedSources).toContain(recordIdOf(hit.citation));
    }
}


// Three separate snapshots exercise the two projection orders and a fresh
// repeat of the first. A commit-dependent tie break used to change the pages
// even with identical IDs. The overflow case also crosses both FTS windows.
async function checkCollection(ids: string[], pageCount: number, distinct: boolean) {
    const f = await fixture();
    try {
        for (const id of ids) {
            await saveManual(f, id, manualPages(distinct ? id : 'edition', pageCount, distinct));
            await f.refresh();
        }
        await guards(f, ids);
        const overflow = pageCount * ids.length > f.service.policy.budgets.maxIndexBatchRows;
        const check = async () => {
            const result = await asOwner(() => f.service.search({ query: HEADER }));
            expect(result.completeness).toBe(overflow ? 'partial' : 'complete');
            if (overflow) expect(result.gaps.map(g => g.diagnostic.code)).toContain('budget-exceeded');
            expect(new Set(result.hits.map(h => recordIdOf(h.citation)))).toEqual(new Set(ids));
            expect(result.hits.slice(0, 3).map(h => pageOf(h.citation))).toEqual([1, 1, 2]);
            return result.hits.map(h => h.citation.id);
        };
        const first = await check();
        expect(await check()).toEqual(first);
        expect(await check()).toEqual(first);
        if (overflow) {
            const count = f.service.index.db.prepare('SELECT COUNT(*) AS n FROM passage_fts').get();
            expect(count).toMatchObject({ n: pageCount * ids.length });
            // Move the first manual to the end without changing content or IDs.
            f.service.index.removeCurrent(ids[0]!);
            await f.refresh();
            await check();
        }
    } finally {
        await f.close();
    }
}

describe('stable page selection for tied ferry manual headers', () => {
    it('keeps the same pages with fresh record IDs', async () => {
        await checkCollection(['VPDF-D2A1', 'VPDF-D2B1'], 12, false);
        await checkCollection(['VPDF-D2A2', 'VPDF-D2B2'], 12, false);
    }, 120000);

    it('keeps the same pages across commits with distinct body text', async () => {
        for (let i = 0; i < 2; i++)
            await checkCollection(['VPDF-D2CA', 'VPDF-D2CB'], 12, true);
    }, 120000);

    it('covers both sources across ingestion orders with 1200 tied passages', async () => {
        const ids = ['VPDF-D2DA', 'VPDF-D2DB'];
        for (const order of [ids, [...ids].reverse(), ids])
            await checkCollection(order, 600, false);
    }, 240000);
});
