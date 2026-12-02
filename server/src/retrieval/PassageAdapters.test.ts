import { describe, it, expect } from 'vitest';
import { projectPassages } from './PassageAdapters.js';
import { loadPassagePolicy } from './policy.js';
const policy = loadPassagePolicy();
describe('versioned source passage projection', () => {
    it('retains measured PDF page anchors and excludes the solvent settings from executable HTML', async () => {
        const pdf = await projectPassages({ kind: 'vendor-pdf', extractedText: [{ pageNumber: 3, text: 'Exclude 4.22 through 6.85 min for GCSTD-ONE.' }] }, 'extracted-documents', policy);
        expect(pdf.state).toBe('ready');
        expect(pdf.passages[0]?.anchor).toMatchObject({ kind: 'page', pageNumber: 3, quality: 'observed' });
        const html = await projectPassages({ kind: 'controlled-document', title: 'GC SOP', body: '<h2 id="solvent">Solvent front</h2><p>Exclude 4.22 to 6.85 min.</p><script>secret executable</script><style>.x{color:red}</style>' }, 'controlled-document', policy);
        expect(html.passages.map(p => p.text).join(' ')).toContain('4.22');
        expect(html.passages.map(p => p.text).join(' ')).not.toContain('secret executable');
        expect(html.passages.some(p => p.anchor.kind === 'section' && p.anchor.sectionId === 'solvent')).toBe(true);
    });
    it('never calls empty or failed extraction a successful empty source', async () => {
        for (const payload of [{ kind: 'vendor-pdf', extractedText: [] }, { kind: 'vendor-pdf', extractedText: [{ pageNumber: 1, text: '' }], extractionDiagnostics: [{ severity: 'error', code: 'reader_failed', message: 'Private extraction detail' }] }]) {
            const result = await projectPassages(payload, 'extracted-documents', policy);
            expect(result.state).toBe('failed');
            expect(result.diagnostic?.code).toBe('extraction-unavailable');
            expect(JSON.stringify(result.diagnostic)).not.toContain('Private extraction detail');
        }
    });
    it('keeps exact UTF-16 source spans, chunk coverage and numeric values without indexing object subtrees', async () => {
        const text = '😀 ' + ('Set 4.22 and 6.85 min. '.repeat(300));
        const result = await projectPassages({ title: 'Integration', description: text, steps: [{ label: 'Retain 2 pA*min', details: { signal: new Array(1000000).fill(0) } }] }, 'protocol-text', policy);
        const passages = result.passages.filter(p => p.fieldPath === '$.description');
        expect(passages.length).toBeGreaterThan(1);
        const coverage = new Set<number>();
        for (const p of passages) {
            expect(p.text).toBe(text.slice(p.start, p.end));
            for (let i = p.start; i < p.end; i++)
                coverage.add(i);
        }
        expect(coverage.size).toBe(text.length);
        expect(result.passages.some(p => p.text.includes('2 pA*min'))).toBe(true);
    });
    it('redacts credentials in extracted representations and preserves actual captured message identity', async () => {
        const result = await projectPassages({ content: { value: 'Set 4.22 min; password=synthetic-secret' }, origin: { messageId: 'MESSAGE-real' } }, 'action-requests', policy);
        expect(result.passages[0]?.text).toContain('[REDACTED:credential]');
        expect(JSON.stringify(result)).not.toContain('synthetic-secret');
        expect(result.passages[0]?.anchor).toMatchObject({ kind: 'message', messageId: 'MESSAGE-real' });
    });
});
describe('declarative adapter admission', () => {
    it('keeps disabled repository roots and legacy conversation archives out of the corpus', async () => {
        for (const adapter of ['repository-markdown', 'linked-legacy-conversation'])
            expect((await projectPassages({ content: 'private archive', body: 'private archive' }, adapter, policy)).state).toBe('failed');
    });
    it('does not invent PDF page numbers when extraction has no stored page anchor', async () => {
        const projection = await projectPassages({ extractedText: [{ text: 'Retained unpaginated extracted text.' }] }, 'extracted-documents', policy);
        expect(projection.passages[0]?.anchor.kind).toBe('text-range');
        expect(projection.passages[0]?.anchor.pageNumber).toBeUndefined();
    });
    it('uses observed text ranges for HTML without stored section IDs', async () => {
        const projection = await projectPassages({ body: '<h2>Integration</h2><p>Keep 4.22 min.</p>' }, 'controlled-document', policy);
        expect(projection.passages[0]?.anchor.kind).toBe('text-range');
        expect(projection.passages[0]?.text).toContain('4.22');
    });
    it('preserves existing redaction markers and strips embedded JSON script data', async () => {
        const projection = await projectPassages({ body: '<p>password=[REDACTED:credential]</p><script type="application/json">{"password":"synthetic-secret"}</script>' }, 'controlled-document', policy);
        expect(projection.passages[0]?.text).toContain('[REDACTED:credential]');
        expect(JSON.stringify(projection)).not.toContain('synthetic-secret');
    });
});
describe('stored protocol anchors', () => {
    it('retains an actual step ID instead of deriving an ID from its order', async () => {
        const projection = await projectPassages({ steps: [{ id: 'STEP-stored', description: 'Add buffer at 4.22 min.' }] }, 'protocol-text', policy);
        expect(projection.passages[0]?.anchor).toMatchObject({ kind: 'section', quality: 'observed', sectionId: 'STEP-stored' });
    });
});
