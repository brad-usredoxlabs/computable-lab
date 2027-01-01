// Independent QA: reproducible synthetic evaluation of strict conjunction retrieval.
//
// Hypothesis under test (measure, do not fix): `PassageIndex.search` tokenizes every
// non-quoted token of a query and joins the tokens with FTS5 ` AND ` (no stopword
// removal, no stemming), so a verbose natural question ANDs filler words that are
// absent from the corpus against the index, and any passage missing any single
// queried token drops out entirely. Verbose queries should therefore lose source
// and page recall versus short keyword pairs on the same ground truth.
//
// Scope: two synthetic non-laboratory manuals (a harbor label printer and a coastal
// camera), deterministic fictional text, exercised through the real `PassageIndex`
// (in-memory probe) and the real `SourceRetrievalService` via `retrievalFixture()`.
// Two insertion orders (printer-first vs camera-first) rerun the full ladder.
// Tests and findings only: no implementation, scoring, rollout flag or dependency
// is edited here.
//
// Measurements are emitted through console.log with a RECALL-MEASURE prefix (the
// QA-MEASURE pattern of PageRankingAdversarial.test.ts) so they are visible in the
// vitest stdout and feed RecallMeasure.md.
import { describe, it, expect } from 'vitest';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';
import { PassageIndex } from './PassageIndex.js';
import { loadPassagePolicy } from './policy.js';
import type { Citation, SearchResult } from './types.js';

const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);
type Fixture = Awaited<ReturnType<typeof fixture>>;

const PRN = 'VPDF-RME-PRN';
const CAM = 'VPDF-RME-CAM';
const PRN_PAGE = 4;
const CAM_PAGE = 2;
/** Negative control: matches no passage of any fixture. */
const ABSENT = 'qqzznotterm';

/** Synthetic harbor label printer manual. Telegram-style text deliberately avoids
 * common English function words (see FORBIDDEN), and every page stays far below
 * `chunkChars` (1800), so each page projects to exactly one page-anchored passage.
 * Ground truth for the duplex ladder: page 4. */
const PRN_PAGES: Array<{ pageNumber: number, text: string }> = [
    { pageNumber: 1, text: 'Harbor Quay label printer manual. Model QUAYLABEL 900. Cover sheet.' },
    { pageNumber: 2, text: 'Loading label rolls. Open cover. Insert roll core onto spindle. Close cover until latch clicks. Print a roll label after loading.' },
    { pageNumber: 3, text: 'Printer head alignment. Run alignment cycle after roll change. Calibration labels confirm quality.' },
    { pageNumber: 4, text: 'Duplex unit settings. Two sided label output from settings menu 4.2. Quay side label runs pass duplex unit.' },
    { pageNumber: 5, text: 'Label stock guide. Thermal rolls suit QUAYLABEL 900. Quay runs prefer direct thermal stock.' },
    { pageNumber: 6, text: 'Error codes. E12 cover latch open. E21 spindle empty. E33 head overheated. Service contacts list.' },
];
/** Synthetic coastal camera manual. Ground truth for the cross-check query: page 2. */
const CAM_PAGES: Array<{ pageNumber: number, text: string }> = [
    { pageNumber: 1, text: 'Coastal camera rig manual. Model SHOREVIEW 5. Cover sheet.' },
    { pageNumber: 2, text: 'Tide table coastal camera rig. Shutter housing opens at slack tide. Salt rinse after every session.' },
    { pageNumber: 3, text: 'Mounting bracket kit. Bracket bolts suit pier rail. Torque bolts hand tight.' },
    { pageNumber: 4, text: 'Battery pack service. Pack sits inside housing. Contacts wipe dry before storage.' },
    { pageNumber: 5, text: 'Lens fog guide. Fog appears during cold damp nights. Desiccant bag absorbs damp.' },
    { pageNumber: 6, text: 'Error codes. C02 housing seal loose. C11 pack empty. C29 shutter jam. Service contacts list.' },
];

/** Typical English function words that must be absent from every fixture page.
 * Their absence is asserted, so the strict-conjunction verdicts rest on verified
 * corpus facts rather than assumptions about the text. */
const FORBIDDEN = ['what', 'does', 'the', 'use', 'uses', 'for', 'on', 'printing', 'how', 'do', 'and', 'is', 'are', 'of', 'to', 'this', 'that', 'with'];

/** Query ladder, tightest to most verbose. Each tier targets one ground-truth
 * (recordId, pageNumber) pair. T1-T3 are keyword tiers expected to hit; T4 adds a
 * single content token ('print') that is present in the corpus but absent from the
 * ground-truth page; T5 is a verbose natural question whose function words are
 * absent from every page; T6 cross-checks a second record. */
const TIERS = [
    { id: 'T1-quoted-phrase', query: '"duplex unit"', expected: [{ recordId: PRN, pageNumber: PRN_PAGE }], keyword: true },
    { id: 'T2-keyword-pair', query: 'duplex unit', expected: [{ recordId: PRN, pageNumber: PRN_PAGE }], keyword: true },
    { id: 'T3-pair-plus-present-qualifier', query: 'duplex unit settings', expected: [{ recordId: PRN, pageNumber: PRN_PAGE }], keyword: true },
    { id: 'T4-natural-with-absent-token', query: 'duplex unit print two sided label', expected: [], keyword: false },
    { id: 'T5-verbose-question', query: 'What settings does the printer use for duplex printing on the quay side', expected: [], keyword: false },
    { id: 'T6-camera-cross-check', query: 'coastal camera tide table', expected: [{ recordId: CAM, pageNumber: CAM_PAGE }], keyword: true },
] as const;
type Tier = (typeof TIERS)[number];

/** Same tokenization as PassageIndex.search: every non-quoted token becomes one
 * AND-ed phrase in the FTS5 MATCH expression. */
const tokensOf = (query: string): string[] =>
    query.replace(/"[^"]*"/g, ' ').match(/[\p{L}\p{N}_]+(?:[.\-][\p{L}\p{N}_]+)*/gu) ?? [];

const recordIdOf = (citation: Citation): string => {
    const locator = citation.locator as { recordId?: string, ref?: { id?: string } };
    return locator.recordId ?? locator.ref?.id ?? '';
};
const pageOf = (citation: Citation): number | undefined => (citation.locator.anchor as { pageNumber?: number }).pageNumber;
const pairOf = (citation: Citation) => `${recordIdOf(citation)}:${pageOf(citation) ?? '?'}`;

interface TierMetrics {
    tier: string;
    query: string;
    hits: number;
    topThree: Array<{ recordId: string, pageNumber: number | undefined }>;
    sourceRecallAt3: number;
    pageRecallAt3: number;
    /** Top-three hits from a record outside the expected source set. */
    falsePositivesSource: number;
    /** Top-three hits whose (recordId, page) pair is outside the expected pairs.
     * Includes same-source non-ground-truth pages, which `SourceRetrievalService`
     * pads into the results as low-score context for every lexically hit record. */
    falsePositivesPage: number;
    latencyMs: { mean: number, p95: number };
    citationSequences: string[][];
    /** Per-repeat (recordId, pageNumber) hit sequences. Citation ids embed the
     * repository commit sha through the manifest key, so they are fixture-scoped;
     * pairs are the comparable identity across two separate fixtures. */
    pairSequences: string[][];
    stable: boolean;
}

/** Source recall@3 / page recall@3 / false positives for one result, plus the
 * top-three hit summary. False positive = a top-three hit whose (recordId, page)
 * pair is outside the tier's expected ground-truth pairs. */
function measure(result: SearchResult, tier: Tier) {
    const top = result.hits.slice(0, 3);
    const expectedPairs = new Set(tier.expected.map(e => `${e.recordId}:${e.pageNumber}`));
    const expectedSources = new Set(tier.expected.map(e => e.recordId));
    const topSources = new Set(top.map(h => recordIdOf(h.citation)));
    const topPairs = new Set(top.map(h => pairOf(h.citation)));
    const sourceRecallAt3 = expectedSources.size ? [...expectedSources].filter(s => topSources.has(s)).length / expectedSources.size : 0;
    const pageRecallAt3 = expectedPairs.size ? [...expectedPairs].filter(p => topPairs.has(p)).length / expectedPairs.size : 0;
    const falsePositivesSource = top.filter(h => !expectedSources.has(recordIdOf(h.citation))).length;
    const falsePositivesPage = top.filter(h => !expectedPairs.has(pairOf(h.citation))).length;
    return {
        hits: result.hits.length,
        topThree: top.map(h => ({ recordId: recordIdOf(h.citation), pageNumber: pageOf(h.citation) })),
        sourceRecallAt3,
        pageRecallAt3,
        falsePositivesSource,
        falsePositivesPage,
    };
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const p95 = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)]!;
};

async function saveManual(f: Fixture, recordId: string, title: string, pages: Array<{ pageNumber: number, text: string }>) {
    await create(f.ctx, 'vendor-pdf', {
        kind: 'vendor-pdf',
        recordId,
        title,
        state: 'extracted',
        source: { engine: 'upload', url: `https://example.test/${recordId.toLowerCase()}.pdf`, ingestedAt: '2026-12-17T00:00:00Z' },
        extractedText: pages,
    });
    await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get(recordId))!, 'USR-CONTRACT');
}

/** Builds a disposable in-memory PassageIndex over the same fixture pages and
 * returns it together with every projected passage excerpt, so the strict-conjunction
 * verdicts can be grounded in the actual indexed text. */
function buildProbeIndex() {
    const policy = loadPassagePolicy();
    const index = new PassageIndex(':memory:', policy);
    const manifest = (recordId: string) => ({
        key: recordId, recordId, adapterId: 'extracted-documents', adapterVersion: '1',
        extractorVersion: policy.extractorVersion, sourceHash: 'a'.repeat(64), headerHash: 'header',
        state: 'ready' as const, sourceState: 'current',
    });
    const citation = (recordId: string, page: number, text: string): Citation => ({
        id: `${recordId}-p${page}`, excerpt: text, sourceClass: 'extracted-document', meaning: 'document', sourceState: 'current',
        locator: {
            kind: 'record-commit', recordId, schemaId: 'schema', repositoryId: 'repo', commit: 'a'.repeat(40),
            path: 'records/source.yaml', blobHash: 'b'.repeat(40), contentHash: 'c'.repeat(64), fieldPath: '$.extractedText',
            adapter: { id: 'extracted-documents', version: '1' },
            anchor: { kind: 'page', quality: 'observed', pageNumber: page },
            textHash: 'd'.repeat(64),
        },
    });
    for (const [recordId, pages] of [[PRN, PRN_PAGES], [CAM, CAM_PAGES]] as const) {
        index.put(manifest(recordId), pages.map(p => citation(recordId, p.pageNumber, p.text)), true);
    }
    const excerpts = [PRN, CAM].flatMap(id => index.passages([id], 100).map(row => row.citation.excerpt));
    return { index, excerpts, policy };
}

describe('strict conjunction recall measure: index-level probe', () => {
    it('grounds the hypothesis: filler tokens are absent from every projected passage', () => {
        const { index, excerpts } = buildProbeIndex();
        try {
            expect(excerpts.length, 'every fixture page projects to one passage').toBe(PRN_PAGES.length + CAM_PAGES.length);
            const haystack = excerpts.join('\n').toLowerCase();
            for (const word of FORBIDDEN)
                expect(new RegExp(`\\b${word}\\b`, 'i').test(haystack), `filler '${word}' must be absent from the corpus`).toBe(false);
            // Grounding for T4: 'print' occurs in the corpus but never on the ground-truth page.
            expect(haystack.includes('print'), 'T4 token print occurs somewhere in the corpus').toBe(true);
            expect(PRN_PAGES[3]!.text.toLowerCase().includes('print'), 'print is absent from the ground-truth page').toBe(false);
            // Grounding for T5: every function word in the verbose query is absent, so the
            // strict AND expression can match nothing (deterministic consequence, asserted below).
            const verboseTokens = new Set(tokensOf(TIERS[4]!.query));
            const absent = [...verboseTokens].filter(t => !new RegExp(`\\b${t}\\b`, 'i').test(haystack));
            expect(absent.length, 'verbose query carries multiple corpus-absent tokens').toBeGreaterThanOrEqual(3);
        }
        finally {
            index.close();
        }
    });

    it('keyword tiers hit the ground truth while the verbose tier drops every passage under strict AND', () => {
        const { index } = buildProbeIndex();
        try {
            const keys = [PRN, CAM];
            for (const tier of TIERS) {
                const rows = index.search(keys, tier.query, 10);
                const pairs = rows.map(row => pairOf(row.citation));
                console.log('RECALL-MEASURE index-probe', JSON.stringify({ tier: tier.id, query: tier.query, hits: rows.length, pairs }));
                if (tier.keyword) {
                    for (const expected of tier.expected)
                        expect(pairs, `${tier.id} must surface ${expected.recordId} page ${expected.pageNumber}`).toContain(`${expected.recordId}:${expected.pageNumber}`);
                }
                else {
                    // Strict conjunction: one corpus-absent token removes every passage.
                    expect(rows, `${tier.id} matches nothing under strict AND`).toHaveLength(0);
                }
            }
        }
        finally {
            index.close();
        }
    });
});

describe('strict conjunction recall measure: service level, two insertion orders', () => {
    /** Runs the full ladder against one fixture in one insertion order and returns
     * per-tier metrics over three repeats. */
    async function runOrder(order: Array<{ recordId: string, title: string, pages: Array<{ pageNumber: number, text: string }> }>) {
        const f = await fixture();
        try {
            for (const manual of order) {
                await saveManual(f, manual.recordId, manual.title, manual.pages);
                await f.refresh();
            }
            const metrics: TierMetrics[] = [];
            for (const tier of TIERS) {
                const repeats = 3;
                const sequences: string[][] = [];
                const pairSequences: string[][] = [];
                const latencies: number[] = [];
                let last: SearchResult | undefined;
                for (let i = 0; i < repeats; i++) {
                    const started = performance.now();
                    const result = await asOwner(() => f.service.search({ query: tier.query }));
                    latencies.push(performance.now() - started);
                    sequences.push(result.hits.map(h => h.citation.id));
                    pairSequences.push(result.hits.map(h => pairOf(h.citation)));
                    last = result;
                }
                const measured = measure(last!, tier);
                const stable = sequences.every(seq => seq.join('|') === sequences[0]!.join('|'));
                metrics.push({
                    tier: tier.id, query: tier.query,
                    hits: measured.hits, topThree: measured.topThree,
                    sourceRecallAt3: measured.sourceRecallAt3, pageRecallAt3: measured.pageRecallAt3,
                    falsePositivesSource: measured.falsePositivesSource, falsePositivesPage: measured.falsePositivesPage,
                    latencyMs: { mean: mean(latencies), p95: p95(latencies) },
                    citationSequences: sequences, pairSequences, stable,
                });
                const emitted = metrics[metrics.length - 1]!;
                console.log('RECALL-MEASURE service', JSON.stringify({
                    order: order.map(m => m.recordId).join('>'), ...emitted, citationSequences: undefined, firstPairSequence: emitted.pairSequences[0],
                }));
            }
            // Negative control and determinism guard, per order.
            const negative = await asOwner(() => f.service.search({ query: ABSENT }));
            expect(negative.hits, 'a negative query returns zero hits and zero false positives').toHaveLength(0);
            const first = await asOwner(() => f.service.search({ query: TIERS[1]!.query }));
            const again = await asOwner(() => f.service.search({ query: TIERS[1]!.query }));
            expect(again.hits.map(h => h.citation.id), 'the same query repeats to identical citation ids').toEqual(first.hits.map(h => h.citation.id));
            return metrics;
        }
        finally {
            await f.close();
        }
    }

    const printerFirst = [
        { recordId: PRN, title: 'Synthetic harbor label printer manual VPDF-RME-PRN', pages: PRN_PAGES },
        { recordId: CAM, title: 'Synthetic coastal camera manual VPDF-RME-CAM', pages: CAM_PAGES },
    ];
    const cameraFirst = [...printerFirst].reverse();

    it('keyword tiers reach recall 1 at three while verbose tiers lose it, in both insertion orders', async () => {
        const maxQueryMs = loadPassagePolicy().budgets.maxQueryMs;
        const runs = { 'printer-first': await runOrder(printerFirst), 'camera-first': await runOrder(cameraFirst) };
        for (const [order, metrics] of Object.entries(runs)) {
            for (const tier of TIERS) {
                const m = metrics.find(x => x.tier === tier.id)!;
                expect(m.stable, `${order}/${tier.id}: repeats produce identical citation sequences`).toBe(true);
                expect(m.latencyMs.mean, `${order}/${tier.id}: mean latency stays far below maxQueryMs`).toBeLessThan(maxQueryMs);
                expect(m.latencyMs.p95, `${order}/${tier.id}: p95 latency stays far below maxQueryMs`).toBeLessThan(maxQueryMs);
                if (tier.keyword) {
                    expect(m.sourceRecallAt3, `${order}/${tier.id}: source recall@3 = 1`).toBe(1);
                    expect(m.pageRecallAt3, `${order}/${tier.id}: page recall@3 = 1`).toBe(1);
                    // Observed as measured: the FTS5 conjunction itself leaks no hits from a
                    // foreign record (source-level false positives = 0), but the service pads
                    // the result with same-source context passages for every lexically hit
                    // record, so page-strict false positives are nonzero.
                    expect(m.falsePositivesSource, `${order}/${tier.id}: no cross-source false positives`).toBe(0);
                    expect(m.falsePositivesPage, `${order}/${tier.id}: same-source context padding is bounded by top three`).toBeLessThanOrEqual(3);
                }
                else {
                    // Observed strict-conjunction behavior, asserted as measured: the verbose/
                    // absent-token tiers match nothing, so recall is 0 and there are no hits to
                    // produce false positives. If a future change makes these tiers hit, this
                    // assertion fails and the discrepancy is reported, not masked.
                    expect(m.hits, `${order}/${tier.id}: strict AND drops every passage`).toBe(0);
                    expect(m.sourceRecallAt3, `${order}/${tier.id}: source recall@3 = 0`).toBe(0);
                    expect(m.pageRecallAt3, `${order}/${tier.id}: page recall@3 = 0`).toBe(0);
                    expect(m.falsePositivesSource, `${order}/${tier.id}: no false positives`).toBe(0);
                    expect(m.falsePositivesPage, `${order}/${tier.id}: no false positives`).toBe(0);
                }
            }
        }
        // Insertion order does not change the measured pattern: identical hit counts,
        // recalls, false positives and citation sequences per tier.
        for (const tier of TIERS) {
            const a = runs['printer-first'].find(x => x.tier === tier.id)!;
            const b = runs['camera-first'].find(x => x.tier === tier.id)!;
            expect(b.hits, `${tier.id}: hits identical across insertion orders`).toBe(a.hits);
            expect(b.sourceRecallAt3, `${tier.id}: source recall identical across insertion orders`).toBe(a.sourceRecallAt3);
            expect(b.pageRecallAt3, `${tier.id}: page recall identical across insertion orders`).toBe(a.pageRecallAt3);
            expect(b.falsePositivesSource, `${tier.id}: source false positives identical across insertion orders`).toBe(a.falsePositivesSource);
            expect(b.falsePositivesPage, `${tier.id}: page false positives identical across insertion orders`).toBe(a.falsePositivesPage);
            // Citation ids embed the repository commit sha (manifest key = contentHash of
            // the committed version), so they are fixture-scoped. The comparable identity
            // across two separate fixtures is the (recordId, page) hit sequence.
            expect(b.pairSequences[0], `${tier.id}: hit sequence identical across insertion orders`).toEqual(a.pairSequences[0]);
        }
        console.log('RECALL-MEASURE verdict', JSON.stringify({
            hypothesis: 'strict AND conjunction loses recall on verbose queries',
            verdict: runs['printer-first'].every((m, i) => TIERS[i]!.keyword ? m.pageRecallAt3 === 1 : m.pageRecallAt3 === 0) ? 'confirmed' : 'not-observed',
            keywordTiers: TIERS.filter(t => t.keyword).map(t => t.id),
            verboseTiers: TIERS.filter(t => !t.keyword).map(t => t.id),
        }));
    }, 240000);
});