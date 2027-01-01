import { createResolveSpineFromContext } from '../resolve/index.js';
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
  expect(protocol?.candidates).toEqual([]);
  expect(resolver.resolve({ ids: ['protocol-workbench'] }).missingIds).toEqual(['protocol-workbench']);
  const ambiguous = resolver.navigation('Take me to ingestion.')!;
  expect(ambiguous.decision).toMatchObject({ ids: ['ingestion', 'paper-intake'], unresolved: true });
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

it.each(['/','/splash','/runs/RUN-123/gc'])('uses one ordinary turn for questions, plans and explicit starts from %s',async originRoute=>{
  const f=await recordHarness();
  try {
    for(const [prompt,start] of [
      ['What can I import and review here?',false],
      ['Describe importing and reviewing papers. Only give me the plan.',false],
      ['Start in Sequence Library and then help me review.',true],
    ] as const){
      const reply=start?{intent:'workspace_action',action:{action:'open-surface',surface:'sequence-library'}}:{intent:'answer',text:'You can review a source before saving it.'};
      const client={
        complete:vi.fn(),
        completeStream:vi.fn(async function*(){
          yield {id:'result',choices:[{index:0,delta:{tool_calls:[{index:0,id:'call',type:'function',function:{name:'agent_intent',arguments:JSON.stringify(reply)}}]},finish_reason:'tool_calls'}]};
        }),
      } as InferenceClient;
      const orchestrator=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool:vi.fn()},{model:'test'},{maxTurns:1},{store:f.ctx.store,resolveSpine:createResolveSpineFromContext(f.ctx),surfaces:registry,componentDiscovery:()=>discoverComponents(f.ctx,{view:'contracts'})});
      const events:string[]=[];
      const context={labwares:[],eventSummary:'',availableVerbs:[],journeyThread:{originRoute,endpoint:'sequences' as const,threadId:'ordinary',messageId:'one'}};
      const result=await orchestrator.run({context,prompt,forceDraftTool:true,onEvent:event=>events.push(event.type)});
      expect(result.success,JSON.stringify(result)).toBe(true);
      expect(client.complete).not.toHaveBeenCalled();
      expect(client.completeStream).toHaveBeenCalledTimes(1);
      expect(events.includes('agent_action')).toBe(start);
    }
  }finally{await f.close()}
});
