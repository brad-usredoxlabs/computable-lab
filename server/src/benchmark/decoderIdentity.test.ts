import { describe, it, expect, beforeEach, afterEach, vi, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { suite, hash, type Suite } from './contract.js';

// C1 regression diagnosis: real-decoder source identity. This file never
// mocks documents.js: comprehension() must read the disposable synthetic PDF
// bytes from disk, enforce the frozen SHA-256 before decoding, and carry page
// numbers and text from exactly those bytes. The mocked comprehension suite
// (comprehension.test.ts / suppliedPage.test.ts) does not prove real
// decoding; this file does. Inference is a deterministic loopback stub — no
// authorized local CL profile was supplied, so real inference integration
// remains untested (recorded limitation).

// Poppler backs the real layout extraction (pdftotext -layout). If it is not
// installed, real-PDF coverage is impossible here; the suite is skipped and
// the limitation must be reported rather than faked.
let popplerAvailable = true;
try {
  execFileSync('pdftotext', ['-v'], { stdio: 'ignore' });
} catch {
  popplerAvailable = false;
}

// Minimal synthetic two-page travel manual with a real text layer. No
// biological content; neutral ferry timetable material only.
const PAGE_A = [
  'Coastal Ferry Timetable - Edition 3 (printed 2026-03)',
  'Departures from Harbour Quay:',
  'Ferry 09:15 to North Pier (express, no vehicles)',
];
const PAGE_B = [
  'Coastal Ferry Timetable - Edition 4 (printed 2026-06)',
  'Route | Departure | Vehicles',
  'North Pier | Ferry 08:45 | yes',
];

function contentStream(lines: string[]): string {
  let s = 'BT /F1 12 Tf 72 720 Td 14 TL\n';
  for (const line of lines) s += `(${line.replace(/([()\\])/g, '\\$1')}) Tj T*\n`;
  return s + 'ET';
}

function syntheticPdf(): Buffer {
  const c1 = contentStream(PAGE_A);
  const c2 = contentStream(PAGE_B);
  const objs: (string | undefined)[] = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>';
  objs[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objs[5] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >>';
  objs[6] = `<< /Length ${c1.length} >>\nstream\n${c1}\nendstream`;
  objs[7] = `<< /Length ${c2.length} >>\nstream\n${c2}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++)
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const SOURCE = 'manuals/synthetic-manual.pdf';
const CASES = {
  pageOne: {
    id: 'c-page-one',
    question: 'What time does the express ferry leave Harbour Quay in Edition 3?',
    page: 1,
    source: SOURCE,
    answers: ['09:15'],
    evidence: 'Ferry 09:15',
  },
  pageTwo: {
    id: 'c-page-two',
    question: 'Which ferry serves North Pier in the Edition 4 table?',
    page: 2,
    source: SOURCE,
    answers: ['Ferry 08:45'],
    evidence: 'Ferry 08:45',
  },
} as const;

import * as documents from './documents.js';
const template = [
  { answer: '09:15', quote: 'Ferry 09:15' },
  { answer: 'Ferry 08:45', quote: 'North Pier | Ferry 08:45 | yes' },
];

let replies: typeof template;
beforeEach(() => {
  replies = [...template];
  stub.requests = [];
});
afterEach(() => { vi.restoreAllMocks(); });
const stub = { requests: [] as string[] };
let server: Server;
let baseUrl: string;

// The reader sends an OpenAI chat envelope whose user message content is the
// JSON { question, page } pair actually supplied to the model.
function suppliedInput(rawBody: string): { question: string; page: string } {
  const envelope = JSON.parse(rawBody) as { messages: { role: string; content: string }[] };
  return JSON.parse(envelope.messages.find((m) => m.role === 'user')!.content);
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      stub.requests.push(body);
      const reply = replies.shift();
      if (!reply) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'stub queue exhausted' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(reply) } }],
          usage: { prompt_tokens: 11, completion_tokens: 3 },
        }),
      );
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as { port: number }).port;
  baseUrl = `http://127.0.0.1:${port}/v1`;
});
afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

function makeSuite(sha256: string): Suite {
  return suite.parse({
    version: 1,
    split: 'development',
    documents: [{ path: SOURCE, family: 'Synthetic Decoder Manual', sha256 }],
    comprehension: [CASES.pageOne, CASES.pageTwo],
    discovery: [{ id: 'd-1', source: SOURCE, question: 'Coastal ferry timetable' }],
  });
}

async function runReader(root: string, s: Suite) {
  const dir = mkdtempSync(join(tmpdir(), 'c1-decoder-identity-'));
  try {
    const configPath = join(dir, 'config.yaml');
    writeFileSync(
      configPath,
      `ai:\n  inference:\n    baseUrl: "${baseUrl}"\n    model: "synthetic-local"\n`,
    );
    const { comprehension } = await import('./comprehension.js');
    return await comprehension(root, s, configPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!popplerAvailable)(
  'C1 real decoder identity (unmocked, disposable synthetic PDF)',
  () => {
    it('reads the intended source bytes, enforces the SHA-256, and carries page provenance', async () => {
      const root = mkdtempSync(join(tmpdir(), 'c1-decoder-source-'));
      try {
        const bytes = syntheticPdf();
        mkdirSync(join(root, 'manuals'), { recursive: true });
        writeFileSync(join(root, SOURCE), bytes);
        const doc = makeSuite(hash(bytes));
        const { rows } = await runReader(root, doc);
        expect(rows).toHaveLength(2);
        for (const row of rows) {
          expect(row.error).toBeUndefined();
          expect(row.pass).toBe(true);
          // Existing provenance fields remain intact and hash-based.
          expect(row.pageHash).toMatch(/^[a-f0-9]{64}$/);
          expect(row.referencePresent).toBe(true);
          expect(typeof row.inputTokens).toBe('number');
          expect(typeof row.outputTokens).toBe('number');
        }
        // Page numbers and text come from that source: the page-1 case was
        // sent Edition 3 bytes only, the page-2 case Edition 4 bytes only.
        const first = suppliedInput(stub.requests[0]!);
        const second = suppliedInput(stub.requests[1]!);
        expect(first.page).toContain('Edition 3');
        expect(first.page).toContain('Ferry 09:15');
        expect(first.page).not.toContain('Ferry 08:45');
        expect(second.page).toContain('Edition 4');
        expect(second.page).toContain('Ferry 08:45');
        expect(second.page).not.toContain('Ferry 09:15');
        // The row page hash is the hash of the page text actually supplied.
        expect(rows[0]!.pageHash).toBe(hash(first.page));
        expect(rows[1]!.pageHash).toBe(hash(second.page));
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }, 30000);

    it('rejects changed bytes carrying the old hash before any inference request', async () => {
      const root = mkdtempSync(join(tmpdir(), 'c1-decoder-changed-'));
      try {
        const bytes = syntheticPdf();
        const oldHash = hash(bytes);
        // Change one byte of printed text without resizing the stream, so the
        // old digest no longer matches the source on disk.
        const changed = Buffer.from(bytes);
        const at = changed.indexOf(Buffer.from('Edition 3'));
        expect(at).toBeGreaterThan(0);
        // Replace the printed edition digit ('3' -> '9'), same length.
        changed[at + 'Edition '.length] = Buffer.from('9')[0];
        expect(changed.subarray(at, at + 9).toString('latin1')).toBe('Edition 9');
        expect(hash(changed)).not.toBe(oldHash);
        mkdirSync(join(root, 'manuals'), { recursive: true });
        writeFileSync(join(root, SOURCE), changed);
        stub.requests = [];
        const doc = makeSuite(oldHash);
        await expect(runReader(root, doc)).rejects.toThrow(/Source changed during run/);
        expect(stub.requests).toHaveLength(0); // reader failure precedes inference
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }, 30000);

    it('rejects a missing source file before any inference request', async () => {
      const root = mkdtempSync(join(tmpdir(), 'c1-decoder-missing-'));
      try {
        stub.requests = [];
        const doc = makeSuite('c'.repeat(64));
        await expect(runReader(root, doc)).rejects.toThrow();
        expect(stub.requests).toHaveLength(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }, 30000);

    it('decodes the frozen bytes exactly once per document even for multiple cases', async () => {
      // Both cases share one document: the reader must decode once and reuse
      // the pages, keeping page provenance stable across cases.
      const root = mkdtempSync(join(tmpdir(), 'c1-decoder-once-'));
      try {
        const bytes = syntheticPdf();
        mkdirSync(join(root, 'manuals'), { recursive: true });
        writeFileSync(join(root, SOURCE), bytes);
        stub.requests = [];
        const decoder = vi.spyOn(documents, 'decode');
        const { rows } = await runReader(root, makeSuite(hash(bytes)));
        expect(decoder).toHaveBeenCalledTimes(1);
        expect(rows.map(row => row.answer)).toEqual(template);
        expect(rows.every(row => row.pass && !row.error)).toBe(true);
        expect(rows.map((r) => r.id)).toEqual([CASES.pageOne.id, CASES.pageTwo.id]);
        expect(stub.requests).toHaveLength(2); // one inference per case, one decode
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }, 30000);
  },
);

describe('C1 real decoder availability', () => {
  it('records the Poppler limitation explicitly when pdftotext is missing', () => {
    if (!popplerAvailable) {
      // Not a pass of real decoding: an honest record that real-PDF coverage
      // is impossible on this host.
      expect(popplerAvailable).toBe(false);
      return;
    }
    // pdftotext prints its version banner on stderr.
    const probe = spawnSync('pdftotext', ['-v'], { encoding: 'utf8' });
    expect(`${probe.stdout ?? ''}${probe.stderr ?? ''}`).toMatch(/poppler/i);
    // The disposable fixture really is a PDF on disk when generated.
    const bytes = syntheticPdf();
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(createHash('sha256').update(bytes).digest('hex')).toMatch(/^[a-f0-9]{64}$/);
  });
});
