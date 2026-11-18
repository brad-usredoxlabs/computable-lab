import {afterEach, expect, it, vi} from 'vitest';
import {recordHarness, create, BASE} from '../../contracts/recordHarness.js';
import {parseShorthandForChat, compileShorthandDeterministically, composeLabwareHintLookupWithDeck, shorthandResultFromCompile} from '../../ai/shorthandChat.js';
import {demoteUnstatedQuantities} from '../../ai/demoteUnstatedQuantities.js';
import {holdShorthandIntent, clearHeldShorthandIntent, factRequestId} from '../../ai/shorthandChat.js';
import {deriveContextCacheKey} from '../../ai/systemPrompt.js';
import {createAgentOrchestrator} from '../../ai/AgentOrchestrator.js';
import type {EditorContext} from '../../ai/types.js';

const roots: Array<Awaited<ReturnType<typeof recordHarness>>> = [];
afterEach(async () => {await Promise.all(roots.splice(0).map(root => root.close()));});
const deck = [{labwareId: 'plate', name: 'plate1', labwareType: 'plate_96'}];
const actions = [{action: 'aspirate', labware: 'plate1'}, {action: 'wash', labware: 'plate1', material: 'Contract buffer stock', cycles: 2}];
async function harness(withBuffer: boolean) {
  const h = await recordHarness(); roots.push(h);
  if (withBuffer) {
    await create(h.ctx, 'material', {kind: 'material', id: 'MAT-B', name: 'Contract buffer', domain: 'chemical', class: [{kind: 'ontology', namespace: 'TEST', id: 'TEST:buffer', label: 'Contract buffer'}], createdBy: 'USR-CONTRACT'});
    await create(h.ctx, 'material-spec', {kind: 'material-spec', id: 'MSP-B', name: 'Contract buffer specification', material_ref: {kind: 'record', type: 'material', id: 'MAT-B'}, createdBy: 'USR-CONTRACT'});
    await create(h.ctx, 'aliquot', {kind: 'aliquot', id: 'ALQ-B', name: 'Contract buffer stock', material_spec_ref: {kind: 'record', type: 'material-spec', id: 'MSP-B'}, createdBy: 'USR-CONTRACT'});
  }
  return h;
}
it('compiles aspiration and two distinct washes in order, binds the real stock, and saves without inventing volumes or timestamps', async () => {
  const h = await harness(true);
  const parsed = parseShorthandForChat(JSON.stringify({intentId: 'media-change', actions}));
  const doc = demoteUnstatedQuantities(parsed, 'Aspirate the media from the wells. Wash 2X with Contract buffer stock.').doc;
  const compiled = await compileShorthandDeterministically(doc, {store: h.ctx.store, searchLabwareByHint: composeLabwareHintLookupWithDeck(deck, undefined)});
  expect(compiled?.outcome, JSON.stringify(compiled)).toBe('complete');
  const result = shorthandResultFromCompile(compiled!, JSON.stringify(doc), 'Review media change', deck);
  expect(result.events.map(event => event.event_type)).toEqual(['aspirate', 'wash', 'wash']);
  expect(new Set(result.events.map(event => event.eventId)).size).toBe(3);
  for (const event of result.events) {
    expect(event.details).toMatchObject({labwareId: 'plate'});
    expect(event.details).not.toHaveProperty('volume');
    expect(event).not.toHaveProperty('at'); expect(event).not.toHaveProperty('t_offset');
  }
  expect(result.events[0]!.details).not.toHaveProperty('growth_assumption');
  for (const event of result.events.slice(1)) expect(event.details).toMatchObject({buffer_ref: 'ALQ-B', cycles: 1, remove_after: true});
  expect(await h.ctx.store.list({kind: 'event-graph'})).toHaveLength(0);
  const graph = {kind: 'event-graph', id: 'EVG-MEDIA', labwares: [], events: result.events};
  const saved = await h.ctx.store.create({envelope: {recordId: graph.id, schemaId: BASE+'event-graph.schema.yaml', payload: graph}});
  expect(saved.success, JSON.stringify(saved)).toBe(true);
  const reopened = await recordHarness(h.root);
  expect((await reopened.ctx.store.get(graph.id))!.payload.events).toEqual(result.events);
});
it('blocks the entire proposal when the wash stock is unknown', async () => {
  const h = await harness(false), doc = parseShorthandForChat(JSON.stringify({intentId: 'unknown-buffer', actions}));
  const compiled = await compileShorthandDeterministically(doc, {store: h.ctx.store, searchLabwareByHint: composeLabwareHintLookupWithDeck(deck, undefined)});
  expect(compiled?.outcome).toBe('needs-clarification');
  const result = shorthandResultFromCompile(compiled!, JSON.stringify(doc), 'Review', deck);
  expect(result.events).toEqual([]);
  expect(result.clarificationRequests?.some(request => request.kind === 'material')).toBe(true);
});
it('retains only an explicitly stated doubling-time assumption', () => {
  const doc = parseShorthandForChat(JSON.stringify({intentId: 'growth', actions: [{action: 'aspirate', labware: 'plate1', assumedDoublingTimeHours: 30}]}));
  expect(demoteUnstatedQuantities(doc, 'Aspirate using an assumed 30-hour doubling time.').demoted).toEqual([]);
  for (const words of ['Aspirate the media. Wash 2X with PBS.', 'Incubate for 30 hours, then aspirate.']) {
    expect(demoteUnstatedQuantities(doc, words).doc.actions[0]).not.toHaveProperty('assumedDoublingTimeHours');
  }
});
it('does not treat buffer strength as a wash repeat count', () => {
  const doc = parseShorthandForChat(JSON.stringify({intentId: 'stock-strength', actions: [{action: 'wash', material: 'Contract buffer', cycles: 2}]}));
  expect(demoteUnstatedQuantities(doc, 'Wash with 2X Contract buffer.').doc.actions[0]).not.toHaveProperty('cycles');
});
it.each([0, -1])('rejects invalid assumption %s and zero wash cycles at the wire boundary', hours => {
  expect(() => parseShorthandForChat(JSON.stringify({intentId: 'bad-growth', actions: [{action: 'aspirate', assumedDoublingTimeHours: hours}]}))).toThrow();
  expect(() => parseShorthandForChat(JSON.stringify({intentId: 'bad-wash', actions: [{action: 'wash', cycles: 0}]}))).toThrow();
});

it('folds the current stock answer without inference when the same thread carries older answers', async () => {
  const h = await harness(true);
  const doc = parseShorthandForChat(JSON.stringify({intentId: 'media-answer-history', actions: [
    {...actions[0], assumedDoublingTimeHours: 30}, {...actions[1], material: 'Contract buffer'},
  ]}));
  const lookup = composeLabwareHintLookupWithDeck(deck, undefined);
  const compiled = await compileShorthandDeterministically(doc, {store: h.ctx.store, searchLabwareByHint: lookup});
  expect(compiled?.outcome).toBe('needs-clarification');
  const fact = compiled!.clarifications.find(fact => fact.actionLocation?.argument === 'material')!;
  const context: EditorContext = {runId: 'RUN-media-answer-history', labwares: deck, eventSummary: '', availableVerbs: [], vocabPackId: 'general'};
  const key = deriveContextCacheKey('run-workspace', context);
  holdShorthandIntent(key, {yaml: JSON.stringify(doc), doc, clarifications: compiled!.clarifications});
  const completeStream = vi.fn(async function* () {throw new Error('A valid current answer must not call inference');});
  const orchestrator = createAgentOrchestrator({complete: vi.fn(), completeStream} as never,
    {getToolDefinitions: () => [], executeTool: vi.fn()} as never,
    {model: 'contract', temperature: 0.1, maxTokens: 512}, {maxTurns: 1}, {store: h.ctx.store, searchLabwareByHint: lookup});
  try {
    const result = await orchestrator.run({prompt: 'Use the selected stock.', surface: 'run-workspace', forceDraftTool: true, context,
      clarificationAnswers: [
        {requestId: 'an-earlier-question', label: 'Earlier source', ref: {kind: 'record', type: 'material', id: 'MAT-OLD'}},
        {requestId: factRequestId(fact), label: 'Contract buffer stock', ref: {kind: 'record', type: 'aliquot', id: 'ALQ-B'}},
      ],
    });
    expect(completeStream).not.toHaveBeenCalled();
    expect(result.success, JSON.stringify(result)).toBe(true);
    expect(result.events.map(event => event.event_type)).toEqual(['aspirate', 'wash', 'wash']);
    expect(result.events[0]!.details).toMatchObject({growth_assumption: {doublingTimeHours: 30, origin: 'assumed'}});
  } finally {clearHeldShorthandIntent(key);}
});
