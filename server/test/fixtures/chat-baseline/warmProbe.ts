import Fastify from 'fastify';
import { createHash } from 'node:crypto';
import type { InferenceConfig } from '../../../src/config/types.js';
import type { CompletionRequest } from '../../../src/ai/types.js';

type Sample = {
  body: CompletionRequest;
  start: number;
  end?: number;
  cancelled?: boolean;
  cache?: number;
  prefillMs?: number;
  tokens?: number;
};
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export async function warmProbe(upstream: InferenceConfig | undefined, scenario: string) {
  const app = Fastify(),
    samples: Sample[] = [];
  const model = upstream?.model ?? 'warm-fixture';
  // Optional timing control for the same interactive wire payload on the qualified local backend.
  const coldControl = !!upstream && scenario === 'immediate' && process.env.CHAT_WARM_COLD_CONTROL === '1';
  app.get('/v1/models', async () => ({ data: [{ id: model }] }));
  const headers = {
    'Content-Type': 'application/json',
    ...(upstream?.apiKey ? { Authorization: 'Bearer ' + upstream.apiKey } : {}),
  };
  app.get('/props', async () =>
    upstream
      ? (await fetch(new URL('/props', upstream.baseUrl), { headers })).json()
      : {
          build_info: 'PolyStrata 0.1.66 controlled fixture',
          model_alias: model,
          total_slots: 1,
          chat_template: 'fixture',
        },
  );
  app.post('/v1/chat/completions', async (req, reply) => {
    const body = req.body as CompletionRequest & { stream?: boolean };
    const sample: Sample = { body, start: performance.now() };
    samples.push(sample);
    const abort = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) {
        sample.cancelled = true;
        abort.abort();
      }
    });
    const meter = (value: {
      usage?: { prompt_tokens: number };
      timings?: { cache_n: number; prompt_ms: number };
    }) => {
      if (value.usage) sample.tokens = value.usage.prompt_tokens;
      if (value.timings) {
        sample.cache = value.timings.cache_n;
        sample.prefillMs = value.timings.prompt_ms;
      }
    };
    if (!upstream) {
      if (!body.stream) {
        if (scenario === 'inflight')
          await new Promise<void>((resolve) =>
            abort.signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        sample.end = performance.now();
        return { choices: [], usage: { prompt_tokens: 100 }, timings: { cache_n: 95 } };
      }
      const args = {
        intent: 'workspace_action',
        action: { action: 'open-surface', surface: 'paper-intake' },
      };
      sample.end = performance.now();
      return reply.type('text/event-stream').send(
        'data: ' +
          JSON.stringify({
            id: 'controlled',
            choices: [
              {
                index: 0,
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'terminal',
                      type: 'function',
                      function: { name: 'agent_intent', arguments: JSON.stringify(args) },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }) +
          '\n\ndata: [DONE]\n\n',
      );
    }
    try {
      const response = await fetch(upstream.baseUrl.replace(/\/$/, '') + '/chat/completions', {
        method: 'POST',
        headers,
        body: JSON.stringify(coldControl && body.stream ? { ...body, cache_prompt: false } : body),
        signal: abort.signal,
      });
      if (!response.ok)
        return reply.code(response.status).send({ error: 'Upstream rejected qualification request' });
      if (!body.stream) {
        const result = (await response.json()) as Parameters<typeof meter>[0];
        meter(result);
        return result;
      }
      reply.hijack();
      reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const decoder = new TextDecoder();
      let pending = '';
      for await (const chunk of response.body!) {
        reply.raw.write(chunk);
        pending += decoder.decode(chunk, { stream: true });
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines)
          if (line.startsWith('data: ') && !line.includes('[DONE]')) meter(JSON.parse(line.slice(6)));
      }
      reply.raw.end();
    } catch (e) {
      if (!abort.signal.aborted) throw e;
    } finally {
      sample.end = performance.now();
    }
  });
  const baseUrl = (await app.listen({ host: '127.0.0.1', port: 0 })) + '/v1';
  return {
    app,
    baseUrl,
    model,
    samples,
    report(sendTime: number) {
      const warm = samples.find((s) => !(s.body as { stream?: boolean }).stream);
      const send = samples.find((s) => (s.body as { stream?: boolean }).stream);
      if (!send) throw new Error('Missing interactive provider request');
      const fingerprint = (s: Sample) =>
        hash([
          s.body.model,
          s.body.tools,
          s.body.tool_choice,
          s.body.chat_template_kwargs,
          s.body.messages.slice(0, -1),
        ]);
      return {
        scenario,
        ...(coldControl ? { cacheDisabledControl: true } : {}),
        model,
        historyMessages: send.body.messages.length - 2,
        warmCalls: samples.filter((s) => !(s.body as { stream?: boolean }).stream).length,
        prefixMatches: warm ? fingerprint(warm) === fingerprint(send) : null,
        affinityMatches: warm
          ? !!warm.body.cache_key?.startsWith('chat-') && warm.body.cache_key === send.body.cache_key
          : null,
        sendToProviderMs: Math.round(send.start - sendTime),
        sendToProviderFinishMs: Math.round((send.end ?? performance.now()) - sendTime),
        warmFinishedBeforeSend: warm?.end !== undefined && warm.end < sendTime,
        warmCancelled: warm?.cancelled ?? false,
        ...(send.cache !== undefined ? { reusedTokens: send.cache } : {}),
        ...(send.tokens !== undefined ? { promptTokens: send.tokens } : {}),
        ...(send.prefillMs !== undefined ? { prefillMs: send.prefillMs } : {}),
      };
    },
  };
}
