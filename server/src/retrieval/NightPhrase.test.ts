// NightPhrase.test.ts — test-only evidence for exact multiword phrase recall vs many
// separated word matches, punctuation and alternate whitespace, across BOTH search
// paths of SourceRetrievalService: `search()` (graph-injected candidates, policy
// ranking) and `lexicalSeeds()` (pure PassageIndex lexical rows).
//
// Structural facts this suite measures (observed from source, asserted below):
// - PassageIndex.search compiles a query into `"<phrase>" AND "<token>" AND ...`
//   against passage_fts (unicode61, tokenchars '._-'). A quoted phrase requires
//   ADJACENT tokens, so a document with the same words scattered apart can only
//   satisfy bare tokens, never the phrase. Recall asymmetry is structural.
// - Scoring uses `excerpt.toLowerCase().includes(term)`, so punctuation or
//   alternate whitespace INSIDE a phrase still matches FTS (separators are token
//   boundaries) but the phrase weight (ranking.phrase = 8) is LOST — only the
//   three token weights (3 × ranking.token = 2) survive. Observable as rank drop.
// - Trigram literal_fts cross-join only runs when a search truncates > 500 rows;
//   at fixture size it is unreachable (coverage limitation, noted in NightPhrase.md).
import { describe, it, expect } from 'vitest';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';

const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);

// Deterministic fixtures about fictional printers and cameras. Titles deliberately
// avoid the probe vocabulary so only $.body passages can match.
const FIXTURES: Array<{ id: string; title: string; body: string }> = [
    {
        id: 'DOC-NIGHT-PHRASE-EXACT',
        title: 'Kanto rig certification note',
        // The probe phrase appears adjacently, verbatim.
        body: '<p>The lab certified our thermal transfer printhead for continuous label printing on the Kanto-7 rig.</p>',
    },
    {
        id: 'DOC-NIGHT-PHRASE-SEPARATED',
        title: 'Unit 3 maintenance log',
        // All three probe words present, but scattered far apart — no adjacency.
        body: '<p>Inspection log: the printhead on unit 3 was replaced twice. The thermal sensor read stable all week. Transfer belts were oiled during the shutdown window.</p>',
    },
    {
        id: 'DOC-NIGHT-PHRASE-PUNCT',
        title: 'Yolo imager service bulletin',
        // Internal punctuation between the first two probe words: FTS still sees
        // adjacent tokens (comma is a boundary), but excerpt.includes(phrase) fails.
        body: '<p>Service bulletin: we qualified the thermal, transfer printhead assembly for the Yolo-2 imager.</p>',
    },
    {
        id: 'DOC-NIGHT-PHRASE-WS',
        title: 'Hokkaido bench notes',
        // Alternate whitespace (newline via <br>) inside the phrase: same FTS
        // adjacency match, same lost phrase weight.
        body: '<p>Bench notes: the Hokkaido rig shipped with a thermal transfer<br>printhead packed separately.</p>',
    },
    {
        id: 'DOC-NIGHT-DECOY-CAMERA',
        title: 'Meridian camera intake',
        // Distractor: only one probe word.
        body: '<p>The Meridian-9 camera resolved fine detail, but its cooling fan ran hot under load.</p>',
    },
    {
        id: 'DOC-NIGHT-DECOY-PRINTER',
        title: 'Fujiyama printer intake',
        // Distractor: only one probe word.
        body: '<p>The Fujiyama-4 printer jammed during duplex scanning; the drum unit needed cleaning.</p>',
    },
];

const PHRASE = 'thermal transfer printhead';
const QUOTED = `"${PHRASE}"`;

async function saveDoc(f: Awaited<ReturnType<typeof fixture>>, id: string, title: string, body: string) {
    const doc = await create(f.ctx, 'controlled-document', { kind: 'controlled-document', id, title, state: 'draft', lifecycleId: 'document-controlled-signing', body });
    await f.ctx.authorizationService.ensureOwnerPolicy(doc, 'USR-CONTRACT');
    return doc;
}

// Locate the $.body hit (titles are indexed as separate passages and can surface
// as low-score graph candidates in `search`; the phrase evidence lives in $.body).
const bodyHitIndex = (hits: Array<{ citation: { locator: { recordId?: string, fieldPath?: string, adapter?: { id: string } } } }>, recordId: string) =>
    hits.findIndex(h => h.citation.locator.recordId === recordId && h.citation.locator.fieldPath === '$.body');

describe('night phrase recall: exact phrase vs separated words, punctuation and whitespace', () => {
    it('measures recall, rank and source on both search paths with deterministic fixtures', async () => {
        const f = await fixture();
        try {
            for (const doc of FIXTURES)
                await saveDoc(f, doc.id, doc.title, doc.body);
            await f.refresh();

            const quoted = {
                search: await asOwner(() => f.service.search({ query: QUOTED })),
                seeds: await asOwner(() => f.service.lexicalSeeds({ query: QUOTED })),
            };
            const bare = {
                search: await asOwner(() => f.service.search({ query: PHRASE })),
                seeds: await asOwner(() => f.service.lexicalSeeds({ query: PHRASE })),
            };

            // Observations, logged for NightPhrase.md.
            const describeHits = (label: string, result: { hits: unknown[]; completeness: string; gaps: unknown[] }) => {
                console.log(`[${label}] completeness=${result.completeness} gaps=${JSON.stringify(result.gaps)} hits=` + JSON.stringify(
                    result.hits.map((hit, i) => {
                        const h = hit as { citation: { id: string, locator: { kind?: string, recordId?: string, fieldPath?: string, adapter: { id: string }, anchor: unknown }, excerpt: string } };
                        return { rank: i, recordId: h.citation.locator.recordId, kind: h.citation.locator.kind, field: h.citation.locator.fieldPath, adapter: h.citation.locator.adapter.id, excerpt: h.citation.excerpt };
                    })));
            };
            describeHits('quoted/search', quoted.search);
            describeHits('quoted/lexicalSeeds', quoted.seeds);
            describeHits('bare/search', bare.search);
            describeHits('bare/lexicalSeeds', bare.seeds);

            // --- 1. Exact phrase doc recalled by BOTH paths; separated-words doc is NOT
            // recalled under the quoted phrase (FTS adjacency).
            for (const [label, result] of [['search', quoted.search], ['lexicalSeeds', quoted.seeds]] as const) {
                const exactRank = bodyHitIndex(result.hits, 'DOC-NIGHT-PHRASE-EXACT');
                expect(exactRank, `quoted ${label}: evidence doc must be recalled`).toBeGreaterThanOrEqual(0);
                expect(bodyHitIndex(result.hits, 'DOC-NIGHT-PHRASE-SEPARATED'), `quoted ${label}: scattered words must NOT satisfy the quoted phrase`).toBe(-1);
                // Source identity of the evidence citation, per path.
                const citation = result.hits[exactRank]!.citation;
                expect(citation.locator.kind).toBe('record-commit');
                expect(citation.locator.recordId).toBe('DOC-NIGHT-PHRASE-EXACT');
                expect(citation.locator.adapter.id).toBe('controlled-document');
                expect(citation.locator.fieldPath).toBe('$.body');
                expect(citation.excerpt).toContain(PHRASE);
                // Honest state for this small fixture.
                expect(result.completeness, `quoted ${label}: small fixture must be complete`).toBe('complete');
                expect(result.gaps).toEqual([]);
            }

            // --- 2. Recall gap: the BARE (unquoted) query also recalls the separated-words
            // doc on both paths — three AND-ed tokens, no adjacency requirement.
            for (const [label, result] of [['search', bare.search], ['lexicalSeeds', bare.seeds]] as const) {
                expect(bodyHitIndex(result.hits, 'DOC-NIGHT-PHRASE-EXACT'), `bare ${label}: exact doc recalled`).toBeGreaterThanOrEqual(0);
                expect(bodyHitIndex(result.hits, 'DOC-NIGHT-PHRASE-SEPARATED'), `bare ${label}: separated-word doc recalled`).toBeGreaterThanOrEqual(0);
            }

            // --- 3. Punctuation and alternate whitespace: FTS recalls both under the
            // quoted phrase (separators are token boundaries), but the phrase weight
            // (8) is lost because scoring uses excerpt.includes(term). Both therefore
            // rank strictly BELOW the exact doc on both paths (score 6 vs 14), while
            // any surviving non-body graph candidates from `search` score 1.
            const punctExact = bodyHitIndex(quoted.search.hits, 'DOC-NIGHT-PHRASE-EXACT');
            const punctRank = bodyHitIndex(quoted.search.hits, 'DOC-NIGHT-PHRASE-PUNCT');
            const wsRank = bodyHitIndex(quoted.search.hits, 'DOC-NIGHT-PHRASE-WS');
            expect(punctRank, 'quoted search: punctuation variant recalled via FTS adjacency').toBeGreaterThanOrEqual(0);
            expect(wsRank, 'quoted search: whitespace variant recalled via FTS adjacency').toBeGreaterThanOrEqual(0);
            expect(punctExact).toBeLessThan(punctRank);
            expect(punctExact).toBeLessThan(wsRank);
            // Whitespace variant excerpt really carries the newline (the <br> became one).
            expect(quoted.search.hits[wsRank]!.citation.excerpt).toMatch(/thermal transfer\s+printhead/);
            expect(quoted.search.hits[wsRank]!.citation.excerpt).not.toContain(PHRASE);
            expect(quoted.search.hits[punctRank]!.citation.excerpt).not.toContain(PHRASE);

            const seedPunct = bodyHitIndex(quoted.seeds.hits, 'DOC-NIGHT-PHRASE-PUNCT');
            const seedWs = bodyHitIndex(quoted.seeds.hits, 'DOC-NIGHT-PHRASE-WS');
            const seedExact = bodyHitIndex(quoted.seeds.hits, 'DOC-NIGHT-PHRASE-EXACT');
            expect(seedPunct, 'quoted lexicalSeeds: punctuation variant recalled').toBeGreaterThanOrEqual(0);
            expect(seedWs, 'quoted lexicalSeeds: whitespace variant recalled').toBeGreaterThanOrEqual(0);
            expect(seedExact).toBeLessThan(seedPunct);
            expect(seedExact).toBeLessThan(seedWs);

            // --- 4. Page rank reporting: in the pure lexical path the evidence body
            // passage is the first hit (highest score 14); in the graph path `search`
            // keeps it first among candidates too, but may append low-score (graph: 1)
            // non-body passages of the seed docs after the lexical evidence.
            const quotedSeedRanks = quoted.seeds.hits.map((h, i) => ({ rank: i, recordId: h.citation.locator.recordId, field: h.citation.locator.fieldPath }));
            const quotedSearchRanks = quoted.search.hits.map((h, i) => ({ rank: i, recordId: h.citation.locator.recordId, field: h.citation.locator.fieldPath }));
            console.log('[rank/quoted] lexicalSeeds order:', JSON.stringify(quotedSeedRanks));
            console.log('[rank/quoted] search order:', JSON.stringify(quotedSearchRanks));
            expect(quotedSeedRanks[0]?.recordId).toBe('DOC-NIGHT-PHRASE-EXACT');
            expect(quotedSeedRanks[0]?.field).toBe('$.body');
            expect(quotedSearchRanks[0]?.recordId).toBe('DOC-NIGHT-PHRASE-EXACT');
            expect(quotedSearchRanks[0]?.field).toBe('$.body');

            // --- 5. Distractors are never recalled by either probe query (they lack
            // at least one probe token, so the AND-ed FTS expression cannot match).
            for (const result of [quoted.search, quoted.seeds, bare.search, bare.seeds])
                for (const decoy of ['DOC-NIGHT-DECOY-CAMERA', 'DOC-NIGHT-DECOY-PRINTER'])
                    expect(bodyHitIndex(result.hits, decoy), `decoy ${decoy} must not be recalled`).toBe(-1);
        }
        finally {
            await f.close();
        }
    }, 90000);
});