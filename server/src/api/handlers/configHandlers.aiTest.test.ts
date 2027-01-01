import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigHandlers } from './configHandlers.js';
import { DEFAULT_CONFIG } from '../../config/types.js';

/**
 * POST /api/config/ai/test — which API key does the probe carry?
 *
 * The defect: testing a SAVED profile sent no key, so the handler fell through
 * to `ai.inference.apiKey` — the ACTIVE provider's secret. A profile pointing
 * at another host (e.g. computable:8082) therefore authenticated with the wrong
 * key and the remote answered 401 "missing or wrong API key", even though the
 * profile's own key was stored correctly.
 *
 * The probe + model-list calls are mocked so only the key RESOLUTION is under
 * test; both calls must carry the same key.
 */

const seen = vi.hoisted(() => ({ keys: [] as Array<string | undefined> }));

vi.mock('../../ai/index.js', () => ({
  testInferenceEndpoint: async (_baseUrl: string, apiKey?: string) => {
    seen.keys.push(apiKey);
    return { available: true, model: undefined, error: undefined };
  },
  listInferenceModels: async (_baseUrl: string, apiKey?: string) => {
    seen.keys.push(apiKey);
    return { models: ['qwen4-35b-a3b-ud-q2_k_xl'] };
  },
}));

const GLOBAL_KEY = 'sk-or-active-provider-key';
const PROFILE_KEY = 'qwen4-local-endpoint-key';

function configWithProfile() {
  return {
    ...structuredClone(DEFAULT_CONFIG),
    ai: {
      inference: {
        provider: 'openai-compatible',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'openai/gpt-4o-mini',
        apiKey: GLOBAL_KEY,
      },
      agent: {},
      activeProfile: 'openrouter',
      profiles: {
        computable: {
          inference: {
            provider: 'openai-compatible',
            baseUrl: 'http://computable:8082/v1',
            model: 'qwen4-35b-a3b-ud-q2_k_xl',
            apiKey: PROFILE_KEY,
          },
          agent: {},
        },
      },
    },
  } as unknown as typeof DEFAULT_CONFIG;
}

function makeReply() {
  const reply: { statusCode: number; status: (c: number) => unknown; send: (b: unknown) => unknown } = {
    statusCode: 0,
    status(c: number) {
      reply.statusCode = c;
      return reply;
    },
    send(b: unknown) {
      return b;
    },
  };
  return reply;
}

function handlers(config = configWithProfile()) {
  return new ConfigHandlers('/tmp/does-not-matter.yaml', config as never, undefined, undefined);
}

beforeEach(() => {
  seen.keys.length = 0;
});

describe('POST /config/ai/test — API key resolution', () => {
  it("uses the SAVED PROFILE's key when the form posts no key", async () => {
    const h = handlers();
    await h.testAiConfig(
      {
        body: {
          provider: 'openai-compatible',
          baseUrl: 'http://computable:8082/v1',
          model: 'qwen4-35b-a3b-ud-q2_k_xl',
          profile: 'computable',
        },
      } as never,
      makeReply() as never,
    );

    expect(seen.keys).toEqual([PROFILE_KEY, PROFILE_KEY]);
    expect(seen.keys).not.toContain(GLOBAL_KEY);
  });

  it('a key typed in the form still wins over the stored one', async () => {
    const h = handlers();
    await h.testAiConfig(
      {
        body: {
          provider: 'openai-compatible',
          baseUrl: 'http://computable:8082/v1',
          apiKey: 'typed-in-form',
          profile: 'computable',
        },
      } as never,
      makeReply() as never,
    );

    expect(seen.keys).toEqual(['typed-in-form', 'typed-in-form']);
  });

  it('falls back to the global inference key when no profile is named (unchanged for new profiles)', async () => {
    const h = handlers();
    await h.testAiConfig(
      {
        body: {
          provider: 'openai-compatible',
          baseUrl: 'http://computable:8082/v1',
        },
      } as never,
      makeReply() as never,
    );

    expect(seen.keys).toEqual([GLOBAL_KEY, GLOBAL_KEY]);
  });

  it('an unknown profile name falls back to the global key rather than sending undefined', async () => {
    const h = handlers();
    await h.testAiConfig(
      {
        body: {
          provider: 'openai-compatible',
          baseUrl: 'http://computable:8082/v1',
          profile: 'does-not-exist',
        },
      } as never,
      makeReply() as never,
    );

    expect(seen.keys).toEqual([GLOBAL_KEY, GLOBAL_KEY]);
  });
});
