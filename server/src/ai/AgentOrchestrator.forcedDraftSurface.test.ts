import { permanentPrompt } from './universalPrompt.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createAgentOrchestrator } from './AgentOrchestrator.js';
import { defaultScientistIntentVocabulary } from '../compiler/scientistIntent/vocabulary.js';
import type { CompletionRequest, InferenceClient, ToolBridge } from './types.js';
import type { AiSurface } from './systemPrompt.js';
import type { RecordEnvelope, RecordFilter, RecordStore } from '../store/types.js';

// ---------------------------------------------------------------------------
// Outbound-request capture (runCapture idiom copied from
// workstateComposeRules.test.ts:167-186; stubbed client, captured request)
// ---------------------------------------------------------------------------

function captureClient(): { client: InferenceClient; captured: () => CompletionRequest | null } {
  let captured: CompletionRequest | null = null;
  const completeStream = vi.fn(async function* (request: CompletionRequest) {
    captured = request;
    yield {
      id: 'resp-1',
      choices: [{
        index: 0,
        delta: { role: 'assistant', content: '{"events":[],"notes":[]}' },
        finish_reason: 'stop' as const,
      }],
    };
  });
  return { client: { complete: vi.fn(), completeStream }, captured: () => captured };
}

const toolBridge: ToolBridge = {
  getToolDefinitions: () => [],
  executeTool: vi.fn(),
};

const baseContext = {
  labwares: [],
  eventSummary: 'No events yet.',
  vocabPackId: 'liquid-handling/v1',
  availableVerbs: ['transfer'],
};

function stubStore(): RecordStore {
  return {
    list: vi.fn(async (_filter?: RecordFilter) => [] as RecordEnvelope[]),
  } as unknown as RecordStore;
}

/** Real run() -> the composed system message. `surface` absent-or-value
 *  (exactOptionalPropertyTypes — never `surface: undefined`). */
async function runSystem(surface?: AiSurface): Promise<string> {
  const { client, captured } = captureClient();
  const orchestrator = createAgentOrchestrator(
    client,
    toolBridge,
    { baseUrl: 'http://fake', model: 'test-model', temperature: 0.1, maxTokens: 512 },
    { maxTurns: 1, draftFlowMode: 'forced-tool' },
    { store: stubStore() },
  );
  await orchestrator.run({
    prompt: 'add 100 uL of test reagent to A1:A12',
    ...(surface ? { surface } : {}),
    forceDraftTool: true,
    context: baseContext,
  });
  const request = captured();
  expect(request).not.toBeNull();
  const system = request!.messages.find((m) => m.role === 'system');
  expect(system).toBeDefined();
  expect(system!.content).toBe(permanentPrompt);
  return request!.messages.find(m=>m.role==='user')!.content ?? '';
}

/** buildPrefixRequest (warm path) -> the composed system message. */
async function warmSystem(surface?: AiSurface): Promise<string> {
  const { client } = captureClient();
  const orchestrator = createAgentOrchestrator(
    client,
    toolBridge,
    { baseUrl: 'http://fake', model: 'test-model', temperature: 0.1, maxTokens: 512 },
    { maxTurns: 1, draftFlowMode: 'forced-tool' },
    { store: stubStore() },
  );
  const prefix = await orchestrator.buildPrefixRequest!({
    context: baseContext,
    forceDraftTool: true,
    ...(surface ? { surface } : {}),
  });
  const system = prefix.messages.find((m) => m.role === 'system');
  expect(system).toBeDefined();
  return system!.content ?? '';
}

describe('Universal system prompt and scoped compiler contract', () => {
  it.each(['event-editor','run-workspace','analysis'] as const)('keeps the warm prefix stable on %s', async surface=>{
    expect(await warmSystem(surface)).toBe(permanentPrompt);
    const current = await runSystem(surface);
    expect(current).not.toContain('## Event Detail Schemas');
    expect(current.includes(defaultScientistIntentVocabulary().contractBlock())).toBe(surface!=='analysis');
  });

  it('pin 4 [variant disclosure parity]: the shorthand variant is exported, carries the generated contractBlock EXACTLY ONCE, and its disclosed verb set equals the tool enum BOTH directions (bait #2)', async () => {
    const mod = await import('./AgentOrchestrator.js');
    const variant = (mod as Record<string, unknown>).FORCED_DRAFT_TOOL_INSTRUCTION_SHORTHAND;
    expect(typeof variant, 'the shorthand variant export is missing').toBe('string');
    const text = variant as string;
    const vocab = defaultScientistIntentVocabulary();
    const block = vocab.contractBlock();
    expect(text).toContain(block);
    expect(text.split(block).length - 1).toBe(1);
    // Same generated-verb derivation shorthandContractDisclosure.test.ts:63-78 uses
    // (bait 1 discipline: derived from vocab.toolActionEnum(), never typed-out names).
    const disclosed = text
      .split('\n')
      .filter((l) => (l.startsWith('- ') && l.includes(' — ')) || (l.startsWith('- ') && !l.includes(':')))
      .map((l) => l.slice(2).split(' — ')[0]!.trim())
      .filter((v) => /^[a-z_]+$/.test(v));
    const enumVerbs = vocab.toolActionEnum();
    const setE = new Set(enumVerbs);
    const onlyDisclosed = disclosed.filter((v) => !setE.has(v));
    const onlyEnum = enumVerbs.filter((v) => !new Set(disclosed).has(v));
    expect(onlyDisclosed, `variant discloses a verb outside the enum: ${onlyDisclosed.join(', ')}`).toEqual([]);
    expect(onlyEnum, `variant omits an enum verb: ${onlyEnum.join(', ')}`).toEqual([]);
    // The variant is what the deck surface actually composes.
    expect((await runSystem('run-workspace')).split(block)).toHaveLength(2);
  });

  it('pin 5 [literal hygiene]: AgentOrchestrator.ts source carries NO quoted surface-name literal (repeatEcho.test.ts:373 idiom)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src', 'ai', 'AgentOrchestrator.ts'), 'utf-8');
    expect(src).not.toMatch(/['"]workspace\.deck['"]/);
    expect(src).not.toMatch(/['"]event-editor['"]/);
    expect(src).not.toMatch(/surface\s*===?\s*['"]workspace\.deck['"]/);
    expect(src).not.toMatch(/surface\s*===?\s*['"]event-editor['"]/);
  });
});

it('offers intended use only in project chat, with the same tool for a warm and real request',async()=>{
  const {projectUse}=await import('../agent-runtime/ScientificIntent.js');
  const {client,captured}=captureClient();
  const orchestrator=createAgentOrchestrator(client,toolBridge,
    {baseUrl:'http://fake',model:'test-model',temperature:0.1,maxTokens:512},
    {maxTurns:1,draftFlowMode:'forced-tool'},{store:stubStore()});
  const context={...baseContext,[projectUse]:{current:{intendedUse:'document',source:'scientist',originMessageId:'turn-1'} as const}};
  const input={context,forceDraftTool:true,surface:'analysis' as const};
  const warm=await orchestrator.buildPrefixRequest!(input);
  expect(warm.tools?.[0]?.function.parameters.properties).toHaveProperty('intendedUse.enum',expect.arrayContaining(['explore','document','validate']));
  await orchestrator.run({...input,prompt:'Record yesterday’s observation'});
  expect(captured()?.tools).toEqual(warm.tools);
  expect(captured()?.messages.find(message=>message.role==='user')?.content).toContain('"intendedUse":"document"');
  const ordinary=await orchestrator.buildPrefixRequest!({...input,context:baseContext});
  expect(ordinary.tools?.[0]?.function.parameters.properties).not.toHaveProperty('intendedUse');
});
