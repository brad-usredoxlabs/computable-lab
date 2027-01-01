import { afterEach, describe, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { createAgentOrchestrator } from './AgentOrchestrator.js';
import { AGENT_INTENT_TOOL_NAME } from './submitSuggestionTool.js';
import { MemoryRecordStore } from '../test-support/MemoryRecordStore.js';
import { createResolveSpineFromContext } from '../resolve/index.js';
import { createLabwareLookup } from './compiler/labwareLookup.js';
import type { CompletionRequest } from './types.js';

const wells = ['E4', 'E5', 'E6', 'F4', 'F5', 'F6'];
const action = { action: 'add_material', material: '1 mM clofibrate in DMSO', labware: 'plate1', volumeUl: 1, targetWells: wells };
const flat = { intentId: 'add-clofibrate-dmso-selected-wells', actions: [action] };
const structured = { ...flat, actions: [{ ...action, composition: [
  { material: 'clofibrate', role: 'solute', concentration: { value: 1, unit: 'mM' } },
  { material: 'DMSO', role: 'solvent' },
] }] };
const schema = (kind: string) => `https://computable-lab.com/schema/computable-lab/${kind}.schema.yaml`;
const material = (recordId: string, name: string, synonyms: string[] = []) => ({ recordId, schemaId: schema('material'), payload: { kind: 'material', name, synonyms } });
let serial = 0;

function harness(documents: unknown[], known: 'none' | 'solvent' | 'both' = 'none', maxTurns = 4) {
  const store = new MemoryRecordStore([
    { recordId: 'LAB-mixture-draft', schemaId: schema('labware'), payload: { kind: 'labware', name: 'plate1' } },
    ...(known !== 'none' ? [material('MAT-dmso', 'Dimethyl sulfoxide', ['DMSO'])] : []),
    ...(known === 'both' ? [material('MAT-clofibrate', 'Clofibrate')] : []),
  ]);
  const create = vi.spyOn(store, 'create'); const update = vi.spyOn(store, 'update');
  const captured: CompletionRequest[] = [];
  const completeStream = vi.fn(async function* (request: CompletionRequest) {
    const doc = documents[Math.min(captured.length, documents.length - 1)];
    captured.push(request);
    yield { id: `model-${captured.length}`, choices: [{ index: 0, finish_reason: 'tool_calls', delta: { role: 'assistant', tool_calls: [{
      index: 0, id: `call-${captured.length}`, type: 'function', function: { name: AGENT_INTENT_TOOL_NAME, arguments: JSON.stringify({ intent: 'event_shorthand', shorthand: stringify(doc) }) },
    }] } }] };
  });
  const orchestrator = createAgentOrchestrator(
    { complete: vi.fn(), completeStream } as never,
    { getToolDefinitions: () => [], executeTool: vi.fn(async () => { throw new Error('No tools may execute'); }) },
    { baseUrl: 'http://test.invalid', model: 'test-model', temperature: 0.1, maxTokens: 1024 },
    { maxTurns },
    { store, resolveSpine: createResolveSpineFromContext({ store }), searchLabwareByHint: createLabwareLookup(store) },
  );
  const request = {
    prompt: 'add 1ul of 1mM clofibrate in DMSO', surface: 'run-workspace' as const, forceDraftTool: true,
    context: { runId: `RUN-mixture-draft-${++serial}`, labwares: [{ labwareId: 'LAB-mixture-draft', labwareType: 'plate_96', name: 'plate1' }], selectedWells: wells, eventSummary: 'No events yet.', vocabPackId: 'liquid-handling/v1', availableVerbs: ['add_material'] },
  };
  return { orchestrator, request, completeStream, captured, store, create, update };
}
afterEach(() => vi.restoreAllMocks());

describe('omitted mixture composition is corrected before scientist clarification', () => {
  it('re-extracts the exact scalar shorthand, then clarifies the two component identities', async () => {
    const h = harness([flat, structured]); const result = await h.orchestrator.run(h.request);
    expect(h.completeStream).toHaveBeenCalledTimes(2);
    expect(result.success).toBe(true);
    expect(result.clarificationRequests?.map(card => card.query?.toLowerCase()).sort()).toEqual(['dmso', 'clofibrate'].sort());
    expect(result.clarificationRequests?.every(card => card.journey?.candidateLabel !== action.material)).toBe(true);
    expect(h.captured[1]!.messages.map(message => message.content).join('\n')).toContain('unrealized-mixture-blob-material');
    expect(h.captured[1]!.messages.some(message => message.role === 'tool' && message.tool_call_id === 'call-1')).toBe(true);
    expect(result.shorthand).toContain('concentration:');
    expect(h.create).not.toHaveBeenCalled(); expect(h.update).not.toHaveBeenCalled();
  });
  it('reuses DMSO, then folds the remaining pick without another model call and preserves all six wells', async () => {
    const h = harness([flat, structured], 'solvent'); const result = await h.orchestrator.run(h.request);
    expect(result.clarificationRequests?.map(card => card.query)).toEqual(['clofibrate']);
    h.store.records.set('MAT-clofibrate', material('MAT-clofibrate', 'Clofibrate'));
    const answered = await h.orchestrator.run({ ...h.request, prompt: 'Use Clofibrate', clarificationAnswers: [{
      requestId: result.clarificationRequests![0]!.id, optionId: 'MAT-clofibrate', label: 'Clofibrate',
      ref: { kind: 'record', id: 'MAT-clofibrate', type: 'material', label: 'Clofibrate' },
    }] });
    expect(h.completeStream).toHaveBeenCalledTimes(2);
    expect(answered.events).toHaveLength(6);
    expect(answered.clarificationRequests ?? []).toEqual([]);
    for (const event of answered.events as any[]) {
      expect(wells).toContain(event.details.well);
      expect(event.details.volume).toEqual({ value: 1, unit: 'uL' });
      expect(event.details.composition_snapshot.find((row: any) => row.role === 'solute').concentration).toEqual({ value: 1, unit: 'mM' });
    }
    expect(h.create).not.toHaveBeenCalled(); expect(h.update).not.toHaveBeenCalled();
  });
  it('compiles the corrected addition to six preview events when both identities are known', async () => {
    const h = harness([flat, structured], 'both'); const result = await h.orchestrator.run(h.request);
    expect(h.completeStream).toHaveBeenCalledTimes(2);
    expect(result.success).toBe(true); expect(result.events).toHaveLength(6);
    expect(h.create).not.toHaveBeenCalled(); expect(h.update).not.toHaveBeenCalled();
  });
  it('stops after one unsuccessful correction and never offers the whole phrase for creation', async () => {
    const h = harness([flat]); const result = await h.orchestrator.run(h.request);
    expect(h.completeStream).toHaveBeenCalledTimes(2);
    expect(result.success).toBe(false); expect(result.error).toMatch(/composition/i);
    expect(result.events ?? []).toEqual([]); expect(result.clarificationRequests ?? []).toEqual([]);
  });
  it('does not ask for correction when no model turn remains', async () => {
    const h = harness([flat], 'none', 1); const result = await h.orchestrator.run(h.request);
    expect(h.completeStream).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(false); expect(result.error).toMatch(/composition/i);
  });
  it('keeps an ordinary unknown material as an ordinary clarification', async () => {
    const h = harness([{ intentId: 'ordinary-material', actions: [{ ...action, material: 'unfamiliar reagent' }] }]);
    const result = await h.orchestrator.run(h.request);
    expect(h.completeStream).toHaveBeenCalledTimes(1);
    expect(result.clarificationRequests?.map(card => card.query)).toEqual(['unfamiliar reagent']);
  });
  it('corrects omitted target wells when the selection is supplied in editor context', async () => {
    const {targetWells: _omitted, ...withoutWells} = structured.actions[0]!;
    const h = harness([{...structured, actions:[withoutWells]}, structured], 'both');
    const result = await h.orchestrator.run(h.request);
    expect(h.completeStream).toHaveBeenCalledTimes(2);
    expect(result.events).toHaveLength(6);
    expect(result.clarificationRequests ?? []).toEqual([]);
  });
  it('retains a real wells question when the editor supplies no selection', async () => {
    const {targetWells: _omitted, ...withoutWells} = structured.actions[0]!;
    const h = harness([{...structured, actions:[withoutWells]}], 'both');
    const result = await h.orchestrator.run({...h.request, context:{...h.request.context, selectedWells:[]}});
    expect(h.completeStream).toHaveBeenCalledTimes(1);
    expect(result.clarificationRequests?.some(card=>card.unresolvedFact?.actionLocation?.argument==='targetWells')).toBe(true);
  });
  it('routes an ambiguous material through the same focused journey as an unknown material', async () => {
    const h = harness([structured], 'both');
    h.store.records.set('MAT-clofibrate-other',material('MAT-clofibrate-other','Clofibrate'));
    const result = await h.orchestrator.run(h.request);
    const card = result.clarificationRequests?.find(card=>card.unresolvedFact?.reason==='ambiguous-noun')!;
    expect(card).toBeDefined();
    expect(card.journey?.doors.some(door=>door.surface==='material-acquisition')).toBe(true);
    expect(h.completeStream).toHaveBeenCalledTimes(1);
    expect(result.events ?? []).toEqual([]);
  });
  it('reuses a saved preparation with formulation evidence without re-extracting it', async () => {
    const h = harness([flat]);
    const saved = material('MAT-saved-preparation',action.material);
    h.store.records.set(saved.recordId,{...saved,payload:{...saved.payload,formulation:{concentration:{value:1,unit:'mM'},solvent_ref:{kind:'record',id:'MAT-dmso'}}}});
    const result=await h.orchestrator.run(h.request);
    expect(h.completeStream).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(true);expect(result.events).toHaveLength(6);
  });
});
