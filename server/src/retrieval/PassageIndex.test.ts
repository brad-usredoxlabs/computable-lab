import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassageIndex, type Manifest } from './PassageIndex.js';
import { loadPassagePolicy } from './policy.js';
import type { Citation } from './types.js';
const policy = loadPassagePolicy();
const manifest = (id: string): Manifest => ({ key: id, recordId: id, adapterId: 'record-descriptions', adapterVersion: '1', extractorVersion: policy.extractorVersion, sourceHash: 'a'.repeat(64), headerHash: 'header', state: 'ready', sourceState: 'current' });
const citation = (id: string, text: string): Citation => ({ id, excerpt: text, sourceClass: 'record', meaning: 'document', sourceState: 'current', locator: { kind: 'record-commit', recordId: id, schemaId: 'schema', repositoryId: 'repo', commit: 'a'.repeat(40), path: 'records/source.yaml', blobHash: 'b'.repeat(40), contentHash: 'c'.repeat(64), fieldPath: '$.notes', adapter: { id: 'record-descriptions', version: '1' }, anchor: { kind: 'text-range', quality: 'observed', span: { start: 0, end: text.length, representation: 'source-text', offsetUnit: 'utf16-code-units' } }, textHash: 'd'.repeat(64) } });
// Instruments candidate-statement reads so a bounded-read guard also catches streaming reads that
// would evade an .all()-only spy. widestFetch is the largest single .all() fetch; streamedRows is
// the largest number of rows a single .iterate() cursor yields. Both must stay within the budget.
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
describe('durable derived passage index', () => {
    it('uses real FTS5 phrase, decimal, ID, unit and Unicode queries without interpreting query operators', () => {
        const index = new PassageIndex(':memory:', policy);
        try {
            index.put(manifest('visible'), [citation('visible', 'Exclude 4.22 through 6.85 min for GCSTD-ONE; retain 2 pA*min. β signal.')], true);
            for (const query of ['4.22', '6.85', '"4.22 through 6.85"', 'GCSTD-ONE', 'pA*min', 'β'])
                expect(index.search(['visible'], query, 10).length).toBe(1);
            expect(index.search(['visible'], '"4.22 through 6.85" 9.99', 10)).toEqual([]);
            expect(index.search(['visible'], '4.2', 10)).toEqual([]);
            expect(() => index.search(['visible'], '" OR * :', 10)).not.toThrow();
        }
        finally {
            index.close();
        }
    });
    it('filters allowed versions before ranking; private corpus size never affects visible scores', () => {
        const index = new PassageIndex(':memory:', policy);
        try {
            index.put(manifest('visible'), [citation('visible', '4.22 through 6.85 min')], true);
            const before = index.search(['visible'], '4.22', 10);
            for (let i = 0; i < 50; i++)
                index.put(manifest('private' + i), [citation('private' + i, '4.22 private secret secret')], true);
            expect(index.search(['visible'], '4.22', 10)).toEqual(before);
            expect(index.search([], 'secret', 10)).toEqual([]);
        }
        finally {
            index.close();
        }
    });
    it('bounds candidate reads and never lets private corpus size change authorized results', () => {
        // Guard against a lazy fix that drops the SQL LIMIT: candidate reads stay bounded and private rows cannot move authorized scores, ranks or truncation state.
        const index = new PassageIndex(':memory:', policy);
        const budget = policy.budgets.maxIndexBatchRows;
        try {
            index.put(manifest('authorized'), Array.from({ length: 12 }, (_, i) => citation('authorized-' + i, 'the north ridge gate opens at dawn, bulletin ' + i)), true);
            const reads = candidateReadSpy(index);
            const visible = index.search(['authorized'], '"north ridge" ridge', budget);
            expect(visible).toHaveLength(12);
            expect(index.lastSearchTruncated).toBe(false);
            for (let i = 0; i < budget + 1; i++)
                index.put(manifest('private-' + i), [citation('private-' + i, 'the north ridge private secret ' + i)], true);
            expect(index.search(['authorized'], '"north ridge" ridge', budget)).toEqual(visible);
            expect(index.search([], '"north ridge" ridge', budget)).toEqual([]);
            expect(index.lastSearchTruncated).toBe(false);
            expect(reads.widestFetch + reads.streamedRows).toBeGreaterThan(0);
            expect(reads.widestFetch).toBeLessThanOrEqual(budget + 1);
            expect(reads.streamedRows).toBeLessThanOrEqual(budget + 1);
        }
        finally {
            index.close();
        }
    });
    it('retains queued changes across restart and an older job cannot acknowledge a newer edit', () => {
        const root = mkdtempSync(join(tmpdir(), 'cl-passages-'));
        let index = new PassageIndex(join(root, 'index.sqlite'), policy);
        try {
            index.enqueue(['DOC-ONE']);
            const old = index.jobs(1)[0]!;
            index.enqueue(['DOC-ONE']);
            index.acknowledge(old.record_id, old.sequence);
            expect(index.jobs(1)[0]?.sequence).toBe(old.sequence + 1);
            index.close();
            index = new PassageIndex(join(root, 'index.sqlite'), policy);
            expect(index.jobs(1)).toHaveLength(1);
            const next = index.jobs(1)[0]!;
            index.acknowledge(next.record_id, next.sequence);
            expect(index.jobs(1)).toEqual([]);
        }
        finally {
            index.close();
            rmSync(root, { recursive: true, force: true });
        }
    });
});

// D2 candidate-selection reproduction. The authorized FTS5 query in PassageIndex.search is
// limited to maxIndexBatchRows + 1 and sliced to maxIndexBatchRows before application scoring
// and sorting. With more than maxIndexBatchRows authorized matches, a strong exact-phrase
// citation inserted after the SQL cutoff is discarded before ranking, so retrieval depends on
// insertion order. Fixtures stay within the per-source indexing budget and avoid D1 behaviour.
describe('D2 bounded candidate selection', () => {
    const budget = policy.budgets.maxIndexBatchRows;
    const query = '"north ridge" ridge';
    // Punctuation-separated tokens are genuine FTS matches but never contain the exact phrase,
    // so they score as token-only matches. The strong citation contains the exact phrase.
    const weak = (i: number) => `coastal trail log ${i}: the north, ridge gate opens before sunrise patrol`;
    const strongText = 'summit guide confirms the north ridge is the safest ascent route';
    const strongId = 'STRONG-LATE-CITATION';
    // Spread matches across several small sources, each within the per-source indexing budget,
    // so the reproduction stays independent of D1 write-budget changes.
    const SOURCES = 7;
    const PER_SOURCE = Math.ceil((budget + 1) / (SOURCES - 1));
    const build = (strongFirst: boolean) => {
        const index = new PassageIndex(':memory:', policy);
        const keys: string[] = [];
        let weakIndex = 0;
        const putWeak = (source: number, count: number) => {
            const key = 'D2-WEAK-' + source;
            keys.push(key);
            index.put(manifest(key), Array.from({ length: count }, (_, i) => {
                const at = weakIndex++;
                return citation('WEAK-' + String(at).padStart(4, '0'), weak(at));
            }), true);
        };
        const strongKey = 'D2-STRONG';
        keys.push(strongKey);
        const strongCitation = citation(strongId, strongText);
        if (strongFirst)
            index.put(manifest(strongKey), [strongCitation], true);
        for (let source = 0; source < SOURCES - 1; source++)
            putWeak(source, source === SOURCES - 2 ? budget + 1 - PER_SOURCE * (SOURCES - 2) : PER_SOURCE);
        if (!strongFirst)
            index.put(manifest(strongKey), [strongCitation], true);
        return { index, keys };
    };
    it('retrieves the strong late citation in forward and reverse insertion order with deterministic ranking', () => {
        const forward = build(false);
        const reverse = build(true);
        try {
            const forwardRows = forward.index.search(forward.keys, query, budget);
            const reverseRows = reverse.index.search(reverse.keys, query, budget);
            // Honest truncation: more authorized matches exist than the candidate budget allows.
            expect(forward.index.lastSearchTruncated).toBe(true);
            expect(reverse.index.lastSearchTruncated).toBe(true);
            // The strongest exact-phrase citation must survive candidate selection in both orders.
            const forwardStrong = forwardRows.find(r => r.citation.id === strongId);
            const reverseStrong = reverseRows.find(r => r.citation.id === strongId);
            expect(forwardStrong, 'strong late citation missing in forward insertion order').toBeTruthy();
            expect(reverseStrong, 'strong late citation missing in reverse insertion order').toBeTruthy();
            // It must rank first, ahead of token-only weak matches, in both orders.
            expect(forwardRows[0]?.citation.id).toBe(strongId);
            expect(reverseRows[0]?.citation.id).toBe(strongId);
            expect(forwardStrong!.score).toBeGreaterThan(forwardRows[1]!.score);
            // Retrieval must not depend on insertion order.
            expect(forwardRows.map(r => r.citation.id)).toEqual(reverseRows.map(r => r.citation.id));
        }
        finally {
            forward.index.close();
            reverse.index.close();
        }
    });
    it('keeps every candidate read within the bounded row budget when matches overflow', () => {
        // Guard against a lazy fix that removes or raises the SQL LIMIT: candidate selection may
        // reorder or batch, but no single read may exceed the configured row budget.
        const { index, keys } = build(false);
        try {
            const reads = candidateReadSpy(index);
            const rows = index.search(keys, query, budget);
            expect(rows.length).toBeLessThanOrEqual(budget);
            expect(index.lastSearchTruncated).toBe(true);
            expect(reads.widestFetch + reads.streamedRows).toBeGreaterThan(0);
            expect(reads.widestFetch).toBeLessThanOrEqual(budget + 1);
            expect(reads.streamedRows).toBeLessThanOrEqual(budget + 1);
        }
        finally {
            index.close();
        }
    });
    it('returns no hits and stays untruncated for a fully indexed unrelated query', () => {
        const { index, keys } = build(false);
        try {
            expect(index.search(keys, '"southern cirrus" banks', budget)).toEqual([]);
            expect(index.lastSearchTruncated).toBe(false);
        }
        finally {
            index.close();
        }
    });
    it('keeps candidate reads bounded and leaves authorized scores untouched when private matches are added', () => {
        const { index, keys } = build(false);
        try {
            const before = index.search(keys, query, budget);
            // Private sources outside the authorized set that match the query must never change visible results.
            index.put(manifest('D2-PRIVATE-0'), Array.from({ length: Math.ceil(PER_SOURCE / 2) }, (_, i) => citation('PRIVATE-0-' + i, weak(i))), true);
            index.put(manifest('D2-PRIVATE-1'), Array.from({ length: Math.ceil(PER_SOURCE / 2) }, (_, i) => citation('PRIVATE-1-' + i, weak(PER_SOURCE + i))), true);
            const after = index.search(keys, query, budget);
            expect(after).toEqual(before);
            expect(index.search([], query, budget)).toEqual([]);
        }
        finally {
            index.close();
        }
    });
    it('retrieves late fullwidth case-folded evidence in both insertion orders under overflow', () => {
        // Third independent case-folding family, distinct from the Greek and Cyrillic regressions:
        // fullwidth Latin. 'ＶＥＳＵＶＩＵＳ'.toLowerCase() is 'ｖｅｓｕｖｉｕｓ', so only the exact
        // JavaScript toLowerCase/includes semantics fold the uppercase evidence. The strong citation is
        // inserted both before and after the 500+ weak overflow rows, so a rowid-cutoff candidate stage
        // must fail in at least one direction and the ranked result must not depend on insertion order.
        const fwQuery = '"ｖｅｓｕｖｉｕｓ ridge" ridge';
        const fwWeak = (i: number) => `trail log ${i}: ｖｅｓｕｖｉｕｓ, ridge conditions stay stable for patrol`;
        const fwStrongText = 'ＶＥＳＵＶＩＵＳ ridge';
        const fwStrongId = 'FULLWIDTH-STRONG-LATE';
        const build = (strongFirst: boolean) => {
            const index = new PassageIndex(':memory:', policy);
            const keys: string[] = [];
            let weakIndex = 0;
            if (strongFirst)
                index.put(manifest('FW-STRONG'), [citation(fwStrongId, fwStrongText)], true);
            for (let source = 0; source < 6; source++) {
                const count = source === 5 ? budget + 1 - 84 * 5 : 84;
                const key = 'FW-WEAK-' + source;
                keys.push(key);
                index.put(manifest(key), Array.from({ length: count }, () => {
                    const at = weakIndex++;
                    return citation('FW-WEAK-' + String(at).padStart(4, '0'), fwWeak(at));
                }), true);
            }
            if (!strongFirst)
                index.put(manifest('FW-STRONG'), [citation(fwStrongId, fwStrongText)], true);
            keys.push('FW-STRONG');
            return { index, keys };
        };
        const forward = build(false);
        const reverse = build(true);
        try {
            const forwardRows = forward.index.search(forward.keys, fwQuery, budget);
            const reverseRows = reverse.index.search(reverse.keys, fwQuery, budget);
            expect(forward.index.lastSearchTruncated).toBe(true);
            expect(reverse.index.lastSearchTruncated).toBe(true);
            const forwardStrong = forwardRows.find(r => r.citation.id === fwStrongId);
            const reverseStrong = reverseRows.find(r => r.citation.id === fwStrongId);
            expect(forwardStrong, 'late fullwidth evidence missing in forward insertion order').toBeTruthy();
            expect(reverseStrong, 'late fullwidth evidence missing in reverse insertion order').toBeTruthy();
            expect(forwardRows[0]?.citation.id).toBe(fwStrongId);
            expect(reverseRows[0]?.citation.id).toBe(fwStrongId);
            // Exact scorer value: token ｖｅｓｕｖｉｕｓ(2) + ridge x2(4) + phrase(8) = 14, ahead of token-only weak rows.
            expect(forwardStrong!.score).toBe(14);
            expect(reverseStrong!.score).toBe(14);
            expect(forwardStrong!.score).toBeGreaterThan(forwardRows[1]!.score);
            // Insertion order must not change retrieval: identical ranked ids in both directions.
            expect(forwardRows.map(r => r.citation.id)).toEqual(reverseRows.map(r => r.citation.id));
            // Repeated queries are deterministic within an index.
            expect(forward.index.search(forward.keys, fwQuery, budget).map(r => r.citation.id)).toEqual(forwardRows.map(r => r.citation.id));
        }
        finally {
            forward.index.close();
            reverse.index.close();
        }
    });
    it('breaks equal-score equal-citation-id ties deterministically by manifest key across insertion orders', () => {
        // Cross-manifest determinism probe: two authorized manifests carry passages with the SAME
        // citation id and the SAME score, so score and citation-id tie breaking cannot separate them.
        // The candidate stage must fall back to the manifest key, giving one stable total order that
        // does not depend on insertion order and is identical across repeated queries.
        const tieQuery = 'ridge';
        const tieText = 'ridge survey note';
        const tieId = 'TIE-CITATION-SHARED';
        const build = (firstKey: string, secondKey: string) => {
            const index = new PassageIndex(':memory:', policy);
            index.put(manifest(firstKey), [citation(tieId, tieText)], true);
            index.put(manifest(secondKey), [citation(tieId, tieText)], true);
            return { index, keys: [firstKey, secondKey] };
        };
        const ab = build('TIE-MANIFEST-A', 'TIE-MANIFEST-B');
        const ba = build('TIE-MANIFEST-B', 'TIE-MANIFEST-A');
        try {
            const abRows = ab.index.search(ab.keys, tieQuery, budget);
            const baRows = ba.index.search(ba.keys, tieQuery, budget);
            expect(abRows).toHaveLength(2);
            expect(baRows).toHaveLength(2);
            // Both rows survive and tie-break by manifest key ascending, independent of insertion order.
            expect(abRows.map(r => r.manifestKey)).toEqual(['TIE-MANIFEST-A', 'TIE-MANIFEST-B']);
            expect(baRows.map(r => r.manifestKey)).toEqual(['TIE-MANIFEST-A', 'TIE-MANIFEST-B']);
            expect(abRows.map(r => r.citation.id)).toEqual([tieId, tieId]);
            expect(abRows[0]!.score).toBe(abRows[1]!.score);
            // Repeated queries are deterministic.
            expect(ab.index.search(ab.keys, tieQuery, budget).map(r => r.manifestKey)).toEqual(['TIE-MANIFEST-A', 'TIE-MANIFEST-B']);
        }
        finally {
            ab.index.close();
            ba.index.close();
        }
    });
    it('retrieves late Unicode case-folded evidence under overflow with exact JavaScript scoring', () => {
        // SQLite lower()/instr() are ASCII-only, so a SQL-mirrored candidate score would under-rank the
        // case-folded evidence and discard it before the JavaScript ranker ever sees it. Candidate
        // selection must apply the exact JavaScript toLowerCase/includes semantics, so the late
        // uppercase Greek evidence survives overflow and ranks first under the deterministic order.
        const uniQuery = '"σίσυφος ridge" ridge';
        const uniWeak = (i: number) => `trail log ${i}: σίσυφος, ridge conditions stay stable for patrol`;
        const uniStrongText = 'ΣΊΣΥΦΟΣ ridge';
        const uniStrongId = 'UNICODE-STRONG-LATE';
        const index = new PassageIndex(':memory:', policy);
        try {
            const keys: string[] = [];
            let weakIndex = 0;
            for (let source = 0; source < 6; source++) {
                const count = source === 5 ? budget + 1 - 84 * 5 : 84;
                const key = 'UNI-WEAK-' + source;
                keys.push(key);
                index.put(manifest(key), Array.from({ length: count }, () => {
                    const at = weakIndex++;
                    return citation('UNI-WEAK-' + String(at).padStart(4, '0'), uniWeak(at));
                }), true);
            }
            keys.push('UNI-STRONG');
            index.put(manifest('UNI-STRONG'), [citation(uniStrongId, uniStrongText)], true);
            const rows = index.search(keys, uniQuery, budget);
            expect(index.lastSearchTruncated).toBe(true);
            const strong = rows.find(r => r.citation.id === uniStrongId);
            expect(strong, 'late Unicode case-folded evidence missing under overflow').toBeTruthy();
            expect(rows[0]?.citation.id).toBe(uniStrongId);
            // Exact scorer value: token σίσυφος(2) + ridge(2) counted twice(4) + phrase(8) = 14.
            expect(strong!.score).toBe(14);
            expect(strong!.score).toBeGreaterThan(rows[1]!.score);
        }
        finally {
            index.close();
        }
    });
});

// Document-structure fixtures. The candidate stage must stay scoring-equivalent for passages that
// commonly confuse position-aware retrievers: duplicate titles, contents pages, neighbouring
// sections and footers carrying legitimate evidence. Expectations are derived from the existing
// scorer (token=2, phrase=8) — no page-relevance or positional factor is applied.
describe('D2 scorer-equivalent document structure fixtures', () => {
    const budget = policy.budgets.maxIndexBatchRows;
    it('keeps duplicate-titled and duplicate-text passages deterministic under overflow', () => {
        const query = '"north ridge" ridge';
        const strongText = 'summit guide confirms the north ridge is the safest ascent route';
        const index = new PassageIndex(':memory:', policy);
        try {
            const keys: string[] = [];
            let weakIndex = 0;
            for (let source = 0; source < 6; source++) {
                const count = source === 5 ? budget + 1 - 84 * 5 : 84;
                const key = 'DUP-WEAK-' + source;
                keys.push(key);
                index.put(manifest(key), Array.from({ length: count }, () => {
                    const at = weakIndex++;
                    return citation('DUP-WEAK-' + String(at).padStart(4, '0'), `coastal trail log ${at}: the north, ridge gate opens before sunrise patrol`);
                }), true);
            }
            // Two records share one title and two passages share identical excerpt text.
            keys.push('DUP-A', 'DUP-B');
            index.put(manifest('DUP-A'), [citation('DUP-A-1', strongText), citation('DUP-B-1', strongText)], true);
            index.put(manifest('DUP-B'), [citation('DUP-B-2', strongText)], true);
            const rows = index.search(keys, query, budget);
            expect(index.lastSearchTruncated).toBe(true);
            const ids = rows.map(r => r.citation.id);
            expect(ids).toContain('DUP-A-1');
            expect(ids).toContain('DUP-B-1');
            expect(ids).toContain('DUP-B-2');
            // Identical scores tie-break deterministically by citation id, then manifest key.
            expect(rows.slice(0, 3).map(r => r.citation.id)).toEqual(['DUP-A-1', 'DUP-B-1', 'DUP-B-2']);
            expect(rows.slice(0, 3).every(r => r.score === 14)).toBe(true);
            const repeat = index.search(keys, query, budget);
            expect(repeat.map(r => r.citation.id)).toEqual(ids);
        }
        finally {
            index.close();
        }
    });
    it('scores contents pages, neighbouring sections and footer evidence by text alone', () => {
        const query = '"north ridge" ridge';
        const index = new PassageIndex(':memory:', policy);
        try {
            // Contents page lists the phrase; it scores as an exact-phrase match, never demoted.
            index.put(manifest('STRUCT-TOC'), [citation('TOC-1', 'Contents: 1. The north ridge overview. 2. Safety notes. 3. Ascent routes.')], true);
            // Neighbouring sections: the evidence section carries the phrase, the neighbour only tokens.
            index.put(manifest('STRUCT-NEIGHBOUR'), [citation('NEIGH-EVIDENCE', 'Field survey: the north ridge is the safest ascent line.'), citation('NEIGH-DECOY', 'Logistics note: the north, ridge access roads stay open.')], true);
            // Footer carrying legitimate evidence must be retrievable and scored by its text.
            index.put(manifest('STRUCT-FOOTER'), [citation('FOOTER-EVIDENCE', 'Page footer: confidence high — the north ridge remains the quietest approach.')], true);
            const rows = index.search(['STRUCT-TOC', 'STRUCT-NEIGHBOUR', 'STRUCT-FOOTER'], query, budget);
            const scoreOf = (id: string) => rows.find(r => r.citation.id === id)?.score;
            // Exact-phrase passages score token(2)+ridge x2(4)+phrase(8)=14; the token-only decoy scores 6.
            expect(scoreOf('TOC-1')).toBe(14);
            expect(scoreOf('NEIGH-EVIDENCE')).toBe(14);
            expect(scoreOf('FOOTER-EVIDENCE')).toBe(14);
            expect(scoreOf('NEIGH-DECOY')).toBe(6);
            const ids = rows.map(r => r.citation.id);
            expect(ids.indexOf('NEIGH-EVIDENCE')).toBeLessThan(ids.indexOf('NEIGH-DECOY'));
            // No positional factor: the footer and contents passages are present and ranked by score.
            expect(ids).toContain('TOC-1');
            expect(ids).toContain('FOOTER-EVIDENCE');
            expect(rows[0]?.score).toBe(14);
            expect(index.lastSearchTruncated).toBe(false);
        }
        finally {
            index.close();
        }
    });
});

it('finds literal middle evidence outside both candidate windows on a reopened index', () => {
    const root = mkdtempSync(join(tmpdir(), 'literal-search-'));
    const path = join(root, 'index.sqlite');
    const local = loadPassagePolicy();
    local.budgets.maxIndexBatchRows = 37;
    let index = new PassageIndex(path, local);
    const phrases = ['north ridge', 'upper harbour', 'evening ferry', 'winter crossing'];
    const times: number[] = [];
    let top1 = 0, top3 = 0, pageHits = 0, partial = 0, negatives = 0;
    try {
        const keys = Array.from({length:9}, (_,i) => 'guide-'+i);
        const start = performance.now();
        for (const key of keys) {
            const pages = Array.from({length:33}, (_,i) => {
                const page = i+1;
                const excerpt = phrases.map((p,j) => key === keys[4] && page === 11+j ? p : p.replace(' ', ', ')).join(' / ');
                const row = citation(key+'-'+page, excerpt);
                if (row.locator.kind !== 'record-commit') throw Error('expected record locator');
                row.locator.recordId = key;
                row.locator.anchor = {...row.locator.anchor,kind:'page',pageNumber:page};
                return row;
            });
            index.put(manifest(key), pages, true);
        }
        const indexMs = performance.now()-start;
        index.close();
        index = new PassageIndex(path, local);
        const counts = ['passages','passage_fts','literal_fts'].map(table =>
            (index.db.prepare('SELECT COUNT(*) AS n FROM '+table).get() as {n:number}).n);
        expect(counts).toEqual([297,297,297]);
        for (let round=0; round<10; round++) for (const [j, phrase] of phrases.entries()) {
            const t = performance.now();
            const rows = index.search(keys, '"'+phrase+'"', 37);
            times.push(performance.now()-t);
            const distinct = [...new Set(rows.map(r => r.manifestKey))];
            top1 += Number(distinct[0] === keys[4]);
            top3 += Number(distinct.slice(0,3).includes(keys[4]!));
            pageHits += Number(rows.slice(0,3).some(r => r.manifestKey===keys[4] &&
                r.citation.locator.anchor.kind==='page' && r.citation.locator.anchor.pageNumber===11+j));
            partial += Number(index.lastSearchTruncated);
            negatives += Number(!index.search(keys, phrase+' absentterm', 37).length && !index.lastSearchTruncated);
        }
        console.log('REOPEN', {indexMs,counts,peakKiB:process.resourceUsage().maxRSS,top1,top3,pageHits,partial,negatives,p95:times.sort((a,b)=>a-b)[37]});
        expect([top1,top3,pageHits,partial,negatives]).toEqual([40,40,40,40,40]);
    } finally { index.close(); rmSync(root,{recursive:true,force:true}); }
});
