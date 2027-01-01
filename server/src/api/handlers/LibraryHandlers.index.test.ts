import { expect, it, vi } from 'vitest';
import { createLibraryHandlers, LIBRARY_TYPES } from './LibraryHandlers.js';
import type { RecordStore } from '../../store/types.js';

it('indexes library kinds without scanning unrelated chromatogram artifacts', async () => {
  const list = vi.fn(async (filter: any) => {
    if (!filter.kind) throw new Error('An unscoped scan would parse large analysis artifacts.');
    return [{recordId: 'LIB-' + filter.kind, schemaId: filter.schemaId, payload: {name: filter.kind}}];
  });
  const handlers = createLibraryHandlers({list} as unknown as RecordStore);
  await handlers.rebuildIndex();
  expect(list).toHaveBeenCalledTimes(LIBRARY_TYPES.length);
  expect(list.mock.calls.every(([filter]) => typeof filter.kind === 'string')).toBe(true);
  expect(list).toHaveBeenCalledWith(expect.objectContaining({kind: 'material-lot', schemaId: expect.stringContaining('material-lot.schema.yaml')}));
  expect((await handlers.getLibraryStats({} as any, {} as any)).stats).toEqual(Object.fromEntries(LIBRARY_TYPES.map(type => [type, 1])));
});
