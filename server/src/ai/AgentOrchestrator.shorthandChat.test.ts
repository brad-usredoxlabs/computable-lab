import { parseShorthandForChat } from "./shorthandChat.js";
import { permanentPrompt } from './universalPrompt.js';
/**
 * SHORTHAND-CHAT — the run-chat shorthand acceptance suite (RED-first).
 *
 * The run chat (surface `run-workspace`, forced `agent_intent` tool) moves from
 * "model composes event JSON" to "model emits scientist-intent shorthand": the
 * stubbed model emits ONLY an `event_shorthand` call carrying a scientist-intent
 * YAML document; the compiled event graph is produced ONLY by the frozen
 * deterministic pipeline and must be IDENTICAL to a direct compileScientistIntent
 * run on the same document + spine. A raw `event_graph` call on the run-chat
 * surface is REFUSED (re-ask demands shorthand, never compiled). A model payload
 * that fails Ajv is a MALFORMED MODEL OUTPUT: retry with bounded feedback, never repaired
 * in-place. The 422-class clarification round-trip rides the chat clarification
 * channel VERBATIM, and an answer folds back deterministically (splice → Ajv
 * re-parse → re-compile — no model call).
 *
 * Fixtures (AS-2: colocated here, NOT SPINE-6 MANIFEST entries):
 *   fixtures/shorthand-add-dmem.yaml          — the "add 100 uL DMEM to A1:A12" class
 *   fixtures/shorthand-ambiguous-material.yaml — the needs-clarification class
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createAgentOrchestrator } from './AgentOrchestrator.js';
import { selectSubmitCall } from './selectSubmitCall.js';
import { inferAgentIntent, coerceToAgentIntentArgs } from './coerceAgentIntent.js';
import { AGENT_INTENT_TOOL_DEF, AGENT_INTENT_TOOL_NAME, parseAgentIntentArgs } from './submitSuggestionTool.js';
import { createResolveSpineFromContext } from '../resolve/index.js';
import { createLabwareLookup } from './compiler/labwareLookup.js';
import { bindShorthandEventsToDeck, factRequestId, takeHeldShorthandIntent } from './shorthandChat.js';
import { parseScientistIntent } from '../compiler/scientistIntent/parseScientistIntent.js';
import { compileScientistIntent } from '../compiler/scientistIntent/compileScientistIntent.js';
import * as runChatbotCompileModule from './runChatbotCompile.js';
import type { AgentEvent, AgentRequest, CompletionRequest, CompletionResponse } from './types.js';

const FIXTURE_DIR = resolve(process.cwd(), 'src', 'ai', 'fixtures');
const ADD_DMEM_YAML = readFileSync(resolve(FIXTURE_DIR, 'shorthand-add-dmem.yaml'), 'utf-8');
const AMBIGUOUS_YAML = readFileSync(resolve(FIXTURE_DIR, 'shorthand-ambiguous-material.yaml'), 'utf-8');

/** Test seeds ONLY (repo rip-out rule: no shorthand/DMEM strings in src/). */
const SEED_RECORDS = [
  {
    recordId: 'LAB-plate-1',
    schemaId: 'https://computable-lab.com/schema/computable-lab/labware.schema.yaml',
    payload: { kind: 'labware', name: 'Plate', title: 'Plate', synonyms: ['plate'] },
  },
  {
    recordId: 'MAT-test-material-1',
    schemaId: 'https://computable-lab.com/schema/computable-lab/material.schema.yaml',
    payload: { kind: 'material', name: 'Test Reagent', title: 'Test Reagent', synonyms: ['test reagent'] },
  },
  {
    recordId: 'MAT-dmem-1',
    schemaId: 'https://computable-lab.com/schema/computable-lab/material.schema.yaml',
    payload: { kind: 'material', name: 'DMEM', title: 'DMEM', synonyms: ['dmem'] },
  },
];

function mockStore() {
  return {
    get: vi.fn(async () => null),
    getRecord: vi.fn(async (id: string) => SEED_RECORDS.find((r) => r.recordId === id) ?? null),
    list: vi.fn(async (filter?: { kind?: string }) =>
      SEED_RECORDS.filter((r) => !filter?.kind || r.payload.kind === filter.kind),
    ),
  };
}

function orchestratorDeps() {
  const store = mockStore();
  return {
    store: store as never,
    resolveSpine: createResolveSpineFromContext({ store: store as never }) as never,
    searchLabwareByHint: createLabwareLookup(store as never) as never,
  };
}

/** Scripted stub: yields one queued assistant turn per completeStream call. */
function stubModel(responses: Array<Record<string, unknown>>) {
  let call = 0;
  const captured: CompletionRequest[] = [];
  const completeStream = vi.fn(async function* (request: CompletionRequest) {
    captured.push(request);
    const spec = responses[Math.min(call, responses.length - 1)]!;
    call += 1;
    const delta: Record<string, unknown> = { role: 'assistant' };
    if (typeof spec.content === 'string') delta.content = spec.content;
    if (Array.isArray(spec.toolCalls)) {
      delta.tool_calls = spec.toolCalls.map((tc, i) => ({
        index: i,
        id: `call-${call}-${i}`,
        type: 'function',
        function: { name: tc.name, arguments: JSON.stringify(tc.args) },
      }));
    }
    const chunk = {
      id: `resp-${call}`,
      choices: [{
        index: 0,
        delta,
        finish_reason: Array.isArray(spec.toolCalls) ? 'tool_calls' : 'stop',
      }],
    } as unknown as CompletionResponse;
    yield chunk;
  });
  return {
    client: { complete: vi.fn(), completeStream },
    captured,
    callCount: () => completeStream.mock.calls.length,
  };
}

function shorthandCall(yaml: string) {
  return { name: AGENT_INTENT_TOOL_NAME, args: { intent: 'event_shorthand', shorthand: yaml } };
}

const RUN_CHAT_REQUEST = {
  prompt: 'add 100 uL of test reagent to A1:A12',
  surface: 'run-workspace' as const,
  forceDraftTool: true,
  context: {
    labwares: [{ labwareId: 'LAB-plate-1', labwareType: 'plate', name: 'Plate' }],
    eventSummary: 'No events yet.',
    vocabPackId: 'liquid-handling/v1',
    availableVerbs: ['add_material'],
    runId: 'RUN-shorthand-test',
  },
};

/** Project both the chat proposal and the direct compiler output to the graph
 *  identity: type + labware binding + details. eventId is Math.random-minted
 *  per compile (makeEventId) and provenance carries timestamps — both excluded;
 *  everything else must be IDENTICAL. */
function projectGraph(events: readonly unknown[]) {
  return events.map((raw) => {
    const e = raw as Record<string, unknown>;
    return {
      event_type: e.event_type ?? null,
      labwareId: e.labwareId ?? null,
      details: e.details ?? null,
    };
  });
}

async function directCompile() {
  const store = mockStore();
  const spine = createResolveSpineFromContext({ store: store as never });
  const doc = parseScientistIntent(ADD_DMEM_YAML);
  return compileScientistIntent(doc, {
    spine: spine as never,
    searchLabwareByHint: createLabwareLookup(store as never),
  });
}

/** The direct compile PLUS the chat seam's declared boundary repair (deck
 *  binding — the shorthand analogue of normalizeDraftLabwareRefs on the
 *  legacy path). The chat result must equal THIS: the deterministic graph is
 *  the compiler's, byte for byte; only labware labels provable against the
 *  sent deck are rewritten to deck ids, and scalar range tokens expanded. */
async function directCompileDeckBound() {
  const direct = await directCompile();
  return {
    outcome: direct.outcome,
    terminalArtifacts: {
      ...direct.terminalArtifacts,
      events: bindShorthandEventsToDeck(
        direct.terminalArtifacts.events as unknown as Array<Record<string, unknown>>,
        RUN_CHAT_REQUEST.context.labwares,
      ).events,
    },
  };
}

describe('SHORTHAND-CHAT — the run-chat shorthand path', () => {
  it('compiles the stubbed shorthand-only turn into the SAME bound graph the deterministic compiler produces', async () => {
    const compileSpy = vi.spyOn(runChatbotCompileModule, 'runChatbotCompile').mockResolvedValue({
      events: [], labwareAdditions: [], unresolvedRefs: [], diagnostics: [],
      terminalArtifacts: { events: [], directives: [], gaps: [] }, outcome: 'error',
    });
    const model = stubModel([{ toolCalls: [shorthandCall(ADD_DMEM_YAML)] }]);
    const events: AgentEvent[] = [];
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 2 },
      orchestratorDeps(),
    );

    const result = await orchestrator.run({ ...RUN_CHAT_REQUEST, onEvent: (e) => events.push(e) });
    compileSpy.mockRestore();

    expect(result.success).toBe(true);
    const direct = await directCompileDeckBound();
    expect(direct.outcome).toBe('complete');
    expect(result.events?.length).toBe(direct.terminalArtifacts.events.length);
    expect(projectGraph(result.events ?? [])).toEqual(projectGraph(direct.terminalArtifacts.events));
    // The shorthand rides the result VERBATIM — byte-identical to what was compiled.
    expect(result.shorthand).toBe(ADD_DMEM_YAML);
    // The legacy raw-events compile path never ran.
    expect(compileSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['delete event #6','delete'],
    ['set the duration on the last incubation to 2 minutes','update'],
    ['undo the last accepted batch','undo_batch'],
    ['drop my erroneous entry','delete'],
  ])('proposes a saved event change without appending events: %s',async(prompt,operation)=>{
    const model=stubModel([{toolCalls:[{name:AGENT_INTENT_TOOL_NAME,args:{intent:'event_edit',eventEdit:{operation:'delete',target:'evt-test'}}}]}])
    const orchestrator=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
      {model:'test-model',temperature:0.1,maxTokens:512},{maxTurns:2},orchestratorDeps())
    const result=await orchestrator.run({...RUN_CHAT_REQUEST,context:{...RUN_CHAT_REQUEST.context,eventGraphId:'EVG-test'},prompt})
    expect(result.savedEventEdit).toMatchObject({operation,graphId:'EVG-test'})
    expect(result.events?.length??0).toBe(0)
  })

  it('keeps questions when redo supplies an explicit empty action list',async()=>{
    const questions=[{id:'time',kind:'parameter',prompt:'Which duration?',options:[{id:'source',label:'Use source'}]},
      {id:'scope',kind:'general',prompt:'Where should this apply?'}]
    const call=shorthandCall('intentId: redo-step\nactions: []')
    const model=stubModel([{toolCalls:[{...call,args:{...call.args,clarificationRequests:questions}}]}])
    const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
      {model:'test-model'},{maxTurns:3},orchestratorDeps())
    const result=await agent.run({...RUN_CHAT_REQUEST,prompt:'Redo step 5, I saved the wrong time.'})
    expect(result.clarificationRequests?.map(q=>q.id)).toEqual(['time','scope'])
    expect(result.events).toEqual([])
    expect(model.callCount()).toBe(1)
  })

  it('carries NO shorthand key at all when the turn carries none (exactOptionalPropertyTypes)', async () => {
    const model = stubModel([{ toolCalls: [{ name: AGENT_INTENT_TOOL_NAME, args: { intent: 'deck_layout', variantId: 'manual_freeform' } }] }]);
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 2 },
      orchestratorDeps(),
    );
    const result = await orchestrator.run({ ...RUN_CHAT_REQUEST, prompt: 'switch to the freeform bench' });
    expect(result.success).toBe(true);
    expect('shorthand' in result).toBe(false);
  });

  it('REFUSES a raw event_graph call on the run-chat surface and re-asks demanding shorthand — the raw payload is never compiled', async () => {
    const compileSpy = vi.spyOn(runChatbotCompileModule, 'runChatbotCompile').mockResolvedValue({
      events: [], labwareAdditions: [], unresolvedRefs: [], diagnostics: [],
      terminalArtifacts: { events: [], directives: [], gaps: [] }, outcome: 'error',
    });
    const rawEvents = [{ event_type: 'add_material', details: { well: 'A1', material: 'invented', volumeUl: 999 } }];
    const model = stubModel([
      { toolCalls: [{ name: AGENT_INTENT_TOOL_NAME, args: { intent: 'event_graph', events: rawEvents } }] },
      { toolCalls: [shorthandCall(ADD_DMEM_YAML)] },
    ]);
    const events: AgentEvent[] = [];
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 3 },
      orchestratorDeps(),
    );

    const result = await orchestrator.run({ ...RUN_CHAT_REQUEST, onEvent: (e) => events.push(e) });
    compileSpy.mockRestore();

    // The refusal is visible and the re-ask carries the rewritten shorthand demand.
    expect(events.some((e) => e.type === 'status' && /shorthand/i.test(String(e.message ?? '')))).toBe(true);
    const reask = model.captured[1];
    expect(reask).toBeDefined();
    expect(JSON.stringify(reask.messages)).toMatch(/event_shorthand/);
    // What got accepted is the deterministic compile of the shorthand — never the model's raw events.
    expect(result.success).toBe(true);
    const direct = await directCompileDeckBound();
    expect(projectGraph(result.events ?? [])).toEqual(projectGraph(direct.terminalArtifacts.events));
    expect(JSON.stringify(result.events)).not.toMatch('invented');
    expect(compileSpy).not.toHaveBeenCalled();
  });

  it('DEFECT-1 (fix cycle 1): a REPEAT raw event_graph call is ALSO refused — the raw payload is never compiled, honest cannot-draft failure', async () => {
    const compileSpy = vi.spyOn(runChatbotCompileModule, 'runChatbotCompile').mockResolvedValue({
      events: [], labwareAdditions: [], unresolvedRefs: [], diagnostics: [],
      terminalArtifacts: { events: [], directives: [], gaps: [] }, outcome: 'error',
    });
    const rawEvents = [{ event_type: 'add_material', details: { well: 'A1', material: 'invented', volumeUl: 999 } }];
    const rawCall = { name: AGENT_INTENT_TOOL_NAME, args: { intent: 'event_graph', events: rawEvents } };
    const model = stubModel([
      { toolCalls: [rawCall] },
      { toolCalls: [rawCall] },
    ]);
    const events: AgentEvent[] = [];
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 3 },
      orchestratorDeps(),
    );

    const result = await orchestrator.run({ ...RUN_CHAT_REQUEST, onEvent: (e) => events.push(e) });
    compileSpy.mockRestore();

    // The refusal is TOTAL on a shorthand surface: BOTH raw calls refused (two
    // refusal status events), the turn ends with the honest cannot-draft
    // failure, and the legacy raw-events path (parseSubmitSuggestionArgs /
    // runChatbotCompile / termManifest classification) NEVER runs.
    const refusals = events.filter((e) => e.type === 'status' && /refused/i.test(String(e.message ?? '')));
    expect(refusals.length).toBe(2);
    expect(result.success).toBe(false);
    expect(String(result.error)).toMatch(/cannot draft/i);
    expect(result.events ?? []).toHaveLength(0);
    expect(JSON.stringify(result)).not.toMatch('invented');
    expect('termManifest' in result).toBe(false);
    expect(model.callCount()).toBe(2);
    expect(compileSpy).not.toHaveBeenCalled();
  });

  it('refuses a COERCED prose raw-events payload on the shorthand surface — the intent-inferred event_graph routes to the AS-4 refusal, the raw payload is never compiled', async () => {
    const compileSpy = vi.spyOn(runChatbotCompileModule, 'runChatbotCompile').mockResolvedValue({
      events: [], labwareAdditions: [], unresolvedRefs: [], diagnostics: [],
      terminalArtifacts: { events: [], directives: [], gaps: [] }, outcome: 'error',
    });
    const rawEvents = [{ event_type: 'add_material', details: { well: 'A1', material: 'invented', volumeUl: 999 } }];
    // COERCION-PINS (ruling A): the route the :217/:252 pins do NOT cover — the
    // model answers with the draft as PROSE JSON and NO tool call (the appliance's
    // tool-call parser is off). The prose-recovery leg runs: coerceDraftArgsFromContent
    // recovers the bare {events:[…]} object (AgentOrchestrator.ts:1909),
    // coerceToAgentIntentArgs INFERs the event_graph label (coerceAgentIntent.ts),
    // and that inferred label is what must then hit the AS-4 refusal arm
    // (AgentOrchestrator.ts:2317) — never the legacy raw-events compile. The stub's
    // single response repeats (stubModel clamps to the last spec), so the re-ask is
    // answered with the same prose raw events: the repeat refusal ends the turn
    // with the honest cannot-draft failure.
    const model = stubModel([{ content: JSON.stringify({ events: rawEvents }) }]);
    const events: AgentEvent[] = [];
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 3 },
      orchestratorDeps(),
    );

    const result = await orchestrator.run({ ...RUN_CHAT_REQUEST, onEvent: (e) => events.push(e) });
    compileSpy.mockRestore();

    // The prose-recovery leg ACTUALLY ran: the draft was parsed from content and
    // invoked AS agent_intent (intent inferred) — this is not a native tool call.
    expect(events.some((e) => e.type === 'status' && /Parsed the draft from the model's text/.test(String(e.message ?? '')))).toBe(true);
    // C2 CONTRACT PIN (L2-PROSE-SHORTHAND-SALVAGE-1): the recovery marker rides the
    // DECLARED `status` variant field in types.ts. The server writes the WHOLE
    // AgentEvent into the SSE `data:` frame, so the marker is on the wire. This
    // suite pins the SERVER wire event only; client-side consumption of the marker
    // lives under app/src/event-editor/right-pane/ai/. The RUNTIME assertion below
    // is the pin.
    const recoveryStatuses = events.filter(
      (e) => e.type === 'status' && /Parsed the draft from the model's text/.test(String(e.message ?? '')),
    );
    expect(recoveryStatuses.length).toBeGreaterThanOrEqual(1);
    for (const e of recoveryStatuses) {
      if (e.type !== 'status') continue;
      expect(e.recoveredFrom?.driver).toBe('fenced-json');
    }
    // C2 notes half is NOT pinned here: this leg ends in the honest cannot-draft
    // error return, which never merges `extraSubmissionNotes`, so `result.notes`
    // stays empty by design. The notes half is pinned where it IS reachable —
    // the forced-tool run path (recoveredFrom.test.ts).

    // The inferred event_graph hit the refusal on BOTH attempts: first call
    // refused + re-asked, repeat call refused again (>=1 refusal required; the
    // stubborn-model route produces exactly two).
    const refusals = events.filter((e) => e.type === 'status' && /refused/i.test(String(e.message ?? '')));
    expect(refusals.length).toBeGreaterThanOrEqual(1);
    expect(refusals.length).toBe(2);
    // The re-ask demands the shorthand document.
    const reask = model.captured[1];
    expect(reask).toBeDefined();
    expect(JSON.stringify(reask.messages)).toMatch(/event_shorthand/);
    // The REFUSAL is the diagnostic: the turn ends in the honest cannot-draft
    // failure, NEVER in the shorthand-schema "could not be repaired" message
    // (AgentOrchestrator.ts:2266) — the raw payload never reached the shorthand
    // parser either.
    expect(result.success).toBe(false);
    expect(String(result.error)).toMatch(/cannot draft/i);
    expect(String(result.error)).toMatch(/refused again/i);
    expect(String(result.error)).not.toMatch(/could not be repaired/);
    expect(String(result.error)).not.toMatch(/scientist-intent schema/);
    // Zero compiled events, and the raw payload never reached ANY compile path.
    expect(result.events ?? []).toHaveLength(0);
    expect(JSON.stringify(result)).not.toMatch('invented');
    expect('termManifest' in result).toBe(false);
    expect(compileSpy).not.toHaveBeenCalled();
    expect(model.callCount()).toBe(2);
  });

  it('an explicit intent:event_graph NATIVE call on the shorthand surface still routes to the AS-4 refusal (COERCION-PINS regression guard for the :217/:252 pins)', async () => {
    const compileSpy = vi.spyOn(runChatbotCompileModule, 'runChatbotCompile').mockResolvedValue({
      events: [], labwareAdditions: [], unresolvedRefs: [], diagnostics: [],
      terminalArtifacts: { events: [], directives: [], gaps: [] }, outcome: 'error',
    });
    const rawEvents = [{ event_type: 'add_material', details: { well: 'A1', material: 'invented', volumeUl: 999 } }];
    const rawCall = { name: AGENT_INTENT_TOOL_NAME, args: { intent: 'event_graph', events: rawEvents } };
    // The NATIVE route (explicit discriminator, no coercion): the stub's single
    // response repeats, so the re-ask is answered with the same raw call — the
    // refusal must be TOTAL, exactly as the :217/:252 pins hold it.
    const model = stubModel([{ toolCalls: [rawCall] }]);
    const events: AgentEvent[] = [];
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 3 },
      orchestratorDeps(),
    );

    const result = await orchestrator.run({ ...RUN_CHAT_REQUEST, onEvent: (e) => events.push(e) });
    compileSpy.mockRestore();

    // Routing is the refusal arm directly — no prose-coercion leg ran (the call
    // was native), and BOTH raw calls were refused.
    expect(events.some((e) => e.type === 'status' && /Parsed the draft from the model's text/.test(String(e.message ?? '')))).toBe(false);
    // C2 negative control: no recovery happened, so NO status event may carry the
    // marker. "Always present" must not be able to pass as a recovery receipt.
    expect(events.some((e) => e.type === 'status' && e.recoveredFrom !== undefined)).toBe(false);
    const refusals = events.filter((e) => e.type === 'status' && /refused/i.test(String(e.message ?? '')));
    expect(refusals.length).toBe(2);
    const reask = model.captured[1];
    expect(reask).toBeDefined();
    expect(JSON.stringify(reask.messages)).toMatch(/event_shorthand/);
    expect(result.success).toBe(false);
    expect(String(result.error)).toMatch(/cannot draft/i);
    expect(result.events ?? []).toHaveLength(0);
    expect(JSON.stringify(result)).not.toMatch('invented');
    expect(compileSpy).not.toHaveBeenCalled();
    expect(model.callCount()).toBe(2);
  });

  it('DEFECT-4 (fix cycle 1): a folded document that fails Ajv routes to the extraction-only fallback — the turn does not crash', async () => {
    const { holdShorthandIntent } = await import('./shorthandChat.js');
    const { deriveContextCacheKey } = await import('./systemPrompt.js');
    const key = deriveContextCacheKey('run-workspace' as never, RUN_CHAT_REQUEST.context as never);
    const heldDoc = parseScientistIntent(AMBIGUOUS_YAML);
    // A held document whose folded re-serialization CANNOT pass Ajv (a field
    // the wire schema forbids): the fold's final parse through
    // parseShorthandForChat must return null (the permitted extraction-only
    // fallback), never escape as a ScientistIntentValidationError crashing the
    // turn out of run(). SHORTHAND-COMP-2 note: the defect rides an
    // `unresolved[]` entry because the lift (Task 9) VERBATIM-copies unresolved
    // and scrubs unknown action-level noise — an action-level bogusField is
    // now normalized away (that is the lift's job), so the guard is pinned on
    // a defect the lift deliberately preserves.
    heldDoc.unresolved.push({ label: 'other thing', reason: 'x', bogusField: 'not-a-schema-field' } as never);
    holdShorthandIntent(key, {
      yaml: AMBIGUOUS_YAML,
      doc: heldDoc,
      clarifications: [{
        label: 'mystery goop',
        reason: 'the lab spine could not bind it',
        actionLocation: { actionIndex: 0, action: 'add_material', argument: 'material' },
      }],
    });

    const model = stubModel([{ toolCalls: [shorthandCall(ADD_DMEM_YAML)] }]);
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 2 },
      orchestratorDeps(),
    );
    const result = await orchestrator.run({
      ...RUN_CHAT_REQUEST,
      prompt: 'the test reagent',
      clarificationAnswers: [{
        requestId: 'unresolved-1',
        label: 'Test Reagent',
        ref: { id: 'MAT-test-material-1', kind: 'material' },
      }],
    });
    // No crash: the fold returned null and the permitted fallback ran — exactly
    // ONE extraction-only re-ask whose grounded context carries the held
    // shorthand + the answer. The accepted graph is the deterministic compile.
    expect(model.callCount()).toBe(1);
    expect(JSON.stringify(model.captured[0].messages)).toMatch('CLARIFICATION ANSWERS');
    expect(JSON.stringify(model.captured[0].messages)).toContain('Restore facts omitted from the draft');
    expect(JSON.stringify(model.captured[0].messages)).not.toContain('Keep every other action unchanged');
    expect(result.success).toBe(true);
    // L2-INTENTID-REDRAFT-1 (criterion 2): the fallback answer turn's result
    // shorthand carries the HELD identity (the held doc's intentId), not the
    // fresh id the model minted on the re-extracted blob (ADD_DMEM_YAML =
    // intentId: chat-add-dmem). This byte-exact pin predates the carry and
    // asserted the model's verbatim bytes; the carry contract (spec §2(b):
    // "the HELD identity wins") necessarily re-stamps ONLY the intentId —
    // the re-extracted actions are otherwise byte-stable (no action/
    // unresolved rewrite).
    expect(result.shorthand).toMatch('intentId: chat-add-mystery');
    expect(result.shorthand).not.toMatch('chat-add-dmem');
  });

  it('re-asks ONCE on a schema-invalid shorthand (MALFORMED MODEL OUTPUT) and compiles the corrected document', async () => {
    const invalidYaml = 'intentId: chat-add-dmem\nactions:\n  - action: vaporize\n';
    const model = stubModel([
      { toolCalls: [shorthandCall(invalidYaml)] },
      { toolCalls: [shorthandCall(ADD_DMEM_YAML)] },
    ]);
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 3 },
      orchestratorDeps(),
    );
    const result = await orchestrator.run({ ...RUN_CHAT_REQUEST });
    expect(result.success).toBe(true);
    expect(result.shorthand).toBe(ADD_DMEM_YAML);
    expect(model.callCount()).toBe(2);
    // The repair re-ask quotes the contract (origin-based, never substring-sniffing prose).
    expect(JSON.stringify(model.captured[1].messages)).toMatch(/scientist-intent/);
  });

  it('allows a third submission when diagnostics change and preserves the rejected versions', async () => {
    const drafts = [ADD_DMEM_YAML.replace('action: add_material','action: vaporize'),
      ADD_DMEM_YAML.replace('material: DMEM','material: []'), ADD_DMEM_YAML];
    const model = stubModel(drafts.map(yaml => ({toolCalls:[shorthandCall(yaml)]})));
    const orchestrator = createAgentOrchestrator(model.client,
      {getToolDefinitions:()=>[], executeTool:vi.fn()},
      {model:'test-model',temperature:0.1,maxTokens:512},{maxTurns:3},orchestratorDeps());
    const result = await orchestrator.run({...RUN_CHAT_REQUEST});
    expect(result.success).toBe(true);
    expect(model.callCount()).toBe(3);
    expect(result.shorthand).toBe(drafts[2]);
    expect(result.shorthandRejections?.map(r=>r.draft)).toEqual(drafts.slice(0,2));
    expect(model.captured[1]?.temperature).toBe(0);
    expect(JSON.stringify(model.captured[2]?.messages)).not.toContain('vaporize');
    expect(model.captured[2]?.messages.map(m=>m.role)).toEqual(['system','user']);
  });

  it('reports an honest failure when the shorthand is invalid a second time — never a repaired compile', async () => {
    const invalidYaml = 'intentId: bad\nactions:\n  - action: vaporize\n';
    const model = stubModel([
      { toolCalls: [shorthandCall(invalidYaml)] },
      { toolCalls: [shorthandCall(invalidYaml)] },
    ]);
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 3 },
      orchestratorDeps(),
    );
    const result = await orchestrator.run({ ...RUN_CHAT_REQUEST });
    expect(model.callCount()).toBe(2);
    expect(result.shorthandRejections).toHaveLength(2);
    expect(result.shorthandRejections?.[1]?.diagnostics.join(' ')).toContain('/actions/0/action');
    expect(result.shorthand).toBeUndefined();
    expect(result.success).toBe(false);
    expect(result.events ?? []).toHaveLength(0);
    expect(String(result.error)).toMatch(/Retry draft/);
  });

  it('the 422-class round-trip: needs-clarification rides the chat clarification channel VERBATIM', async () => {
    const model = stubModel([{ toolCalls: [shorthandCall(AMBIGUOUS_YAML)] }]);
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 2 },
      orchestratorDeps(),
    );
    const result = await orchestrator.run({ ...RUN_CHAT_REQUEST, prompt: 'add 50 uL of mystery goop to A1' });

    // The whole draft is held; the bar's facts ride through untouched.
    expect(result.success).toBe(true);
    expect(result.events ?? []).toHaveLength(0);
    const requests = result.clarificationRequests ?? [];
    expect(requests.length).toBeGreaterThan(0);
    const fact = requests[0]!;
    // SH-QA-1: the join id is CONTENT-keyed (factRequestId), not positional.
    expect(fact.id).toBe(factRequestId(fact.unresolvedFact!));
    expect(fact.query).toBe('mystery goop');
    expect(fact.options).toEqual([]);
    // The verbatim ScientistIntentUnresolvedFact rides along — the server minted
    // no labels/candidates beyond the join id.
    expect(fact.unresolvedFact?.label).toBe('mystery goop');
    expect(typeof fact.unresolvedFact?.reason).toBe('string');
    // The shorthand that produced the bar is carried for the edit affordance.
    expect(result.shorthand).toBe(AMBIGUOUS_YAML);
  });

  it('a clarification answer folds deterministically: splice → Ajv re-parse → re-compile, ZERO model calls', async () => {
    const model = stubModel([{ toolCalls: [shorthandCall(AMBIGUOUS_YAML)] }]);
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 2 },
      orchestratorDeps(),
    );
    const first = await orchestrator.run({ ...RUN_CHAT_REQUEST, prompt: 'add 50 uL of mystery goop to A1' });
    expect(first.clarificationRequests?.length).toBeGreaterThan(0);
    expect(model.callCount()).toBe(1);

    const second = await orchestrator.run({
      ...RUN_CHAT_REQUEST,
      prompt: 'the test reagent',
      clarificationAnswers: [{
        // SH-QA-1: answer with the minted CONTENT join id (the sole mint form
        // the server emits now; the legacy digits arm stays pinned as a
        // fallback in shorthandChat.cueCascade.test.ts).
        requestId: first.clarificationRequests![0].id,
        label: 'Test Reagent',
        ref: { id: 'MAT-test-material-1', kind: 'material' },
      }],
    });
    // The mandatory deterministic arm: the answer folded onto the HELD intent —
    // the model was never asked again.
    expect(model.callCount()).toBe(1);
    expect(second.success).toBe(true);
    expect(second.events?.length ?? 0).toBeGreaterThan(0);
    // The folded noun bound through the spine: the event carries the ANSWERED
    // label (the pipeline binds nouns as labels in event details, not record ids).
    const foldedEvent = (second.events ?? [])[0] as unknown as Record<string, unknown>;
    const foldedDetails = foldedEvent.details as Record<string, unknown>;
    expect(foldedDetails.material).toBe('Test Reagent');
    // The folded shorthand is what compiled — carried verbatim for the panel.
    expect(second.shorthand).toMatch('Test Reagent');
  });

  it('SH-QA-1 fold-leg ledger: a re-hold after a partial fold carries answeredSlots for the closed slot', async () => {
    // Two unbound slots: material + labware. Answer ONLY the material card
    // with a seeded label: the material slot resolves (closed → ledgered),
    // the labware slot still bars (legitimate re-ask, NOT ledgered). The
    // re-hold must carry the ledger so a later re-derived material fact is
    // dropped while the slot value stands.
    const yaml = `intentId: chat-two-slots
actions:
  - action: add_material
    labware: mystery plate
    material: mystery goop
    volumeUl: 50
    targetWells: [A1]
`;
    const model = stubModel([{ toolCalls: [shorthandCall(yaml)] }]);
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 2 },
      orchestratorDeps(),
    );
    const first = await orchestrator.run({ ...RUN_CHAT_REQUEST, prompt: 'add mystery goop to mystery plate at A1' });
    const requests = first.clarificationRequests ?? [];
    expect(requests.length).toBeGreaterThanOrEqual(2);
    const materialCard = requests.find((r) => r.unresolvedFact?.actionLocation?.argument === 'material')!;
    expect(materialCard).toBeDefined();

    const second = await orchestrator.run({
      ...RUN_CHAT_REQUEST,
      prompt: 'the test reagent',
      clarificationAnswers: [{ requestId: materialCard.id, label: 'Test Reagent' }],
    });
    expect(model.callCount()).toBe(1);
    // The labware slot still bars — the legitimate re-ask survives.
    const reasked = second.clarificationRequests ?? [];
    expect(reasked.some((r) => r.unresolvedFact?.actionLocation?.argument === 'labware')).toBe(true);
    expect(reasked.some((r) => r.unresolvedFact?.actionLocation?.argument === 'material')).toBe(false);

    // The re-hold carries the ledger for the CLOSED slot only.
    const { deriveContextCacheKey } = await import('./systemPrompt.js');
    const key = deriveContextCacheKey(RUN_CHAT_REQUEST.surface, RUN_CHAT_REQUEST.context);
    const reHeld = takeHeldShorthandIntent(key);
    expect(reHeld).not.toBeNull();
    expect(reHeld!.answeredSlots).toEqual([{ actionIndex: 0, argument: 'material', label: 'Test Reagent' }]);
    expect(reHeld!.clarifications.some((f) => f.actionLocation?.argument === 'material')).toBe(false);
  });

  it('the ONE forced tool grows exactly one new intent value with one shorthand arg', () => {
    const params = AGENT_INTENT_TOOL_DEF.function.parameters as {
      properties: { intent: { enum: string[] }; shorthand?: { type: string } };
    };
    expect(params.properties.intent.enum).toEqual([
      'event_graph', 'deck_layout', 'create_record', 'event_edit', 'protocol_edit',
      'workspace_action', 'run_execution', 'gc_review', 'protocol_method',
      'compose_workstate', 'compose_analysis',
      'query_workstate_history', 'event_shorthand',
      // QMS7-7 (DELIBERATE golden diff): compose_record_draft on the ONE forced tool.
      // MATRES-RECV (OQ-2 RATIFIED): compose_receiving on the SAME forced tool.
      'compose_record_draft',
      'compose_receiving',
      // MATRES-CHAIN (OQ-3(a) RATIFIED, DELIBERATE golden diff): compose_execute_chain.
      'compose_execute_chain',
      // SEQ-ANSWER (DELIBERATE golden diff): answer on the SAME forced tool.
      'answer',
    ]);
    expect(params.properties.shorthand?.type).toBe('string');
    const parsed = parseAgentIntentArgs({ intent: 'event_shorthand', shorthand: ADD_DMEM_YAML });
    expect(parsed.intent).toBe('event_shorthand');
    expect(parsed.shorthand).toBe(ADD_DMEM_YAML);
  });

  it('prose recovery recognises a shorthand payload through the coerceAgentIntent table (never guess)', () => {
    expect(inferAgentIntent({ intent: 'event_shorthand', shorthand: 'x' })).toBe('event_shorthand');
    expect(inferAgentIntent({ shorthand: 'x' })).toBe('event_shorthand');
    // events AND shorthand at once: ambiguous — never guess.
    expect(inferAgentIntent({ shorthand: 'x', events: [] })).toBeNull();
    expect(coerceToAgentIntentArgs({ shorthand: 'doc' })).toEqual({ shorthand: 'doc', intent: 'event_shorthand' });
  });

  it('a shorthand call is SUBSTANTIVE in the two-call tie-break (the 1955 first-match-wins precedent)', () => {
    const calls = [
      { function: { name: AGENT_INTENT_TOOL_NAME, arguments: JSON.stringify({ intent: 'create_record', records: [{ kind: 'material', name: 'x' }] }) } },
      { function: { name: AGENT_INTENT_TOOL_NAME, arguments: JSON.stringify({ intent: 'event_shorthand', shorthand: ADD_DMEM_YAML }) } },
    ];
    const selection = selectSubmitCall(calls);
    expect(selection.chosen).toBe(calls[1]);
    expect(selection.ignored[0]?.name).toBe(AGENT_INTENT_TOOL_NAME);
  });

  it('OQ3: a forced-draft shorthand turn with NO model configured says so LOUDLY and never silently event-compiles', async () => {
    const compileSpy = vi.spyOn(runChatbotCompileModule, 'runChatbotCompile').mockResolvedValue({
      events: [], labwareAdditions: [], unresolvedRefs: [], diagnostics: [],
      terminalArtifacts: { events: [], directives: [], gaps: [] }, outcome: 'error',
    });
    const model = stubModel([{ toolCalls: [shorthandCall(ADD_DMEM_YAML)] }]);
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { temperature: 0.1, maxTokens: 512 },
      { maxTurns: 2 },
      orchestratorDeps(),
    );
    const result = await orchestrator.run({ ...RUN_CHAT_REQUEST });
    compileSpy.mockRestore();
    expect(result.success).toBe(false);
    expect(String(result.error)).toMatch(/cannot draft/i);
    expect(model.callCount()).toBe(0);
    expect(compileSpy).not.toHaveBeenCalled();
  });

  it('OQ1 fallback: an answer with no 1:1 mapping falls back to ONE extraction-only re-ask carrying the held shorthand + answers as grounded context', async () => {
    const model = stubModel([
      { toolCalls: [shorthandCall(AMBIGUOUS_YAML)] },
      { toolCalls: [shorthandCall(ADD_DMEM_YAML)] },
    ]);
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 2 },
      orchestratorDeps(),
    );
    const first = await orchestrator.run({ ...RUN_CHAT_REQUEST, prompt: 'add 50 uL of mystery goop to A1' });
    expect(first.clarificationRequests?.length).toBeGreaterThan(0);

    // An answer the deterministic fold cannot map 1:1 (no label — free text).
    const second = await orchestrator.run({
      ...RUN_CHAT_REQUEST,
      prompt: 'the test reagent',
      clarificationAnswers: [{ requestId: 'unresolved-1', value: 'Test Reagent' }],
    });
    // The permitted fallback: exactly ONE re-ask, and its grounded context
    // carries the HELD shorthand + the answer. The model still only writes
    // shorthand — the accepted graph is the deterministic compile of it.
    expect(model.callCount()).toBe(2);
    const reask = model.captured[1];
    expect(JSON.stringify(reask.messages)).toMatch('mystery goop');
    expect(JSON.stringify(reask.messages)).toMatch('CLARIFICATION ANSWERS');
    expect(second.success).toBe(true);
    const direct = await directCompileDeckBound();
    expect(projectGraph(second.events ?? [])).toEqual(projectGraph(direct.terminalArtifacts.events));
  });

  it('the shorthand path omits termManifest explicitly (bait 9: no raw-draft classifier to disagree with; the client never re-derives)', async () => {
    const model = stubModel([{ toolCalls: [shorthandCall(ADD_DMEM_YAML)] }]);
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 2 },
      orchestratorDeps(),
    );
    const result = await orchestrator.run({ ...RUN_CHAT_REQUEST });
    expect(result.success).toBe(true);
    expect('termManifest' in result).toBe(false);
  });

  it('D1 pin: the compiler-draft return path surfaces material_ref on events (compiler is the emitter; wire is idempotent pass-through)', async () => {
    const compileSpy = vi.spyOn(runChatbotCompileModule, 'runChatbotCompile').mockResolvedValue({
      events: [], labwareAdditions: [], unresolvedRefs: [], diagnostics: [],
      terminalArtifacts: { events: [], directives: [], gaps: [] }, outcome: 'error',
    });
    const model = stubModel([{ toolCalls: [shorthandCall(ADD_DMEM_YAML)] }]);
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 2 },
      orchestratorDeps(),
    );
    const result = await orchestrator.run({ ...RUN_CHAT_REQUEST });
    compileSpy.mockRestore();

    expect(result.success).toBe(true);
    expect(result.events?.length).toBeGreaterThan(0);
    // The compiler emits material_ref on all add_material events (12/12 per
    // ruling SCIENCE-shorthand-materialref-l2t2650); the enrichDraftResultEvents
    // wire is an idempotent pass-through on this path. This pin proves the
    // compiler-draft return path surfaces material_ref.
    const firstDetails = (result.events?.[0] as Record<string, unknown>).details as Record<string, unknown>;
    expect(typeof firstDetails.material_ref).toBe('object');
  });

  it('L2-PROMPT2-SCIENCE-CHAIN-1: fold-path bind drives bindFoldPicksOntoCompile — material_ref carries record ref', async () => {
    const model = stubModel([{ toolCalls: [shorthandCall(AMBIGUOUS_YAML)] }]);
    const orchestrator = createAgentOrchestrator(
      model.client,
      { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 2 },
      orchestratorDeps(),
    );
    // FIRST run must HOLD the ambiguous intent: the deterministic fold arm
    // requires a held intent, else the second run takes the plain model path and
    // the bind call site (AgentOrchestrator.ts:1646) is never reached.
    const first = await orchestrator.run({ ...RUN_CHAT_REQUEST, prompt: 'add 50 uL of mystery goop to A1' });
    expect(first.clarificationRequests?.length).toBeGreaterThan(0);
    expect(model.callCount()).toBe(1);

    const second = await orchestrator.run({
      ...RUN_CHAT_REQUEST,
      prompt: 'the test reagent',
      clarificationAnswers: [{
        requestId: first.clarificationRequests![0].id,
        label: 'Test Reagent',
        ref: { id: 'MAT-test-reagent-1', kind: 'record' },
      }],
    });

    // ZERO new model calls => the deterministic fold arm ran => :1646 executed.
    expect(model.callCount()).toBe(1);
    expect(second.success).toBe(true);
    expect(second.events?.length).toBe(1);
    const details = (second.events![0] as unknown as Record<string, unknown>).details as Record<string, unknown>;
    const matRef = details.material_ref as Record<string, unknown>;
    // Real binder: material_ref is the ANSWERED record ref, not the draft mint.
    // Under M1 (bindFoldPicksOntoCompile stubbed) this stays a mint:/unbound.
    expect(matRef.kind).toBe('record');
    expect(matRef.id).toBe('MAT-test-reagent-1');
    expect(String(matRef.id)).not.toMatch(/^mint:/);
  });

  it('shorthand surface membership is DATA (config/drafting/shorthand-drafting.yaml), not a TS literal', async () => {
    const { loadShorthandDraftingPolicy, surfaceDraftsShorthand } = await import('./shorthandDrafting.js');
    const policy = loadShorthandDraftingPolicy();
    expect(policy?.surfaces).toContain('run-workspace');
    // ANSWER-CHANNEL 2026-10-31: the deck chat (/deck/:id) is event drafting on
    // the same universal pane and MUST fold too — it was silently on the
    // raw-events arm (this assertion used to pin the opposite).
    expect(surfaceDraftsShorthand('event-editor')).toBe(true);
    // AS-4: the raw-events code stays for surfaces not yet moved.
    expect(surfaceDraftsShorthand('protocol-builder')).toBe(false);
    expect(surfaceDraftsShorthand(undefined)).toBe(false);
  });
});


describe('project requirements',()=>{
  const yaml = `intentId: study-layout
actions:
  - action: add_material
    labware: Shelf plate
    material: Unknown blue
    volumeUl: 100
    targetWells: [A1]
  - action: add_material
    labware: Stock rack
    material: Unknown gold
    volumeUl: 100
    targetWells: [A1]`;
  async function run(use:'explore'|'design'|'validate'|undefined, text=yaml, preview=true, surface:'analysis'|'event-editor'='analysis') {
    const {projectUse}=await import('../agent-runtime/ScientificIntent.js');
    const call=shorthandCall(text);
    const model=stubModel([{toolCalls:[{...call,args:{...call.args,intendedUse:'explore'}}]}]);
    const orchestrator=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
      {model:'test-model',temperature:0.1,maxTokens:512},{maxTurns:1},orchestratorDeps());
    const events:AgentEvent[]=[];
    const result=await orchestrator.run({...RUN_CHAT_REQUEST,surface,
      context:{labwares:[],eventSummary:'',availableVerbs:[],[projectUse]:{
        ...(preview?{preview:true as const}:{}),
        ...(use?{current:{intendedUse:use,source:'scientist' as const,originMessageId:'one'}}:{})
      }},onEvent:e=>events.push(e)});
    return {result,events};
  }
  it('distinguishes missing fields on separate materials in a project draft',async()=>{
    const {result}=await run('design',yaml.replaceAll('    volumeUl: 100','').replace('    targetWells: [A1]',''));
    const prompts=result.clarificationRequests?.filter(q=>q.clarifyControl).map(q=>q.prompt);
    expect(prompts).toEqual(expect.arrayContaining([
      expect.stringMatching(/^Unknown blue .*Which wells/),
      expect.stringMatching(/^Unknown blue .*How much/),
      expect.stringMatching(/^Unknown gold .*How much/),
    ]));
  });
  it('searches by pinned role descriptions before asking about a move',async()=>{
    const view = await import('../protocol/RunProtocolView.js');
    const {loadProtocolEquipment} = await import('./protocolEquipment.js');
    const recordId='PRT-move',revisionRef={id:'REV-move'};
    const protocol={recordId,payload:{steps:[{kind:'other',stepId:'s2',ordinal:2}],roles:{
      labwareRoles:[{roleId:'lw-vessel',description:'T25 flask'}],
      instrumentRoles:[{roleId:'eq-device',description:'Sample device'}],
    }}};
    const spy=vi.spyOn(view,'readRunProtocolView').mockResolvedValue({protocol,protocolId:recordId,revisionRef} as never);
    try {
      const context:AgentRequest['context']={...RUN_CHAT_REQUEST.context,labwares:[],availableVerbs:['move_labware'],
        attachedProtocol:{recordId,revisionRef,steps:[]}};
      await loadProtocolEquipment({} as never,'actor',context);
      const model=stubModel([{toolCalls:[shorthandCall(JSON.stringify({intentId:'move',
        actions:[{action:'move_labware',labware:'lw-vessel',instrument:'eq-device',from:'equipment',to:'bench'}]}))]}]);
      const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
        {model:'test-model'},{maxTurns:1},orchestratorDeps());
      const result=await agent.run({...RUN_CHAT_REQUEST,context,prompt:'implement step 2'});
      expect(result.shorthand).toContain('labware: T25 flask');
      expect(result.shorthand).toContain('instrument: Sample device');
      expect(result.clarificationRequests?.map(q=>q.query)).toEqual(expect.arrayContaining(['t25 flask','sample device']));
    } finally {spy.mockRestore()}
  });

  it.each(['analysis','run-workspace'] as const)('checks a pinned step from %s without a model call or a partial event', async (surface) => {
    const view = await import('../protocol/RunProtocolView.js');
    const {loadProtocolEquipment, protocolRequirements} = await import('./protocolEquipment.js');
    const {loadShorthandDraftingPolicy} = await import('./shorthandDrafting.js');
    const recordId = 'PRT-test', revisionRef = {id:'REV-test'}, roleId = 'eq-device';
    const step = {stepId:'step-1', ordinal:1, label:'Check device', kind:'incubate',
      intent:{materialNeeds:[{need:roleId}]}};
    const sourceText = 'Incubate 7 minutes in bench device at 23C';
    const protocol = {recordId,payload:{steps:[step],source:{ingestion:{candidateId:'CAN-test'}},
      roles:{instrumentRoles:[{roleId,description:'bench device'}]}}};
    const spy = vi.spyOn(view,'readRunProtocolView').mockResolvedValue({
      protocol,protocolId:recordId,revisionRef,sourceContext:{text:sourceText},
    } as never);
    try {
      const context: AgentRequest['context'] = {...RUN_CHAT_REQUEST.context, labwares:[], availableVerbs:['incubate'],
        attachedProtocol:{recordId,revisionRef,steps:[]},
        activeDeckScope:{runId:'RUN-shorthand-test',allowedSurfaces:['lawn'],allowedSlots:[],
          allowedLabwareIds:[],platformId:'manual',variantId:'manual_single_plate'}};
      const candidate = {payload:{steps:[{id:step.stepId,sourceText,actions:[{}]}]}};
      if(surface==='analysis'){
        delete context.attachedProtocol;
        delete context.activeDeckScope;
        context.availableVerbs=[];
        context.vocabPackId='general';
      }
      const services={store:{get:async()=>candidate},authorizationService:{canAccess:async()=>true},
        platformRegistry:{getDefaultVariant:()=>({sideLawn:{}}),getVariant:()=>({sideLawn:{}})}};
      const run = {kind:'run',localProtocolRefs:[{kind:'record',type:'protocol',id:recordId,revisionRef}]};
      const sources=[{recordId:context.runId!,revision:'pinned',placementSnapshot:run}];
      await loadProtocolEquipment(services as never,'actor',context,sources);
      expect(context.attachedProtocol?.recordId).toBe(recordId);
      if(surface==='analysis')expect(context.activeDeckScope).toBeUndefined();
      const pattern = loadShorthandDraftingPolicy()?.protocolStepRequest;
      for(const prompt of ['implement step 1 and change the settings','explain step 1','implement step 2']){
        expect(protocolRequirements(context,prompt,pattern)).toBeUndefined();
      }
      const model = stubModel([]);
      const orchestrator = createAgentOrchestrator(model.client, {getToolDefinitions:()=>[],executeTool:vi.fn()},
        {model:'test-model',temperature:0.1,maxTokens:512},{maxTurns:2},orchestratorDeps());
      const result = await orchestrator.run({...RUN_CHAT_REQUEST,surface,context,prompt:'implement step 1\n'});
      expect(model.callCount()).toBe(0);
      expect(result.alsoPlace).toEqual({surface:'lawn'});
      expect(result.shorthand).toContain('temperatureC: 23');
      expect(result.events ?? []).toEqual([]);
      // Existing candidates should use the same deterministic path as missing equipment.
      const initial = SEED_RECORDS.length;
      try {
        for (const suffix of ['A','B']) SEED_RECORDS.push({
          recordId:'EQP-DEVICE-'+suffix, schemaId:'https://computable-lab.com/schema/computable-lab/equipment.schema.yaml',
          payload:{kind:'equipment', name:'bench device', title:'bench device', synonyms:['bench device']},
        });
        const choice = await orchestrator.run({...RUN_CHAT_REQUEST,surface,context,prompt:'implement step 1'});
        expect(model.callCount()).toBe(0);
        expect(choice.clarificationRequests?.[0]?.kind).toBe('equipment');
        expect(choice.clarificationRequests?.[0]?.options?.length).toBeGreaterThan(0);
        expect(choice.recordCreations).toBeUndefined();
        expect(choice.shorthand).toContain('duration: 7 minutes');
        const request = choice.clarificationRequests![0]!
        const option = request.options![0]!
        const resumed = await orchestrator.run({...RUN_CHAT_REQUEST,surface,context,prompt:'Use bench device',
          clarificationAnswers:[{requestId:request.id,optionId:option.id,label:option.label,ref:option.ref!}]})
        expect(resumed.events?.[0]?.details).toMatchObject({duration:'7 minutes',temperature:{value:23}})
        expect(model.callCount()).toBe(0)
      } finally { SEED_RECORDS.splice(initial); }
    } finally { spy.mockRestore(); }
  });

  it.each([['', undefined], ['Off', 0], ['Medium', 4096], ['High', 16384], ['missing', -1]] as const)(
    'honors the selected chat thinking level %s', async (level, budget) => {
      const model = stubModel([{ toolCalls: [{ name: AGENT_INTENT_TOOL_NAME, args: { intent: 'answer', text: 'Ready' } }] }]);
      const agent = createAgentOrchestrator(model.client, { getToolDefinitions: () => [], executeTool: vi.fn() },
        { provider: 'openai-compatible', model: 'qwen-test', baseUrl: 'http://localhost',
          chatThinkingBudgets: { Off: 0, Medium: 4096, High: 16384 } }, { maxTurns: 1 }, orchestratorDeps());
      const result = await agent.run({ ...RUN_CHAT_REQUEST, chatThinkingLevel: level });
      if (budget === -1) {
        expect(result.success).toBe(false);
        expect(model.callCount()).toBe(0);
        return;
      }
      expect(result.success).toBe(true);
      expect(model.captured[0]?.enableThinking).toBe(budget === undefined ? undefined : !!budget);
      expect(model.captured[0]?.reasoning_budget_tokens).toBe(level ? budget || undefined : 1024);
      expect(model.captured[0]?.max_tokens).toBeUndefined();
    },
  );

  it.each([true, false])('reports progress and isolates live output (enabled=%s)', async (enabled) => {
    const sink = vi.fn();
    const inspect = vi.fn();
    const {captureRequest}=await import('./promptInspection.js');
    const { projectUse } = await import('../agent-runtime/ScientificIntent.js');
    const model = stubModel([{ toolCalls: [{ name: AGENT_INTENT_TOOL_NAME, args: { intent: 'answer', text: 'Ready' } }] }]);
    const events: AgentEvent[] = [];
    const generate = model.client.completeStream;
    const client = { ...model.client, async *completeStream(request: CompletionRequest) {
      captureRequest(request,JSON.stringify(request));
      for (let i = 0; i < 4; i++) {
        yield { id: 'stream', choices: [{ index: 0, delta: { reasoning_content: 'private fixture' }, finish_reason: null }] };
        await vi.advanceTimersByTimeAsync(1000);
      }
      await vi.advanceTimersByTimeAsync(6000);
      yield* generate(request);
    }};
    const agent = createAgentOrchestrator(client, { getToolDefinitions: () => [], executeTool: vi.fn() },
      { provider: 'openai-compatible', model: 'qwen-test', liveQwenOutput: enabled, baseUrl: 'http://localhost' },
      { maxTurns: 1 }, orchestratorDeps());
    vi.useFakeTimers();
    try {
      const result = await agent.run({ ...RUN_CHAT_REQUEST, surface: 'event-editor', onLocalModelOutput: sink, onPromptInspection:inspect,
        context: { labwares: [], eventSummary: '', availableVerbs: [], [projectUse]: { preview: true,examples:async()=>'Example text\n',priorDraft:'old draft' } },
        onEvent: e => events.push(e) });
      expect(inspect).toHaveBeenCalledTimes(enabled?1:0)
      if(enabled)expect(inspect.mock.calls[0]?.[0].sections.map((s:{source:string})=>s.source)).toEqual(
        expect.arrayContaining(['Universal prompt','Accepted editor state','Compiler contract','Corpus examples','Previous draft','User request']))
      expect(result.success).toBe(true);
      expect(model.captured[0]?.max_tokens).toBeUndefined();
      expect(events).toContainEqual({ type: 'status', message: 'Model is thinking · 3 updates… 3s' });
      expect(events).toContainEqual({ type: 'status', message: 'Waiting for more data (6s since last update)… 9s' });
      const transcript = sink.mock.calls.map(([fragment]) => fragment).join('');
      if (enabled) {
        expect(transcript).toContain('private fixture'.repeat(4));
        expect(transcript).toContain(AGENT_INTENT_TOOL_NAME);
        expect(transcript).toContain('Ready');
      } else expect(transcript).toBe('');
      expect(JSON.stringify([events, result])).not.toContain('private fixture');
      const count = events.length;
      await vi.advanceTimersByTimeAsync(6000);
      expect(events).toHaveLength(count);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([true, false])('handles blocking answer prose with project preview=%s', async (preview) => {
    const { projectUse } = await import('../agent-runtime/ScientificIntent.js');
    const text = [
      'I can draft this. Before I compile the layout, I need a few design decisions.',
      '',
      `1. Which position? (The library shows A1 [source:${'a'.repeat(64)}].)`,
      '2. Volume per well — please confirm what you want.',
      '',
      "Once you confirm these, I'll draft the layout.",
    ].join('\n');
    const model = stubModel([{ toolCalls: [{ name: AGENT_INTENT_TOOL_NAME, args: { intent: 'answer', text } }] }]);
    const agent = createAgentOrchestrator(model.client, { getToolDefinitions: () => [], executeTool: vi.fn() },
      { model: 'test-model' }, { maxTurns: 1 }, orchestratorDeps());
    const events: AgentEvent[] = [];
    const result = await agent.run({ ...RUN_CHAT_REQUEST, surface: 'analysis',
      context: { labwares: [], eventSummary: '', availableVerbs: [], [projectUse]: preview ? { preview: true } : {} },
      onEvent: e => events.push(e) });
    expect(model.callCount()).toBe(1);
    expect(result.success).toBe(true);
    if (preview) {
      expect(result.events).toEqual([]);
      expect(result.clarificationRequests).toMatchObject([
        { id: 'draft-question-1', origin: 'model', options: [], prompt: 'Which position? (The library shows A1.)' },
        { id: 'draft-question-2', origin: 'model', options: [], prompt: 'Volume per well — please confirm what you want.' },
      ]);
      expect(result.clarification?.id).toBe('draft-question-1');
      expect(events.some(e => e.type === 'text_delta')).toBe(false);
    } else {
      expect(result.clarificationRequests).toBeUndefined();
      expect(events).toContainEqual({ type: 'text_delta', delta: text });
    }
  });

  it.each(['/ingestion', '/project/STU-LAYOUT', '/lab/labware/new?prefillName=Old+item&journeyMap=old', '/settings', '/'])(
    'cold conversation discovers the library and restores design answers from %s',
    async (originRoute) => {
      const { recordHarness, create } = await import('../contracts/recordHarness.js');
      const { ChatTaskService } = await import('../agent-runtime/ChatTaskService.js');
      const { CreationJourneyCheckpoint } = await import('../ai-threads/CreationJourneyCheckpoint.js');
      const { loadDefaultSurfacesRegistry } = await import('../surfaces/surfaces.js');
      const { join } = await import('node:path');
      const f = await recordHarness();
      try {
        const actor = 'USR-CONTRACT',
          id = 'STU-LAYOUT',
          root = join(f.root, 'var', 'ai-threads');
        const study = await create(f.ctx, 'study', {
          kind: 'study',
          recordId: id,
          shortSlug: 'layout',
          title: 'Layout',
        });
        await f.ctx.authorizationService.ensureOwnerPolicy(study, actor);
        const before = await f.ctx.store.list({});
        const chat = () => new ChatTaskService(f.ctx, root);
        const binding = { endpoint: 'browser' as const, scope: id, threadId: 'cold-thread' };
        const page = (route: string, messageId: string) => ({
          labwares: [],
          eventSummary: '',
          availableVerbs: [],
          route: route.split('?')[0]!,
          ...(route.startsWith('/lab/') ? { candidate: 'Old item' } : {}),
          ...(route.startsWith('/project/')
            ? { studyId: id, recordId: id, activeTabKind: 'project-details' }
            : {}),
          journeyThread: { ...binding, messageId, originRoute: route },
        });
        const prose = originRoute === '/ingestion';
        const positionId = prose ? 'draft-question-1' : 'position';
        const model = stubModel([
          {
            toolCalls: [
              {
                name: AGENT_INTENT_TOOL_NAME,
                args: prose ? {
                  intent: 'answer',
                  text: "Before I compile the layout, I need a few decisions.\n\n1. Which position?\n2. Which volume?\n\nOnce you confirm these, I'll draft it.",
                } : {
                  intent: 'event_shorthand',
                  intendedUse: 'design',
                  clarificationRequests: [
                    { id: 'position', kind: 'well-selection', prompt: 'Which position?' },
                  ],
                },
              },
            ],
          },
          // A prose reply did not declare intended use. The follow-up draft must supply it.
          { toolCalls: [prose
            ? { name: AGENT_INTENT_TOOL_NAME, args: { intent: 'event_shorthand', intendedUse: 'design', shorthand: yaml } }
            : shorthandCall(yaml)] },
        ]);
        const send = (
          prompt: string,
          context: import('./types.js').EditorContext,
          answers?: { requestId: string; value: string }[],
        ) => {
          const agent = createAgentOrchestrator(
            model.client,
            { getToolDefinitions: () => [], executeTool: vi.fn() },
            { model: 'test-model' },
            { maxTurns: 1 },
            { ...orchestratorDeps(), surfaces: loadDefaultSurfacesRegistry(f.ctx.schemaDir) },
          );
          const checkpoints = new CreationJourneyCheckpoint(root, f.ctx.store);
          return chat().run(
            actor,
            prompt,
            'analysis',
            context,
            async (forward, _, effective) =>
              checkpoints.run(actor, prompt, 'analysis', effective!, (restored) =>
                agent.run({
                  prompt,
                  surface: 'analysis',
                  context: restored,
                  ...(forward ? { onEvent: forward } : {}),
                }),
              ),
            vi.fn(),
            answers,
          );
        };
        const first = await send(
          'Open the plate layout view and design an experiment using our library. Show Unknown blue on Shelf plate and Unknown gold on Stock rack.',
          page(originRoute, 'one'),
        );
        expect(first.clarificationRequests?.map((q) => q.id)).toEqual(prose ? [positionId, 'draft-question-2'] : [positionId]);
        const input = model.captured[0]!.messages;
        expect(input.filter((m) => m.role === 'user')).toHaveLength(1);
        expect(input.find((m) => m.role === 'user')?.content).toContain('plate-layout | event_shorthand');
        expect(input.find((m) => m.role === 'user')?.content).toContain('library-search');
        const { state } = (await chat().attach(actor, binding))!;
        const turn = {
          ...page(originRoute.startsWith('/project/') ? '/settings' : '/project/' + id, 'two'),
          agentTaskTurn: {
            conversationId: state.conversationId,
            taskId: state.activeTaskId!,
            expectedRevision: state.revision,
            purpose: 'revise' as const,
          },
        };
        const answer = () =>
          send('Use A1 with 100 uL of Unknown blue and 100 uL of Unknown gold.', turn, [
            { requestId: positionId, value: 'A1' },
            ...(prose ? [{requestId:'draft-question-2',value:'100 uL'}] : []),
          ]);
        const result = await answer();
        expect(result.requirementsReview?.requirements.map((r) => r.requiredFor)).toEqual(
          Array(4).fill('inventory-binding'),
        );
        expect(result.requirementsReview?.containers?.map((c) => c.label)).toEqual([
          'Shelf plate',
          'Stock rack',
        ]);
        expect(result.events).toEqual([]);
        expect((await answer()).requirementsReview).toEqual(result.requirementsReview);
        expect(model.callCount()).toBe(2);
        const saved = (await chat().attach(actor, binding))!.state;
        expect(saved.tasks).toHaveLength(1);
        expect(saved.tasks[0]?.composition).toBeUndefined();
        expect(saved.activeTaskId).toBe(state.activeTaskId);
        const task = saved.tasks[0]!;
        expect(await f.ctx.store.list({})).toEqual(before);
        expect(task.context.checkpoints).toBeUndefined();
        expect(task.actions).toEqual([]);
        expect(task.turns).toHaveLength(1);
        expect(task.turns![0]).toMatchObject({
          answers: [{ requestId: positionId, question: 'Which position?', value: 'A1' },
            ...(prose ? [{requestId:'draft-question-2',question:'Which volume?',value:'100 uL'}] : [])],
          scientificIntent: { intendedUse: 'design', source: 'model', originMessageId: prose ? 'two' : 'one' },
          delivery: { result: { requirementsReview: result.requirementsReview } },
        });
      } finally {
        await f.close();
      }
    },
    60000,
  );
  it.each([false,true])('restores the preview without a checkpoint or automatic inventory plan (workspace %s)', async(workspace)=>{
    const {recordHarness,create}=await import('../contracts/recordHarness.js');
    const {ChatTaskService}=await import('../agent-runtime/ChatTaskService.js');
    const {CreationJourneyCheckpoint}=await import('../ai-threads/CreationJourneyCheckpoint.js');
    const {join}=await import('node:path');
    const f=await recordHarness();
    try{
      const actor='USR-CONTRACT',id='STU-LAYOUT',root=join(f.root,'var','ai-threads');
      const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'layout',title:'Layout'});
      await f.ctx.authorizationService.ensureOwnerPolicy(study,actor);
      const chat=new ChatTaskService(f.ctx,root);
      const binding={endpoint:'browser' as const,scope:id,threadId:'layout-thread'};
      const context={labwares:[],eventSummary:'',availableVerbs:[],
        ...(workspace ? {route:'/lab/labware/new'} : {studyId:id,recordId:id,activeTabKind:'project-details'}),
        journeyThread:{...binding,messageId:'layout-one',originRoute:workspace?'/lab/labware/new?journeyMap=old':'/project/'+id}};
      const call=shorthandCall(yaml);
      const model=stubModel([{toolCalls:[{...call,args:{...call.args,intendedUse:'design'}}]}]);
      const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
        {model:'test-model',temperature:0.1,maxTokens:512},{maxTurns:1},orchestratorDeps());
      const checkpoints=new CreationJourneyCheckpoint(root,f.ctx.store);
      const prompt=RUN_CHAT_REQUEST.prompt;
      const result=await chat.run(actor,prompt,'analysis',context,async(forward,_,effective)=>
        checkpoints.run(actor,prompt,'analysis',effective!,restored=>agent.run({
          ...RUN_CHAT_REQUEST,surface:'analysis',context:restored,...(forward?{onEvent:forward}:{})})),vi.fn());
      expect(result.requirementsReview?.requirements).toHaveLength(4);
      expect(result.requirementsReview?.containers).toMatchObject([
        {label:'Shelf plate',mentions:[{contents:'Unknown blue',positions:['A1']}]},
        {label:'Stock rack',mentions:[{contents:'Unknown gold',positions:['A1']}]},
      ]);
      const restored=await new ChatTaskService(f.ctx,root).attach(actor,binding);
      expect(restored?.projection.turnPurpose).toBe('revise');
      expect(restored?.state.tasks[0]?.composition).toBeUndefined();
      if (workspace) expect(restored?.projection.originRoute).toBe('/lab/labware/new');
      expect(restored?.state.tasks[0]?.context.checkpoints).toBeUndefined();
      expect(restored?.state.tasks[0]?.chatTurn?.delivery?.result.requirementsReview).toEqual(result.requirementsReview);
      expect(restored?.state.tasks[0]?.actions).toEqual([]);
      const {projectUse}=await import('../agent-runtime/ScientificIntent.js');
      const state=restored!.state;
      const revision={...context,draftDeck:{messageId:workspace?'stale':'layout-one',step:1,containers:[
        {name:'Draft shelf',rows:8,columns:12,contents:['Blue'],focused:true,selection:['B2'],approved:true}
      ]},journeyThread:{...context.journeyThread,messageId:'layout-two'},
        agentTaskTurn:{conversationId:state.conversationId,taskId:state.activeTaskId!,expectedRevision:state.revision,purpose:'revise' as const}};
      const revise=vi.fn(async (_forward:unknown,_task:unknown,effective?:import('./types.js').EditorContext)=>{
        expect(effective?.[projectUse]?.priorDraft).toBe(result.shorthand);
        expect(effective?.draftDeck).toBeUndefined();
        const {buildVolatileContextMessage}=await import('./systemPrompt.js');
        const message=buildVolatileContextMessage(effective!);
        if(workspace) expect(message??'').not.toContain('Draft shelf');
        else {
          expect(message).toContain('Draft shelf');
          expect(message).toContain('"selection":["B2"]');
          expect(message).not.toContain('"approved":true');
        }
        return {success:true,notes:['Revision received.']};
      });
      await chat.run(actor,'Change the shelf plate label','analysis',revision,revise,vi.fn());
      expect(revise).toHaveBeenCalledOnce();
    }finally{await f.close()}
  },60000);
  it('keeps a deck design waiting for bindings while allowing exploration', async()=>{
    const {result}=await run('design',yaml,true,'event-editor');
    expect(result.events).toEqual([]);
    expect(result.proseDeliverable).toBeUndefined();
    expect(result.clarificationRequests).toHaveLength(4);
    expect(result.clarification?.prompt).toMatch(/^Event preview incomplete/);
    expect(result.requirementsReview?.requirements.map(r=>r.requiredFor)).toEqual(Array(4).fill('current-request'));
    expect(result.shorthand).toContain('Stock rack');
    const exploration=await run('explore',yaml,true,'event-editor');
    expect(exploration.result.proseDeliverable).toBe(true);
    expect(exploration.result.clarificationRequests).toBeUndefined();
  });
  it('defers two containers and two materials for planning without inventing events or asks',async()=>{
    const {result,events}=await run(undefined);
    expect(result.error).toBeUndefined();
    expect(result.requirementsReview?.requirements.map(r=>r.requiredFor)).toEqual(Array(4).fill('inventory-binding'));
    expect(result.events).toEqual([]);
    expect(result.clarificationRequests).toBeUndefined();
    expect(result.loopAskCounts).toBeUndefined();
    expect(result.shorthand).toContain('Stock rack');
    expect(events.some(e=>e.type==='text_delta'&&e.delta.includes('Shelf plate'))).toBe(true);
  });
  it('preserves all inventory questions for validation or outside the project preview',async()=>{
    for(const {result} of [await run('validate'),await run('design',yaml,false)]){
      expect(result.requirementsReview?.containers).toBeUndefined();
      expect(result.clarificationRequests?.length).toBe(4);
      expect(result.events).toEqual([]);
    }
  });
  it('keeps unresolved design inputs separate from inventory',async()=>{
    const {result}=await run('design',yaml.replace('    targetWells: [A1]\n',''));
    expect(result.requirementsReview?.requirements.some(r=>r.requiredFor==='inventory-binding')).toBe(true);
    expect(result.clarificationRequests?.map(q=>q.unresolvedFact?.actionLocation?.argument)).toEqual(['targetWells']);
  });
});

it('keeps the answers from a grouped project clarification through draft compilation', async () => {
  const {recordHarness,create}=await import('../contracts/recordHarness.js');
  const {ChatTaskService}=await import('../agent-runtime/ChatTaskService.js');
  const {CreationJourneyCheckpoint}=await import('../ai-threads/CreationJourneyCheckpoint.js');
  const {join}=await import('node:path');
  const f=await recordHarness();
  try {
    const actor='USR-CONTRACT', id='STU-ANSWERS', root=join(f.root,'var','ai-threads');
    const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'answers',title:'Answers'});
    await f.ctx.authorizationService.ensureOwnerPolicy(study,actor);
    const chat=new ChatTaskService(f.ctx,root);
    const binding={endpoint:'browser' as const,scope:id,threadId:'answers-thread'};
    const context={labwares:[],eventSummary:'',availableVerbs:[],
      journeyThread:{...binding,messageId:'one',originRoute:'/ingestion'}};
    const questions=[
      {id:'dilution-factor',kind:'parameter' as const,prompt:'What dilution factor should the left-to-right serial dilution use (e.g., 2-fold, 10-fold)?',options:[]},
      {id:'dilution-points',kind:'parameter' as const,prompt:'How many dilution steps (points) should the serial dilution span across the plate columns?',options:[]},
      {id:'library-column',kind:'general' as const,prompt:'Which column?',options:[]},
    ];
    await chat.run(actor,'Design a serial dilution draft','analysis',context,async()=>({success:true,clarificationRequests:questions}),vi.fn());
    const {state}=(await chat.attach(actor,binding))!;
    const turn={...context,journeyThread:{...context.journeyThread,messageId:'two',originRoute:'/project/'+id},
      agentTaskTurn:{conversationId:state.conversationId,taskId:state.activeTaskId!,expectedRevision:state.revision,purpose:'revise' as const}};
    const answers=[{requestId:'dilution-factor',value:'10-fold'},{requestId:'dilution-points',value:'8'},{requestId:'library-column',value:'1'}];
    const prompt='Use 10-fold for parameter. Use 8 for parameter. Use 1 for general.';
    const call=shorthandCall(`intentId: grouped-answers
actions:
  - action: serial_dilution
    labware: "Shelf plate"
    sourceWells: [A1]
    factor: 10
    points: 8
    volumeUl: 10`);
    const model=stubModel([{toolCalls:[{...call,args:{...call.args,intendedUse:'design'}}]}]);
    const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
      {model:'test-model'},{maxTurns:1},orchestratorDeps());
    const checkpoints=new CreationJourneyCheckpoint(root,f.ctx.store);
    const result=await chat.run(actor,prompt,'analysis',turn,async(forward,_,effective)=>
      checkpoints.run(actor,prompt,'analysis',effective!,restored=>agent.run({
        ...RUN_CHAT_REQUEST,prompt,surface:'analysis',context:restored,clarificationAnswers:answers,
        ...(forward?{onEvent:forward}:{})}),answers),vi.fn(),answers);
    expect(JSON.stringify(model.captured[0]?.messages)).toContain('Built-in draft format example only');
    expect(result.shorthand).toContain('factor: 10');
    expect(result.shorthand).toContain('points: 8');
    expect(result.shorthand).not.toContain('volumeUl:');
    const gaps=result.requirementsReview?.requirements.map(r=>r.location?.argument);
    expect(gaps).toContain('sourceWells');
    expect(gaps).not.toContain('factor');
    expect(gaps).not.toContain('points');
    const refreshed = (await chat.attach(actor,binding))!.state;
    await chat.run(actor,'Review the same draft','analysis',{
      ...turn,journeyThread:{...turn.journeyThread,messageId:'three'},
      agentTaskTurn:{...turn.agentTaskTurn,expectedRevision:refreshed.revision},
    },async (_forward,_instruction,effective) => {
      const {projectUse}=await import('../agent-runtime/ScientificIntent.js');
      expect(effective?.[projectUse]?.answerTurns?.[0]).toMatchObject(answers);
      return {success:true,notes:['Reviewed.']};
    },vi.fn());
  } finally {await f.close()}
},60000);

it('generates reviewable phases without executing tools in plan mode', async()=>{
  const {projectUse}=await import('../agent-runtime/ScientificIntent.js')
  const model=stubModel([])
  const executeTool=vi.fn()
  const client={...model.client, async *completeStream(input:CompletionRequest) {
    expect(input.tools).toBeUndefined()
    yield {id:'plan', choices:[{index:0,delta:{content:'{"steps":["Inspect project","Review findings"]}'},finish_reason:'stop' as const}]}
  }}
  const agent=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool},{model:'test-model',temperature:0.1,maxTokens:512},{maxTurns:1},orchestratorDeps())
  const result=await agent.run({...RUN_CHAT_REQUEST,surface:'analysis',prompt:'/plan Review the project',context:{labwares:[],eventSummary:'',availableVerbs:[],[projectUse]:{preview:true}}})
  expect(result.planTitles).toEqual(['Inspect project','Review findings'])
  expect(executeTool).not.toHaveBeenCalled()
})

it('saves a project plan through the browser conversation service and checkpoints clarification answers',async()=>{
  const {recordHarness,create}=await import('../contracts/recordHarness.js')
  const {ChatTaskService}=await import('../agent-runtime/ChatTaskService.js')
  const {AgentTaskRuntime}=await import('../agent-runtime/AgentTaskRuntime.js')
  const {join}=await import('node:path')
  const f=await recordHarness()
  try{
    const actor='USR-CONTRACT',id='STU-LAYOUT',root=join(f.root,'var','ai-threads')
    const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'layout',title:'Layout'})
    await f.ctx.authorizationService.ensureOwnerPolicy(study,actor)
    const binding={endpoint:'browser' as const,scope:id,threadId:'planned-thread'}
    const runtime=new AgentTaskRuntime(f.ctx,root,actor)
    const chat=new ChatTaskService(f.ctx,root)
    const page=(messageId:string)=>({labwares:[],eventSummary:'',availableVerbs:[],studyId:id,recordId:id,
      journeyThread:{...binding,messageId,originRoute:'/project/'+id}})
    const prompt='/plan Review documents'
    const model=stubModel([])
    const client={...model.client,async *completeStream(){
      yield {id:'p',choices:[{index:0,delta:{content:'{"steps":["Read","Summarize"]}'},finish_reason:'stop' as const}]}
    }}
    const agent=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool:vi.fn()},{model:'test-model'},{maxTurns:1},orchestratorDeps())
    await chat.run(actor,prompt,'analysis',page('one'),async(_forward,_,context)=>agent.run({prompt,surface:'analysis',context:context!}),vi.fn())
    const saved=await runtime.attach({binding})
    expect(saved.tasks[0]?.agentPlan?.steps).toHaveLength(2)
    const ref={conversationId:saved.conversationId,taskId:saved.activeTaskId!,purpose:'revise' as const,expectedRevision:saved.revision}
    await chat.run(actor,'Run phase 1 of my plan.\nRead','analysis',{...page('two'),agentTaskTurn:ref},async()=>({
      success:true,clarificationRequests:[{id:'title',prompt:'Which document?',kind:'general',menuProvider:'choice',options:[],origin:'model'}]
    }),vi.fn())
    const waiting=await runtime.get(saved.conversationId)
    expect(waiting.tasks[0]?.agentPlan?.steps[0]?.status).toBe('waiting')
    await chat.run(actor,'First','analysis',{...page('three'),agentTaskTurn:{...ref,expectedRevision:waiting.revision}},
      async()=>({success:true,notes:['Read']}),vi.fn(),[{requestId:'title',value:'First'}])
    const reviewed=await runtime.get(saved.conversationId)
    expect(reviewed.tasks[0]?.agentPlan?.steps[0]).toMatchObject({status:'review',messageId:'three'})
  } finally {await f.close()}
})

it('uses the latest authorized project correction on a different task without adding it to history',async()=>{
  const {recordHarness,create}=await import('../contracts/recordHarness.js')
  const {ChatTaskService}=await import('../agent-runtime/ChatTaskService.js')
  const {AgentTaskRuntime}=await import('../agent-runtime/AgentTaskRuntime.js')
  const {ChatCorpus}=await import('../corpus/ChatCorpus.js')
  const {contentHash}=await import('../revisions/RecordRevisionService.js')
  const {join}=await import('node:path')
  const f=await recordHarness()
  try{
    const actor='USR-CONTRACT',id='STU-LAYOUT',root=join(f.root,'var','ai-threads')
    const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'layout',title:'Layout'})
    await f.ctx.authorizationService.ensureOwnerPolicy(study,actor)
    const service=new ChatTaskService(f.ctx,root)
    const runtime=new AgentTaskRuntime(f.ctx,root,actor)
    const binding={endpoint:'browser' as const,scope:id,threadId:'examples'}
    const page=(messageId:string)=>({labwares:[],eventSummary:'',availableVerbs:[],studyId:id,recordId:id,
      journeyThread:{...binding,messageId,originRoute:'/project/'+id}})
    const prompt='Compare the project documents'
    await service.run(actor,prompt,'analysis',page('first'),async()=>({success:true,notes:['Discarded original']}),vi.fn())
    const saved=await runtime.attach({binding})
    const corpus=new ChatCorpus(f.ctx,root,actor)
    const target={conversationId:saved.conversationId,replyId:'first-reply'}
    const {example}=await corpus.preview(target)
    const review={...target,expectedRevision:0,title:'Compare documents',category:'corrected',notes:'Present disagreements separately',digest:contentHash(example)}
    await corpus.save(review)
    const model=stubModel([{toolCalls:[{name:AGENT_INTENT_TOOL_NAME,args:{intent:'answer',text:'Reviewed'}}]}])
    const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},{model:'test-model'},{maxTurns:1},orchestratorDeps())
    const send=(message:string)=>service.run(actor,prompt,'analysis',page(message),async(forward,_,context)=>agent.run({
      prompt,surface:'analysis',context:context!,onEvent:forward!
    }),vi.fn())
    await send('second')
    const captured=model.captured[0]!.messages
    const messages=captured.slice(0,captured.map(m=>m.role).lastIndexOf('user')+1)
    expect(messages.at(-1)?.content).toContain(review.notes)
    expect(JSON.stringify(messages.slice(0,-1))).not.toContain(review.notes)
    const task=(await runtime.get(saved.conversationId)).tasks.at(-1)!
    expect(task.chatTurn?.capture?.examples?.[0]).toMatchObject({revision:1,category:'corrected'})
    expect(JSON.stringify(task)).not.toContain(review.notes)
    await corpus.save({...review,expectedRevision:1,category:'regression'})
    await send('third')
    expect(JSON.stringify(model.captured.at(-1)?.messages)).not.toContain(review.notes)
  }finally{await f.close()}
})

it('uses the optional plan_work tool and reuses objectives after clarification',async()=>{
  const {recordHarness,create}=await import('../contracts/recordHarness.js')
  const {ChatTaskService}=await import('../agent-runtime/ChatTaskService.js')
  const {AgentTaskRuntime}=await import('../agent-runtime/AgentTaskRuntime.js')
  const {join}=await import('node:path')
  const f=await recordHarness()
  try{
    const actor='USR-CONTRACT',id='STU-LAYOUT',root=join(f.root,'var','ai-threads')
    const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'layout',title:'Layout'})
    await f.ctx.authorizationService.ensureOwnerPolicy(study,actor)
    const binding={endpoint:'browser' as const,scope:id,threadId:'planned-thread'}
    const runtime=new AgentTaskRuntime(f.ctx,root,actor)
    const chat=new ChatTaskService(f.ctx,root)
    const page=(messageId:string)=>({labwares:[],eventSummary:'',availableVerbs:[],studyId:id,recordId:id,
      journeyThread:{...binding,messageId,originRoute:'/project/'+id}})
    const prompt='Review the project and then summarize its findings'
    const steps=['Read the records','Report findings']
    const model=stubModel([
      {toolCalls:[{name:'plan_work',args:{steps:steps.map(title=>({title,check:'answer'}))}}]},
      {toolCalls:[{name:AGENT_INTENT_TOOL_NAME,args:{intent:'event_shorthand',clarificationRequests:[{id:'title',kind:'parameter',prompt:'Which document?'}]}}]},
      {toolCalls:[{name:AGENT_INTENT_TOOL_NAME,args:{intent:'answer',text:'Document one contains findings'}}]},
      {toolCalls:[{name:AGENT_INTENT_TOOL_NAME,args:{intent:'answer',text:'Summary'}}]}
    ])
    const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},{model:'test-model'},{maxTurns:1},orchestratorDeps())
    const emit=vi.fn()
    await chat.run(actor,prompt,'analysis',page('one'),async(onEvent,_,context)=>agent.run({prompt,surface:'analysis',context:context!,onEvent:onEvent!}),emit)
    const saved=await runtime.attach({binding})
    expect(saved.tasks[0]?.chatTurn?.capture?.workPlan).toEqual(steps)
    expect(saved.tasks[0]?.agentPlan).toBeUndefined()
    expect(saved.tasks[0]?.chatTurn?.capture?.objectiveChecks).toEqual(['answer','answer'])
    expect(model.captured[0]?.tools?.some(t=>t.function.name==='plan_work')).toBe(true)
    expect(JSON.stringify(model.captured[1]?.messages)).toContain('Read the records')
    const ref={conversationId:saved.conversationId,taskId:saved.activeTaskId!,purpose:'revise' as const,expectedRevision:saved.revision}
    await chat.run(actor,'First','analysis',{...page('two'),agentTaskTurn:ref},
      async(onEvent,_,context)=>agent.run({prompt:'First',surface:'analysis',context:context!,onEvent:onEvent!}),emit,[{requestId:'title',value:'First'}])
    const updated=await runtime.get(saved.conversationId)
    expect(updated.tasks[0]?.turns?.at(-1)?.capture?.workPlan).toEqual(steps)
    expect(model.callCount()).toBe(4)
    const objectives=updated.tasks[0]?.turns?.at(-1)?.capture?.objectives
    expect(objectives?.map(o=>o.examples?.map(ref=>ref.id))).toEqual([['builtin-inspect'],['builtin-summary']])
    expect(saved.tasks[0]?.chatTurn?.capture?.objectives?.[0]).toMatchObject({status:'waiting',examples:[{id:'builtin-inspect'}]})
    expect(JSON.stringify(model.captured[2]?.messages)).toContain('Demo plate')
    expect(JSON.stringify(model.captured[3]?.messages)).not.toContain('Demo plate')
    expect(JSON.stringify(model.captured[3]?.messages)).toContain('Two records match')
    expect(updated.tasks[0]?.turns?.at(-1)?.capture?.objectives?.map(o=>o.status)).toEqual(['answered','answered'])
    expect(JSON.stringify(model.captured[3]?.messages)).toContain('Document one contains findings')
    expect(emit.mock.calls.filter(([e])=>e.type==='text_delta').map(([e])=>e.delta)).toEqual(['Summary'])
    expect(JSON.stringify(model.captured[2]?.messages)).toContain('Read the records')
  } finally {await f.close()}
})

it.each(['project-details','deck'])('requests a tool-free graph review when expansion is blocked on %s',async(activeTabKind)=>{
  const {recordHarness,create}=await import('../contracts/recordHarness.js')
  const {ChatTaskService}=await import('../agent-runtime/ChatTaskService.js')
  const {join}=await import('node:path')
  const f=await recordHarness()
  const search=vi.spyOn(await import('../retrieval/DocumentChat.js'),'documentChat')
  try{
    const actor='USR-CONTRACT',id='STU-GRAPH'
    const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'graph',title:'Graph'})
    await f.ctx.authorizationService.ensureOwnerPolicy(study,actor)
    const chat=new ChatTaskService(f.ctx,join(f.root,'var','ai-threads'))
    search.mockResolvedValue({pins:[],evidence:{status:'available',documents:[
      {recordId:'doc',title:'Reference',passages:[{citationId:'s',excerpt:'Reference excerpt'}]}]}})
    const call=shorthandCall(JSON.stringify({intentId:'layout-review',actions:[
      {action:'serial_dilution',source:'rack',target:'plate',sourceWells:['A2','B2'],factor:7,points:3}
    ]}))
    const model=stubModel([{toolCalls:[{...call,args:{...call.args,intendedUse:'design'}}]},
      {content:JSON.stringify({blocked:'Missing context'})}])
    const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
      {model:'test-model'},{maxTurns:1},orchestratorDeps())
    const prompt='Design a layout with factor 7 and 3 points',route='/project/'+id
    const result=await chat.run(actor,prompt,'analysis',{
      labwares:['rack','plate'].map(labwareId=>({labwareId,name:labwareId,labwareType:'plate_96'})),
      eventSummary:'',availableVerbs:[],route,studyId:id,recordId:id,activeTabKind,
      journeyThread:{endpoint:'browser',scope:id,threadId:'graph-thread',messageId:'one',originRoute:route}
    },async(forward,_,effective)=>agent.run({prompt,surface:'analysis',context:effective!,...(forward?{onEvent:forward}:{})}),vi.fn())
    expect(result.requirementsReview?.graphDraft).toEqual({status:'blocked',reason:'Missing context'})
    if(activeTabKind==='deck'){
      expect(result.proseDeliverable).toBeUndefined()
      expect(result.clarificationNeeded).toContain('Event preview incomplete. Missing context')
    }
    expect(search.mock.calls.at(-1)?.[2]).toBe('serial dilution')
    expect(model.captured).toHaveLength(2)
    expect(model.captured[1]).not.toHaveProperty('tools')
    expect(JSON.stringify(model.captured[1]?.messages)).toContain('Reference excerpt')
    expect(result.events).toEqual([])
  }finally{search.mockRestore();await f.close()}
})

it('keeps stale browser history and unrelated answers out of a task prompt', async () => {
  const { committedChat } = await import('./warm/ChatWarmup.js');
  const { deriveContextCacheKey } = await import('./systemPrompt.js');
  const model = stubModel([{ toolCalls: [shorthandCall(ADD_DMEM_YAML)] }]);
  const agent = createAgentOrchestrator(
    model.client, { getToolDefinitions: () => [], executeTool: vi.fn() },
    { model: 'test-model', temperature: 0.1, maxTokens: 512 }, { maxTurns: 1 }, orchestratorDeps(),
  );
  const owner = { actor: 'user', conversationId: 'chat', access: 'acl', taskId: 'current',
    questionIds: ['width'], history: [] };
  const context = { ...RUN_CHAT_REQUEST.context, [committedChat]: owner };
  const key = deriveContextCacheKey('run-workspace', context);
  expect(deriveContextCacheKey('event-editor', context)).toBe(key);
  expect(deriveContextCacheKey('event-editor', { ...context, [committedChat]: { ...owner, taskId: 'old' } })).not.toBe(key);
  await agent.run({ ...RUN_CHAT_REQUEST, context, prompt: 'Update this draft',
    history: [{ role: 'user', content: 'stale-browser-transcript' }],
    clarificationAnswers: [{ requestId: 'old', label: 'stale-answer' }, { requestId: 'width', label: 'current-answer' }],
  });
  const messages = JSON.stringify(model.captured[0].messages);
  expect(messages).not.toMatch(/stale-browser-transcript|stale-answer/);
  expect(messages).toContain('current-answer');
});

it.each(['event-editor', 'run-workspace'] as const)('uses a shorter compiler-only prefix for authorized %s drafts', async surface => {
  const { committedChat } = await import('./warm/ChatWarmup.js');
  const model = stubModel([{ toolCalls: [shorthandCall(ADD_DMEM_YAML)] }]);
  const agent = createAgentOrchestrator(model.client,
    { getToolDefinitions: () => [], executeTool: vi.fn() },
    { model: 'test-model', temperature: 0.1, maxTokens: 512 }, { maxTurns: 1 }, orchestratorDeps());
  const context = { ...RUN_CHAT_REQUEST.context, eventSummary: 'accepted-state-marker',
    [committedChat]: { actor:'user', conversationId:'chat', access:'acl', taskId:'one', history:[] } };
  const build = agent.buildPrefixRequest!;
  const legacy = await build({ surface, context: RUN_CHAT_REQUEST.context, forceDraftTool: true });
  const compact = await build({ surface, context, forceDraftTool: true });
  expect(compact.messages[0]).toEqual({role:'system',content:permanentPrompt});
  expect(compact.messages).toEqual(legacy.messages);
  expect(compact.tools).toEqual(legacy.tools);
  expect(compact.tool_choice).toEqual(legacy.tool_choice);
  expect((await build({surface,context,forceDraftTool:false})).messages[0]).toEqual(compact.messages[0]);
  await agent.run({...RUN_CHAT_REQUEST,context,surface});
  const sent = model.captured[0]!.messages;
  expect(sent.filter(m=>m.role==='system')).toEqual([compact.messages[0]]);
  const turn = sent.find(m=>m.role==='user')?.content;
  expect(turn).toContain('accepted-state-marker');
  expect(turn).toContain('LAB-plate-1');
  expect(turn).toContain('event_shorthand');
  expect(turn).not.toContain('## Event Detail Schemas');
});

it('isolates interpretation, deterministic clarification, revision, repair and explanation in one task',async()=>{
  const { committedChat }=await import('./warm/ChatWarmup.js');
  const { projectUse }=await import('../agent-runtime/ScientificIntent.js');
  const { permanentPrompt }=await import('./universalPrompt.js');
  const question={id:'field',kind:'parameter',prompt:'Which value?'};
  const model=stubModel([
    {toolCalls:[{name:AGENT_INTENT_TOOL_NAME,args:{intent:'event_shorthand',clarificationRequests:[question]}}]},
    {toolCalls:[shorthandCall(ADD_DMEM_YAML.replace('action: add_material','action: rejected_verb'))]},
    {toolCalls:[shorthandCall(ADD_DMEM_YAML)]},
    {toolCalls:[{name:AGENT_INTENT_TOOL_NAME,args:{intent:'answer',text:'The proposal is pending.'}}]},
  ]);
  const executeTool=vi.fn();
  const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool},
    {model:'test-model'},{maxTurns:3},orchestratorDeps());
  const owner={actor:'user',conversationId:'chat',taskId:'isolation',access:'acl',history:[]};
  const context={...RUN_CHAT_REQUEST.context,[committedChat]:owner};
  const first=await agent.run({...RUN_CHAT_REQUEST,context:{...context,[projectUse]:{examples:async()=>'interpret-only-example\n'}}});
  expect(first.clarificationRequests?.[0]?.id).toBe('field');
  expect(model.callCount()).toBe(1);
  const job={kind:'revise' as const,turn:'second',revision:2,requestId:'request',original:'Original goal',
    answers:[{requestId:'field',question:question.prompt,value:'confirmed-value'}]};
  const second=await agent.run({...RUN_CHAT_REQUEST,context:{...context,
    [committedChat]:{...owner,job,questionIds:['field'],history:[{role:'assistant',content:'expired-response'}]},
    [projectUse]:{examples:async()=>'revision-only-example\n'}},
    clarificationAnswers:[{requestId:'field',value:'confirmed-value'}]});
  expect(second.success).toBe(true);
  const planning={goal:'Report',steps:['Report'],begin:()=> 'verified-outcome',
    objective:{title:'Report',check:'answer' as const,number:1}};
  await agent.run({...RUN_CHAT_REQUEST,prompt:'Report',context:{...context,[projectUse]:{planning}}});
  expect(model.callCount()).toBe(4);
  for (const req of model.captured) {
    expect(req.messages.map(m=>m.role)).toEqual(['system','user']);
    expect(req.messages[0]?.content).toBe(permanentPrompt);
  }
  const [initial,revision,repair,explanation]=model.captured.map(r=>JSON.stringify(r.messages));
  expect(initial).toContain('interpret-only-example');
  expect(revision).not.toMatch(/interpret-only-example|expired-response/);
  expect(revision).toContain('revision-only-example');
  expect(repair).not.toMatch(/revision-only-example|expired-response/);
  expect(repair).toContain('rejected_verb');
  expect(repair).toContain('confirmed-value');
  expect(repair).toContain('Original goal');
  expect(explanation).toContain('verified-outcome');
  expect(explanation).not.toMatch(/rejected_verb|confirmed-value|REJECTED|revision-only-example/);
  expect(model.captured[3]?.tools?.[0]?.function.parameters.properties).toMatchObject({intent:{enum:['answer']}});
  expect(executeTool).not.toHaveBeenCalled();
});

it('blocks an undeclared tool on a read-only objective before dispatch',async()=>{
  const {projectUse}=await import('../agent-runtime/ScientificIntent.js');
  const model=stubModel([{toolCalls:[{name:'mutate',args:{}}]}]);
  const executeTool=vi.fn();
  const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool},
    {model:'test-model'},{maxTurns:1},orchestratorDeps());
  const planning={goal:'Explain',steps:['Explain'],begin:()=> 'verified outcome',
    objective:{title:'Explain',check:'answer' as const,number:1}};
  const result=await agent.run({...RUN_CHAT_REQUEST,context:{...RUN_CHAT_REQUEST.context,[projectUse]:{planning}}});
  expect(result).toMatchObject({success:false,error:expect.stringContaining('outside the current job')});
  expect(executeTool).not.toHaveBeenCalled();
});

it('restores the named count after reload without carrying it to a replacement task with the same question ID', async()=>{
  const {committedChat}=await import('./warm/ChatWarmup.js');
  const {taskFacts}=await import('../agent-runtime/TaskFacts.js');
  const yaml=JSON.stringify({intentId:'scoped',actions:[
    {action:'add_material',material:'blue beads',labware:'Plate'},
    {action:'serial_dilution',labware:'Plate'}
  ]});
  const model=stubModel([{toolCalls:[shorthandCall(yaml)]},{toolCalls:[shorthandCall(yaml)]}]);
  const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
    {model:'test-model'},{maxTurns:3},orchestratorDeps());
  for(const [taskId,original,value] of [['old','Each well will have 30,000 blue beads.','47 uL'],['new','Review the layout.','51 uL']] as const){
    const stored=JSON.parse(JSON.stringify({taskId,prompt:original,chatTurn:{messageId:'first',sources:[]},
      turns:[{messageId:'reply',sources:[],answers:[{requestId:'size',question:'What volume per well should the dilution series use?',value}]}]}));
    const confirmed=[...taskFacts(stored).confirmed.values()];
    const result=await agent.run({...RUN_CHAT_REQUEST,prompt:'Use the size provided.',context:{...RUN_CHAT_REQUEST.context,
      [committedChat]:{actor:'user',conversationId:'shared',taskId,access:'acl',history:[],
        job:{kind:'revise',original,turn:'reply',revision:4,requestId:'request',confirmed}}}});
    expect(result.clarificationRequests?.length).toBeGreaterThan(0);
    const parsed=parseShorthandForChat(result.shorthand!);
    expect(parsed.actions[0]).not.toHaveProperty('volumeUl');
    expect(parsed.actions[1]).toMatchObject({volumeUl:parseInt(value)});
    if(taskId==='old') expect(parsed.actions[0]).toMatchObject({count:30000});
    else expect(parsed.actions[0]).not.toHaveProperty('count');
  }
  expect(model.callCount()).toBe(2);
});

it.each([undefined, 2000, 'resume'])('carries a pinned step volume into material clarification (model volume %s)',async volumeUl=>{
  const view=await import('../protocol/RunProtocolView.js')
  const {loadProtocolEquipment}=await import('./protocolEquipment.js')
  const recordId='PRT-amount', revisionRef={id:'REV-amount'}
  const sourceText='Add 2ml of blue dye'
  const payload={steps:[{kind:'add_material',stepId:'s4',ordinal:4,intent:{materialNeeds:[{need:'dye'}],
    constraints:[{class:'volume',bindingKind:'vendor_default',bound:{dimension:'volume',value:2,unit:'mL'}}]}}],
    roles:{materialRoles:[{roleId:'dye',description:'Blue dye'}]},source:{ingestion:{candidateId:'CAN-a'}}}
  const spy=vi.spyOn(view,'readRunProtocolView').mockResolvedValue({
    protocol:{recordId,payload},protocolId:recordId,revisionRef,sourceContext:{text:sourceText}
  } as never)
  try {
    const context:AgentRequest['context']={...RUN_CHAT_REQUEST.context,attachedProtocol:{recordId,revisionRef,steps:[]}}
    const candidate={payload:{steps:[{id:'s4',sourceText,actions:[{}]}]}}
    await loadProtocolEquipment({store:{get:async()=>candidate},authorizationService:{canAccess:async()=>true}} as never,'actor',context)
    const model=stubModel([{toolCalls:[shorthandCall(JSON.stringify({intentId:'amount',
      actions:[{action:'add_material',labware:'dish',material:'blue dye',volumeUl}]}))]}])
    const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
      {model:'test-model'},{maxTurns:1},orchestratorDeps())
    const clarificationAnswers: AgentRequest['clarificationAnswers'] = []
    if (volumeUl === 'resume') {
      const { holdShorthandIntent } = await import('./shorthandChat.js')
      const { deriveContextCacheKey } = await import('./systemPrompt.js')
      const yaml = JSON.stringify({intentId:'amount',actions:[{action:'add_material',labware:'dish',material:'blue dye'}],unresolved:[]})
      const fact = {label:'blue dye',reason:'unknown-noun',actionLocation:{actionIndex:0,action:'add_material',argument:'material'}}
      holdShorthandIntent(deriveContextCacheKey(RUN_CHAT_REQUEST.surface,context), {
        yaml,doc:parseScientistIntent(yaml),clarifications:[fact],
      })
      clarificationAnswers.push({requestId:factRequestId(fact),label:'Test Reagent',ref:{id:'MAT-test-material-1',kind:'material'}})
    }
    const result=await agent.run({...RUN_CHAT_REQUEST,context,prompt:'implement step 4',clarificationAnswers})
    if (volumeUl === 'resume') expect(model.callCount()).toBe(0)
    expect(result.shorthand).toContain('volumeUl: 2000')
    expect(result.notes?.join(' ')).toContain(sourceText)
    expect(result.notes?.join(' ')).not.toContain('Demoted unstated quantity')
    expect(result.clarificationRequests?.map(q=>q.query)).not.toContain('volumeul')
  } finally {spy.mockRestore()}
})

it('keeps the vendor ref and local name across return to a single-address placement',async()=>{
  const {holdShorthandIntent}=await import('./shorthandChat.js')
  const {deriveContextCacheKey}=await import('./systemPrompt.js')
  const context:AgentRequest['context']={...RUN_CHAT_REQUEST.context,
    labwares:[{...RUN_CHAT_REQUEST.context.labwares[0]!,addressing:{type:'single'},wellIds:['1']}],
    materialReturn:{materialId:'MAT-test-material-1',materialRevision:'m',productId:'VPR-blue',productRevision:'p',
      checkpoint:{checkpointId:'c',endpoint:'event-editor',threadId:'thread'}}}
  const yaml=JSON.stringify({intentId:'returned',actions:[{action:'add_material',labware:'LAB-plate-1',material:'Test Reagent',volumeUl:50}],unresolved:[]})
  const fact={label:'Test Reagent',reason:'unknown-noun',actionLocation:{actionIndex:0,action:'add_material',argument:'material'}}
  holdShorthandIntent(deriveContextCacheKey(RUN_CHAT_REQUEST.surface,context),{yaml,doc:parseScientistIntent(yaml),clarifications:[fact]})
  const model=stubModel([])
  const store={...mockStore(),get:async(id:string)=>id==='VPR-blue'?{recordId:id,payload:{kind:'vendor-product',name:'Blue 1%, tinted',material_ref:{id:'MAT-test-material-1'}}}:SEED_RECORDS.find(r=>r.recordId===id)??null}
  const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
    {model:'test-model'},{maxTurns:1},{...orchestratorDeps(),store:store as never})
  const result=await agent.run({...RUN_CHAT_REQUEST,context,prompt:'implement step 4',clarificationAnswers:[
    {requestId:factRequestId(fact),label:'Blue 1%, tinted',ref:{kind:'record',type:'vendor-product',id:'VPR-blue'}}]})
  expect(result.shorthand).toContain('material: Test Reagent')
  expect(result.clarificationRequests??[]).toEqual([])
  expect(result.events).toHaveLength(1)
  expect(JSON.stringify(result.events)).toContain('VPR-blue')
  expect(model.callCount()).toBe(0)
})

it('does not invent a target for a grid, unmatched placement, or explicit selection',async()=>{
  const {withSingleTarget}=await import('./AgentOrchestrator.js')
  const doc=parseScientistIntent(JSON.stringify({intentId:'target',actions:[{action:'add_material',labware:'LAB-plate-1',material:'Blue'}],unresolved:[]}))
  const single={...RUN_CHAT_REQUEST.context.labwares[0]!,addressing:{type:'single' as const},wellIds:['1']}
  const context={...RUN_CHAT_REQUEST.context,labwares:[single]}
  expect(withSingleTarget(doc,context).actions[0]?.targetWells).toEqual(['1'])
  for(const row of [{...single,addressing:{type:'grid' as const}},{...single,labwareId:'other'},{...single,wellIds:['1','2']}]) {
    expect(withSingleTarget(doc,{...context,labwares:[row]})).toBe(doc)
  }
  const named = {...doc,actions:[{...doc.actions[0]!,labware:'labware1'}]}
  const placement = {...single,name:'Labware1'}
  expect(withSingleTarget(named,{...context,labwares:[placement]}).actions[0]?.targetWells).toEqual(['1'])
  expect(withSingleTarget(named,{...context,labwares:[placement,{...placement,labwareId:'other'}]})).toBe(named)
  doc.actions[0]!.targetWells=['A1']
  expect(withSingleTarget(doc,context)).toBe(doc)
})

it('retains the pinned volume and unique single address through a composition repair', async () => {
  const view = await import('../protocol/RunProtocolView.js')
  const {loadProtocolEquipment, requestedPassage, withProtocolVolume} = await import('./protocolEquipment.js')
  const recordId = 'PRT-blend', revisionRef = {id:'REV-blend'}
  const sourceText = 'Finish by adding 2 mls of DMEM with 10% Test Reagent'
  const material = 'DMEM plus 10% Test Reagent'
  const payload = {steps:[{kind:'add_material',stepId:'s6',ordinal:6,intent:{materialNeeds:[{need:'blend'}],
    constraints:[{class:'volume',bindingKind:'vendor_default',bound:{dimension:'volume',value:2,unit:'mL'}}]}}],
    roles:{materialRoles:[{roleId:'blend',description:material}]},source:{ingestion:{candidateId:'CAN-a'}}}
  const spy = vi.spyOn(view,'readRunProtocolView').mockResolvedValue({
    protocol:{recordId,payload},protocolId:recordId,revisionRef,sourceContext:{text:sourceText}
  } as never)
  try {
    const flask = {...RUN_CHAT_REQUEST.context.labwares[0]!,name:'T25 Flask',addressing:{type:'single' as const},wellIds:['1']}
    const context:AgentRequest['context'] = {...RUN_CHAT_REQUEST.context,labwares:[flask],attachedProtocol:{recordId,revisionRef,steps:[]}}
    const candidate = {payload:{steps:[{id:'s6',sourceText,actions:[{}]}]}}
    await loadProtocolEquipment({store:{get:async()=>candidate},authorizationService:{canAccess:async()=>true}} as never,'actor',context)
    const prompt = 'implement step 6.'
    const passage = requestedPassage(context,prompt,(await import('./shorthandDrafting.js')).loadShorthandDraftingPolicy()?.protocolStepRequest)
    expect(passage?.volumeUl).toBe(2000)
    const draft = (value:number) => JSON.stringify({intentId:'blend',actions:[{action:'add_material',labware:'T25 Flask',
      params:{composition:[{name:'DMEM',role:'solvent'},{name:'Test Reagent',role:'solute',concentration:{value,unit:'%'}}]}}]})
    const {parseShorthandForChat} = await import('./shorthandChat.js')
    const other = parseShorthandForChat(draft(20))
    expect(withProtocolVolume(other,passage)).toBe(other)
    const model = stubModel([
      {toolCalls:[shorthandCall(JSON.stringify({intentId:'blend',actions:[{action:'add_material',labware:'T25 Flask',material,volumeUl:2000}]}))]},
      {toolCalls:[shorthandCall(draft(10))]},
    ])
    const agent = createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
      {model:'test-model'},{maxTurns:2},orchestratorDeps())
    const result = await agent.run({...RUN_CHAT_REQUEST,context,prompt})
    expect(model.callCount()).toBe(2)
    expect(result.shorthand).toContain('volumeUl: 2000')
    expect(result.shorthand).toContain('targetWells:')
    expect(result.events?.[0]?.details).toMatchObject({
      volumeUl:2000,wells:['1'],labwareId:flask.labwareId,
      composition_snapshot:[{role:'solvent'},{role:'solute',concentration:{value:10,unit:'%'}}],
    })
  } finally { spy.mockRestore() }
})

it('offers the pinned formulation first for a role ID and rejects altered table amounts',async()=>{
  const view=await import('../protocol/RunProtocolView.js')
  const {loadProtocolEquipment,protocolFormulation,requestedPassage}=await import('./protocolEquipment.js')
  const {parseShorthandForChat}=await import('./shorthandChat.js')
  const recordId='PRT-colour',revisionRef={id:'REV-colour'},prompt='implement step 6'
  const material='Carrier plus 10% Dye',roleId='mat-colour-blend'
  const sourceText='Add 2 mL of Carrier with 10% Dye'
  const quote='Formulation: Carrier Plus 10% Dye\n\n1. 500 ml Carrier\n2. 50ml Dye'
  const table={title:'Formulation: Carrier Plus 10% Dye',sourceText:quote,rows:[{Component:'Carrier',Amount:'500 ml'},{Component:'Dye',Amount:'50ml'}]}
  const payload={steps:[{kind:'add_material',stepId:'s6',ordinal:6,intent:{materialNeeds:[{need:roleId}]}}],
    roles:{materialRoles:[{roleId,description:material}]},source:{ingestion:{candidateId:'CAN-a'}}}
  const spy=vi.spyOn(view,'readRunProtocolView').mockResolvedValue({
    protocol:{recordId,payload},protocolId:recordId,revisionRef,sourceContext:{text:'# '+quote+'\n6. '+sourceText}
  } as never)
  try {
    const context:AgentRequest['context']={...RUN_CHAT_REQUEST.context,attachedProtocol:{recordId,revisionRef,steps:[]}}
    const candidate={payload:{steps:[{id:'s6',sourceText,actions:[{}]}],tables:[table]}}
    const load=async()=>{
      await loadProtocolEquipment({store:{get:async()=>candidate},authorizationService:{canAccess:async()=>true}} as never,'actor',context)
      return requestedPassage(context,prompt,(await import('./shorthandDrafting.js')).loadShorthandDraftingPolicy()?.protocolStepRequest)
    }
    const yaml=JSON.stringify({intentId:'colour',actions:[{action:'add_material',labware:context.labwares[0]!.name,material:roleId}]})
    const doc=parseShorthandForChat(yaml)
    expect(protocolFormulation(doc,await load())).toEqual({name:material,quote,components:[
      {material:'Carrier',volume:{value:500,unit:'mL'}},{material:'Dye',volume:{value:50,unit:'mL'}}]})
    const model=stubModel([{toolCalls:[shorthandCall(yaml)]}])
    const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
      {model:'test-model'},{maxTurns:1},orchestratorDeps())
    const result=await agent.run({...RUN_CHAT_REQUEST,context,prompt})
    expect(result.success,JSON.stringify(result.shorthandRejections)).toBe(true)
    expect(result.clarificationRequests?.find(r=>r.kind==='material')).toMatchObject({protocolFormulationName:material,journey:{doors:expect.arrayContaining([expect.objectContaining({surface:'formulation-create'})])}})
    table.rows[0]!.Amount='99 ml'
    expect(protocolFormulation(doc,await load())).toBeUndefined()
  }finally{spy.mockRestore()}
})

it('uses a single placement address for a flask, tube, reservoir or custom one-location layout',async()=>{
 const {withSingleTarget}=await import('./AgentOrchestrator.js')
 const {savedDeckSummaries}=await import('./deckAddresses.js')
 const doc=parseScientistIntent(JSON.stringify({intentId:'one',actions:[{action:'add_material',labware:'Sample',material:'Blue'}]}))
 for(const [labwareType,addressing,id] of [
   ['flask_t25',{type:'single'},'1'],['tube',{type:'single'},'1'],['reservoir_1',{type:'single'},'1'],
   ['custom',{type:'linear',linearLabels:['port']},'port'],
   ['custom',{type:'grid',rowLabels:['A'],columnLabels:['1']},'A1'],
   ['custom',{type:'linear',linearLabels:['1','2']},undefined],
   ['custom',{type:'grid',rows:8,columns:12,rowLabels:['A'],columnLabels:['1']},undefined],
 ] as const){
   const labwares=savedDeckSummaries([{labwareId:'lw-1',name:'sample',labwareType,addressing}])
   const result=withSingleTarget(doc,{...RUN_CHAT_REQUEST.context,labwares})
   expect(result.actions[0]?.targetWells).toEqual(id?[id]:undefined)
 }
})

it('binds a saved protocol recipe in a fresh chat and retains the step volume beside redundant ingredients',async()=>{
 const view=await import('../protocol/RunProtocolView.js')
 const {loadProtocolEquipment,loadStepFormulation,requestedPassage,withProtocolVolume}=await import('./protocolEquipment.js')
 const {loadShorthandDraftingPolicy}=await import('./shorthandDrafting.js')
 const recordId='PRT-blue',revisionRef={id:'REV-blue'},prompt='implement step 6'
 const name='Carrier plus 10% Dye',title='Formulation: '+name
 const sourceText='Add 2 mls of Carrier with 10% Dye',quote=title+'\n1. 90 ml Carrier\n2. 10ml Dye'
 const payload={steps:[{kind:'add_material',stepId:'s6',ordinal:6,intent:{materialNeeds:[{need:'blend'}],
   constraints:[{class:'volume',bindingKind:'vendor_default',bound:{dimension:'volume',value:2,unit:'mL'}}]}}],
   roles:{materialRoles:[{roleId:'blend',description:name}]},source:{ingestion:{candidateId:'CAN-blue'}}}
 const spy=vi.spyOn(view,'readRunProtocolView').mockResolvedValue({
   protocol:{recordId,payload},protocolId:recordId,revisionRef,sourceContext:{text:quote+'\n6. '+sourceText}
 } as never)
 try{
   const context:AgentRequest['context']={...RUN_CHAT_REQUEST.context,attachedProtocol:{recordId,revisionRef,steps:[]},
     labwares:[{labwareId:'vessel',name:'Vessel',labwareType:'tube',addressing:{type:'single'}}]}
   const composition=['MAT-base','VPR-colour'].map((id,index)=>({component_ref:{kind:'record',type:index?'vendor-product':'material',id},role:'other',concentration:{value:index?10:90,unit:'% v/v',basis:'volume_fraction'}}))
   const inputs=[{material_ref:{id:'MAT-base'},quantity:{value:90,unit:'mL'}},{vendor_product_ref:{id:'VPR-colour'},quantity:{value:10,unit:'mL'}}]
   const records=[
     {recordId:'CAN-blue',payload:{kind:'vendor-protocol-candidate',steps:[{id:'s6',sourceText,actions:[{}]}],
       tables:[{title,sourceText:quote,rows:[{Component:'Carrier',Amount:'90 ml'},{Component:'Dye',Amount:'10ml'}]}]}},
     {recordId:'RCP-blue',payload:{kind:'recipe',name,input_roles:inputs,output_material_spec_ref:{id:'MSP-blue'},output:{composition}}},
     {recordId:'MSP-blue',payload:{kind:'material-spec',name,status:'proposed',formulation_kind:'defined_composition',formulation:{composition}}},
     {recordId:'MAT-base',payload:{kind:'material',name:'Carrier'}},
     {recordId:'VPR-colour',payload:{kind:'vendor-product',name:'Blue dye',synonyms:['Dye']}},
   ].map(r=>({...r,meta:{contentSha:'revision-'+r.recordId}}))
   const store={get:async(id:string)=>records.find(r=>r.recordId===id),list:async(filter:{kind:string})=>records.filter(r=>r.payload.kind===filter.kind)}
   let denied=''
   const ctx={store,authorizationService:{canAccess:async(_actor:string,_operation:string,record:{recordId:string})=>record.recordId!==denied}} as never
   async function load(){
     await loadProtocolEquipment(ctx,'actor',context)
     const pins:Array<{recordId:string;revision:string}>=[]
     await loadStepFormulation(ctx,'actor',context,prompt,pins)
     return pins.map(p=>p.recordId)
   }
   expect(await load()).toEqual(['RCP-blue','MSP-blue','MAT-base','VPR-colour'])
   const ingredients=[{material:'Carrier',role:'solvent'},{material:'Dye',role:'additive'}]
   for(const fields of [{composition:ingredients},{}]){
     const yaml=JSON.stringify({intentId:'blue',actions:[{action:'add_material',labware:'vessel',material:name,volumeUl:2000,...fields}]})
     const model=stubModel([{toolCalls:[shorthandCall(yaml)]}])
     const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},{model:'test-model'},{maxTurns:1},{...orchestratorDeps(),store:store as never})
     const result=await agent.run({...RUN_CHAT_REQUEST,context,prompt})
     expect(result.clarificationRequests??[]).toEqual([])
     expect(result.events?.[0]?.details).toMatchObject({volumeUl:2000,wells:['1'],material_spec_ref:{id:'MSP-blue'}})
     expect(result.shorthand).not.toContain('composition:')
     expect(result.notes?.join(' ')).not.toContain('Demoted')
   }
   // A second role participates but is not the addition. Require source evidence
   // before selecting the named recipe, and never infer a default volume here.
   payload.roles.materialRoles.unshift({roleId:'existing',description:'Original sample'})
   payload.steps[0]!.intent.materialNeeds.unshift({need:'existing'})
   const addition=records[0]!.payload.steps![0]!.actions[0]!
   expect(await load()).toEqual([])
   Object.assign(addition,{sourceText,material:name})
   expect(await load()).toEqual(['RCP-blue','MSP-blue','MAT-base','VPR-colour'])
   const multi=requestedPassage(context,prompt,loadShorthandDraftingPolicy()?.protocolStepRequest)
   expect(multi?.roleId).toBe('blend')
   expect(multi?.volumeUl).toBeUndefined()
   Object.assign(addition,{sourceText:'fabricated'})
   expect(await load()).toEqual([])
   payload.roles.materialRoles.shift()
   payload.steps[0]!.intent.materialNeeds.shift()
   denied='VPR-colour'
   expect(await load()).toEqual([])
   const passage=requestedPassage(context,prompt,loadShorthandDraftingPolicy()?.protocolStepRequest)
   const draft=(composition:unknown)=>parseScientistIntent(JSON.stringify({intentId:'blue',actions:[{action:'add_material',labware:'vessel',material:name,composition}]}))
   expect(withProtocolVolume(draft(ingredients),passage).actions[0]?.volumeUl).toBe(2000)
   expect(withProtocolVolume(draft([...ingredients].reverse()),passage).actions[0]?.volumeUl).toBeUndefined()
   denied=''
   inputs[0]!.quantity.value=89
   expect(await load()).toEqual([])
   inputs[0]!.quantity.value=90
   records.push({...records[1]!,recordId:'RCP-other'})
   expect(await load()).toEqual([])
 }finally{spy.mockRestore()}
})

it.each([true,false])('keeps compiler fields with conversational text, inline=%s',async inline=>{
  const {committedChat}=await import('./warm/ChatWarmup.js');
  const first=shorthandCall(AMBIGUOUS_YAML);
  const text='I haven’t verified the name yet.';
  const model=stubModel([{toolCalls:[{...first,args:{...first.args,...(inline?{text}:{})}}]},
    {toolCalls:[{name:AGENT_INTENT_TOOL_NAME,args:{intent:'answer',text}}]}]);
  const agent=createAgentOrchestrator(model.client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
    {model:'fixture'},{maxTurns:2},orchestratorDeps());
  const result=await agent.run({...RUN_CHAT_REQUEST,prompt:'Is there a match?',context:{...RUN_CHAT_REQUEST.context,
    [committedChat]:{actor:'user',conversationId:'chat',access:'acl',taskId:'one',history:[],
      job:{kind:'revise',turn:'next',revision:1,requestId:'r',original:'Prepare a draft',clarificationContext:{asked:'Which name?',open:[]}}}}});
  expect(result.error).toBeUndefined();
  expect(result.clarificationNeeded).toBe(text);
  expect(parseShorthandForChat(result.shorthand!).intentId).toBe('chat-add-mystery');
  expect(result.clarificationRequests?.length).toBeGreaterThan(0);
  expect(result.events).toEqual([]);
  expect(model.callCount()).toBe(inline?1:2);
  if(!inline)expect(model.captured[1]?.tools?.some(t=>t.function.name===AGENT_INTENT_TOOL_NAME)).toBeFalsy();
  if(!inline)expect(model.captured[1]?.messages.at(-1)).toMatchObject({role:'tool',content:expect.stringContaining('incomplete draft')});
});
