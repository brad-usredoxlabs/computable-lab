// @vitest-environment node
/**
 * Regression pin for the formulations-summary 500: seed records are merged
 * into the record index with ABSOLUTE filesystem paths, which the repository
 * path contract (relativeRepoPathSchema) rejects. The summary's index fast
 * path must tolerate those entries through the same recordId fallback the
 * material search handler already uses (MaterialLifecycleHandlers), so the
 * endpoint answers with data — seed-backed records included — instead of
 * INTERNAL_ERROR/500.
 */

import { describe, it, expect, vi } from 'vitest';

import { createMaterialPrepHandlers } from './MaterialPrepHandlers.js';
import type { RecordStore } from '../../store/types.js';
import type { IndexManager } from '../../index/IndexManager.js';
import type { RecordEnvelope } from '../../types/RecordEnvelope.js';

const MATERIAL_SCHEMA = 'https://computable-lab.com/schema/computable-lab/material.schema.yaml';

const envelope = (recordId: string): RecordEnvelope =>
  ({ recordId, schemaId: MATERIAL_SCHEMA, payload: { kind: 'material', recordId, name: recordId } }) as unknown as RecordEnvelope;

describe('getFormulationsSummary index fast path with seed entries', () => {
  it('resolves absolute-path seed entries through the recordId fallback instead of 500', async () => {
    const repoRecord = envelope('MAT-REPO-1');
    const seedRecord = envelope('mat-seed-dmso-anhydrous');
    const store = {
      getByPath: vi.fn(async (path: string) => {
        if (path.startsWith('/')) {
          // Mirrors the transaction repository's path-contract guard.
          throw new Error('Use a repository-relative path without traversal or Git metadata.');
        }
        return path.includes('MAT-REPO-1') ? repoRecord : null;
      }),
      get: vi.fn(async (id: string) => (id === 'mat-seed-dmso-anhydrous' ? seedRecord : null)),
      list: vi.fn(async () => []),
    } as unknown as RecordStore;
    const indexManager = {
      query: vi.fn(async (filter: { schemaId?: string }) =>
        filter.schemaId === MATERIAL_SCHEMA
          ? [
              { recordId: 'MAT-REPO-1', schemaId: MATERIAL_SCHEMA, path: 'records/material/MAT-REPO-1.yaml' },
              { recordId: 'mat-seed-dmso-anhydrous', schemaId: MATERIAL_SCHEMA, path: '/home/lab/records/seed/materials/mat-seed-dmso-anhydrous.yaml' },
            ]
          : []),
    } as unknown as IndexManager;

    const handlers = createMaterialPrepHandlers(store, indexManager);
    const reply = { status: vi.fn().mockReturnThis() };
    const result = (await handlers.getFormulationsSummary({ query: {} } as never, reply as never)) as {
      error?: string;
      items?: unknown[];
    };

    // The endpoint must not degrade into the 500 branch.
    expect(result.error).toBeUndefined();
    expect(reply.status).not.toHaveBeenCalled();
    // The repo record still resolves through the path fast path…
    expect(store.getByPath).toHaveBeenCalledWith('records/material/MAT-REPO-1.yaml');
    // …and the seed record resolves through the recordId fallback.
    expect(store.get).toHaveBeenCalledWith('mat-seed-dmso-anhydrous');
    expect(Array.isArray(result.items)).toBe(true);
  });
});