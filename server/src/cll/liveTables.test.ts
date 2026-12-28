import { it, expect, vi } from 'vitest';
import { chatRead, compactRead } from './chatRead.js';
import type { ReadView } from '../security/SourceReadService.js';
import { formatCll } from './index.js';

function lab() {
  const entries = new Map(
    [
      ['s', 'study'],
      ['a', 'run'],
      ['b', 'run'],
      ['secret', 'study'],
      ['hidden', 'private-kind'],
    ].map(([recordId, kind]) => [recordId, { recordId, kind, title: recordId, status: 'filed' }]),
  );
  const records = vi.fn(async (ids: string[]) =>
    ids.map((recordId) => ({
      recordId,
      meta: { contentSha: 'rev-' + recordId },
      payload: { status: 'planned', studyId: recordId === 'a' ? 's' : 'secret', password: 'hidden field' },
    })),
  );
  const view = { ids: new Set(['s', 'a', 'b']), entries, records, commit: 'snapshot' } as unknown as ReadView;
  const pin = vi.fn(async () => {});
  return { records, pin, view, query: (s: string) => chatRead(s, 100, async () => view, pin) };
}
it('counts the entire visible snapshot and groups before ordering and limiting', async () => {
  const { query, records } = lab();
  const s = 'SELECT r.kind, count(*) FROM records AS r GROUP BY r.kind ORDER BY COUNT(*) DESC LIMIT 1;';
  expect(await query(formatCll(s))).toMatchObject({
    snapshot: 'snapshot',
    rows: [{ columns: ['kind', 'count'], values: ['run', '2'] }],
  });
  expect((await query('SELECT COUNT(*) FROM records AS r WHERE r.kind = "missing"')).rows).toEqual([
    { columns: ['count'], values: ['0'] },
  ]);
  expect(
    (await query('SELECT r.kind, COUNT(*) FROM records AS r WHERE r.kind = "missing" GROUP BY r.kind')).rows,
  ).toEqual([]);
  expect((await query('SELECT COUNT(*) FROM runs AS r')).rows).toEqual([
    { columns: ['count'], values: ['2'] },
  ]);
  expect(records).not.toHaveBeenCalled();
  for (const bad of [
    'SELECT r.id, COUNT(*) FROM records AS r GROUP BY r.kind',
    'SELECT r.kind FROM records AS r GROUP BY r.id',
    'SELECT COUNT(*) FROM records AS r ORDER BY r.id',
    'SELECT r.id FROM records AS r LIMIT -1',
  ])
    expect(await query(bad)).toHaveProperty('error');
});
it('describes public semantics, including empty kinds, without exposing hidden counts', async () => {
  const { query, records } = lab();
  const kinds = await query('SHOW KINDS');
  expect(kinds.rows).toContainEqual(expect.objectContaining({ kind: 'study', count: 1, table: 'projects' }));
  expect(kinds.rows).toContainEqual(expect.objectContaining({ kind: 'experiment', count: 0 }));
  expect(JSON.stringify(kinds)).not.toContain('private-kind');
  expect(await query('DESCRIBE KIND run')).toMatchObject({
    rows: [{ statuses: expect.arrayContaining(['planned']), fields: { studyId: 'text' } }],
  });
  expect((await query('SELECT r.id FROM records AS r WHERE r.kind = "experiment"')).hint).toMatchObject({
    relationships: expect.arrayContaining([expect.objectContaining({ from: 'runs' })]),
  });
  expect(records).not.toHaveBeenCalled();
});
it('joins authorized records with scientific status, exact evidence and hidden targets suppressed', async () => {
  const { query, pin } = lab();
  const read = await query(
    'SELECT r.title,r.status,s.title FROM runs AS r JOIN studies AS s ON r.studyId=s.id',
  );
  expect(read.rows).toEqual([
    {
      columns: ['r.title', 'r.status', 's.title'],
      values: ['a', 'planned', 's'],
      sources: [
        { recordId: 'a', revision: 'rev-a' },
        { recordId: 's', revision: 'rev-s' },
      ],
    },
  ]);
  expect(pin).toHaveBeenCalledWith([
    { recordId: 'a', revision: 'rev-a' },
    { recordId: 's', revision: 'rev-s' },
  ]);
  const links = await query('SELECT r.id,r.studyId FROM runs AS r ORDER BY r.id');
  expect(JSON.stringify(links)).not.toContain('secret');
  expect(compactRead(links)).toMatchObject({
    columns: ['id', 'studyId'],
    rows: [
      ['a', 's'],
      ['b', { reason: 'absent' }],
    ],
    evidence: expect.any(Array),
  });
  expect(await query('SELECT r.password FROM runs AS r')).toHaveProperty('error');
});

it('uses project terminology across two runs of one experiment without duplicating legacy projects', async () => {
  const data = [
    ['p', 'study', {}],
    ['e', 'experiment', { studyId: 'p', scientificQuestion: 'Does the result repeat?' }],
    ['a', 'run', { studyId: 'p', experimentId: 'e' }],
    ['b', 'run', { studyId: 'p', experimentId: 'e' }],
    ['c', 'run', { studyId: 'p' }],
  ] as const;
  const view = {
    entries: new Map(data.map(([recordId, kind]) => [recordId, { recordId, kind, title: recordId }])),
    ids: new Set(data.map(([id]) => id)),
    commit: 'commit',
    records: async (ids: string[]) =>
      ids.map((recordId) => ({
        recordId,
        meta: { contentSha: 'rev' },
        payload: data.find(([id]) => id === recordId)?.[2],
      })),
  } as unknown as ReadView;
  const query = (s: string) =>
    chatRead(
      s,
      100,
      async () => view,
      async () => {},
    );
  expect(await query('DESCRIBE KIND project')).toMatchObject({ rows: [{ table: 'projects' }] });
  expect(await query('SELECT p.id FROM projects AS p')).toEqual(await query('SELECT p.id FROM studies AS p'));
  expect(
    await query(
      'SELECT p.title, e.scientificQuestion, COUNT(*) FROM projects AS p JOIN experiments AS e ON e.projectId = p.id JOIN runs AS r ON r.experimentId = e.id GROUP BY p.title, e.scientificQuestion',
    ),
  ).toMatchObject({ rows: [{ values: ['p', 'Does the result repeat?', '2'] }] });
  expect(await query('SELECT COUNT(*) FROM runs AS r WHERE r.projectId = "p"')).toMatchObject({
    rows: [{ values: ['3'] }],
  });
});
it('reads only published data, pins revisions and explains field errors', async () => {
  const { query, pin } = lab();
  expect(await query('SELECT COUNT(*) AS n FROM runs AS r')).toMatchObject({
    rows: [{ columns: ['n'], values: ['2'] }],
  });
  expect(await query('DESCRIBE KIND event-graph')).toMatchObject({ rows: [{ kind: 'event-graph' }] });
  expect((await query('SELECT p.status FROM projects AS p')).error).toMatch(/Available fields/);
  expect(await query('DESCRIBE RECORD @"secret"')).toHaveProperty('error');
  expect(await query('DESCRIBE RECORD @"b"')).toEqual({
    rows: [{ recordId: 'b', revision: 'rev-b', payload: { status: 'planned' } }],
  });
  expect(pin).toHaveBeenCalledWith([{ recordId: 'b', revision: 'rev-b' }]);
});
it('projects structured protocol fields without nested hidden links', async () => {
  const { view } = lab();
  const steps = [{ label: 'Example', source: { kind: 'record', id: 'secret' } }];
  const protocol = { recordId: 'p', kind: 'protocol', title: 'Example' };
  const scoped = {
    ...view,
    entries: new Map([['p', protocol]]),
    ids: new Set(['p']),
    records: async () => [{ ...protocol, meta: { contentSha: 'sha' }, payload: { steps } }],
  } as unknown as ReadView;
  const read = (q: string) =>
    chatRead(
      q,
      100,
      async () => scoped,
      async () => {},
    );
  expect((await read('DESCRIBE RECORD @"p"')).rows).toMatchObject([
    { payload: { steps: [{ label: 'Example', source: null }] } },
  ]);
  expect((await read('SELECT p.steps FROM protocols AS p')).rows).toMatchObject([
    { values: ['[{"label":"Example","source":null}]'] },
  ]);
});
