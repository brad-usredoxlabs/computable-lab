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

// Reserve only the exact working identity shape. A stripped envelope or a
// bare reference must not turn a provisional input into an ordinary dependency.
export const provisionalId = /^MAT-PROV-[A-F0-9]{64}$/;
export function containsProvisionalId(value: unknown): boolean {
  const seen = new Set<object>();
  const pending = [value];
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'string' && provisionalId.test(item)) return true;
    if (!item || typeof item !== 'object' || seen.has(item)) continue;
    seen.add(item);
    for (const child of Object.values(item)) pending.push(child);
  }
  return false;
}

export function restricted(record: RecordEnvelope): boolean {
  return marked(record) || marked(record.payload) || provisionalId.test(record.recordId);
}

export function requireOrdinaryBatch(records: readonly RecordEnvelope[]): void {
  if (records.some(restricted)) throw new Error('Restricted record in ordinary projection');
}

// Also covers asynchronous work spawned by a design reader through an ambient store.
export const designReadOnly = new AsyncLocalStorage<true>();
