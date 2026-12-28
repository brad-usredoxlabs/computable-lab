import { afterEach, it, expect, vi } from 'vitest';
import { chatRead } from './chatRead.js';
import { proposePublication } from './literature.js';

afterEach(() => {
  vi.restoreAllMocks();
});
const read = (q: string) =>
  chatRead(
    q,
    4,
    async () => {
      throw Error('no lab data needed');
    },
    async () => {},
  );
const article = {
  pmid: '1234',
  pmcid: 'PMC987',
  doi: '10.1234/paper',
  title: 'Paper',
  abstractText: 'Example '.repeat(120),
};
it('searches public terms with bounded results and retrieves the exact abstract separately', async () => {
  const lookup = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({
      hitCount: 12,
      resultList: { result: [article] },
    }),
  );
  const results = await read('SEARCH literature FOR "fish & chips" LIMIT 8;');
  const params = new URL(String(lookup.mock.calls[0]![0])).searchParams;
  expect(params.get('query')).toBe('fish & chips');
  expect(params.get('pageSize')).toBe('4');
  expect(results).toMatchObject({ partial: true, rows: [{ abstract: article.abstractText.slice(0, 500) }] });
  for (const id of ['PMID:1234', 'PMC987', '10.1234/PAPER', 'https://doi.org/10.1234/paper']) {
    expect(await read('DESCRIBE PUBLICATION "' + id + '"')).toMatchObject({
      rows: [{ abstract: article.abstractText }],
    });
  }
  await expect(proposePublication('INGEST PUBLICATION "12345";')).rejects.toThrow(/exact/);
});
it('keeps ingestion out of reads and rejects mixed or invalid requests before network access', async () => {
  const lookup = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('unavailable'));
  for (const query of [
    'INGEST PUBLICATION "1234";',
    'SEARCH literature FOR ""',
    'SEARCH literature FOR "x" LIMIT 26',
    'DESCRIBE PUBLICATION "https://example.org"',
    'SEARCH literature FOR "x"; SHOW KINDS;',
  ]) {
    expect((await read(query)).error).toBeTruthy();
  }
  expect(lookup).not.toHaveBeenCalled();
  expect((await read('SEARCH literature FOR "x"')).error).toContain('unavailable');
});
