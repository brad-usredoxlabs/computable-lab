import { expect, it, vi } from 'vitest';
import { chatRead } from './chatRead.js';
import type { ReadView } from '../security/SourceReadService.js';

const entries = new Map(['hidden', 'A', 'B'].map(id => [id, { recordId: id, title: id, kind: 'study', privateField: 'secret' }]));
function fixture() {
  const records = vi.fn(async (ids: string[]) => ids.map(recordId => ({ recordId, meta: { commitSha: 'rev' } })));
  const open = vi.fn(async () => ({ ids: new Set(['A', 'B']), entries, records } as unknown as ReadView));
  const pin = vi.fn(async () => {});
  return { records, open, pin, read: (query: string) => chatRead(query, 1, open, pin) };
}

it('reads only published metadata, orders before limiting and pins the selected revision', async () => {
  const { records, pin, read } = fixture();
  const result = await read('SELECT r.title FROM records AS r WHERE r.kind = "study" ORDER BY r.title DESC');
  expect(result).toEqual({ partial: true, rows: [{ recordId: 'B', revision: 'rev', columns: ['title'], values: ['B'] }] });
  expect(records).toHaveBeenCalledWith(['B']);
  expect(pin).toHaveBeenCalledWith([{ recordId: 'B', revision: 'rev' }]);
  expect(await read('SELECT r FROM records AS r WHERE r.id = "hidden";')).toEqual({ partial: false, rows: [] });
  expect(JSON.stringify(await read('SELECT r FROM records AS r;'))).not.toContain('secret');
});

it('publishes installed contracts without reading any record', async () => {
  const { read, open } = fixture();
  expect(await read('SHOW OPERATIONS;')).toMatchObject({ rows: [{ designOperations: expect.arrayContaining(['transfer']) }] });
  expect(await read('DESCRIBE OPERATION transfer;')).toMatchObject({ rows: [{ name: 'transfer', fields: { volumeUl: 'quantity' } }] });
  expect(open).not.toHaveBeenCalled();
});

it('rejects writes, mixed statements, unpublished bindings and hidden fields', async () => {
  const { read, records, pin } = fixture();
  for (const q of ['SELECT r FROM records AS r; SHOW OPERATIONS;', 'INSERT INTO material (name) VALUES ("x");',
    'SELECT r FROM other AS r;', 'SELECT r.privateField FROM records AS r;', 'SELECT * FROM records;']) {
    expect(await read(q)).toMatchObject({ rows: [], error: expect.any(String) });
  }
  expect(records).not.toHaveBeenCalled();
  expect(pin).not.toHaveBeenCalled();
});

it('withholds stale and inaccessible rows', async () => {
  const { read, records, pin } = fixture();
  records.mockResolvedValueOnce([]);
  expect(await read('SELECT r.id FROM records AS r;')).toMatchObject({ rows: [], error: expect.any(String) });
  pin.mockRejectedValueOnce(new Error('changed'));
  await expect(read('SELECT r.id FROM records AS r;')).rejects.toThrow('changed');
});
