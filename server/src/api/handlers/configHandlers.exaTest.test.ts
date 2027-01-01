import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../config/types.js';
import { ConfigHandlers } from './configHandlers.js';

afterEach(() => vi.unstubAllGlobals());

function probe(apiKey?: string, baseUrl?: string, saved = 'saved-key') {
  const exa = { enabled: false, apiKey: saved };
  const handler = new ConfigHandlers('', { ...DEFAULT_CONFIG, integrations: { exa } });
  const response = handler.testExaConfig({ body: { apiKey, baseUrl } } as any, { send: (r: unknown) => r } as any);
  expect(exa).toEqual({ enabled: false, apiKey: saved });
  return response;
}

it.each([['', 'saved-key'], [' draft ', 'draft']])('tests a disabled integration without saving (%s)', async (input, key) => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ results: [] }));
  vi.stubGlobal('fetch', fetch);
  expect(await probe(input)).toMatchObject({ ok: true });
  expect(fetch).toHaveBeenCalledWith('https://api.exa.ai/search', expect.objectContaining({
    redirect: 'error', headers: expect.objectContaining({ 'x-api-key': key }),
  }));
});

it('blocks custom destinations and pasted URLs before sending credentials', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  expect(await probe('', 'https://example.org')).toMatchObject({ ok: false });
  expect(await probe('', undefined, 'https://example.org')).toMatchObject({ ok: false });
  expect(fetch).not.toHaveBeenCalled();
});

it('reports rejection without reflecting upstream secrets', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('saved-key', { status: 401 })));
  const result = await probe();
  expect(result).toMatchObject({ ok: false, message: expect.stringContaining('rejected') });
  expect(JSON.stringify(result)).not.toContain('saved-key');
});
