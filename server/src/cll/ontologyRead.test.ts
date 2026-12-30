import { expect, it, vi, afterEach } from 'vitest';
import { chatRead } from './chatRead.js';
import { ontologyRead } from './ontologyRead.js';

afterEach(() => {
  vi.unstubAllGlobals();
});
const read = (query: string) => chatRead(query, 1, vi.fn(), vi.fn(), { host: {} as never, actor: 'test' });

it('pages only outgoing edges, preserving predicates and source metadata', async () => {
  const iri = 'http://purl.obolibrary.org/obo/';
  const [source, target, other] = ['TEST_1', 'TEST_2', 'TEST_3'].map((k) => iri + k);
  const edge = { source, target, uri: iri + 'RO_0000087', label: 'has role' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        nodes: [source, target, other].map((iri, i) => ({ iri, label: 'Term ' + i })),
        edges: [
          { ...edge, source: target, target: source },
          { ...edge, source: other },
          edge,
          { ...edge, target: other, uri: iri + 'TEST_4', label: 'another relation' },
        ],
      }),
    ),
  );
  const page = await read('DESCRIBE ONTOLOGY @"TEST:1";');
  expect(page).toMatchObject({
    partial: true,
    rows: [
      {
        subject: { id: 'TEST:1' },
        predicate: { id: 'RO:0000087' },
        object: { id: 'TEST:2' },
        registeredPredicate: true,
        ontologySource: {
          url: expect.stringContaining('/test/terms/'),
          accessed: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        },
      },
    ],
  });
  expect(await read((page.hint as { next: string }).next)).toMatchObject({
    partial: false,
    rows: [{ predicate: { id: 'TEST:4' }, registeredPredicate: false }],
  });
});

it('rejects invalid or out-of-scope IDs before sending a request and reports unknown on provider failures', async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce(Response.json({ nodes: [], edges: [] }));
  vi.stubGlobal('fetch', fetch);
  for (const id of ['MAT-123', 'https://example.org/', 'GO:../path', 'TEST:1']) {
    expect((await ontologyRead(id, 0, 1, ['go'])).error).toBeTruthy();
  }
  expect(fetch).not.toHaveBeenCalled();
  for (let i = 0; i < 2; i++)
    expect(await read('DESCRIBE ONTOLOGY @"GO:1";')).toMatchObject({ partial: true, rows: [] });
});
