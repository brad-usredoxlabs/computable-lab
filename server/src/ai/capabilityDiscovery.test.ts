import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { discoverComponents } from '../agent-runtime/ComponentCatalogue.js';
import { projectUse } from '../agent-runtime/ScientificIntent.js';
import { recordHarness } from '../contracts/recordHarness.js';
import { loadDefaultSurfacesRegistry } from '../surfaces/surfaces.js';
import { createAgentOrchestrator } from './AgentOrchestrator.js';
import { capabilityDiscovery } from './capabilityDiscovery.js';
import { documentEvidence } from './DocumentEvidence.js';
import { AGENT_INTENT_TOOL_DEF } from './submitSuggestionTool.js';
import { capabilityTool, discoveryPolicy, discoveryTools, queryInput } from './surfaceDiscovery.js';
import type { CompletionRequest, EditorContext, InferenceClient } from './types.js';

const surfaces = loadDefaultSurfacesRegistry(fileURLToPath(new URL('../../../schema', import.meta.url)));
const project: EditorContext = {
  labwares: [],
  availableVerbs: [],
  eventSummary: '',
  [projectUse]: { projectId: 'STU-demo', preview: true },
  [documentEvidence]: { status: 'available', documents: [] },
};
const allowed = discoveryTools.map((t) => t.function.name);
const menu = { context: project, tools: [AGENT_INTENT_TOOL_DEF], allowed, limit: discoveryPolicy.batchSize };

it('ranks the draft and the library independently of page and chat history', async () => {
  const prompt = 'Can you navigate to the plate layout view and design a serial dilution using our library?';
  const results = await Promise.all(
    ['/project/STU-demo', '/lab/labware/new', '/settings', '/'].map((route) =>
      capabilityDiscovery({ ...menu, context: { ...project, route } }).hints(prompt),
    ),
  );
  expect(new Set(results).size).toBe(1);
  expect(results[0]).toContain('plate-layout | event_shorthand');
  expect(results[0]).toContain('experiment-design');
  expect(results[0]).toContain('library-search');
  expect(results[0]).not.toContain('workspace-navigation');
});

it('never treats a forged project, validation request, or absent terminal as a design preview', async () => {
  const ids = ['plate-layout', 'library-search'];
  const forged = capabilityDiscovery({
    ...menu,
    context: {
      labwares: [],
      availableVerbs: [],
      eventSummary: '',
      studyId: 'STU-false',
      activeTabKind: 'project-details',
    },
  });
  expect((await forged.search({ ids })).matches).toEqual([]);
  for (const options of [
    { tools: [] },
    {
      context: {
        ...project,
        [projectUse]: {
          projectId: 'STU-demo',
          preview: true as const,
          current: { source: 'scientist' as const, intendedUse: 'validate' as const, originMessageId: 'm' },
        },
      },
    },
  ]) {
    const result = await capabilityDiscovery({ ...menu, ...options }).search({ ids });
    expect(result.matches.map((m) => m.id)).toEqual(['library-search']);
    expect(result.missingIds).toEqual(['plate-layout']);
  }
  expect(() => queryInput.parse({ query: 'anything', execute: true })).toThrow();
  expect(() => queryInput.parse({ query: ' ' })).toThrow();
  expect(() => queryInput.parse({ ids: Array(10).fill('foo') })).toThrow();
  expect((await capabilityDiscovery(menu).search({ query: 'zxwvu' })).matches).toEqual([]);
});

it('projects installed components only and respects the inspection allowlist', async () => {
  const f = await recordHarness();
  try {
    const all = structuredClone(await discoverComponents(f.ctx));
    const catalogue = vi.fn(async () => all);
    const filtered = capabilityDiscovery({ ...menu, catalogue, allowed: [capabilityTool.function.name] });
    expect((await filtered.search({ query: 'material acquisition' })).matches).toEqual([]);
    expect(catalogue).not.toHaveBeenCalled();
    const lookup = capabilityDiscovery({ ...menu, catalogue });
    const result = await lookup.search({ query: 'material acquisition' });
    expect(result.matches[0]).toMatchObject({ id: 'material-acquisition', tool: 'component_catalogue' });
    expect(result.executionAuthorized).toBe(false);
    expect(result.matches.length).toBeLessThanOrEqual(discoveryPolicy.batchSize);
    for (const query of ['resolve reagent', 'import vendor documents', 'find vendor product'])
      expect((await lookup.search({ query })).matches[0]?.id).toBe('material-acquisition');
    const combined = await lookup.search({
      query: 'Can you navigate to the plate layout view and design a serial dilution using our library?',
    });
    expect(combined.matches.map((m) => m.id).sort()).toEqual([
      'experiment-design',
      'library-search',
      'plate-layout',
    ]);
    expect((await lookup.search({ query: 'What can you do with this for me?' })).matches).toEqual([]);
    await lookup.search({ ids: ['paper-intake'] });
    expect(catalogue).toHaveBeenCalledTimes(1);
    all.components.find((c) => c.id === 'material-acquisition')!.availability.installed = false;
    expect(
      (await capabilityDiscovery({ ...menu, catalogue }).search({ ids: ['material-acquisition'] })).matches,
    ).toEqual([]);
  } finally {
    await f.close();
  }
});

it('makes a bounded discovery read before a forced intent and preserves the project schema', async () => {
  const requests: CompletionRequest[] = [];
  const replies = [
    { intent: 'discover', discovery: { tool: 'lookup_capabilities', query: 'plate layout' } },
    { intent: 'discover', discovery: { tool: 'lookup_capabilities', ids: ['library-search'] } },
    { intent: 'answer', text: 'Draft available for review.' },
  ];
  const client = {
    complete: vi.fn(),
    completeStream: vi.fn(async function* (request: CompletionRequest) {
      const i = requests.length;
      requests.push(structuredClone(request));
      yield {
        id: 'reply',
        choices: [
          {
            index: 0,
            finish_reason: 'tool_calls',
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
          },
        ],
      };
    }),
  } as InferenceClient;
  const bridge = { getToolDefinitions: () => [], executeTool: vi.fn() };
  const agent = createAgentOrchestrator(client, bridge, { model: 'test' }, { maxTurns: 1 }, { surfaces });
  const result = await agent.run({
    prompt: 'How can I sketch a plate layout?',
    context: project,
    surface: 'analysis',
    forceDraftTool: true,
  });
  expect(result.success).toBe(true);
  expect(requests).toHaveLength(3);
  expect(requests[0]?.messages.at(-1)?.content).toContain('plate-layout | event_shorthand');
  expect(JSON.parse(requests[1]!.messages.at(-1)!.content!).matches[0].id).toBe('plate-layout');
  expect(JSON.parse(requests[2]!.messages.at(-1)!.content!).executionAuthorized).toBe(false);
  expect(requests[2]?.tools?.[0]?.function.parameters.properties).toHaveProperty('intendedUse');
  expect(requests[2]?.tools?.[0]?.function.parameters.properties).not.toHaveProperty('discovery');
  expect(bridge.executeTool).not.toHaveBeenCalled();
});

it('keeps shared discovery available when installed contracts cannot be read', async () => {
  const lookup = capabilityDiscovery({
    ...menu,
    catalogue: async () => {
      throw Error('unavailable');
    },
  });
  const result = await lookup.search({ ids: ['plate-layout', 'journey-planning', 'material-acquisition'] });
  expect(result.componentStatus).toBe('unavailable');
  expect(result.matches.map((m) => m.id)).toEqual(['plate-layout']);
});

it('advertises only the experimental notes already supplied to the conversation', async () => {
  const request = { query: 'show my saved experiment notes' };
  expect((await capabilityDiscovery(menu).search(request)).matches.map((m) => m.id)).not.toContain(
    'experiment-notes',
  );
  const context = {
    ...project,
    recordFacets: [{ facet: 'experimentalNotes', fields: { title: 'private text' } }],
  };
  const result = await capabilityDiscovery({ ...menu, context }).search(request);
  expect(result.matches[0]?.id).toBe('experiment-notes');
  expect(JSON.stringify(result)).not.toContain('private text');
});

it('discovers an additional installed declaration and describes only the requested contract',async()=>{
  const f=await recordHarness();
  try {
    const catalogue=structuredClone(await discoverComponents(f.ctx));
    const template=catalogue.components.find(c=>c.availability.installed && c.contract && c.surface)!;
    const extra={...template,id:'fixture-report-reader',owner:'fixture-owner',
      contract:{...template.contract!,title:'Fixture report reader',version:'7.0',useWhen:['review fixture reports']}};
    catalogue.components.push(extra);
    const discovery=capabilityDiscovery({...menu,catalogue:async()=>catalogue});
    const found=await discovery.search({query:'review fixture reports'});
    expect(found.matches[0]).toMatchObject({id:extra.id,version:'7.0'});
    expect(found.matches[0]).not.toHaveProperty('prerequisites');
    expect(await discovery.describe(extra.id)).toMatchObject({status:'available',executionAuthorized:false,
      contract:{id:extra.id,version:'7.0',owner:extra.owner,prerequisites:template.contract!.prerequisites}});
    expect(await discovery.describe('not-installed')).toMatchObject({status:'no-match'});
    const filtered=capabilityDiscovery({...menu,catalogue:async()=>catalogue,allowed:['describe_tool']});
    expect(await filtered.describe(extra.id)).toMatchObject({status:'no-match'});
  } finally {await f.close()}
});
