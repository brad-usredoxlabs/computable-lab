import { contentHash, object, token, withRecordLock, RevisionError } from '../revisions/RecordRevisionService.js';
import type { RecordEnvelope, RecordStore } from '../store/types.js';

/** Check new product-backed placements at the existing graph write boundary.
 * Historical placements keep their recorded revisions when a later graph edit
 * touches other events. New or changed bindings must match current records. */
export async function withPlacementInputs<T>(
  store: RecordStore,
  payload: unknown,
  previous: unknown,
  canRead: (record: RecordEnvelope) => Promise<boolean>,
  write: () => Promise<T>,
): Promise<T> {
  const graph = object(payload);
  if (graph.kind !== 'event-graph' || !Array.isArray(graph.labwares)) return write();
  const oldLabwares = object(previous).labwares;
  const oldById = new Map((Array.isArray(oldLabwares) ? oldLabwares : []).map(item => [object(item).labwareId, object(item)]));
  const inputs = graph.labwares.map(object).filter(vessel => {
    if (!vessel.productBinding) return false;
    const old = oldById.get(vessel.labwareId);
    return !old || contentHash([old.productBinding, old.instanceRecordId]) !== contentHash([vessel.productBinding, vessel.instanceRecordId]);
  });
  const ids = new Set<string>();
  for (const vessel of inputs) {
    const binding = object(vessel.productBinding);
    for (const id of [binding.productId, binding.definitionId, vessel.instanceRecordId]) {
      if (typeof id !== 'string' || !id) throw new RevisionError('PLACEMENT_INPUT_MISSING', 'The placement needs its saved product, definition and instance.');
      ids.add(id);
    }
  }
  const lockIds = [...ids].sort();
  async function locked(index: number): Promise<T> {
    const id = lockIds[index];
    if (id) return withRecordLock(store, `write:${id}`, () => locked(index + 1));
    for (const vessel of inputs) {
      const binding = object(vessel.productBinding);
      const [product, definition, instance] = await Promise.all([
        store.get(String(binding.productId)), store.get(String(binding.definitionId)), store.get(String(vessel.instanceRecordId)),
      ]);
      if (!product || !definition || !instance) throw new RevisionError('PLACEMENT_INPUT_MISSING', 'A placement input was removed. Review a fresh preview.');
      for (const record of [product, definition, instance]) {
        if (!await canRead(record)) throw new RevisionError('ACCESS_DENIED', `The placement input ${record.recordId} is unavailable.`, 403);
      }
      const productRef = object(object(product.payload).labware_definition_ref);
      const instancePayload = object(instance.payload);
      if (object(product.payload).kind !== 'vendor-product' || object(definition.payload).kind !== 'labware-definition' ||
          instancePayload.kind !== 'labware-instance' || productRef.id !== definition.recordId ||
          instancePayload.labwareId !== definition.recordId || object(instancePayload.vendorProductRef).id !== product.recordId ||
          vessel.sourceRecordId !== definition.recordId || token(product) !== binding.productRevision || token(definition) !== binding.definitionRevision)
        throw new RevisionError('STALE_PLACEMENT_INPUT', 'The reviewed product, definition or instance changed. Review a fresh placement preview.');
    }
    return write();
  }
  return locked(0);
}
