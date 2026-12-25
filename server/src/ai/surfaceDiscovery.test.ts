import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { createAgentOrchestrator } from './AgentOrchestrator.js';
import { loadDefaultSurfacesRegistry } from '../surfaces/surfaces.js';
import { discoverComponents } from '../agent-runtime/ComponentCatalogue.js';
import { recordHarness } from '../contracts/recordHarness.js';
import {
  boundedContinuation,
  boundedDiscovery,
  createSurfaceDiscovery,
  discoveryPolicy,
  recentDecisions,
} from './surfaceDiscovery.js';
import type { CompletionRequest, InferenceClient } from './types.js';

const registry = loadDefaultSurfacesRegistry(fileURLToPath(new URL('../../../schema', import.meta.url)));
const resolver = createSurfaceDiscovery(registry);
it('resolves aliases, paths, role keywords, scope requirements and tied intake workflows against the same index', () => {
  expect(resolver.navigation('Take me to paper ingestion!')?.decision.ids).toEqual(['paper-intake']);
  const protocol = resolver.navigation('Open the vendor protocol workbench for this run.');
  expect(protocol?.candidates[0]).toMatchObject({ id: 'protocol-workbench', params: { runId: 'run' } });
  const ambiguous = resolver.navigation('Take me to ingestion.')!;
  expect(ambiguous.decision).toMatchObject({ ids: ['paper-intake', 'protocol-workbench'], unresolved: true });
  expect(resolver.navigation('The paper one.', ambiguous.decision)?.decision.ids).toEqual(['paper-intake']);
  expect(
    resolver.navigation('The paper one.', { ...ambiguous.decision, revision: 'superseded' }),
  ).toBeUndefined();
  expect(resolver.navigation('Go to /ingestion')?.decision.ids).toEqual(['ingestion']);
  expect(resolver.navigation('Take me to an unregistered surface')?.candidates).toEqual([]);
  expect(resolver.navigation('Open the analysis tab')).toBeUndefined();
  expect(resolver.resolve({ ids: ['gc-analysis', 'gc-review', 'missing'] }).missingIds).toEqual(['missing']);
  expect(resolver.resolve({ query: 'evidence' }).candidates.length).toBeGreaterThan(0);
  expect(() => resolver.resolve({ ids: ['1', '2', '3', '4'] })).toThrow();
  expect(() => resolver.resolve({ query: 'x', ids: [] })).toThrow();
});
it('bounds replay, supersedes open choices and emits complete JSON on oversized reads', () => {
  const decisions = Array.from({ length: 6 }, (_, i) => ({
    revision: 'v',
    ids: ['surface-' + i],
    unresolved: false,
  }));
  expect(recentDecisions(decisions)).toEqual(decisions.slice(0, 2));
  const readiness={status:'ready',executionAuthorized:false};
  expect(JSON.parse(boundedContinuation({readiness,component:{id:'gc-analysis',fields:'X'.repeat(discoveryPolicy.resultBytes)}}))).toMatchObject({readiness,component:'gc-analysis'});
  const pending = resolver.navigation('Take me to ingestion.')!.decision;
  const resolved = resolver.navigation('the paper one', pending)!.decision;
  expect(recentDecisions([resolved, pending])).toEqual([resolved]);
  expect(Buffer.byteLength(JSON.stringify(recentDecisions(decisions)))).toBeLessThanOrEqual(
    discoveryPolicy.historyTokens,
  );
  expect(JSON.parse(boundedDiscovery({ private: 'X'.repeat(discoveryPolicy.resultBytes) }))).toHaveProperty(
    'error',
  );
});
it('offers only installed continuations and falls through on an unregistered choice', async () => {
  const f = await recordHarness();
  try {
    const catalogue = await discoverComponents(f.ctx);
    const read = vi.fn(async () => catalogue);
    const lookup = createSurfaceDiscovery(registry, read);
    const complete = vi.fn(async () => ({
      choices: [{finish_reason:'stop',message:{role:'assistant',content:'{"route":"invented","mode":"start"}'}}],
    }));
    const client = {complete} as unknown as InferenceClient;
    const prompt = 'Retrieve sequences and then align them.';
    expect(await lookup.journey(prompt, '/runs/some-run', 'test', client)).toBeUndefined();
    expect(await lookup.journey(prompt.repeat(32), '/splash', 'test', client)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    expect(await lookup.journey(prompt, '/splash', 'test', client)).toBeUndefined();
    expect(complete).toHaveBeenCalledTimes(1);
    const target = catalogue.components.find(c=>c.id==='dna-alignment')!;
    target.availability.installed = false;
    expect(await lookup.journey(prompt, '/splash', 'test', client)).toBeUndefined();
    expect(complete).toHaveBeenCalledTimes(1);
  } finally {
    await f.close();
  }
});
it('admits a GC-scoped run thread through the declared segment wildcard and refuses unlisted origins', async () => {
  const f = await recordHarness();
  try {
    const catalogue = await discoverComponents(f.ctx);
    const read = vi.fn(async () => catalogue);
    const lookup = createSurfaceDiscovery(registry, read);
    const complete = vi.fn(async () => ({
      choices: [{finish_reason:'stop',message:{role:'assistant',content:'{"route":"sequence-library/align-collection","mode":"start"}'}}],
    }));
    const client = {complete} as unknown as InferenceClient;
    const prompt = 'Retrieve sequences and then align them.';
    // The declared '/runs/*/gc' pattern admits the GC-scoped run thread: one
    // '*' matches exactly the run segment, so the journey lookup runs and the
    // thread receives its durable-plan marker from the declared routes.
    const gc = await lookup.journey(prompt, '/runs/RUN-123/gc', 'test', client);
    expect(gc?.route.id).toBe('sequence-library/align-collection');
    expect(complete).toHaveBeenCalledTimes(1);
    // Origins the declared policy does not list — including segment-count and
    // literal-segment mismatches — are refused before any model request.
    expect(await lookup.journey(prompt, '/knowledge/records', 'test', client)).toBeUndefined();
    expect(await lookup.journey(prompt, '/runs/RUN-123/gc/deep', 'test', client)).toBeUndefined();
    expect(await lookup.journey(prompt, '/runs/RUN-123', 'test', client)).toBeUndefined();
    expect(complete).toHaveBeenCalledTimes(1);
  } finally {
    await f.close();
  }
});
it('composes multi-hop routes from the declared handoffs alone: one registry extension unlocks the next path', async () => {
  const f = await recordHarness();
  try {
    const seen: string[][] = [];
    const complete = vi.fn(async (request: CompletionRequest) => {
      const routes = JSON.parse(request.messages[1]!.content.split('\n\n')[0]!.split('\n').slice(1).join('\n')) as Array<{id: string; components: string[]}>;
      seen.push(routes.map(route => route.id));
      expect(routes.every(route => route.components.length <= discoveryPolicy.journeyLookup.maxRouteSteps)).toBe(true);
      return {choices: [{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({route:'sequence-library/align-collection/dna-alignment/review-regions',mode:'start'})}}]};
    });
    const client = {complete} as unknown as InferenceClient;
    const prompt = 'Retrieve sequences and then align them and review the conserved regions.';
    // Phase 1: the registry WITHOUT the review-regions handoff declaration.
    // The multi-hop path does not exist for the routing code to compose.
    const withoutHandoff = structuredClone(await discoverComponents(f.ctx));
    const alignment = withoutHandoff.components.find(component => component.id === 'dna-alignment')!;
    alignment.contract!.continuation!.destinations = [];
    const phaseOne = createSurfaceDiscovery(registry, async () => withoutHandoff);
    expect(await phaseOne.journey(prompt, '/splash', 'test', client)).toBeUndefined();
    expect(seen[0]).toContain('sequence-library/align-collection');
    expect(seen[0]).not.toContain('sequence-library/align-collection/dna-alignment/review-regions');
    // Phase 2: the SAME routing code with one compatible handoff declared.
    // The new path is unlocked by the declaration alone — zero routing edits.
    const phaseTwo = createSurfaceDiscovery(registry, async () => discoverComponents(f.ctx));
    const resolved = await phaseTwo.journey(prompt, '/splash', 'test', client);
    expect(resolved?.route.id).toBe('sequence-library/align-collection/dna-alignment/review-regions');
    expect(resolved?.route.components).toEqual(['sequence-library', 'dna-alignment', 'sequence-regions']);
    const installed = (await discoverComponents(f.ctx)).components;
    expect(resolved?.route.titles).toEqual(resolved!.route.components.map(id => installed.find(component => component.id === id)!.contract!.title));
    expect(resolved?.route.edges.map(edge => edge.id)).toEqual(['align-collection', 'review-regions']);
    expect(resolved?.route.edges[1]!.bindings).toEqual({alignmentHandoff: 'alignmentHandoff'});
    // The route-ID scheme: a single hop keeps its original source/edge
    // identity; a multi-hop name interleaves the intermediate components.
    expect(seen[1]).toContain('sequence-library/align-collection');
    expect(seen[1]).toContain('sequence-library/align-collection/dna-alignment/review-regions');
  } finally {
    await f.close();
  }
});
it('runs a bounded surface and contract read before the forced terminal intent', async () => {
  const f = await recordHarness();
  try {
    const requests: CompletionRequest[] = [];
    const replies = [
      { intent: 'discover', discovery: { tool: 'lookup_surfaces', query: 'paper ingestion' } },
      {
        intent: 'discover',
        discovery: { tool: 'component_catalogue', ids: ['paper-intake', 'gc-review'], section: 'inputs' },
      },
      { intent: 'answer', text: 'Paper Intake accepts a source for review.' },
    ];
    const client = {
      complete: vi.fn(),
      completeStream: vi.fn(async function* (request: CompletionRequest) {
        const i = requests.length;
        requests.push(structuredClone(request));
        yield {
          id: 'result',
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call' + i,
                    type: 'function',
                    function: { name: 'agent_intent', arguments: JSON.stringify(replies[i]) },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        };
      }),
    } as InferenceClient;
    const bridge = { getToolDefinitions: () => [], executeTool: vi.fn() };
    const scan = vi.fn(() => discoverComponents(f.ctx));
    const orchestrator = createAgentOrchestrator(
      client,
      bridge,
      { model: 'test' },
      { maxTurns: 1 },
      { surfaces: registry, componentDiscovery: scan },
    );
    const context = { labwares: [], eventSummary: '', availableVerbs: [] };
    const result = await orchestrator.run({
      context,
      prompt: 'Which workflow accepts a paper, and what are its inputs?',
      forceDraftTool: true,
    });
    expect(result.success).toBe(true);
    expect(requests).toHaveLength(3);
    for (const r of requests)
      expect(r.tool_choice).toEqual({ type: 'function', function: { name: 'agent_intent' } });
    expect(requests[0]?.messages[0]?.content).not.toContain(resolver.prefix);
    expect(requests[0]?.messages[0]?.content).not.toContain('Conversation Controller components');
    const last = requests[2]!;
    const resultText = last.messages.at(-1)!.content!;
    const contracts = JSON.parse(resultText).components;
    expect(contracts.map((c: { id: string }) => c.id)).toEqual(['paper-intake', 'gc-review']);
    expect(contracts[0]['contract.inputs']).toBeDefined();
    expect(contracts[0]).not.toHaveProperty('journeys');
    expect(last.tools![0]!.function.parameters.properties).not.toHaveProperty('discovery');
    expect(result.surfaceDecisions?.[0]?.contracts?.map((c) => c.id)).toEqual(['paper-intake', 'gc-review']);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(bridge.executeTool).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it('discovers a particular view of the run editor from the registry', () => {
  expect(resolver.navigation('Take us back to the plate view.')).toMatchObject({
    decision:{ids:['run-design'],unresolved:false},view:'plate'
  })
})
