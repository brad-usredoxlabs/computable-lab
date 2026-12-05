import { afterEach, expect, it, vi } from 'vitest';
import { ChatWarmup, verifiedChatBackend, type ChatScope } from './ChatWarmup.js';
import type { InferenceClient, CompletionRequest } from '../types.js';
import type { WarmPrefix } from './PromptWarmupManager.js';

const ref = { conversationId: 'one', revision: 4 };
const scope: ChatScope = { actor: 'alpha', access: 'group-v1', conversationId: 'one', history: [] };
const prefix: WarmPrefix = {
  messages: [
    { role: 'system', content: 'index' },
    { role: 'assistant', content: 'Committed answer' },
  ],
  tools: [{ type: 'function', function: { name: 'lookup', description: 'read', parameters: {} } }],
  tool_choice: 'auto',
};
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('starts one private warm for a revision, deduplicates by exact prefix and keeps affinity across history', async () => {
  vi.useFakeTimers();
  const complete = vi.fn(async () => ({ usage: { prompt_tokens: 400 }, timings: { cache_n: 28 } }));
  const m = new ChatWarmup({ complete } as unknown as InferenceClient, 'model', 'template', 25, () => false);
  const prep = vi.fn(async () => ({ scope, prefix }));
  m.schedule(scope.actor, ref, prep);
  m.schedule(scope.actor, ref, prep);
  await vi.advanceTimersByTimeAsync(25);
  const actual = (complete.mock.calls as unknown as [CompletionRequest][])[0]![0];
  expect(actual).toMatchObject({
    messages: [...prefix.messages, { role: 'user', content: '' }],
    tools: prefix.tools,
    tool_choice: 'auto',
    cache_prompt: true,
    max_tokens: 1,
  });
  expect(actual.cache_key).toBe(m.affinity(scope, { ...prefix, messages: prefix.messages.slice(0, 1) }));
  expect(m.status(scope.actor, ref, { scope, prefix })).toEqual({
    state: 'prefilled',
    promptTokens: 400,
    cachedTokens: 28,
  });
  m.schedule(scope.actor, ref, prep);
  await vi.advanceTimersByTimeAsync(25);
  expect(complete).toHaveBeenCalledTimes(1);
  expect(m.status('beta', ref, { scope, prefix })).toEqual({ state: 'idle' });
  for (const change of [
    { actor: 'beta' },
    { conversationId: 'two' },
    { access: 'revoked' },
    { workspace: 'new-graph' },
  ])
    expect(m.affinity({ ...scope, ...change }, prefix)).not.toBe(actual.cache_key);
  const changed = {
    ...prefix,
    messages: [...prefix.messages, { role: 'user' as const, content: 'another committed turn' }],
  };
  expect(m.status(scope.actor, ref, { scope, prefix: changed }).state).toBe('idle');
  const other = { ...scope, actor: 'beta' },
    otherKey = m.affinity(other, prefix);
  m.logout(scope.actor);
  expect(m.affinity(scope, prefix)).not.toBe(actual.cache_key);
  expect(m.affinity(other, prefix)).toBe(otherKey);
  m.invalidate();
  expect(m.affinity(other, prefix)).not.toBe(otherKey);
  m.close();
});
it('yields during debounce, preparation and active prefill; superseded work cannot report a hit', async () => {
  vi.useFakeTimers();
  let release!: () => void;
  let signal: AbortSignal | undefined;
  const client = {
    complete: vi.fn(async (_req: CompletionRequest, s?: AbortSignal) => {
      signal = s;
      await new Promise<void>((r) => {
        release = r;
      });
      return {};
    }),
  };
  let busy = true;
  const m = new ChatWarmup(client as unknown as InferenceClient, 'model', 'backend', 10, () => busy);
  const prep = vi.fn(async () => ({ scope, prefix }));
  m.schedule(scope.actor, ref, prep);
  await vi.advanceTimersByTimeAsync(10);
  expect(prep).not.toHaveBeenCalled();
  m.interrupt();
  busy = false;
  await vi.advanceTimersByTimeAsync(300);
  expect(client.complete).not.toHaveBeenCalled();
  m.schedule(scope.actor, ref, prep);
  await vi.advanceTimersByTimeAsync(10);
  expect(signal?.aborted).toBe(false);
  m.schedule(scope.actor, { ...ref, revision: 5 }, prep);
  expect(signal?.aborted).toBe(true);
  m.interrupt();
  release();
  await vi.advanceTimersByTimeAsync(400);
  expect(m.status(scope.actor, ref, { scope, prefix }).state).toBe('idle');
  expect(client.complete).toHaveBeenCalledTimes(1);
  m.close();
});
it('rewarms a compatible revision when another thread occupies the resident slot', async () => {
  vi.useFakeTimers();
  const complete = vi.fn(async () => ({}));
  const m = new ChatWarmup({ complete } as unknown as InferenceClient, 'm', 'backend', 1, () => false);
  const second = { ...ref, conversationId: 'other' },
    otherScope = { ...scope, conversationId: second.conversationId };
  for (const [r, s] of [
    [ref, scope],
    [second, otherScope],
    [ref, scope],
  ] as const) {
    m.schedule(s.actor, r, async () => ({ scope: s, prefix }));
    await vi.advanceTimersByTimeAsync(1);
  }
  expect(complete).toHaveBeenCalledTimes(3);
  expect(m.status(otherScope.actor, second, { scope: otherScope, prefix }).state).toBe('idle');
  m.close();
});
it('probes backend identity and template before enabling speculative inference', async () => {
  const cfg = { provider: 'openai-compatible' as const, model: 'm', baseUrl: 'http://fixture/v1' };
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  expect(await verifiedChatBackend({ ...cfg, baseUrl: 'https://openrouter.ai/api/v1' })).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockResolvedValueOnce(
    Response.json({ build_info: 'unknown', total_slots: 1, model_alias: 'm', chat_template: 'x' }),
  );
  expect(await verifiedChatBackend(cfg)).toBeUndefined();
  fetch.mockResolvedValueOnce(
    Response.json({ build_info: 'PolyStrata 0.1.66', total_slots: 1, model_alias: 'm', chat_template: 'x' }),
  );
  expect(await verifiedChatBackend(cfg)).toMatch(/^[a-f0-9]{64}$/);
});
