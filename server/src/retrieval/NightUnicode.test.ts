// NightUnicode — page-rank measurement for composed/decomposed accents, fullwidth text
// and dash variants in synthetic printer/camera manuals.
//
// This file is measurement-only evidence. It changes no product code: it exercises the
// shipped PassageIndex.search() pipeline (FTS5 unicode61 remove_diacritics 2 tokenchars
// '._-' candidate selection + the JS scorer in PassageIndex.search) against deterministic,
// fictional fixtures and reports what the current code actually does.
//
// Guaranteed behavior (G1-G4) is asserted from code semantics that hold for any SQLite
// build with the configured tokenizer. Observations (O1, O2) assert the current shipped
// behavior honestly, including the FTS/JS-scorer accent discrepancy, without masking it.
import { describe, it, expect } from 'vitest';
import { PassageIndex, type Manifest } from './PassageIndex.js';
import { loadPassagePolicy } from './policy.js';
import type { Citation } from './types.js';

const policy = loadPassagePolicy();

// Local copies of the PassageIndex.test.ts helper pattern (copy, not import-modify).
const manifest = (id: string): Manifest => ({ key: id, recordId: id, adapterId: 'record-descriptions', adapterVersion: '1', extractorVersion: policy.extractorVersion, sourceHash: 'a'.repeat(64), headerHash: 'header', state: 'ready', sourceState: 'current' });
const pageCitation = (id: string, text: string, pageNumber: number): Citation => ({ id, excerpt: text, sourceClass: 'extracted-document', meaning: 'document', sourceState: 'current', locator: { kind: 'record-commit', recordId: id, schemaId: 'schema', repositoryId: 'repo', commit: 'a'.repeat(40), path: 'records/source.yaml', blobHash: 'b'.repeat(40), contentHash: 'c'.repeat(64), fieldPath: '$.pages[' + pageNumber + ']', adapter: { id: 'record-descriptions', version: '1' }, anchor: { kind: 'page', quality: 'observed', pageNumber }, textHash: 'd'.repeat(64) } });

const PRINTER = 'vesuvius-p9000-manual';
const CAMERA = 'optika-c7-manual';

// Fictional fixture pages. Each page varies exactly one dimension:
//   vp9-p1 ASCII hyphen model code + ASCII baseline word "Vesuvius"
//   vp9-p2 NFC composed accent (précis)
//   vp9-p3 NFD decomposed accent (pre + U+0301 + cis)
//   vp9-p4 fullwidth lower ｖｅｓｕｖｉｕｓ
//   vp9-p5 fullwidth upper ＰＲＩＮＴＥＲ + fullwidth lower ｐｒｉｎｔｅｒ
//   vp9-p6 en dash P–9000, vp9-p7 em dash P—9000, vp9-p8 minus P−9000
//   oc7-p1 second manual (camera) so multi-manifest key filtering is exercised
const seed = (): PassageIndex => {
    const index = new PassageIndex(':memory:', policy);
    index.put(manifest(PRINTER), [
        pageCitation('vp9-p1', 'Calibrate the Vesuvius P-9000 with the cleaning kit before first print.', 1),
        pageCitation('vp9-p2', 'The service engineer reads the machine précis before calibration.', 2),
        pageCitation('vp9-p3', 'The service engineer reads the machine pre\u0301cis before calibration.', 3),
        pageCitation('vp9-p4', 'Operate the ｖｅｓｕｖｉｕｓ console from the main desk.', 4),
        pageCitation('vp9-p5', 'Label the ＰＲＩＮＴＥＲ tray with the ｐｒｉｎｔｅｒ job code.', 5),
        pageCitation('vp9-p6', 'Firmware update for model P\u20139000 installs from a USB stick.', 6),
        pageCitation('vp9-p7', 'Firmware update for model P\u20149000 installs from a USB stick.', 7),
        pageCitation('vp9-p8', 'Firmware update for model P\u22129000 installs from a USB stick.', 8),
    ], true);
    index.put(manifest(CAMERA), [
        pageCitation('oc7-p1', 'Set the Optika C-7 shutter to automatic exposure.', 1),
    ], true);
    return index;
};
const keys = [PRINTER, CAMERA];
const page = (citation: Citation): number | undefined => citation.locator.anchor.kind === 'page' ? citation.locator.anchor.pageNumber : undefined;
const rank = (hits: Array<{ citation: Citation; score: number }>) => hits.map((hit, i) => ({ rank: i + 1, id: hit.citation.id, page: page(hit.citation), score: hit.score }));

describe('NightUnicode: guaranteed behavior (holds for the shipped scorer/tokenizer semantics)', () => {
    it('G1 exact code-point round trip: identical bytes retrieve the page with exact token=2 and phrase=8 scores', () => {
        const index = seed();
        try {
            // Single-token query: token weight is 2 (config/agent/passage-index.yaml ranking.token).
            const tokenHits = index.search(keys, 'précis', 10);
            expect(tokenHits.map(h => h.citation.id)).toContain('vp9-p2');
            const tokenHit = tokenHits.find(h => h.citation.id === 'vp9-p2')!;
            expect(tokenHit.score).toBe(policy.ranking.token); // exactly 2
            expect(page(tokenHit.citation)).toBe(2);
            // Phrase + token query: phrase weight is 8 (ranking.phrase), token weight 2.
            // Shipped scorer detail: the weight list is built from tokens matched over the
            // WHOLE query, so quoted words count as tokens too — 2 (vesuvius) + 2 (cleaning)
            // + 2 (kit) + 8 (phrase "cleaning kit") = 14 exactly.
            const phraseHits = index.search(keys, 'Vesuvius "cleaning kit"', 10);
            expect(phraseHits).toHaveLength(1);
            expect(phraseHits[0]!.citation.id).toBe('vp9-p1');
            expect(phraseHits[0]!.score).toBe(3 * policy.ranking.token + policy.ranking.phrase); // exactly 14
            expect(page(phraseHits[0]!.citation)).toBe(1);
        }
        finally {
            index.close();
        }
    });
    it('G2 fullwidth case-folding: an upper-case fullwidth query retrieves lower-case fullwidth text at baseline score', () => {
        // JS guarantee: 'ＶＥＳＵＶＩＵＳ'.toLowerCase() === 'ｖｅｓｕｖｉｕｓ'.
        expect('ＶＥＳＵＶＩＵＳ'.toLowerCase()).toBe('ｖｅｓｕｖｉｕｓ');
        const index = seed();
        try {
            // FTS5 unicode61 case-folds fullwidth Latin too, so the upper-case query
            // retrieves the lower-case page; the JS scorer lower-cases both sides.
            const upper = index.search(keys, 'ＶＥＳＵＶＩＵＳ', 10);
            const lower = index.search(keys, 'ｖｅｓｕｖｉｕｓ', 10);
            expect(upper).toHaveLength(1);
            expect(upper[0]!.citation.id).toBe('vp9-p4');
            expect(page(upper[0]!.citation)).toBe(4);
            expect(upper[0]!.score).toBe(policy.ranking.token); // exactly 2, same as baseline
            expect(rank(upper)).toEqual(rank(lower)); // identical rank and score
            // Fullwidth PRINTER tray page: upper-case and lower-case queries agree.
            const fwUpperPrinter = index.search(keys, 'ＰＲＩＮＴＥＲ', 10);
            const fwLowerPrinter = index.search(keys, 'ｐｒｉｎｔｅｒ', 10);
            expect(fwUpperPrinter.map(h => h.citation.id)).toEqual(['vp9-p5']);
            expect(fwUpperPrinter[0]!.score).toBe(policy.ranking.token);
            expect(rank(fwUpperPrinter)).toEqual(rank(fwLowerPrinter));
        }
        finally {
            index.close();
        }
    });
    it('G3 dash tokenization: ASCII hyphen keeps P-9000 one token; en/em/minus dashes split it into P and 9000', () => {
        const index = seed();
        try {
            // ASCII hyphen is in tokenchars '._-': one token "P-9000", weight 2.
            const hyphen = index.search(keys, 'P-9000', 10);
            expect(hyphen.map(h => h.citation.id)).toEqual(['vp9-p1']);
            expect(hyphen[0]!.score).toBe(policy.ranking.token); // exactly 2 (one token present)
            // En dash U+2013: query tokenizes to [P, 9000] (two tokens, weight 2 each = 4);
            // FTS splits P–9000 into tokens p and 9000, so all three dash pages match.
            // en dash U+2013, em dash U+2014, minus sign U+2212.
            for (const query of ['P\u20139000', 'P\u20149000', 'P\u22129000']) {
                const hits = index.search(keys, query, 10);
                expect(hits.map(h => h.citation.id)).toEqual(['vp9-p6', 'vp9-p7', 'vp9-p8']);
                // Two tokens both present as substrings -> 2 + 2 = 4 per page.
                for (const hit of hits)
                    expect(hit.score).toBe(2 * policy.ranking.token); // exactly 4
            }
            // The split is observable: the single-token hyphen query never retrieves a
            // dash page, and the split-token queries never retrieve the hyphen page.
            expect(hyphen.some(h => h.citation.id.startsWith('vp9-p') && ['vp9-p6', 'vp9-p7', 'vp9-p8'].includes(h.citation.id))).toBe(false);
            expect(index.search(keys, 'P\u20139000', 10).some(h => h.citation.id === 'vp9-p1')).toBe(false);
        }
        finally {
            index.close();
        }
    });
    it('G4 determinism: repeated identical queries return identical ordered citation ids', () => {
        const index = seed();
        try {
            for (const query of ['précis', 'ＶＥＳＵＶＩＵＳ', 'P\u20139000', 'Firmware update']) {
                const first = index.search(keys, query, 10).map(h => h.citation.id);
                for (let repeat = 0; repeat < 3; repeat++)
                    expect(index.search(keys, query, 10).map(h => h.citation.id)).toEqual(first);
            }
        }
        finally {
            index.close();
        }
    });
});

describe('NightUnicode: observations (current shipped behavior, asserted honestly, not repaired)', () => {
    it('O1 an NFC query retrieves the NFD page through FTS remove_diacritics, but the JS scorer gives it score 0', () => {
        // OBSERVATION, not a guarantee to keep: FTS5 unicode61 remove_diacritics 2 strips
        // accents on both sides, so the composed query "précis" matches the decomposed
        // page at the SQL level. The JS scorer then does citation.excerpt.toLowerCase()
        // .includes(term.toLowerCase()) with no Unicode normalization, so the NFC term is
        // not a substring of the NFD text and the passage surfaces with score 0 — ranked
        // below the exact-match page but still returned.
        const index = seed();
        try {
            const hits = index.search(keys, 'précis', 10);
            expect(hits.map(h => h.citation.id)).toEqual(['vp9-p2', 'vp9-p3']);
            expect(hits[0]!.score).toBe(2); // NFC page: term present
            expect(hits[1]!.score).toBe(0); // NFD page: FTS matched, JS scorer did not
            expect(page(hits[1]!.citation)).toBe(3);
        }
        finally {
            index.close();
        }
    });
    it('O1b a decomposed (NFD) query cannot even reach FTS: the query tokenizer splits on the combining mark', () => {
        // OBSERVATION: the query regex [\p{L}\p{N}_]+ treats U+0301 (combining acute,
        // category Mn) as a token separator, so "pre\u0301cis" becomes tokens [pre, cis]
        // and the FTS expression "pre" AND "cis" matches nothing, because indexed forms
        // store "precis" as one accent-stripped token.
        const index = seed();
        try {
            expect(index.search(keys, 'pre\u0301cis', 10)).toEqual([]);
        }
        finally {
            index.close();
        }
    });
    it('O2 measured page ranks per query (report table)', () => {
        // OBSERVATION: records the actual measured page ranks, page numbers and scores
        // for every variant query. Printed as a Markdown table for the NightUnicode.md
        // report; assertions below pin the measured values so the table cannot drift.
        const index = seed();
        try {
            const queries = [
                'précis', 'pre\u0301cis', 'ＶＥＳＵＶＩＵＳ', 'ｖｅｓｕｖｉｕｓ',
                'ＰＲＩＮＴＥＲ', 'ｐｒｉｎｔｅｒ', 'P-9000', 'P\u20139000', 'P\u20149000', 'P\u22129000',
            ];
            const lines: string[] = ['| query | rank | citation id | page | score |', '| --- | --- | --- | --- | --- |'];
            const measured = new Map<string, ReturnType<typeof rank>>();
            for (const query of queries) {
                const rows = rank(index.search(keys, query, 10));
                measured.set(query, rows);
                if (!rows.length)
                    lines.push('| ' + JSON.stringify(query) + ' | – | (no results) | – | – |');
                for (const row of rows)
                    lines.push('| ' + JSON.stringify(query) + ' | ' + row.rank + ' | ' + row.id + ' | ' + row.page + ' | ' + row.score + ' |');
            }
            console.log('[NightUnicode] measured page ranks:\n' + lines.join('\n'));
            // Pin the measured values asserted elsewhere so this table stays truthful.
            expect(measured.get('précis')!.map(r => r.score)).toEqual([2, 0]);
            expect(measured.get('pre\u0301cis')).toEqual([]);
            expect(measured.get('ＶＥＳＵＶＩＵＳ')!.map(r => [r.id, r.score])).toEqual([['vp9-p4', 2]]);
            expect(measured.get('P-9000')!.map(r => [r.id, r.score])).toEqual([['vp9-p1', 2]]);
            expect(measured.get('P\u20139000')!.map(r => [r.page, r.score])).toEqual([[6, 4], [7, 4], [8, 4]]);
            expect(measured.get('P\u20149000')!.map(r => [r.page, r.score])).toEqual([[6, 4], [7, 4], [8, 4]]);
            expect(measured.get('P\u22129000')!.map(r => [r.page, r.score])).toEqual([[6, 4], [7, 4], [8, 4]]);
        }
        finally {
            index.close();
        }
    });
});