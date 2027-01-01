import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentResult, EditorContext } from '../ai/types.js';
import { deriveContextCacheKey } from '../ai/systemPrompt.js';
import { clearHeldShorthandIntent, holdShorthandIntent, parseShorthandForChat, peekHeldShorthandIntent } from '../ai/shorthandChat.js';
import type { RecordEnvelope, RecordStore } from '../store/types.js';
import { CreationJourneyCheckpoint } from './CreationJourneyCheckpoint.js';
import { PendingIntentStore } from './PendingIntentStore.js';

const roots: string[] = [];
const wells = 'ABCDEFGH'.split('').flatMap(row => [2, 3, 4, 5].map(col => `${row}${col}`));
const context: EditorContext = {
  labwares: [{ labwareId: 'plate1', labwareType: 'plate', name: 'plate1' }], eventSummary: '', vocabPackId: 'general', availableVerbs: [], runId: 'RUN-material',
  selectedWells: { labwareId: 'plate1', wells },
  journeyThread: { endpoint: 'run-workspace', scope: 'run-RUN-material', threadId: 'thread-material', messageId: 'original-material-turn', originRoute: '/runs/RUN-material' },
};
const prompt = 'Add 100uL of DMEM to each well.';
const yaml = 'intentId: add-dmem\nactions:\n  - action: add_material\n    material: DMEM\n    labware: plate1\n    volumeUl: 100\n';
const fact = { label: 'DMEM', reason: 'unknown-noun', actionLocation: { actionIndex: 0, action: 'add_material', argument: 'material' } } as const;
afterEach(async () => {
  clearHeldShorthandIntent(deriveContextCacheKey('run-workspace', context));
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});
it('parks mixed material and labware questions in separate bookmarks without dropping either kind',async()=>{
 const root=await mkdtemp(join(tmpdir(),'mixed-checkpoint-'));roots.push(root);
 const recordStore={get:async()=>({recordId:'RUN-material',payload:{},meta:{contentSha:'run-r1'}})} as unknown as RecordStore;
 holdShorthandIntent(deriveContextCacheKey('run-workspace',context),{yaml,doc:parseShorthandForChat(yaml),clarifications:[fact]});
 const result:AgentResult={success:true,events:[],notes:[],toolCalls:[],clarificationRequests:[{id:'material',kind:'material',prompt:'Material?',options:[],absence:{mention:'DMEM',reason:'Missing'}},{id:'labware',kind:'labware',prompt:'Reservoir?',options:[],absence:{mention:'Reservoir',reason:'Missing'}}]};
 await new CreationJourneyCheckpoint(root,recordStore).capture('USR-test',prompt,'run-workspace',context,result);
 const refs=result.clarificationRequests!.map(request=>request.pendingCheckpoint!);expect(refs.every(Boolean)).toBe(true);expect(refs[0]!.checkpointId).not.toBe(refs[1]!.checkpointId);
 const store=new PendingIntentStore({rootDir:root,userId:'USR-test',endpoint:refs[0]!.endpoint,scope:refs[0]!.scope!,threadId:refs[0]!.threadId});
 expect((await store.load(refs[0]!.checkpointId))?.restoration_state.request_ids).toEqual(['material']);
 expect((await store.load(refs[1]!.checkpointId))?.restoration_state.request_ids).toEqual(['labware']);
});
it.each([true, false])('restores all 32 wells after restart with product=%s and acknowledges one identity-bound return', async (withProduct) => {
  const root = await mkdtemp(join(tmpdir(), 'material-checkpoint-')); roots.push(root);
  const records = new Map<string, RecordEnvelope>([
    ['RUN-material', { recordId: 'RUN-material', schemaId: 'run', payload: {}, meta: { contentSha: 'run-r1' } }],
    ['MAT-dmem', { recordId: 'MAT-dmem', schemaId: 'material', payload: { kind: 'material', name: 'DMEM' }, meta: { contentSha: 'mat-r1' } }],
    ['VPR-dmem', { recordId: 'VPR-dmem', schemaId: 'vendor-product', payload: { kind: 'vendor-product', material_ref: { kind: 'record', id: 'MAT-dmem' } }, meta: { contentSha: 'product-r1' } }],
  ]);
  const recordStore = { get: async (id: string) => records.get(id) ?? null } as RecordStore;
  const service = new CreationJourneyCheckpoint(root, recordStore);
  const wellFact = { label: 'targetWells', reason: 'missing-required-argument', actionLocation: { actionIndex: 0, action: 'add_material', argument: 'targetWells' } } as const;
  const held = { yaml, doc: parseShorthandForChat(yaml), clarifications: withProduct ? [fact, wellFact] : [fact] };
  holdShorthandIntent(deriveContextCacheKey('run-workspace', context), held);
  const result: AgentResult = { success: true, events: [], notes: [], toolCalls: [], clarificationRequests: [{ id: 'material-fact', kind: 'material', prompt: 'Choose DMEM.', origin: 'harness', menuProvider: '/m', options: [], absence: { mention: 'DMEM', reason: 'Missing' } }] };
  await service.capture('USR-test', prompt, 'run-workspace', context, result);
  const checkpoint = result.clarificationRequests![0]!.pendingCheckpoint!;
  expect(checkpoint?.checkpointId).toBe('cp-journey-noun-create:original-material-turn');
  clearHeldShorthandIntent(deriveContextCacheKey('run-workspace', context));
  const returned = { checkpoint, materialId: 'MAT-dmem', materialRevision: 'mat-r1', ...(withProduct ? { productId: 'VPR-dmem', productRevision: 'product-r1' } : {}) };
  const reopened = new CreationJourneyCheckpoint(root, recordStore);
  const restored = await reopened.restore('USR-test', prompt, 'run-workspace', { ...context, selectedWells: { labwareId: 'plate1', wells: ['H12'] }, materialReturn: returned });
  expect(restored.selectedWells).toEqual({ labwareId: 'plate1', wells });
  const restoredHeld = peekHeldShorthandIntent(deriveContextCacheKey('run-workspace', context));
  if (withProduct) expect(restoredHeld?.doc.actions[0]?.targetWells).toEqual(wells);
  else expect(restoredHeld).toEqual(held);
  expect(restoredHeld?.doc.intentId).toBe(held.doc.intentId);
  const compile = vi.fn(async () => ({ success: true, events: [{ eventId: 'preview-only' }], notes: [], toolCalls: [] }) as AgentResult);
  await expect(reopened.run('USR-test', prompt, 'run-workspace', restored, compile, [{ requestId: 'material-fact', ref: { kind: 'record', id: 'MAT-other' } }])).rejects.toThrow('does not match');
  expect(compile).not.toHaveBeenCalled();
  const answers = [{ requestId: 'material-fact', ref: { kind: 'record' as const, type: withProduct ? 'vendor-product' : 'material', id: withProduct ? 'VPR-dmem' : 'MAT-dmem' } }];
  await Promise.all([
    reopened.run('USR-test', prompt, 'run-workspace', restored, compile, answers),
    reopened.run('USR-test', prompt, 'run-workspace', restored, compile, answers),
  ]);
  const store = new PendingIntentStore({ rootDir: root, userId: 'USR-test', endpoint: checkpoint.endpoint, scope: checkpoint.scope!, threadId: checkpoint.threadId });
  const saved = await store.load(checkpoint.checkpointId);
  expect(saved?.context_deltas).toHaveLength(1);
  expect(saved?.context_deltas?.[0]?.entries[0]).toMatchObject({ canonical_value: 'record:MAT-dmem', semantic_type: 'MaterialReference', source_records: [{ record_id: 'MAT-dmem', revision: 'mat-r1' }, ...(withProduct ? [{ record_id: 'VPR-dmem', revision: 'product-r1' }] : [])] });
  await expect(reopened.restore('USR-other', prompt, 'run-workspace', restored)).rejects.toThrow();
  if (withProduct) {
  records.get('VPR-dmem')!.payload.material_ref = { kind: 'record', id: 'MAT-other' };
  await expect(reopened.restore('USR-test', prompt, 'run-workspace', restored)).rejects.toThrow('changed');
  records.get('VPR-dmem')!.payload.material_ref = { kind: 'record', id: 'MAT-dmem' };
  }
  await expect(reopened.restore('USR-test', prompt, 'run-workspace', { ...restored, journeyThread: { ...context.journeyThread!, threadId: 'other-thread' } })).rejects.toThrow('original conversation');
  records.get('MAT-dmem')!.meta!.contentSha = 'mat-r2';
  await expect(reopened.restore('USR-test', prompt, 'run-workspace', restored)).rejects.toThrow('changed');
  records.get('MAT-dmem')!.meta!.contentSha = 'mat-r1';
  records.get('RUN-material')!.meta!.contentSha = 'run-r2';
  await expect(reopened.restore('USR-test', prompt, 'run-workspace', restored)).rejects.toThrow();
});
