import { afterEach, beforeEach, expect, it } from 'vitest';
import { create, recordHarness } from '../contracts/recordHarness.js';
import { stagingStore } from './StagingStore.js';
import { object, token } from '../revisions/RecordRevisionService.js';
let h: Awaited<ReturnType<typeof recordHarness>>;
beforeEach(async () => { h = await recordHarness(); await create(h.ctx, 'run', { kind: 'run', recordId: 'RUN-STAGE', title: 'Original', status: 'planned' }); });
afterEach(async () => h.close());
it('keeps ordinary staging update-free and stages an authorized update without backing writes', async () => {
  const before = (await h.ctx.store.get('RUN-STAGE'))!, next = { ...before, payload: { ...object(before.payload), title: 'Proposed' } };
  await expect(stagingStore(h.ctx.store).store.update({ envelope: next })).rejects.toThrow('unavailable');
  const denied = stagingStore(h.ctx.store, new Set(), { allowUpdates: true, canWrite: async () => false });
  expect((await denied.store.update({ envelope: next })).success).toBe(false);
  const stage = stagingStore(h.ctx.store, new Set(), { allowUpdates: true, canWrite: async () => true });
  expect((await stage.store.update({ envelope: next, expectedSha: token(before)! })).success).toBe(true);
  expect((await h.ctx.store.get('RUN-STAGE'))!.payload).toEqual(before.payload);
  expect(stage.updates.get('RUN-STAGE')!.payload).toEqual(before.payload);
});
it('refuses a compile-time version race rather than replacing the concurrent change', async () => {
  const before = (await h.ctx.store.get('RUN-STAGE'))!;
  const stage = stagingStore(h.ctx.store, new Set(), { allowUpdates: true, canWrite: async () => true });
  await stage.store.get('RUN-STAGE');
  await h.ctx.store.update({ envelope: { ...before, payload: { ...object(before.payload), title: 'Concurrent' } }, expectedSha: token(before)! });
  expect((await stage.store.update({ envelope: { ...before, payload: { ...object(before.payload), title: 'Old proposal' } }, expectedSha: token(before)! })).success).toBe(false);
  expect(stage.writes.size).toBe(0);
  expect(object((await h.ctx.store.get('RUN-STAGE'))!.payload).title).toBe('Concurrent');
});
