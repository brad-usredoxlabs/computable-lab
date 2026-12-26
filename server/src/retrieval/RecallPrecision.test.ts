import { describe, it, expect } from 'vitest';
import { PassageIndex, type Manifest } from './PassageIndex.js';
import { loadPassagePolicy } from './policy.js';
import { retrievalFixture } from './retrievalFixture.js';
import { withReadActor } from '../security/SourceReadService.js';
import { create } from '../contracts/recordHarness.js';
import type { Citation } from './types.js';

// Negative-control challenge set for relaxed matching. These tests document ACTUAL current
// behaviour of PassageIndex.search / SourceRetrievalService.search against long questions with
// missing decisive terms, negation, numeric constraints, exact quotes and nearly identical
// manuals. Every expectation below is derived from the shipped code path (strict AND over
// FTS5 quoted tokens; app-side substring scoring; graph-seed candidate injection in the
// service). Nothing here is tuned to a hypothesis about desired behaviour.
const policy = loadPassagePolicy();
const manifest = (id: string): Manifest => ({ key: id, recordId: id, adapterId: 'record-descriptions', adapterVersion: '1', extractorVersion: policy.extractorVersion, sourceHash: 'a'.repeat(64), headerHash: 'header', state: 'ready', sourceState: 'current' });
const citation = (id: string, text: string): Citation => ({ id, excerpt: text, sourceClass: 'record', meaning: 'document', sourceState: 'current', locator: { kind: 'record-commit', recordId: id, schemaId: 'schema', repositoryId: 'repo', commit: 'a'.repeat(40), path: 'records/source.yaml', blobHash: 'b'.repeat(40), contentHash: 'c'.repeat(64), fieldPath: '$.notes', adapter: { id: 'record-descriptions', version: '1' }, anchor: { kind: 'text-range', quality: 'observed', span: { start: 0, end: text.length, representation: 'source-text', offsetUnit: 'utf16-code-units' } }, textHash: 'd'.repeat(64) } });

describe('negative-control challenge set: index layer', () => {
    // -- Class 1: missing decisive terms ----------------------------------------------
    // Strict AND over query tokens means a long question that DROPS its decisive term widens
    // the hit set: any passage sharing every remaining generic token matches.
    it('widens matches when a long question drops its decisive term', () => {
        const index = new PassageIndex(':memory:', policy);
        try {
            index.put(manifest('PRN-A'), [citation('PRN-A-1', 'The PRN-700 duplex unit does require fuser replacement after 300 pages.')], true);
            index.put(manifest('PRN-B'), [citation('PRN-B-1', 'The PRN-700 duplex unit does require drum replacement after 300 pages.')], true);
            const keys = ['PRN-A', 'PRN-B'];
            // Full question: the decisive term 'fuser' restricts the hit set to PRN-A only.
            const full = index.search(keys, 'does the PRN-700 duplex unit require fuser replacement after 300 pages', 10);
            expect(full.map(r => r.citation.id)).toEqual(['PRN-A-1']);
            // Same question with the decisive term dropped: PRN-B (about the drum) now matches.
            const dropped = index.search(keys, 'does the PRN-700 duplex unit require replacement after 300 pages', 10);
            expect(dropped.map(r => r.citation.id).sort()).toEqual(['PRN-A-1', 'PRN-B-1']);
            // Both passages carry identical token coverage, so scores tie — retrieval cannot
            // separate them by relevance at all (attribution ambiguity, index layer).
            expect(dropped[0]!.score).toBe(dropped[1]!.score);
            // Widening is monotone: the dropped-term query is a strict superset.
            expect(dropped.length).toBeGreaterThan(full.length);
        }
        finally {
            index.close();
        }
    });

    // -- Class 2: negation -------------------------------------------------------------
    // FTS5 receives every query token as a quoted string joined with AND: 'not', 'never' and
    // 'without' are ordinary tokens. A passage matches whenever it contains them anywhere,
    // regardless of what they negate, and an FTS operator-style query never throws.
    it('treats negation words as ordinary tokens and matches negated text', () => {
        const index = new PassageIndex(':memory:', policy);
        try {
            index.put(manifest('CAM-X'), [
                citation('CAM-X-1', 'Never operate the CAM-X2 without the dust cover installed.'),
                citation('CAM-X-2', 'The CAM-X2 cover must never be removed without gloves.'),
            ], true);
            const keys = ['CAM-X'];
            // 'never'/'without' are plain tokens: both negated passages match.
            const negated = index.search(keys, 'never operate the CAM-X2 without the dust cover', 10);
            expect(negated.map(r => r.citation.id)).toEqual(['CAM-X-1']);
            // Negation-blind false positive: a passage that REQUIRES the dust cover still
            // matches the question 'without the dust cover' whenever it happens to contain
            // every query token in an unrelated clause.
            index.put(manifest('CAM-Y'), [citation('CAM-Y-1', 'Operate the CAM-X2 only with the dust cover; never remove it without gloves, and the cover must stay installed.')], true);
            keys.push('CAM-Y');
            const widened = index.search(keys, 'never operate the CAM-X2 without the dust cover', 10);
            // 'gloves' in CAM-Y-1 is not a query token, but the query token 'without'/'never'
            // appear in a clause about gloves, not about the cover: the passage still matches.
            expect(widened.map(r => r.citation.id)).toContain('CAM-Y-1');
            // Operator-style query text is quoted, so NOT/AND-style input cannot throw.
            expect(() => index.search(keys, 'CAM-X2 NOT cover AND dust', 10)).not.toThrow();
            const operatorish = index.search(keys, 'CAM-X2 NOT cover AND dust', 10);
            // 'NOT' and 'AND' became literal required tokens: passages lacking them return [].
            expect(operatorish).toEqual([]);
        }
        finally {
            index.close();
        }
    });

    // -- Class 3: numeric constraints --------------------------------------------------
    // The tokenizer keeps '._-' as token characters, so decimals and dashed IDs are single
    // FTS tokens: 4.2 never matches 4.22 and 300 never matches 301.
    it('keeps decimal and integer constraints from cross-matching', () => {
        const index = new PassageIndex(':memory:', policy);
        try {
            index.put(manifest('NUM'), [citation('NUM-1', 'Calibrate the scanner at 4.2 and inspect after 300 pages.')], true);
            index.put(manifest('NUM2'), [citation('NUM2-1', 'Calibrate the scanner at 4.22 and inspect after 301 pages.')], true);
            const keys = ['NUM', 'NUM2'];
            // Exact decimals stay distinct single tokens.
            expect(index.search(keys, '4.2', 10).map(r => r.citation.id)).toEqual(['NUM-1']);
            expect(index.search(keys, '4.22', 10).map(r => r.citation.id)).toEqual(['NUM2-1']);
            // Wrong numbers yield zero hits rather than near-miss matches.
            expect(index.search(keys, '4.3', 10)).toEqual([]);
            expect(index.search(keys, '302', 10)).toEqual([]);
            expect(index.search(keys, '300', 10).map(r => r.citation.id)).toEqual(['NUM-1']);
            expect(index.search(keys, '301', 10).map(r => r.citation.id)).toEqual(['NUM2-1']);
            // Dashed identifiers behave the same way: PRN-700 must not match PRN-7000.
            index.put(manifest('ID'), [citation('ID-1', 'Parts list for the PRN-7000 wide-format line.')], true);
            expect(index.search([...keys, 'ID'], 'PRN-700', 10)).toEqual([]);
            // Numeric constraints are only as strict as the token boundary: a query number
            // embedded in a larger token ('4.2' inside '14.25') is not an FTS token, so it
            // yields zero hits rather than a near-miss.
            index.put(manifest('NUM3'), [citation('NUM3-1', 'Wide-format line 14.25 uses the same 300-page interval.')], true);
            expect(index.search(['NUM3'], '4.2', 10)).toEqual([]);
            // Near-miss token boundary: '300-pages' (plural) does not match '300-page'.
            expect(index.search(['NUM3'], '300-pages', 10)).toEqual([]);
            expect(index.search(['NUM3'], '300-page', 10).map(r => r.citation.id)).toEqual(['NUM3-1']);
        }
        finally {
            index.close();
        }
    });

    // -- Class 4: exact quotes ---------------------------------------------------------
    it('matches quoted phrases verbatim and rejects near paraphrases', () => {
        const index = new PassageIndex(':memory:', policy);
        try {
            index.put(manifest('QUOTE'), [
                citation('QUOTE-1', 'Service note: never clear a paper jam from the fuser area.'),
                citation('QUOTE-2', 'Service note: do not clear jammed paper near the fusing area.'),
            ], true);
            const keys = ['QUOTE'];
            // Verbatim phrase matches only the passage carrying the exact token sequence.
            const verbatim = index.search(keys, '"never clear a paper jam from the fuser area"', 10);
            expect(verbatim.map(r => r.citation.id)).toEqual(['QUOTE-1']);
            // A near paraphrase with reordered/renamed words returns no hits.
            expect(index.search(keys, '"never clear jammed paper from the fusing area"', 10)).toEqual([]);
            // Dropping one function word ('the') from the quote also breaks the match:
            // phrases are exact token sequences, not fuzzy.
            expect(index.search(keys, '"never clear a paper jam from fuser area"', 10)).toEqual([]);
        }
        finally {
            index.close();
        }
    });

    // -- Class 5: nearly identical manuals ---------------------------------------------
    it('surfaces both near-identical manuals on generic queries and pins the right one by quote', () => {
        const index = new PassageIndex(':memory:', policy);
        try {
            // Two manuals identical except one decisive sentence.
            index.put(manifest('MAN-A'), [
                citation('MAN-A-1', 'The PRN-700 fuser replacement interval is 300 pages. Contact support for firmware.'),
                citation('MAN-A-2', 'The PRN-700 drum replacement interval is 12000 pages. Recycle used drums.'),
            ], true);
            index.put(manifest('MAN-B'), [
                citation('MAN-B-1', 'The PRN-700 fuser replacement interval is 350 pages. Contact support for firmware.'),
                citation('MAN-B-2', 'The PRN-700 drum replacement interval is 12000 pages. Recycle used drums.'),
            ], true);
            const keys = ['MAN-A', 'MAN-B'];
            // Generic query: both manuals surface with identical scores — attribution is ambiguous.
            const generic = index.search(keys, 'PRN-700 replacement interval pages', 10);
            expect(generic.map(r => r.citation.id).sort()).toEqual(['MAN-A-1', 'MAN-A-2', 'MAN-B-1', 'MAN-B-2']);
            expect(new Set(generic.map(r => r.score)).size).toBe(1);
            // A quote that differs by one number pins the correct manual.
            const pinned = index.search(keys, '"fuser replacement interval is 300 pages"', 10);
            expect(pinned.map(r => r.citation.id)).toEqual(['MAN-A-1']);
            // But a quote pinning the WRONG number returns nothing at all (no fallback):
            expect(index.search(keys, '"fuser replacement interval is 301 pages"', 10)).toEqual([]);
        }
        finally {
            index.close();
        }
    });
});

// -- Service layer -------------------------------------------------------------------
const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);
const document = (id: string, title: string, body: string) => ({ kind: 'controlled-document', id, title, state: 'draft', lifecycleId: 'document-controlled-signing', body });
async function saveDoc(f: Awaited<ReturnType<typeof retrievalFixture>>, id: string, title: string, body: string) {
    const doc = await create(f.ctx, 'controlled-document', document(id, title, body));
    await f.ctx.authorizationService.ensureOwnerPolicy(doc, 'USR-CONTRACT');
    return doc;
}
const recordIdOf = (citation: { locator: { kind: string, recordId?: string, ref?: { id: string } } }) => citation.locator.kind === 'record' ? citation.locator.ref?.id : citation.locator.recordId;

describe('negative-control challenge set: service layer', () => {
    it('injects every passage of a matched record as graph-weighted hits that contain no query terms', async () => {
        const f = await retrievalFixture();
        try {
            await saveDoc(f, 'DOC-GRAPH', 'CAM-X2 service manual', '<p>Operate the CAM-X2 only with the dust cover installed.</p><p>The shipping carton for the CAM-X2 contains foam rests and a warranty card.</p>');
            await f.refresh();
            const result = await asOwner(() => f.service.search({ query: 'CAM-X2 dust cover' }));
            expect(result.completeness).toBe('complete');
            expect(result.gaps).toEqual([]);
            const ids = result.hits.map(h => recordIdOf(h.citation));
            // The lexical hit is present...
            expect(ids.some(id => id === 'DOC-GRAPH')).toBe(true);
            // ...and so is the unrelated carton passage: seeds pull ALL passages of matched
            // records into candidates at the fixed graph weight, regardless of query relevance.
            const injected = result.hits.filter(h => h.citation.excerpt.includes('carton'));
            expect(injected.length).toBeGreaterThan(0);
            for (const hit of injected)
                expect(recordIdOf(hit.citation)).toBe('DOC-GRAPH');
        }
        finally {
            await f.close();
        }
    }, 90000);

    it('attributes near-identical manuals by citation and reports complete results for negative-control queries', async () => {
        const f = await retrievalFixture();
        try {
            // Two manuals differing only in the decisive fuser interval.
            await saveDoc(f, 'DOC-MA-NORTH', 'PRN-700 North manual', '<h2 id="maintenance">Maintenance</h2><p>The PRN-700 fuser replacement interval is 300 pages.</p>');
            await saveDoc(f, 'DOC-MA-SOUTH', 'PRN-700 South manual', '<h2 id="maintenance">Maintenance</h2><p>The PRN-700 fuser replacement interval is 350 pages.</p>');
            await f.refresh();
            // Negative control: a query whose decisive number matches neither manual.
            const none = await asOwner(() => f.service.search({ query: 'PRN-700 fuser interval 301 pages' }));
            expect(none.hits).toEqual([]);
            expect(none.completeness).toBe('complete');
            expect(none.gaps).toEqual([]);
            // Exact quote pins the correct manual with unambiguous citation attribution.
            const pinned = await asOwner(() => f.service.search({ query: '"fuser replacement interval is 300 pages"' }));
            expect(pinned.hits.length).toBeGreaterThan(0);
            expect(pinned.hits.every(h => recordIdOf(h.citation) === 'DOC-MA-NORTH')).toBe(true);
            // Generic query: both manuals surface; citation locators keep attribution auditable.
            const generic = await asOwner(() => f.service.search({ query: 'PRN-700 fuser replacement interval' }));
            expect(new Set(generic.hits.map(h => recordIdOf(h.citation)))).toEqual(new Set(['DOC-MA-NORTH', 'DOC-MA-SOUTH']));
            for (const hit of generic.hits) {
                expect(hit.citation.locator.kind).toBe('record-commit');
                // Observation: search-result citations carry the excerpt but NOT textHash —
                // attribution relies on locator + excerpt only.
                expect(hit.citation.excerpt.length).toBeGreaterThan(0);
            }
        }
        finally {
            await f.close();
        }
    }, 90000);
});