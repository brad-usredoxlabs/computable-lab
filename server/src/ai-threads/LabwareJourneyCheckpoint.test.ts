import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { AgentResult, EditorContext } from '../ai/types.js';
import { deriveContextCacheKey } from '../ai/systemPrompt.js';
import { clearHeldShorthandIntent, compileShorthandDeterministically, foldAnswersIntoShorthand, factRequestId, holdShorthandIntent, parseShorthandForChat, peekHeldShorthandIntent, shorthandResultFromCompile } from '../ai/shorthandChat.js';
import type { RecordEnvelope, RecordStore } from '../store/types.js';
import { CreationJourneyCheckpoint } from './CreationJourneyCheckpoint.js';
import { PendingIntentStore } from './PendingIntentStore.js';

const roots: string[] = [];
const context: EditorContext = {
  labwares: [], eventSummary: '', vocabPackId: 'general', availableVerbs: [], runId: 'RUN-test',
  selectedWells: { labwareId: 'plate-1', wells: ['A2', 'B2'] },
  journeyThread: { endpoint: 'event-editor', threadId: 'thread-A', messageId: 'original-turn', originRoute: '/runs/RUN-test/event-editor' },
};
const yaml = 'intentId: labware-recovery\nactions:\n  - action: create_container\n    labware: requested imaging plate\n';
const fact = { label: 'requested imaging plate', reason: 'unknown-noun', actionLocation: { actionIndex: 0, action: 'create_container', argument: 'labware' } } as const;
const prompt = 'Place the requested imaging plate on the deck.';
afterEach(async () => {
  clearHeldShorthandIntent(deriveContextCacheKey('event-editor', context));
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

it('restores the original compiler hold after restart and retains one acknowledged output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'labware-checkpoint-'));
  roots.push(root);
  const records = new Map<string, RecordEnvelope>([
    ['RUN-test', { recordId: 'RUN-test', schemaId: 'run', payload: {}, meta: { contentSha: 'run-r1' } }],
    ['LW-test', { recordId: 'LW-test', schemaId: 'definition', payload: { kind: 'labware-definition' }, meta: { contentSha: 'definition-r1' } }],
    ['VPR-test', { recordId: 'VPR-test', schemaId: 'product', payload: { kind: 'vendor-product', labware_definition_ref: { kind: 'record', id: 'LW-test' } }, meta: { contentSha: 'product-r1' } }],
  ]);
  const recordStore = { get: async (id: string) => records.get(id) ?? null } as RecordStore;
  const service = new CreationJourneyCheckpoint(root, recordStore);
  const held = { yaml, doc: parseShorthandForChat(yaml), clarifications: [fact] };
  const key = deriveContextCacheKey('event-editor', context);
  holdShorthandIntent(key, held);
  const result: AgentResult = {
    success: false, events: [], notes: [], toolCalls: [],
    clarificationRequests: [{ id: factRequestId(fact), kind: 'labware', prompt: 'Pick or create this plate.', origin: 'harness', menuProvider: '/l', options: [], absence: { mention: fact.label, reason: 'Missing' } }],
  };
  await service.capture('USR-test', prompt, 'event-editor', context, result);
  const checkpoint = result.clarificationRequests![0]!.pendingCheckpoint!;
  expect(checkpoint).toBeDefined();
  clearHeldShorthandIntent(key);
  const returned = { checkpoint, definitionId: 'LW-test', definitionRevision: 'definition-r1', productId: 'VPR-test', productRevision: 'product-r1' };
  const reopened = new CreationJourneyCheckpoint(root, recordStore);
  const { selectedWells: _selectedWells, ...withoutSelection } = context;
  const restored = await reopened.restore('USR-test', prompt, 'event-editor', { ...withoutSelection, journeyReturn: returned });
  expect(restored.selectedWells).toEqual(context.selectedWells);
  expect(peekHeldShorthandIntent(key)).toEqual(held);
  const folded = foldAnswersIntoShorthand(peekHeldShorthandIntent(key)!, [{ requestId: factRequestId(fact), label: 'Thermo A58941', ref: { kind: 'record', id: 'VPR-test' } }]);
  expect(folded?.bindings).toContainEqual(expect.objectContaining({ ref: 'local:VPR-test' }));
  const compiled = await compileShorthandDeterministically(folded!.doc, {
    store: { ...recordStore, list: async () => [] } as unknown as RecordStore,
    answeredSlots: [{ label: 'Thermo A58941', recordId: 'VPR-test', recordLabel: 'Thermo A58941' }],
  });
  expect(compiled?.outcome).toBe('complete');
  expect(compiled?.terminalArtifacts.resolvedLabwares).toContainEqual(expect.objectContaining({ recordId: 'VPR-test' }));
  const compile = async () => shorthandResultFromCompile(compiled!, folded!.yaml, 'Recovered placement preview.');
  const previews = await Promise.all([
    reopened.run('USR-test', prompt, 'event-editor', restored, compile, [{requestId:factRequestId(fact),label:'Thermo A58941',ref:{kind:'record',type:'vendor-product',id:'VPR-test'}}]),
    reopened.run('USR-test', prompt, 'event-editor', restored, compile, [{requestId:factRequestId(fact),label:'Thermo A58941',ref:{kind:'record',type:'vendor-product',id:'VPR-test'}}]),
  ]);
  expect(previews.every(preview => preview.success && preview.events.length === 1)).toBe(true);
  const store = new PendingIntentStore({ rootDir: root, userId: 'USR-test', endpoint: checkpoint.endpoint, threadId: checkpoint.threadId });
  const saved = await store.load(checkpoint.checkpointId);
  expect(saved?.request_anchor.verbatim_text).toBe(prompt);
  expect(saved?.context_deltas).toHaveLength(1);
  expect(saved?.status).toBe('resumed');
  expect(saved?.context_deltas?.[0]?.entries[0]?.source_records).toEqual([
    { record_id: 'LW-test', revision: 'definition-r1' }, { record_id: 'VPR-test', revision: 'product-r1' },
  ]);
  await expect(reopened.restore('USR-other', prompt, 'event-editor', restored)).rejects.toThrow('unavailable');
  await expect(reopened.restore('USR-test', 'A changed instruction', 'event-editor', restored)).rejects.toThrow('different original');
  records.get('LW-test')!.meta!.contentSha = 'definition-r2';
  await expect(reopened.restore('USR-test', prompt, 'event-editor', restored)).rejects.toThrow('changed');
  records.get('LW-test')!.meta!.contentSha = 'definition-r1';
  records.delete('RUN-test');
  await expect(reopened.restore('USR-test', prompt, 'event-editor', restored)).rejects.toThrow('no longer');
});
