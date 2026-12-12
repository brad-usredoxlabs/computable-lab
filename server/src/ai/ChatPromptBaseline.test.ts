import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { it, expect } from 'vitest';
import { loadConfig } from '../config/loader.js';
import { resolveAiProfile } from '../config/types.js';
import { createMcpServer } from '../mcp/McpServerFactory.js';
import { discoverComponents } from '../agent-runtime/ComponentCatalogue.js';
import { recordHarness } from '../contracts/recordHarness.js';
import { retrievalFixture } from '../test-support/retrievalFixture.js';
import { createResolveSpine } from '../resolve/ResolveSpine.js';
import { loadDefaultSurfacesRegistry } from '../surfaces/surfaces.js';
import { loadDefaultLabProfile } from '../labProfile/labProfile.js';
import { createInferenceClient } from './InferenceClient.js';
import { buildResidentContext } from './residentContext.js';
import { createAgentOrchestrator } from './AgentOrchestrator.js';
import { createToolBridge } from './ToolBridge.js';
import { ToolRegistry } from './ToolRegistry.js';
import type { AgentRequest, InferenceClient, LlamaTimings } from './types.js';
import { paperPrompt, splashContext } from '../../test/fixtures/chat-baseline/replay.js';
import { measureWire } from '../../test/fixtures/chat-baseline/wire.js';

it('accounts for the catalogue, attachment, tool schema and prior tool calls without exporting their contents', async () => {
  const catalogue = JSON.stringify({ version: 1, components: [{ id: 'paper-intake' }] });
  const tools = [{ type: 'function', function: { name: 'read', parameters: { type: 'object' } } }];
  const wire = JSON.stringify({
    messages: [
      {
        role: 'system',
        content: ['Instructions', catalogue, '[Attached file: test.txt]\n\nPrivate µ'].join('\n\n---\n\n'),
      },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'call', type: 'function', function: { name: 'read', arguments: '{}' } }],
      },
      { role: 'tool', content: 'Private result', tool_call_id: 'call' },
      { role: 'user', content: 'Next question' },
    ],
    tools,
    tool_choice: 'auto',
    stream: true,
  });
  const report = await measureWire(wire, async (content) => [...content].length);
  expect(report.bytes).toBe(Buffer.byteLength(wire));
  expect(report.sections.componentCatalogue?.bytes).toBe(Buffer.byteLength(catalogue + '\n'));
  expect(report.sections.tools?.bytes).toBe(Buffer.byteLength(JSON.stringify(tools)));
  expect(report.sections.historyAndToolResults?.bytes).toBe(Buffer.byteLength('Private result'));
  expect(report.sections.attachment?.bytes).toBeGreaterThan(report.sections.attachment!.tokens);
  expect(report.sections.toolTranscript?.bytes).toBeGreaterThan(0);
  expect(JSON.stringify(report)).not.toContain('Private');
});

// This benchmark uses the selected local model and its tokenizer. The default
// test suite never issues model requests. Only synthetic conversational data
// enters the model, and the report contains measurements rather than content.
it.skipIf(!process.env.CHAT_BASELINE_CONFIG)(
  'measures cold and repeat requests across four chat paths',
  async () => {
    const cfg = await loadConfig({ configPath: process.env.CHAT_BASELINE_CONFIG! });
    if (!cfg.ai) throw new Error('A configured inference profile is required.');
    const profile = resolveAiProfile(cfg.ai),
      inference = profile.inference;
    const base = new URL(inference.baseUrl);
    if (inference.provider !== 'openai-compatible')
      throw new Error('This benchmark requires a local compatible profile with template metadata.');
    const headers = {
      'Content-Type': 'application/json',
      ...(inference.apiKey ? { Authorization: 'Bearer ' + inference.apiKey } : {}),
    };
    async function backend(path: string, body?: object) {
      const response = await fetch(new URL(path, base), {
        headers,
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error(path + ' returned ' + response.status);
      return response.json();
    }
    const props = await backend('/props');
    expect(typeof props.chat_template).toBe('string');
    const report = {
      model: inference.model,
      templateSha256: createHash('sha256').update(props.chat_template).digest('hex'),
      build: props.build_info,
      measurements: [] as object[],
    };
    const fixture = await recordHarness(undefined, 'local');
    let retrieval: Awaited<ReturnType<typeof retrievalFixture>> | undefined;
    let mcp: Awaited<ReturnType<typeof createMcpServer>> | undefined;
    try {
      retrieval = await retrievalFixture(fixture.ctx, fixture.root);
      const { ctx } = fixture;
      const registry = new ToolRegistry();
      mcp = await createMcpServer(ctx, registry);
      const bridge = createToolBridge(registry);
      const lookupNames = new Set(['lookup_surfaces', 'component_catalogue', 'inspect_component_continuation']);
      const deps = {
        surfaces: loadDefaultSurfacesRegistry(ctx.schemaDir),
        store: ctx.store,
        componentDiscovery: () => discoverComponents(ctx),
        residentContext: await buildResidentContext(
          ctx.schemaRegistry,
          ctx.store,
          loadDefaultLabProfile(ctx.schemaDir),
        ),
        resolveSpine: createResolveSpine(),
      };
      const history = [
        { role: 'user' as const, content: 'I have a paper to review.' },
        { role: 'assistant' as const, content: 'We can review its claims.' },
      ];
      const common = { surface: 'analysis' as const, context: splashContext, history };
      const scenarios: Record<string, AgentRequest> = {
        forcedNavigation: {
          surface: 'analysis',
          context: splashContext,
          forceDraftTool: true,
          prompt: paperPrompt,
        },
        ordinary: { ...common, prompt: 'In one sentence, what did I say I have to review?' },
        attachment: {
          ...common,
          prompt: 'What color is the reference tile? Answer in three words.',
          attachments: [
            {
              name: 'example.txt',
              mime_type: 'text/plain',
              content: Buffer.from('The reference tile is blue.'),
            },
          ],
        },
        native: {
          ...common,
          prompt: 'Which source is selected? Answer in one sentence.',
          context: {
            ...splashContext,
            agentDiscussionInstruction: 'Discuss the active Paper Intake form.',
            nativeInteraction: {
              component: 'paper-intake',
              readOnly: true,
              modelContext: { selectedSource: 'Example paper' },
            },
          },
        },
      };
      const tokenCache = new Map<string, number>();
      const tokenize = async (content: string) => {
        let n = tokenCache.get(content);
        if (n === undefined) {
          const directory = process.env.CHAT_BASELINE_STRATA_TOKENIZER;
          n = directory
            ? Number(
                execFileSync(
                  'python3',
                  [
                    '-c',
                    'import sys; from pathlib import Path; from strata_tokenizer import Tokenizer; print(len(Tokenizer.from_dir(Path(sys.argv[1])).encode(sys.stdin.read())))',
                    directory,
                  ],
                  { input: content, encoding: 'utf8' },
                ).trim(),
              )
            : ((await backend('/tokenize', { content, add_special: false })).tokens.length as number);
          if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid tokenizer count.');
          tokenCache.set(content, n);
        }
        return n;
      };
      await tokenize('tokenizer check');
      const selected = process.env.CHAT_BASELINE_CASE;
      if (selected && !(selected in scenarios)) throw new Error('Unknown benchmark case ' + selected);
      for (const [scenario, request] of Object.entries(scenarios)) {
        if (selected && selected !== scenario) continue;
        let coldHash: string | undefined;
        for (const cachePrompt of [false, true]) {
          const captures: string[] = [],
            meters: Array<{ timings?: LlamaTimings; promptTokens?: number }> = [];
          const client = createInferenceClient(inference, { observeRequest: (wire) => captures.push(wire) });
          const metered: InferenceClient = {
            ...client,
            async *completeStream(req) {
              const meter: (typeof meters)[number] = {};
              meters.push(meter);
              for await (const chunk of client.completeStream({ ...req, cache_prompt: cachePrompt })) {
                if (chunk.timings) meter.timings = chunk.timings;
                if (chunk.usage) meter.promptTokens = chunk.usage.prompt_tokens;
                yield chunk;
              }
            },
          };
          const orchestrator = createAgentOrchestrator(metered, bridge, inference, profile.agent ?? {}, deps);
          const start = performance.now();
          let firstContentMs: number | null = null,
            lookups = 0,
            surface: string | undefined;
          const result = await orchestrator.run({
            ...request,
            onEvent(event) {
              if (event.type === 'tool_call' && lookupNames.has(event.toolName)) lookups++;
              if (event.type === 'agent_action') surface = event.action.surface;
              if (
                firstContentMs === null &&
                ((event.type === 'text_delta' && event.delta.trim()) || event.type === 'agent_action')
              )
                firstContentMs = Math.round(performance.now() - start);
            },
          });
          const outcomeMs = Math.round(performance.now() - start);
          expect(captures.length).toBeGreaterThan(0);
          expect(meters.length).toBe(captures.length);
          const firstWire = JSON.parse(captures[0]!);
          const prefixHash = createHash('sha256')
            .update(
              JSON.stringify([
                firstWire.model,
                firstWire.tools,
                firstWire.tool_choice,
                firstWire.messages,
                firstWire.chat_template_kwargs,
              ]),
            )
            .digest('hex');
          if (cachePrompt) expect(prefixHash).toBe(coldHash);
          else coldHash = prefixHash;
          const calls = [];
          for (const [i, wire] of captures.entries())
            calls.push({ ...(await measureWire(wire, tokenize)), ...meters[i] });
          report.measurements.push({
            scenario,
            cachePrompt,
            prefixHash,
            lookups,
            success: result.success,
            surface,
            firstContentMs:
              firstContentMs ??
              (result.clarificationNeeded || result.notes?.length || result.error ? outcomeMs : null),
            outcomeMs,
            calls,
          });
          console.log('[chat-baseline]', scenario, cachePrompt, outcomeMs, surface, meters);
          if (process.env.CHAT_BASELINE_REPORT)
            await writeFile(process.env.CHAT_BASELINE_REPORT, JSON.stringify(report, null, 2) + '\n');
        }
      }
    } finally {
      await mcp?.close();
      await retrieval?.close();
      await fixture.close();
    }
  },
  1800000,
);
