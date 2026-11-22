import { afterEach, expect, it, vi } from 'vitest';
import { createInferenceClient } from './InferenceClient.js';
import { createActivityTracker, withActivityTracking } from './warm/InferenceActivityTracker.js';

afterEach(() => vi.unstubAllGlobals());

it('reads and caches advertised output limits through the activity wrapper without guessing from context length', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [
    { id: 'large-model', context_length: 1048576, top_provider: { max_completion_tokens: 393216 } },
    { id: 'local-model', max_completion_tokens: 131072 },
    { id: 'unknown-limit', context_length: 32768 },
  ] })));
  vi.stubGlobal('fetch', fetch);
  const client = withActivityTracking(createInferenceClient({ baseUrl: 'https://example.test/v1' }), createActivityTracker());
  expect(await client.getModelOutputLimit!('large-model')).toBe(393216);
  expect(await client.getModelOutputLimit!('local-model')).toBe(131072);
  expect(await client.getModelOutputLimit!('unknown-limit')).toBeUndefined();
  expect(await client.getModelOutputLimit!('missing')).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]![0]).toBe('https://example.test/v1/models');
});

it.each([0, -1, 12.5, '65536', null])('ignores an invalid advertised allowance %s', async limit => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ id: 'model', top_provider: { max_completion_tokens: limit } }] }))));
  expect(await createInferenceClient({ baseUrl: 'https://example.test/v1' }).getModelOutputLimit!('model')).toBeUndefined();
});

it('tolerates an unavailable model catalogue', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unavailable')));
  expect(await createInferenceClient({ baseUrl: 'https://example.test/v1' }).getModelOutputLimit!('model')).toBeUndefined();
});
