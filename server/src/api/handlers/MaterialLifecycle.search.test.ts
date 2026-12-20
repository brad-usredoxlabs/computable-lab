// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createMaterialLifecycleHandlers, SCHEMA_IDS } from './MaterialLifecycleHandlers.js';
import type { RecordEnvelope } from '../../store/types.js';
import type { RecordStore } from '../../store/types.js';
import type { IndexManager } from '../../index/IndexManager.js';

/** Regression: IndexManager.rebuild() merges records/seed/** into the index with
 *  ABSOLUTE filesystem paths. The search fast path used to call store.getByPath()
 *  on every index hit; TransactionRepository.getFile() rejects absolute paths with
 *  the repository path contract, and one bad entry failed the WHOLE search with a
 *  500. The handler must fall back to a recordId lookup (which also resolves
 *  seed-backed records) instead of crashing.
 */
function material(recordId: string, name: string): RecordEnvelope {
  return { recordId, schemaId: SCHEMA_IDS.material, payload: { kind: 'material', id: recordId, name } } as RecordEnvelope;
}

describe('searchMaterials — seed records indexed with absolute filesystem paths', () => {
  it('falls back to a recordId lookup instead of failing the whole search', async () => {
    const repoMaterial = material('MAT-REPO-1', 'Repo compound');
    const seedMaterial = material('MAT-SEED-1', 'Seed compound');
    const store = {
      getByPath: async (path: string) => {
        if (path.startsWith('/')) throw new Error('Use a repository-relative path without traversal or Git metadata.');
        return path === 'records/materials/MAT-REPO-1.yaml' ? repoMaterial : null;
      },
      get: async (recordId: string) => (recordId === 'MAT-SEED-1' ? seedMaterial : null),
      list: async () => [],
    };
    const hits = [
      { recordId: 'MAT-REPO-1', schemaId: SCHEMA_IDS.material, path: 'records/materials/MAT-REPO-1.yaml' },
      { recordId: 'MAT-SEED-1', schemaId: SCHEMA_IDS.material, path: '/home/lab/records/seed/materials/MAT-SEED-1.yaml' },
    ];
    const indexManager = {
      query: async (filter: { schemaId?: string }) => hits.filter(hit => !filter.schemaId || hit.schemaId === filter.schemaId),
    };
    const handlers = createMaterialLifecycleHandlers(store as unknown as RecordStore, indexManager as unknown as IndexManager);
    const result = await handlers.searchMaterials({ query: { q: 'compound', limit: '10' } } as never, {} as never);
    expect('items' in result ? result.items.map(item => item.recordId).sort() : []).toEqual(['MAT-REPO-1', 'MAT-SEED-1']);
  });
});