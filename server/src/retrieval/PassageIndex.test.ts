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
