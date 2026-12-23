// Run with tsx from server/. A clean checkout of an earlier release can be
// selected by running this script from that release's server directory.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { parse } from 'yaml';

process.env.APP_BASE_PATH = resolve('..');
const load = (file) => import(pathToFileURL(resolve('src', file + '.ts')).href);
const { createAgentOrchestrator } = await load('ai/AgentOrchestrator');
const { createInferenceClient } = await load('ai/InferenceClient');
const { resolveAiProfile } = await load('config/types');
const { ai } = parse(readFileSync(process.argv[2], 'utf8'));
const inference = resolveAiProfile(ai).inference;
if (inference.provider !== 'openai-compatible') throw Error('Choose the local compatible profile.');
const settings = { temperature: 0, enableThinking: false, maxTokens: 512 };
const config = { ...inference, ...settings };
const hash = (x) => createHash('sha256').update(x).digest('hex');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const fixtures = [
  ['analysis', 'Return only the project code from this note. The project code is Iris-407.', 'Iris-407'],
  [
    'event-editor',
    'Answer only, without changing the deck. How many labwares are on this empty deck? Reply with the digit.',
    '0',
  ],
  [
    'run-workspace',
    'Answer without drafting or editing. What is the current run ID? Reply only with that ID.',
    'RUN-QUALIFY',
  ],
];
const evidence = {
  commit: git('rev-parse', 'HEAD'),
  dirty: !!git('status', '--porcelain'),
  node: process.version,
  cpu: cpus()[0].model,
  model: config.model,
  settings,
  registry: git('rev-parse', 'HEAD:schema/registry'),
  fixtures: hash(JSON.stringify(fixtures)),
  retrieval: false,
};
const rows = [];
for (const [surface, prompt, expected] of fixtures) {
  for (const phase of ['first', 'repeat']) {
    const requests = [];
    const client = createInferenceClient(config, {
      observeRequest: (body) => {
        const messages = JSON.parse(body).messages;
        const systems = messages.filter((m) => m.role === 'system');
        requests.push({
          bytes: Buffer.byteLength(body),
          system: hash(systems.map((m) => m.content).join('')),
          systems: systems.length,
        });
      },
    });
    const record = (usage) => {
      if (usage && requests.length)
        Object.assign(requests.at(-1), {
          tokens: usage.prompt_tokens,
          cached: usage.prompt_tokens_details?.cached_tokens ?? null,
        });
    };
    const agent = createAgentOrchestrator(
      {
        ...client,
        async complete(...args) {
          const result = await client.complete(...args);
          record(result.usage);
          return result;
        },
        async *completeStream(...args) {
          for await (const chunk of client.completeStream(...args)) {
            record(chunk.usage);
            yield chunk;
          }
        },
      },
      {
        getToolDefinitions: () => [],
        executeTool: async () => {
          throw Error('No tool execution in qualification');
        },
      },
      config,
      { maxTurns: 3, draftFlowMode: 'forced-tool' },
      { store: { list: async () => [] } },
    );
    let text = '',
      first = null,
      invalid = false;
    const start = performance.now();
    let result;
    try {
      result = await agent.run({
        surface,
        prompt,
        forceDraftTool: true,
        context: {
          runId: 'RUN-QUALIFY',
          labwares: [],
          eventSummary: 'No events yet.',
          availableVerbs: [],
          vocabPackId: 'general',
        },
        onEvent: (e) => {
          if (e.type === 'text_delta' && e.delta.trim()) {
            first ??= performance.now() - start;
            text += e.delta;
          }
          if (e.type === 'tool_call' && e.args?.intent !== 'answer') invalid = true;
        },
      });
    } catch {
      result = { success: false };
    }
    const ms = Math.round(performance.now() - start);
    const ok = !!result.success && !invalid && !result.events?.length && text.trim() === expected;
    rows.push({
      surface,
      phase,
      ms,
      firstUsefulMs: ok ? Math.round(first ?? ms) : null,
      calls: requests.length,
      retries: Math.max(0, requests.length - 1),
      tokens:
        requests.length && requests.every((r) => Number.isInteger(r.tokens))
          ? requests.reduce((s, r) => s + r.tokens, 0)
          : null,
      clarifications: Number(Boolean(result.clarificationRequests?.length || result.clarification)),
      objectives: Number(ok),
      requests,
    });
  }
}
console.log('QUALIFICATION ' + JSON.stringify({ evidence, rows }));
if (rows.some((r) => !r.objectives || !r.tokens)) process.exitCode = 1;
