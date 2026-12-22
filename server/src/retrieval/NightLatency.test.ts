// Night-latency profiling of native search (SourceRetrievalService.search) on two
// synthetic collections: a small printer-manual tier and a medium camera-manual tier.
//
// Report-only profiling: elapsed values are observed via console.info and recorded
// in NightLatency.md. NO assertion is ever applied to a timing value (no threshold,
// no toBeLessThan, no comparison against maxQueryMs). The assertions below verify
// real search behavior instead: source correctness (every hit belongs to the seeded
// record set), page correctness (a designated phrase is found at its exact page
// anchor), warm-loop determinism (identical hit counts and locator sets across all
// samples), and declared-vs-actual sample sizes.
//
// Measurement protocol (bounded samples, no timing assertions):
//   cold: a fresh fixture per sample (records + refresh unmeasured), then the FIRST
//         search call is the single cold sample. n=3 per tier (small-n, noted).
//   warm: one fixture, one unmeasured warm-up search, then N identical measured
//         searches. N=30 per tier.
import { describe, it, expect } from 'vitest';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';
import type { Citation, SearchResult } from './types.js';

const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);

// Deterministic seeding: mulberry32 with one hard-coded seed per tier. No Math.random,
// no time-derived content, so reruns reproduce identical fixtures and correctness.
const mulberry32 = (seed: number) => () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const PRINTER_WORDS = ['cartridge', 'toner', 'tray', 'fuser', 'duplex', 'spool', 'ribbon', 'platen', 'feed', 'calibrate', 'register', 'marker', 'jam', 'roller', 'belt', 'sheet', 'cassette', 'drum', 'waste', 'bin', 'align', 'purge', 'servo', 'optics', 'lamp', 'glass', 'sensor', 'motor', 'gear', 'cam', 'shaft', 'clamp', 'guide', 'rail', 'head', 'blade'];
const CAMERA_WORDS = ['lens', 'shutter', 'sensor', 'aperture', 'mount', 'barrel', 'focus', 'zoom', 'ring', 'glass', 'element', 'coating', 'flare', 'ghost', 'meter', 'exposure', 'shading', 'white', 'balance', 'histogram', 'clipping', 'zebra', 'iso', 'sync', 'flash', 'hotshoe', 'grip', 'dial', 'knob', 'bayonet', 'flange', 'register', 'calibrate', 'iris', 'leaf', 'blade'];
// The designated page-correctness phrase. Filler vocabulary never contains these
// tokens, so an exact-phrase query matches exactly one (doc, page) pair per tier.
const DESIGNATED_PHRASE = 'zzqmarker zzqphrase';

interface TierSpec {
    key: 'small' | 'medium';
    seed: number;
    docCount: number;
    pageCount: number;
    words: string[];
    device: string;
    designatedPage: number;
    // Bounded subset of document indices whose unique-token queries are verified.
    tokenProbeIndices: number[];
}
const TIERS: Record<'small' | 'medium', TierSpec> = {
    small: {
        key: 'small', seed: 0x4E494748, docCount: 6, pageCount: 3, words: PRINTER_WORDS, device: 'printer',
        designatedPage: 2,
        tokenProbeIndices: [0, 2, 5],
    },
    medium: {
        key: 'medium', seed: 0x4E494748 + 1, docCount: 40, pageCount: 10, words: CAMERA_WORDS, device: 'camera',
        designatedPage: 5,
        tokenProbeIndices: [0, 7, 15, 23, 31, 39],
    },
};
// Bounded sample sizes. Cold n=3 per tier is deliberately small (fresh fixtures are
// expensive); warm N=30 per tier is the cap that keeps runtime within test timeouts.
const COLD_SAMPLES = 3;
const WARM_SAMPLES = 30;

// vendor-pdf recordId pattern: ^VPDF-[A-Z0-9][A-Z0-9_-]*$ — uppercase tier code.
const recordIdFor = (tier: TierSpec, index: number) => `VPDF-NL-${tier.key.toUpperCase()}-${String(index).padStart(3, '0')}`;
const uniqueToken = (tier: TierSpec, index: number) => `zdok-${tier.key}-${String(index).padStart(4, '0')}`;

// Each page is 200-400 chars of deterministic filler vocabulary; page 1 of every
// document carries its unique searchable token, and the designated (doc 0, page)
// pair carries the unique phrase for page-correctness checks.
const pageText = (rand: () => number, words: string[]) => {
    const parts: string[] = [];
    let length = 0;
    while (length < 220) {
        const word = words[Math.floor(rand() * words.length)];
        parts.push(word);
        length += word.length + 1;
    }
    return parts.join(' ');
};

async function seedTier(f: Awaited<ReturnType<typeof fixture>>, tier: TierSpec) {
    const rand = mulberry32(tier.seed);
    const recordIds: string[] = [];
    for (let index = 0; index < tier.docCount; index++) {
        const recordId = recordIdFor(tier, index);
        const pages = [];
        for (let page = 1; page <= tier.pageCount; page++) {
            let text = pageText(rand, tier.words);
            if (index === 0 && page === tier.designatedPage)
                text = `${DESIGNATED_PHRASE} ${text}`;
            if (page === 1)
                text = `${uniqueToken(tier, index)} ${text}`;
            pages.push({ pageNumber: page, text });
        }
        const record = await create(f.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId, title: `Synthetic ${tier.device} manual ${index}`, state: 'extracted', source: { engine: 'upload', url: `https://example.test/${recordId}.pdf`, ingestedAt: '2026-01-01T00:00:00.000Z' }, extractedText: pages });
        await f.ctx.authorizationService.ensureOwnerPolicy(record, 'USR-CONTRACT');
        recordIds.push(recordId);
    }
    await f.refresh();
    return recordIds;
}

// Latency query: one shared vocabulary word present across many pages, so the search
// exercises real candidate selection, ranking and hit assembly (not a trivial miss).
const latencyQuery = (tier: TierSpec) => tier.words[9];

const ownedRecordId = (citation: Citation) => citation.locator.kind === 'record' ? citation.locator.ref.id : citation.locator.recordId;

// Nearest-rank percentiles over a sorted copy; pure observation helper.
const percentile = (sorted: number[], quantile: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(quantile * sorted.length) - 1))];

const summarize = (tier: TierSpec, kind: 'cold' | 'warm', elapsed: number[]) => {
    const sorted = [...elapsed].sort((a, b) => a - b);
    return {
        tier: tier.key, kind, n: elapsed.length,
        p50Ms: Number(percentile(sorted, 0.5).toFixed(3)),
        p95Ms: Number(percentile(sorted, 0.95).toFixed(3)),
        minMs: Number(sorted[0].toFixed(3)),
        maxMs: Number(sorted[sorted.length - 1].toFixed(3)),
    };
};

// Timed wrapper around the awaited service.search call only; fixture setup is excluded.
const timedSearch = async (f: Awaited<ReturnType<typeof fixture>>, request: { query: string }) => {
    const started = performance.now();
    const result = await asOwner(() => f.service.search(request));
    return { elapsedMs: performance.now() - started, result };
};

// Real-behavior checks (never on elapsed values):
//  - every probed unique-token query returns >=1 hit and every hit's locator belongs
//    to the seeded record set (source correctness),
//  - the designated phrase yields a hit anchored at exactly its seeded page of the
//    seeded document (page correctness),
//  - the latency query returns hits.
const verifyCorrectness = async (f: Awaited<ReturnType<typeof fixture>>, tier: TierSpec, recordIds: string[]) => {
    const seeded = new Set(recordIds);
    for (const index of tier.tokenProbeIndices) {
        const result = await asOwner(() => f.service.search({ query: uniqueToken(tier, index) }));
        expect(result.hits.length, `unique token ${uniqueToken(tier, index)} must return at least one hit`).toBeGreaterThan(0);
        for (const hit of result.hits)
            expect(seeded.has(ownedRecordId(hit.citation)), `hit record ${ownedRecordId(hit.citation)} must belong to the seeded set`).toBe(true);
        expect(ownedRecordId(result.hits[0]!.citation), `token ${uniqueToken(tier, index)} must resolve to its seeded document`).toBe(recordIdFor(tier, index));
    }
    const designated = await asOwner(() => f.service.search({ query: `"${DESIGNATED_PHRASE}"` }));
    expect(designated.hits.length, 'designated phrase must return at least one hit').toBeGreaterThan(0);
    const pageHit = designated.hits.find(hit => ownedRecordId(hit.citation) === recordIdFor(tier, 0) && hit.citation.locator.anchor.kind === 'page' && hit.citation.locator.anchor.pageNumber === tier.designatedPage);
    expect(pageHit, `designated phrase must be anchored at ${recordIdFor(tier, 0)} page ${tier.designatedPage}`).toBeTruthy();
    const latency = await asOwner(() => f.service.search({ query: latencyQuery(tier) }));
    expect(latency.hits.length, 'shared-word latency query must return hits').toBeGreaterThan(0);
    for (const hit of latency.hits)
        expect(seeded.has(ownedRecordId(hit.citation))).toBe(true);
    return {
        tokenProbe: tier.tokenProbeIndices.map(index => ({ token: uniqueToken(tier, index), recordId: recordIdFor(tier, index) })),
        designatedPageEvidence: { recordId: recordIdFor(tier, 0), pageNumber: tier.designatedPage, anchorKind: pageHit!.citation.locator.anchor.kind, excerptContainsPhrase: pageHit!.citation.excerpt.includes(DESIGNATED_PHRASE) },
        latencyHitCount: latency.hits.length,
    };
};

describe('night latency profiling of native search (report-only, no timing assertions)', () => {
    it('small tier: cold first-search samples (n=3) with source/page correctness', async () => {
        const tier = TIERS.small;
        const cold: number[] = [];
        const correctness: unknown[] = [];
        for (let run = 0; run < COLD_SAMPLES; run++) {
            const f = await fixture();
            try {
                const recordIds = await seedTier(f, tier);
                // The FIRST search on this fresh fixture is the one cold sample.
                const { elapsedMs, result } = await timedSearch(f, { query: latencyQuery(tier) });
                expect(result.hits.length).toBeGreaterThan(0);
                cold.push(elapsedMs);
                // Correctness observations run after the measured cold sample.
                correctness.push(await verifyCorrectness(f, tier, recordIds));
            }
            finally {
                await f.close();
            }
        }
        expect(cold, 'declared cold sample size must equal actual measured count').toHaveLength(COLD_SAMPLES);
        console.info(`NIGHT-LATENCY ${JSON.stringify(summarize(tier, 'cold', cold))}`);
        console.info(`NIGHT-LATENCY-CORRECTNESS ${JSON.stringify({ tier: tier.key, runs: correctness })}`);
    }, 180000);

    it('small tier: warm repeated-search samples (n=30) with determinism and source/page correctness', async () => {
        const tier = TIERS.small;
        const f = await fixture();
        try {
            const recordIds = await seedTier(f, tier);
            // One unmeasured warm-up search, then bounded measured samples.
            await asOwner(() => f.service.search({ query: latencyQuery(tier) }));
            const correctness = await verifyCorrectness(f, tier, recordIds);
            const warm: number[] = [];
            const signatures = new Set<string>();
            for (let sample = 0; sample < WARM_SAMPLES; sample++) {
                const { elapsedMs, result } = await timedSearch(f, { query: latencyQuery(tier) });
                // Determinism of the search outcome; elapsed values are never asserted on.
                signatures.add(JSON.stringify({ hits: result.hits.length, locators: result.hits.map(hit => [ownedRecordId(hit.citation), hit.citation.locator.fieldPath, hit.citation.locator.anchor.kind, hit.citation.locator.anchor.pageNumber ?? null]) }));
                warm.push(elapsedMs);
            }
            expect(warm, 'declared warm sample size must equal actual measured count').toHaveLength(WARM_SAMPLES);
            expect(signatures, 'warm searches must be deterministic in hit counts and locator sets').toHaveLength(1);
            console.info(`NIGHT-LATENCY ${JSON.stringify(summarize(tier, 'warm', warm))}`);
            console.info(`NIGHT-LATENCY-CORRECTNESS ${JSON.stringify({ tier: tier.key, ...correctness })}`);
        }
        finally {
            await f.close();
        }
    }, 180000);

    it('medium tier: cold first-search samples (n=3) with source/page correctness', async () => {
        const tier = TIERS.medium;
        const cold: number[] = [];
        const correctness: unknown[] = [];
        for (let run = 0; run < COLD_SAMPLES; run++) {
            const f = await fixture();
            try {
                const recordIds = await seedTier(f, tier);
                // The FIRST search on this fresh fixture is the one cold sample.
                const { elapsedMs, result } = await timedSearch(f, { query: latencyQuery(tier) });
                expect(result.hits.length).toBeGreaterThan(0);
                cold.push(elapsedMs);
                correctness.push(await verifyCorrectness(f, tier, recordIds));
            }
            finally {
                await f.close();
            }
        }
        expect(cold, 'declared cold sample size must equal actual measured count').toHaveLength(COLD_SAMPLES);
        console.info(`NIGHT-LATENCY ${JSON.stringify(summarize(tier, 'cold', cold))}`);
        console.info(`NIGHT-LATENCY-CORRECTNESS ${JSON.stringify({ tier: tier.key, runs: correctness })}`);
    }, 180000);

    it('medium tier: warm repeated-search samples (n=30) with determinism and source/page correctness', async () => {
        const tier = TIERS.medium;
        const f = await fixture();
        try {
            const recordIds = await seedTier(f, tier);
            await asOwner(() => f.service.search({ query: latencyQuery(tier) }));
            const correctness = await verifyCorrectness(f, tier, recordIds);
            const warm: number[] = [];
            const signatures = new Set<string>();
            for (let sample = 0; sample < WARM_SAMPLES; sample++) {
                const { elapsedMs, result } = await timedSearch(f, { query: latencyQuery(tier) });
                signatures.add(JSON.stringify({ hits: result.hits.length, locators: result.hits.map(hit => [ownedRecordId(hit.citation), hit.citation.locator.fieldPath, hit.citation.locator.anchor.kind, hit.citation.locator.anchor.pageNumber ?? null]) }));
                warm.push(elapsedMs);
            }
            expect(warm, 'declared warm sample size must equal actual measured count').toHaveLength(WARM_SAMPLES);
            expect(signatures, 'warm searches must be deterministic in hit counts and locator sets').toHaveLength(1);
            console.info(`NIGHT-LATENCY ${JSON.stringify(summarize(tier, 'warm', warm))}`);
            console.info(`NIGHT-LATENCY-CORRECTNESS ${JSON.stringify({ tier: tier.key, ...correctness })}`);
        }
        finally {
            await f.close();
        }
    }, 180000);
});