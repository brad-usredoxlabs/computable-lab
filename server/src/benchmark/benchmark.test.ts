import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, symlinkSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { suite, grade, checkSplits, retrievalScore, inventory } from './contract.js';
import { compare, summary, type Report } from './report.js';
import { localUrl } from './comprehension.js';
import { retention } from './retention.js';

const reference = {
  id: 'c',
  question: 'What is the title?',
  page: 1,
  source: 'protocols/test.pdf',
  answers: ['City Atlas'],
  evidence: 'City Atlas',
};
const dev = suite.parse({
  version: 1,
  split: 'development',
  documents: [{ path: reference.source, family: 'Atlas', sha256: '1'.repeat(64) }],
  comprehension: [reference],
  discovery: [{ id: 'd', source: reference.source, question: 'Atlas' }],
});
describe('private document benchmarks', () => {
  it('checks short answers and exact page evidence independently', () => {
    expect(grade(reference, { answer: 'city atlas', quote: 'City Atlas' }, 'City\nAtlas')).toMatchObject({
      pass: true,
    });
    expect(
      grade(reference, { answer: 'City Atlas', quote: 'City Atlas' }, 'Another publication'),
    ).toMatchObject({ correct: true, cited: false, pass: false });
    expect(grade(reference, { answer: 'Atlas', quote: 'City Atlas' }, 'City Atlas')).toMatchObject({
      correct: false,
      cited: true,
      pass: false,
    });
    expect(() => grade(reference, { answer: 'City Atlas' }, 'City Atlas')).toThrow();
  });
  it('accepts a deliberate unknown only on an absence case', () => {
    expect(
      grade({ ...reference, answers: null, evidence: null }, { answer: null, quote: null }, 'Page'),
    ).toMatchObject({ pass: true });
    expect(grade(reference, { answer: null, quote: null }, 'Page')).toMatchObject({ pass: false });
  });
  it('scores document rank independently of repeated passages and page ranking', () => {
    expect(
      retrievalScore({ ...dev.discovery[0]!, page: 3 }, [
        { source: 'other' },
        { source: 'other' },
        { source: reference.source, page: 6 },
        { source: reference.source, page: 3 },
      ]),
    ).toMatchObject({ top3: true, rank: 2, pageHit: false, pass: false });
  });
  it('rejects a duplicate family across splits and mismatched reference paths', () => {
    expect(() => checkSplits(dev, { ...dev, split: 'held-out' })).toThrow();
    expect(() => suite.parse({ ...dev, comprehension: [{ ...reference, source: 'not-in-set' }] })).toThrow();
  });
  it('refuses symlinked corpus entries', () => {
    const root = mkdtempSync(join(tmpdir(), 'bench-guard-'));
    try {
      mkdirSync(join(root, 'protocols'));
      writeFileSync(join(root, 'outside'), 'fixture');
      symlinkSync(join(root, 'outside'), join(root, 'protocols', 'source.pdf'));
      expect(() => inventory(root)).toThrow(/Symbolic/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('refuses remote inference before sending data', async () => {
    await expect(localUrl('https://example.org/v1')).rejects.toThrow(/Hosted/);
    await expect(localUrl('http://192.0.2.1/v1')).rejects.toThrow(/local/);
  });
  it('does not mark a partial index or empty suite green', () => {
    expect(summary({ rows: [] }).ok).toBe(false);
    expect(
      summary({ rows: [{ id: 'd', ms: 2, pass: true }], coverage: [{ path: 'x', state: 'failed' }] }).ok,
    ).toBe(false);
  });
  it('flags individual regressions even when totals stay the same', () => {
    const r: Report = {
      version: 1,
      started: 'test',
      split: 'development',
      fingerprint: 'locked',
      environment: {},
      batches: {
        discovery: {
          rows: [
            { id: 'd1', pass: true, ms: 10 },
            { id: 'd2', pass: false, ms: 10 },
          ],
        },
      },
    };
    const b = structuredClone(r);
    for (const row of b.batches.discovery!.rows) row.pass = !row.pass;
    expect(compare(r, b)[0]).toMatchObject({ regressions: ['d1'], improvements: ['d2'] });
    expect(() => compare(r, { ...b, fingerprint: 'changed' })).toThrow();
  });
  it('exercises correction, restart, historical evidence and permission withdrawal', async () => {
    const b = await retention();
    expect(b.rows.filter((row) => !row.pass)).toEqual([]);
    expect(b.rows).toHaveLength(12);
  }, 90000);
});
