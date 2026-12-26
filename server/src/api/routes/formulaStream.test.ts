import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { registerKnowledgeLoop } from './knowledge-loop.js';
import { completionText } from '../../ai/completionText.js';
import type { AppContext } from '../../server.js';
import type { InquiryModel } from '../../knowledge/InquiryRead.js';

it('streams formula diagnostics only on opt-in and keeps ordinary responses clean', async () => {
  const server = Fastify();
  const ai: InquiryModel = {
    model: 'qwen-test',
    client: {
      complete: async () => {
        throw Error('unexpected non-streaming request');
      },
    },
    collectText: (request, stage) =>
      completionText(
        {
          async *completeStream() {
            yield { choices: [{ delta: { reasoning_content: 'test fragment' } }] };
            yield {
              choices: [
                {
                  delta: { content: '{"kind":"unavailable","reason":"Missing units"}' },
                  finish_reason: 'stop',
                },
              ],
            };
          },
        } as unknown as Parameters<typeof completionText>[0],
        request,
        {
          model: 'qwen-test',
          liveQwenOutput: true,
          provider: 'openai-compatible',
        } as Parameters<typeof completionText>[2],
        stage,
      ),
  };
  registerKnowledgeLoop(server, {
    localIdentityService: { resolveRequestUser: async () => ({ userId: 'test' }) },
    formulaModel: () => ai,
  } as unknown as AppContext);
  const params = {
    method: 'POST' as const,
    url: '/knowledge/formulas/draft',
    payload: { description: 'Distance' },
  };
  try {
    const plain = await server.inject(params);
    expect(plain.json().reason).toContain('Missing units');
    expect(plain.body).not.toContain('test fragment');
    const live = await server.inject({
      ...params,
      headers: { accept: 'text/event-stream', 'x-cl-live-model': '1' },
    });
    expect(live.headers['content-type']).toContain('text/event-stream');
    expect(live.body).toContain('test fragment');
    expect(live.body).toContain('Validation');
    const last = live.body.trim().split('\n\n').at(-1)!;
    expect(JSON.parse(last.slice(6))).toEqual({ type: 'done', result: plain.json() });
  } finally {
    await server.close();
  }
});

it('validates examples and output units without an inference provider', async () => {
  const server = Fastify();
  registerKnowledgeLoop(server, {
    localIdentityService: { resolveRequestUser: async () => ({ userId: 'test' }) },
  } as unknown as AppContext);
  const validate = (expected: number, unit: string) =>
    server.inject({
      method: 'POST',
      url: '/knowledge/formulas/validate',
      payload: {
        unit,
        formula: {
          name: 'Distance',
          inputs: [
            { name: 'speed', type: 'quantity', unit: 'm/s' },
            { name: 'time', type: 'quantity', unit: 's' },
          ],
          steps: [{ op: 'multiply', lhs: 'speed', rhs: 'time', into: 'distance' }],
          output: { name: 'distance', type: 'quantity', unit: 'm' },
          examples: [{ inputs: { speed: 2, time: 3 }, expected }],
        },
      },
    });
  try {
    expect((await validate(6, 'cm')).statusCode).toBe(200);
    expect((await validate(6000, 'cm')).statusCode).toBe(422);
    expect((await validate(6, 's')).statusCode).toBe(422);
  } finally {
    await server.close();
  }
});
