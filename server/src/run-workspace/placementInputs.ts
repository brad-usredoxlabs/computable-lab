import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {samePlacementOrigin,type PlacementRecoveryPolicy} from './placementRecovery.js';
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
  const recoveryPolicy=parse(readFileSync(new URL('../../../config/agent/placement-recovery.yaml',import.meta.url),'utf8')) as PlacementRecoveryPolicy;
  const graph = object(payload);
  if (graph.kind !== 'event-graph' || !Array.isArray(graph.labwares)) return write();
  const oldLabwares = object(previous).labwares;
  const oldById = new Map((Array.isArray(oldLabwares) ? oldLabwares : []).map(item => [object(item).labwareId, object(item)]));
  const inputs = graph.labwares.map(object).filter(vessel => {
    if (!vessel.productBinding&&!vessel.definitionBinding) return false;
    const old = oldById.get(vessel.labwareId);
    return !old || contentHash([old.productBinding,old.definitionBinding, old.instanceRecordId]) !== contentHash([vessel.productBinding,vessel.definitionBinding, vessel.instanceRecordId]);
  });
  const ids = new Set<string>();
  for (const vessel of inputs) {
    const binding = object(vessel.productBinding??vessel.definitionBinding);
    for (const id of [...(vessel.productBinding?[binding.productId]:[]), binding.definitionId, vessel.instanceRecordId]) {
      if (typeof id !== 'string' || !id) throw new RevisionError('PLACEMENT_INPUT_MISSING', 'The placement needs its saved product, definition and instance.');
      ids.add(id);
    }
  }
  const lockIds = [...ids].sort();
  async function locked(index: number): Promise<T> {
    const id = lockIds[index];
    if (id) return withRecordLock(store, `write:${id}`, () => locked(index + 1));
    for (const vessel of inputs) {
      for(const source of Array.isArray(vessel.placementOriginRevisions)?vessel.placementOriginRevisions:[]){
        const ref=object(source),record=typeof ref.record_id==='string'?await store.get(ref.record_id):null;
        if(!record||!await canRead(record)||token(record)!==ref.revision&&!samePlacementOrigin(record.payload,ref.placementSnapshot,vessel.placementRequestId,recoveryPolicy))throw new RevisionError('STALE_PLACEMENT_ORIGIN','The original working records changed. Review a fresh placement preview.');
      }
      const binding = object(vessel.productBinding??vessel.definitionBinding);
      const [product, definition, instance] = await Promise.all([
        vessel.productBinding?store.get(String(binding.productId)):Promise.resolve(null), store.get(String(binding.definitionId)), store.get(String(vessel.instanceRecordId)),
      ]);
      if (vessel.productBinding&&!product || !definition || !instance) throw new RevisionError('PLACEMENT_INPUT_MISSING', 'A placement input was removed. Review a fresh preview.');
      for (const record of [definition, instance,...(product?[product]:[])]) {
        if (!await canRead(record)) throw new RevisionError('ACCESS_DENIED', `The placement input ${record.recordId} is unavailable.`, 403);
      }
      const productRef = object(object(product?.payload).labware_definition_ref);
      const instancePayload = object(instance.payload);
      if (object(definition.payload).kind !== 'labware-definition' || instancePayload.kind !== 'labware-instance' ||
          instancePayload.labwareId !== definition.recordId || vessel.sourceRecordId !== definition.recordId || token(definition) !== binding.definitionRevision ||
          product&&(object(product.payload).kind!=='vendor-product'||productRef.id!==definition.recordId||object(instancePayload.vendorProductRef).id!==product.recordId||token(product)!==binding.productRevision)||!product&&instancePayload.vendorProductRef)
        throw new RevisionError('STALE_PLACEMENT_INPUT', 'The reviewed product, definition or instance changed. Review a fresh placement preview.');
    }
    return write();
  }
  return locked(0);
}
