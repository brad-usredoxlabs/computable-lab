import { it, expect } from 'vitest';
import { library, key, documentBody } from './catalog.js';
import type { ReadView } from '../security/SourceReadService.js';
export function fixture() {
  const data: Record<string, any> = {
    book: { kind: 'library-document', documentType: 'textbook', title: 'Biology', text: 'Introduction' },
    protocol: { kind: 'protocol', title: 'Method', steps: [{ label: 'Check instrument' }] },
    sop: { kind: 'controlled-document', docType: 'sop', title: 'Handling', state: 'effective' },
    vendor: {
      kind: 'vendor-product',
      documents: [
        { id: 's', title: 'Safety', document_kind: 'safety_data_sheet' },
        { id: 'x', source_ref: { id: 'hidden' } },
      ],
    },
    paper: {
      kind: 'paper-source-review',
      ownerUserId: 'me',
      status: 'needs-upload',
      citation: {
        title: 'Article',
        source: 'europepmc',
        abstract: 'Summary text',
        bibliography: { source: 'crossref', references: [{ text: 'Reference A' }] },
      },
      versions: [],
    },
    private: { kind: 'paper-source-review', ownerUserId: 'another', versions: [] },
    group: {
      kind: 'library-collection',
      title: 'Corpus',
      members: [{ id: 'book' }, { id: 'hidden' }, { id: 'vendor', attachmentId: 's' }],
    },
    hidden: { kind: 'protocol', title: 'Hidden' },
  };
  return {
    actor: { userId: 'me' },
    ids: new Set(Object.keys(data).filter((k) => k !== 'hidden')),
    entries: new Map(Object.entries(data)),
    records: async (ids: string[]) =>
      ids.map((recordId) => ({ recordId, payload: data[recordId], meta: { contentSha: 'rev' } })),
  } as unknown as ReadView;
}
it('projects authorized native records once without copying files or exposing hidden membership', async () => {
  const v = fixture(),
    c = await library(v);
  expect(c.rows.map((r) => r.title)).toEqual(['Article', 'Biology', 'Handling', 'Method', 'Safety']);
  expect(c.collections[0]?.members).toEqual(['book', key('vendor', 's')]);
  expect(documentBody(v, c, 'protocol')?.text).toBe('Check instrument');
  expect(c.entries.get('sop')?.status).toBe('effective');
});
import { chatRead } from '../cll/chatRead.js';
it('uses the same discovery and paging contract for every client', async () => {
  const read = (q: string) =>
    chatRead(
      q,
      2,
      async () => fixture(),
      async () => {},
    );
  expect((await read('DESCRIBE DOCUMENT @"paper" PAGE 1;')).rows).toMatchObject([
    { status: 'abstract-only', text: 'Summary text', referenceCount: 1 },
  ]);
  expect((await read('SHOW REFERENCES OF @"paper";')).rows).toMatchObject([
    { source: 'crossref', text: 'Reference A' },
  ]);
  expect((await read('SEARCH library FOR "biology";')).rows).toMatchObject([{ id: 'book' }]);
  expect(await read('SHOW LIBRARY OFFSET 2;')).toMatchObject({ partial: true, hint: { total: 5 } });
  expect((await read('DESCRIBE DOCUMENT @"book" VERSION "rev" PAGE 1;')).rows).toMatchObject([
    { text: 'Introduction' },
  ]);
  expect((await read('DESCRIBE DOCUMENT @"hidden";')).error).toBeTruthy();
  expect((await read('SHOW COLLECTIONS;')).rows).toMatchObject([{ title: 'Corpus' }]);
  expect((await read('DESCRIBE KIND library_document;')).rows).toMatchObject([
    { write: { name: 'library_document' } },
  ]);
});
import { resolvePiSelection } from '../agent-runtime/PiSelection.js';
it('resolves an authorized Pi document on the server and rejects stale pages and revisions', async () => {
  const ctx = { sourceReads: { view: async () => fixture() } } as never;
  const selection = { kind: 'document', recordId: 'book', page: 1 };
  expect(await resolvePiSelection(ctx, 'me', selection)).toMatchObject({
    label: 'Biology · p. 1',
    version: 'rev',
  });
  for (const change of [{ page: 2 }, { revision: 'old' }, { recordId: 'hidden' }, { text: 'spoofed' }])
    expect(await resolvePiSelection(ctx, 'me', { ...selection, ...change })).toBeNull();
});
it('returns table candidates by ordinal for a pinned revision', async () => {
  const v = fixture(),
    original = v.records;
  v.records = async (ids) =>
    (await original(ids)).map((r) =>
      r.recordId === 'book'
        ? { ...r, payload: { ...(r.payload as object), text: 'Table 3. Notes\na  b\n1  2' } }
        : r,
    );
  const read = (q: string) =>
    chatRead(
      q,
      20,
      async () => v,
      async () => {},
    );
  expect((await read('SHOW TABLES OF @"book" VERSION "rev";')).rows).toMatchObject([
    { number: 1, label: 'Table 3', rowCount: 2 },
  ]);
  expect((await read('DESCRIBE TABLE @"book" NUMBER 1 VERSION "rev";')).rows).toMatchObject([
    {
      rows: [
        ['a', 'b'],
        ['1', '2'],
      ],
    },
  ]);
});

import { libraryLinks } from './links.js';
import type { AppContext } from '../server.js';
it('checks access, attachment identity and classification before proposing writes', async () => {
  const ctx = { sourceReads: { view: async () => fixture() } } as unknown as AppContext;
  const sourceRef = { kind: 'record', type: 'vendor-product', id: 'vendor', attachmentId: 's' };
  const check = (p: Record<string, unknown>) => libraryLinks(ctx, 'me', p);
  expect(await check({ documentType: 'safety_data_sheet', sourceRef })).toEqual([
    { id: 'vendor', kind: 'vendor-product', write: false },
  ]);
  await expect(check({ documentType: 'unregistered' })).rejects.toThrow(/Unknown document type/);
  for (const member of [
    { ...sourceRef, attachmentId: 'x' },
    { ...sourceRef, type: 'protocol' },
    { kind: 'record', type: 'paper-source-review', id: 'private' },
  ])
    await expect(check({ members: [member] })).rejects.toThrow(/accessible/);
});

it('coalesces identical PDFs on the shelf while preserving native versions and links', async () => {
  const v = fixture(),
    original = v.records,
    sha = 'b'.repeat(64);
  v.records = async (ids) =>
    (await original(ids)).map((r) =>
      r.recordId === 'vendor'
        ? { ...r, payload: { kind: 'vendor-pdf', title: 'Original', file: { sha256: sha } } }
        : r.recordId === 'paper'
          ? { ...r, payload: { ...(r.payload as object), status: 'ready', pdfSha256: sha } }
          : r,
    );
  const c = await library(v);
  expect(c.entries.has('vendor')).toBe(true);
  expect(c.rows.some((e) => e.id === 'vendor')).toBe(false);
  expect(c.rows.some((e) => e.id === 'paper')).toBe(true);
});
