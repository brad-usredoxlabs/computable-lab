import { afterEach, expect, it, vi } from 'vitest';
import { chatRead } from './chatRead.js';
import { searchSources } from './sources.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const read = (q: string) =>
  chatRead(
    q,
    20,
    async () => {
      throw Error('no library');
    },
    async () => {},
  );
it('keeps Scholar keyless links usable, without making outbound requests or exposing secrets', async () => {
  vi.stubEnv('SERPAPI_API_KEY', '');
  const fetch = vi.spyOn(globalThis, 'fetch');
  const result = await read('SEARCH sources FOR "ice & snow" VIA scholar LIMIT 5;');
  expect(result).toMatchObject({
    rows: [],
    hint: {
      scholarUrl: 'https://scholar.google.com/scholar?q=ice+%26+snow',
      providers: [{ state: 'unconfigured' }],
    },
  });
  expect((await read('SEARCH sources FOR "test" VIA bad;')).error).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});
it('merges duplicate citations with library records, reports failures independently and isolates keys', async () => {
  vi.stubEnv('SERPAPI_API_KEY', 'fake-secret');
  vi.stubEnv('OPENALEX_API_KEY', 'alex-key');
  vi.stubEnv('SEMANTIC_SCHOLAR_API_KEY', 'semantic-key');
  vi.stubEnv('EXA_API_KEY', 'exa-key');
  const title = 'Discovery across many different sources';
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input));
    switch (url.hostname) {
      case 'serpapi.com':
        return Response.json({
          organic_results: [
            { title, link: 'https://example.org/paper' },
            { title: 'Bad', link: 'javascript:alert(1)' },
          ],
        });
      case 'api.openalex.org':
        return Response.json({
          results: [
            {
              title,
              doi: 'https://doi.org/10.1234/ABC',
              ids: { pmid: 'https://pubmed.ncbi.nlm.nih.gov/123/' },
            },
          ],
        });
      case 'api.crossref.org':
        return Response.json({ message: { items: [{ title: [title], DOI: '10.1234/abc' }] } });
      case 'api.semanticscholar.org':
        return new Response(null, { status: 429 });
      case 'api.exa.ai':
        return Response.json({ results: [{ title: 'Another', url: 'https://example.org/other' }] });
      default:
        return Response.json({ resultList: { result: [{ title, pmid: '123' }] } });
    }
  });
  const result = await searchSources('ice', 'all', 20, undefined, async () => ({
    rows: [{ id: 'local', version: 'v1', title, identifier: '10.1234/abc' }],
  }));
  expect(result.rows).toHaveLength(2);
  expect(result.rows[0]).toMatchObject({
    providers: ['Library', 'Google Scholar', 'Europe PMC', 'OpenAlex', 'Crossref'],
    local: { id: 'local' },
    doi: '10.1234/abc',
    pmid: '123',
  });
  expect(result.hint).toMatchObject({
    providers: expect.arrayContaining([{ name: 'Semantic Scholar', state: 'rate_limited' }]),
  });
  expect(JSON.stringify(result)).not.toContain('fake-secret');
  expect(mock).toHaveBeenCalledTimes(6);
  for (const [url] of mock.mock.calls) {
    expect(String(url).includes('fake-secret')).toBe(String(url).startsWith('https://serpapi.com/'));
    expect(String(url)).not.toContain('local');
  }
});
it('sends a scoped request only to the selected provider', async () => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ data: [{ title: 'Article', externalIds: { DOI: '10.1234/test' } }] }));
  expect(await read('SEARCH sources FOR "some words" VIA semantic;')).toMatchObject({
    rows: [{ doi: '10.1234/test' }],
  });
  expect(fetch).toHaveBeenCalledOnce();
});
