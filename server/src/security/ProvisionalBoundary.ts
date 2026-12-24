import { AsyncLocalStorage } from 'node:async_hooks';
import type { RecordEnvelope } from '../types/RecordEnvelope.js';

// The marker is reserved even when null, malformed or misplaced in a flat YAML payload.
export function marked(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    ('provisional' in value || 'provisionalDependencies' in value)
  );
}

export function restricted(record: RecordEnvelope): boolean {
  return marked(record) || marked(record.payload);
}

export function requireOrdinaryBatch(records: readonly RecordEnvelope[]): void {
  if (records.some(restricted)) throw new Error('Restricted record in ordinary projection');
}

// Also covers asynchronous work spawned by a design reader through an ambient store.
export const designReadOnly = new AsyncLocalStorage<true>();
