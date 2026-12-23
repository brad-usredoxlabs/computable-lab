// Independent QA (D2-baseline): adversarial synthetic regression tests for PAGE ranking.
//
// Scope: fresh IDs, insertion permutations, repeated page furniture, equal scores, reopen,
// permission filtering, finite candidate reads, correct negatives and versioned citations.
// All corpora are synthetic non-laboratory equipment manuals (harbor label printers and a
// coastal ferry timetable) exercised through the real retrieval services. Tests and findings
// only: no implementation is edited here.
//
// Measurements that feed D2-baseline.md are emitted through console.log with a QA-MEASURE
// prefix so they are visible in the vitest stdout.
//
// Scoring model verified against the live PassageIndex (probe): the query
// '"carriage path" carriage' yields tokens [carriage, path, carriage] (weight 2 each) plus the
// phrase "carriage path" (weight 8). Furniture pages carry the comma-separated form
// 'carriage, path', which matches the FTS5 phrase at token level but NOT the JavaScript
// substring phrase, so furniture rows score 6 while the unique evidence row with the raw
// 'carriage path' substring scores 14. This produces a large equal-score furniture tie pool
// under one strictly stronger evidence row — the adversarial shape for page ranking.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { retrievalFixture as fixture } from './retrievalFixture.js';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { token } from '../revisions/RecordRevisionService.js';
import type { PassageIndex } from './PassageIndex.js';
import type { Citation, SearchResult } from './types.js';

const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);
type Fixture = Awaited<ReturnType<typeof fixture>>;

// Instruments candidate-statement reads so a bounded-read guard also catches streaming reads
// that would evade an .all()-only spy (same instrumentation contract as the existing suites).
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
const pageOf = (citation: Citation) => citation.locator.anchor.kind === 'page' ? citation.locator.anchor.pageNumber : null;

// Synthetic non-laboratory equipment manual furniture. Every page of every manual repeats this
// header/footer line, so a query matching the furniture matches every page with the SAME score.
// The comma-separated 'carriage, path' matches the FTS phrase at token level but never the
// JavaScript substring phrase, keeping furniture rows at the 6-point token-only score.
const FURNITURE = 'Harbor label printer manual, edition 2, printed 2026-03. Keep the carriage, path clear; this notice appears on every page.';
const FERRY_FURNITURE = 'Coastal ferry timetable, edition 3, printed 2026-03. Harbour Quay departures are listed on every page.';
const QUERY = '"carriage path" carriage';
const EVIDENCE_TEXT = 'calibration carriage path jams during restart';
const EVIDENCE_PAGE = 4;
const PAGES = ['load the label roll', 'align the print head', 'clean the platen roller', 'run the calibration cycle', 'store the manual cover', 'recycle the packing foam'];

const pdf = (recordId: string, title: string, pages: Array<{ pageNumber: number, text: string }>) => ({
    kind: 'vendor-pdf', recordId, title, state: 'extracted',
    source: { engine: 'upload', url: `https://example.test/${recordId.toLowerCase()}.pdf`, ingestedAt: '2026-01-01T00:00:00.000Z' },
    extractedText: pages,
});

// One manual: `pages` distinct body lines, one per page; every page carries the furniture.
// The evidence page (when present) carries the unique raw-substring evidence text.
const manual = (recordId: string, title: string, pages: string[], evidenceAt?: number, evidenceText?: string) =>
    pdf(recordId, title, pages.map((body, i) => ({
        pageNumber: i + 1,
        text: `${FURNITURE} ${evidenceAt === i + 1 && evidenceText ? evidenceText : 'Section ' + (i + 1) + ': ' + body}`,
    })));

// Builds one logically identical collection of 4 manuals x 6 pages under the given record-ID
// namespace. The drain projects jobs ORDER BY record_id, so projection (FTS rowid) order is the
// record-ID sort order, not creation order. `strongFirst` names the evidence manual so it sorts
// FIRST and flushes it separately (lowest rowids); otherwise the evidence manual is named so it
// sorts LAST (highest rowids). Collection content is identical in both cases.
const buildCollection = async (f: Fixture, ns: string, strongFirst: boolean) => {
    const evidenceId = strongFirst ? `VPDF-QA-${ns}-A0` : `VPDF-QA-${ns}-Z9`;
    const fillerIds = strongFirst ? ['A1', 'A2', 'A3'].map(s => `VPDF-QA-${ns}-${s}`) : ['A0', 'A1', 'A2'].map(s => `VPDF-QA-${ns}-${s}`);
    const titles = ['Harbor label printer manual A', 'Harbor label printer manual B', 'Harbor label printer manual C', 'Harbor label printer manual D'];
    const evidence = manual(evidenceId, titles[0], PAGES, EVIDENCE_PAGE, EVIDENCE_TEXT);
    if (strongFirst)
        await create(f.ctx, 'vendor-pdf', evidence);
    for (let i = 0; i < fillerIds.length; i++)
        await create(f.ctx, 'vendor-pdf', manual(fillerIds[i], titles[i + 1], PAGES));
    if (!strongFirst)
        await create(f.ctx, 'vendor-pdf', evidence);
    await f.refresh();
    // Verify the intended projection (rowid) order through the live index.
    const rowOrder = f.service.index.db.prepare('SELECT m.record_id FROM passages p JOIN manifests m ON m.key=p.manifest_key JOIN current_sources c ON c.manifest_key=m.key GROUP BY m.record_id ORDER BY MIN(p.id)').all() as { record_id: string }[];
    expect(rowOrder.map(r => r.record_id)).toEqual(strongFirst ? [evidenceId, ...fillerIds] : [...fillerIds, evidenceId]);
    return { ids: [evidenceId, ...fillerIds], evidenceId };
};

describe('D2 adversarial page ranking: fresh IDs, permutations, furniture, equal scores, reopen', () => {
    // 1. Fresh IDs + insertion permutations. Two logically equivalent collections (identical
    // titles, bodies, page numbers, furniture) are built under different record-ID namespaces and
    // opposite projection orders. The unique evidence citation must stay the unambiguous top hit
    // in both. Verify the tied pages too, even when the underlying citation IDs change.
    it('keeps unique evidence top-ranked across fresh-ID equivalent collections in both projection orders', async () => {
        const alpha = await fixture();
        const beta = await fixture();
        try {
            const a = await buildCollection(alpha, 'ALPHA', true);
            const b = await buildCollection(beta, 'BETA', false);
            const resultA = await asOwner(() => alpha.service.search({ query: QUERY }));
            const resultB = await asOwner(() => beta.service.search({ query: QUERY }));
            for (const [name, result, evidenceId] of [['ALPHA', resultA, a.evidenceId], ['BETA', resultB, b.evidenceId]] as const) {
                expect(result.completeness, name).toBe('complete');
                expect(result.gaps, name).toEqual([]);
                // 24 furniture-bearing pages match; the service returns at most maxHits (20).
                expect(result.hits.length, name).toBe(20);
                // The unique evidence citation is the unambiguous top hit: only its text carries the
                // raw 'carriage path' substring, so it strictly outscores the furniture rows
                // (14 vs 6) regardless of identity.
                expect(ownedRecordIdOf(result.hits[0]!.citation), name).toBe(evidenceId);
                expect(pageOf(result.hits[0]!.citation), name).toBe(EVIDENCE_PAGE);
                expect(result.hits[0]!.citation.excerpt, name).toContain(EVIDENCE_TEXT);
                // Versioned citation shape: record-commit locator with commit identity.
                expect(result.hits[0]!.citation.locator.kind, name).toBe('record-commit');
                expect((result.hits[0]!.citation.locator as { commit: string }).commit, name).toMatch(/^[0-9a-f]{40}$/);
                // All non-evidence hits are furniture-only token matches, never evidence text.
                expect(result.hits.slice(1).every(h => h.citation.excerpt.includes('carriage, path clear') && !h.citation.excerpt.includes(EVIDENCE_TEXT)), name).toBe(true);
                // Source recall: every manual contributes at least one hit and the evidence manual
                // is recalled — the stable recall measurement for the findings report.
                expect(new Set(result.hits.map(h => ownedRecordIdOf(h.citation))).size, name).toBe(4);
            }
            // Equal scores: through the shared PassageIndex.search the evidence row strictly
            // outscores the furniture pool and all furniture rows share one score.
            const keysA = alpha.service.index.current().map(row => row.manifest_key);
            const direct = alpha.service.index.search(keysA, QUERY, alpha.service.policy.budgets.maxIndexBatchRows);
            const evidenceRow = direct.find(r => ownedRecordIdOf(r.citation) === a.evidenceId)!;
            const fillerRows = direct.filter(r => r.citation.id !== evidenceRow.citation.id);
            expect(direct[0]!.citation.id).toBe(evidenceRow.citation.id);
            expect(evidenceRow.score).toBe(14); // carriage(2) + path(2) + carriage(2) + phrase(8)
            expect(new Set(fillerRows.map(r => r.score))).toEqual(new Set([6]));
            expect(fillerRows).toHaveLength(23);
            // Compare logical pages across collections, not commit-specific IDs.
            for (const result of [resultA, resultB])
                expect(result.hits.slice(0, 3).map(h => pageOf(h.citation))).toEqual([EVIDENCE_PAGE, 1, 1]);
            expect(direct.slice(0, 3).map(row => pageOf(row.citation))).toEqual([EVIDENCE_PAGE, 1, 1]);
            // Repeated queries are deterministic within a fixture (fresh IDs do not destabilize a
            // live collection).
            const repeatA = await asOwner(() => alpha.service.search({ query: QUERY }));
            expect(repeatA.hits.map(h => h.citation.id)).toEqual(resultA.hits.map(h => h.citation.id));
        }
        finally {
            await alpha.close();
            await beta.close();
        }
    }, 180000);

    // 2. Repeated page furniture + equal scores at the index level. Every page of every manual
    // repeats the furniture, so one query produces a 23-row equal-score tie pool plus one strictly
    // stronger evidence row. Within a fixed index the total order must be stable across repeated
    // queries, and the evidence row must lead with its page anchor intact.
    it('keeps furniture ties deterministic within a fixed index while unique evidence leads', async () => {
        const f = await fixture();
        try {
            const { evidenceId } = await buildCollection(f, 'TIES', false);
            const keys = f.service.index.current().map(row => row.manifest_key);
            const budget = f.service.policy.budgets.maxIndexBatchRows;
            const first = f.service.index.search(keys, QUERY, budget);
            const repeat = f.service.index.search(keys, QUERY, budget);
            expect(repeat.map(r => r.citation.id)).toEqual(first.map(r => r.citation.id));
            // 24 matching pages: 1 evidence + 23 furniture.
            expect(first).toHaveLength(24);
            const scores = first.map(r => r.score);
            expect(scores.filter(s => s === 14)).toHaveLength(1);
            expect(new Set(scores.filter(s => s !== 14))).toEqual(new Set([6]));
            // The evidence row leads; the furniture tie pool fills the rest in one stable order.
            expect(ownedRecordIdOf(first[0]!.citation)).toBe(evidenceId);
            expect(pageOf(first[0]!.citation)).toBe(EVIDENCE_PAGE);
            expect(first.slice(1).every(r => r.citation.excerpt.includes('carriage, path clear'))).toBe(true);
            // Top-three page measurement for the findings report (index level, fixed identities).
            console.log('QA-MEASURE furniture-ties', JSON.stringify({
                topThree: first.slice(0, 3).map(r => ({ record: ownedRecordIdOf(r.citation), page: pageOf(r.citation), score: r.score })),
                tiePoolSize: first.length - 1,
            }));
            // Service-level ranking agrees with the index-level order on the evidence lead.
            const searched = await asOwner(() => f.service.search({ query: QUERY }));
            expect(ownedRecordIdOf(searched.hits[0]!.citation)).toBe(evidenceId);
            // Versioned citation reopen: the top hit reopens to the exact committed excerpt with an
            // intact page anchor.
            const reopened = await asOwner(() => f.service.readSource({ locator: searched.hits[0]!.citation.locator }));
            expect(reopened.excerpt).toBe(searched.hits[0]!.citation.excerpt);
            expect(reopened.excerpt).toContain(EVIDENCE_TEXT);
            expect(reopened.locator.anchor).toMatchObject({ kind: 'page', pageNumber: EVIDENCE_PAGE });
        }
        finally {
            await f.close();
        }
    }, 180000);

    // 3. Reopen. A second full service stack is built against the SAME on-disk workspace and the
    // SAME passages.sqlite path: page ranking (hit order, citation identities, page anchors) must
    // be preserved exactly across the reopen, and the top hit must still reopen to exact text.
    it('preserves page ranking across a full service reopen on the same workspace', async () => {
        const root = mkdtempSync(join(tmpdir(), 'cl-qa-reopen-'));
        const first = await fixture(root);
        let reopened: Fixture | undefined;
        try {
            const { evidenceId } = await buildCollection(first, 'REOP', true);
            const before = await asOwner(() => first.service.search({ query: QUERY }));
            expect(ownedRecordIdOf(before.hits[0]!.citation)).toBe(evidenceId);
            expect(pageOf(before.hits[0]!.citation)).toBe(EVIDENCE_PAGE);
            // Release the first stack (the root directory itself is preserved for the reopen).
            await first.close();
            reopened = await fixture(root);
            const after = await asOwner(() => reopened.service.search({ query: QUERY }));
            expect(after.hits.map(h => h.citation.id)).toEqual(before.hits.map(h => h.citation.id));
            expect(after.hits.map(h => pageOf(h.citation))).toEqual(before.hits.map(h => pageOf(h.citation)));
            expect(ownedRecordIdOf(after.hits[0]!.citation)).toBe(evidenceId);
            expect(pageOf(after.hits[0]!.citation)).toBe(EVIDENCE_PAGE);
            // The reopened hit still reopens to exact committed text (versioned citation survives).
            const reopenedCitation = await asOwner(() => reopened.service.readSource({ locator: after.hits[0]!.citation.locator }));
            expect(reopenedCitation.excerpt).toContain(EVIDENCE_TEXT);
            expect(reopenedCitation.locator.anchor).toMatchObject({ kind: 'page', pageNumber: EVIDENCE_PAGE });
            console.log('QA-MEASURE reopen', JSON.stringify({ hits: after.hits.length, evidenceFirst: ownedRecordIdOf(after.hits[0]!.citation) === evidenceId, orderPreserved: true }));
        }
        finally {
            await reopened?.close();
            rmSync(root, { recursive: true, force: true });
        }
    }, 180000);

    // 4. Finite candidate reads under overflow with page anchors. 502 authorized matches spread
    // across 7 manuals (every page carrying the furniture) with the unique evidence inserted both
    // first and last (record-ID sort controls FTS rowid order). The evidence page must survive
    // candidate selection and lead the ranking in both projection orders, overflow must stay
    // honest, and every candidate read must stay within the configured row budget.
    it('recovers late evidence pages under overflow with bounded reads in both projection orders', async () => {
        const budget = 500;
        const buildOverflow = async (f: Fixture, strongFirst: boolean) => {
            const strongId = 'VPDF-QA-OVF-ZEVID';
            const weakIds = Array.from({ length: 6 }, (_, i) => `VPDF-QA-OVF-W${i}`);
            const counts = weakIds.map((_, i) => i === 5 ? budget + 1 - 84 * 5 : 84);
            const strong = pdf(strongId, 'Harbor label printer manual Z', [{ pageNumber: EVIDENCE_PAGE, text: `${FURNITURE} ${EVIDENCE_TEXT}` }]);
            const weaks = weakIds.map((id, s) => pdf(id, 'Harbor label printer bulletin ' + s, Array.from({ length: counts[s] }, (_, i) => ({ pageNumber: i + 1, text: `${FURNITURE} Section ${s * 84 + i + 1}: routine patrol log ${s * 84 + i}` }))));
            if (strongFirst) {
                await create(f.ctx, 'vendor-pdf', strong);
                await f.refresh();
                for (const weak of weaks)
                    await create(f.ctx, 'vendor-pdf', weak);
            }
            else {
                for (const weak of weaks)
                    await create(f.ctx, 'vendor-pdf', weak);
                await create(f.ctx, 'vendor-pdf', strong);
            }
            await f.refresh();
            const order = f.service.index.db.prepare('SELECT m.record_id FROM passages p JOIN manifests m ON m.key=p.manifest_key JOIN current_sources c ON c.manifest_key=m.key GROUP BY m.record_id ORDER BY MIN(p.id)').all() as { record_id: string }[];
            expect(order[strongFirst ? 0 : order.length - 1]!.record_id).toBe(strongId);
            return { strongId };
        };
        const forward = await fixture();
        const reverse = await fixture();
        try {
            await buildOverflow(forward, false);
            await buildOverflow(reverse, true);
            for (const [name, f] of [['strong-last', forward], ['strong-first', reverse]] as const) {
                const reads = candidateReadSpy(f.service.index);
                const result = await asOwner(() => f.service.search({ query: QUERY }));
                // Honest overflow: partial with a budget-exceeded gap, never a false completeness claim.
                expect(result.completeness, name).toBe('partial');
                expect(result.gaps.some(g => g.diagnostic.code === 'budget-exceeded'), name).toBe(true);
                // The late evidence page survives candidate selection and leads.
                expect(ownedRecordIdOf(result.hits[0]!.citation), name).toBe('VPDF-QA-OVF-ZEVID');
                expect(pageOf(result.hits[0]!.citation), name).toBe(EVIDENCE_PAGE);
                // Page measurement for the findings report under overflow.
                console.log('QA-MEASURE overflow-' + name, JSON.stringify({ topThreePages: result.hits.slice(0, 3).map(h => pageOf(h.citation)), evidenceTop3: result.hits.slice(0, 3).filter(h => pageOf(h.citation) === EVIDENCE_PAGE).length }));
                // Candidate reads stay bounded, including any streaming cursor.
                expect(reads.widestFetch + reads.streamedRows).toBeGreaterThan(0);
                expect(reads.widestFetch, name).toBeLessThanOrEqual(budget + 1);
                expect(reads.streamedRows, name).toBeLessThanOrEqual(budget + 1);
                // Correct negative control on the same fixture: fully indexed unrelated query.
                const negative = await asOwner(() => f.service.search({ query: 'platen absentterm' }));
                expect(negative.hits, name).toEqual([]);
                expect(negative.completeness, name).toBe('complete');
                expect(negative.gaps, name).toEqual([]);
            }
        }
        finally {
            await forward.close();
            await reverse.close();
        }
    }, 240000);

    // 5. Permission filtering + correct negatives + versioned citations on a furniture-rich
    // collection. A private exact-evidence distractor owned by another reader and one private
    // document owned by the querying reader (later revoked) must never contribute hits or
    // identifiers to unauthorized readers; the evidence page still leads, and the top hit carries
    // a versioned record-commit locator that reopens exactly.
    it('excludes private evidence distractors without perturbing authorized page ranking', async () => {
        const f = await fixture();
        try {
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-STRANGER', username: 'stranger-reader', displayName: 'Stranger reader', email: 'stranger@example.test', status: 'active' });
            const { evidenceId } = await buildCollection(f, 'PRIV', false);
            const baseline = await asOwner(() => f.service.search({ query: QUERY }));
            expect(ownedRecordIdOf(baseline.hits[0]!.citation)).toBe(evidenceId);
            const distractor = await create(f.ctx, 'controlled-document', { kind: 'controlled-document', id: 'DOC-QA-PRIV-DISTRACTOR', title: 'Private carriage diary', state: 'draft', lifecycleId: 'document-controlled-signing', body: `<p>${EVIDENCE_TEXT} private survey note.</p>` });
            await f.ctx.authorizationService.ensureOwnerPolicy(distractor, 'USR-OTHER');
            const revocable = await create(f.ctx, 'controlled-document', { kind: 'controlled-document', id: 'DOC-QA-PRIV-REVOCABLE', title: 'Private carriage log', state: 'draft', lifecycleId: 'document-controlled-signing', body: `<p>${EVIDENCE_TEXT} private log entry.</p>` });
            await f.ctx.authorizationService.ensureOwnerPolicy(revocable, 'USR-CONTRACT');
            await f.refresh();
            const withPrivates = await asOwner(() => f.service.search({ query: QUERY }));
            // The other reader's distractor never leaks and never perturbs authorized ranking.
            expect(JSON.stringify(withPrivates)).not.toContain('DOC-QA-PRIV-DISTRACTOR');
            expect(withPrivates.hits.some(h => ownedRecordIdOf(h.citation) === distractor.recordId)).toBe(false);
            // The owner sees their own private document while it is still owned; it carries the raw
            // evidence phrase and therefore ties the evidence page at score 14. The two 14-point
            // rows must occupy the top two ranks; the evidence page must be one of them.
            expect(withPrivates.hits.some(h => ownedRecordIdOf(h.citation) === revocable.recordId), 'owner must see the private document while owned').toBe(true);
            const topTwo = new Set(withPrivates.hits.slice(0, 2).map(h => ownedRecordIdOf(h.citation)));
            expect(topTwo.has(evidenceId), 'evidence page must hold a top-two rank while the private row ties it').toBe(true);
            expect(topTwo.has(revocable.recordId)).toBe(true);
            // A stranger reader receives no private hits or identifiers.
            const outsider = await withReadActor({ userId: 'USR-STRANGER' }, () => f.service.search({ query: QUERY }));
            expect(JSON.stringify(outsider)).not.toContain('DOC-QA-PRIV-DISTRACTOR');
            expect(JSON.stringify(outsider)).not.toContain('DOC-QA-PRIV-REVOCABLE');
            expect(outsider.hits.map(h => ownedRecordIdOf(h.citation))).not.toContain(revocable.recordId);
            // Revocation: transfer the private document away, then it is invisible to the former owner.
            const acl = (await f.ctx.store.list({ kind: 'access-policy' })).find(r => (r.payload as { resourceRef?: { id?: string } }).resourceRef?.id === revocable.recordId)!;
            const revoked = await f.ctx.store.update({ envelope: { ...acl, payload: { ...acl.payload as object, ownerUserId: 'USR-OTHER' } }, expectedSha: token(acl)! });
            expect(revoked.success).toBe(true);
            await f.refresh();
            const after = await asOwner(() => f.service.search({ query: QUERY }));
            expect(JSON.stringify(after)).not.toContain('DOC-QA-PRIV-REVOCABLE');
            expect(JSON.stringify(after)).not.toContain('DOC-QA-PRIV-DISTRACTOR');
            expect(ownedRecordIdOf(after.hits[0]!.citation)).toBe(evidenceId);
            expect(pageOf(after.hits[0]!.citation)).toBe(EVIDENCE_PAGE);
            // Versioned citation: record-commit locator with commit/blob identity, exact reopen.
            const locator = after.hits[0]!.citation.locator;
            expect(locator.kind).toBe('record-commit');
            expect((locator as { commit: string }).commit).toMatch(/^[0-9a-f]{40}$/);
            expect((locator as { blobHash: string }).blobHash).toMatch(/^[0-9a-f]{40}$/);
            const reopened = await asOwner(() => f.service.readSource({ locator }));
            expect(reopened.excerpt).toBe(after.hits[0]!.citation.excerpt);
            // Correct negative: an unrelated fully indexed query returns a complete empty result.
            const negative = await asOwner(() => f.service.search({ query: 'ferry absentterm' }));
            expect(negative.hits).toEqual([]);
            expect(negative.completeness).toBe('complete');
            expect(negative.gaps).toEqual([]);
            console.log('QA-MEASURE permission', JSON.stringify({ evidenceLeads: ownedRecordIdOf(after.hits[0]!.citation) === evidenceId, hits: after.hits.length }));
        }
        finally {
            await f.close();
        }
    }, 180000);

    // 6. Equal-score cross-manifest probe through the real service: two manuals with identical
    // content under fresh IDs must both be retrieved, keep distinct citation identities, and repeat
    // deterministically. Service citation ids embed the versioned manifest key, so equal-score
    // rows from different manifests can never collapse onto one identity.
    it('keeps equal-score identical-content manuals side by side with distinct identities', async () => {
        const f = await fixture();
        try {
            const identical = (id: string) => manual(id, 'Harbor label printer manual twin', PAGES, EVIDENCE_PAGE, EVIDENCE_TEXT);
            await create(f.ctx, 'vendor-pdf', identical('VPDF-QA-EQ-A'));
            await create(f.ctx, 'vendor-pdf', identical('VPDF-QA-EQ-B'));
            await f.refresh();
            const result = await asOwner(() => f.service.search({ query: QUERY }));
            const a = result.hits.filter(h => ownedRecordIdOf(h.citation) === 'VPDF-QA-EQ-A');
            const b = result.hits.filter(h => ownedRecordIdOf(h.citation) === 'VPDF-QA-EQ-B');
            expect(a).toHaveLength(6);
            expect(b).toHaveLength(6);
            expect(new Set(result.hits.map(h => h.citation.id)).size).toBe(result.hits.length);
            // Both manuals' evidence pages are present with identical excerpt text and distinct ids.
            const evidenceA = a.find(h => pageOf(h.citation) === EVIDENCE_PAGE)!;
            const evidenceB = b.find(h => pageOf(h.citation) === EVIDENCE_PAGE)!;
            expect(evidenceA.citation.excerpt).toBe(evidenceB.citation.excerpt);
            expect(evidenceA.citation.id).not.toBe(evidenceB.citation.id);
            // Deterministic repeat.
            const repeat = await asOwner(() => f.service.search({ query: QUERY }));
            expect(repeat.hits.map(h => h.citation.id)).toEqual(result.hits.map(h => h.citation.id));
        }
        finally {
            await f.close();
        }
    }, 180000);

    // 7. Second manual family (coastal ferry timetable furniture): confirms furniture/tie behavior
    // is not specific to one manual's wording, a fully tied pool repeats deterministically, and a
    // printer-family query stays a complete negative over the ferry corpus.
    it('generalizes furniture ties to a second manual family with complete negatives', async () => {
        const f = await fixture();
        try {
            const ferryManual = (recordId: string, pages: number) => pdf(recordId, 'Coastal ferry timetable ' + recordId, Array.from({ length: pages }, (_, i) => ({ pageNumber: i + 1, text: `${FERRY_FURNITURE} Day ${i + 1}: harbour departures run on time.` })));
            await create(f.ctx, 'vendor-pdf', ferryManual('VPDF-QA-FERRY-A', 5));
            await create(f.ctx, 'vendor-pdf', ferryManual('VPDF-QA-FERRY-B', 5));
            await f.refresh();
            const result = await asOwner(() => f.service.search({ query: 'harbour quay departures' }));
            // 10 furniture-bearing pages, all equal-score token matches.
            expect(result.hits).toHaveLength(10);
            expect(result.completeness).toBe('complete');
            expect(result.hits.every(h => h.citation.excerpt.includes('Harbour Quay departures'))).toBe(true);
            // Deterministic within the fixture.
            const repeat = await asOwner(() => f.service.search({ query: 'harbour quay departures' }));
            expect(repeat.hits.map(h => h.citation.id)).toEqual(result.hits.map(h => h.citation.id));
            // Printer-family negative: the ferry corpus never matches an unrelated printer query.
            const negative = await asOwner(() => f.service.search({ query: 'carriage calibration' }));
            expect(negative.hits).toEqual([]);
            expect(negative.completeness).toBe('complete');
            expect(negative.gaps).toEqual([]);
            console.log('QA-MEASURE ferry', JSON.stringify({ hits: result.hits.length, topThreePages: result.hits.slice(0, 3).map(h => pageOf(h.citation)) }));
        }
        finally {
            await f.close();
        }
    }, 180000);
});