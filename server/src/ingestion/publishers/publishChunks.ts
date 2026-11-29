import type { RecordStore, RecordEnvelope } from '../../store/types.js';
import type { IngestionBundlePayload, IngestionCandidatePayload } from '../types.js';
import { contentHash } from '../../revisions/RecordRevisionService.js';
import { recordChunks } from '../../transactions/recordOperation.js';

type Sources = [RecordEnvelope<IngestionBundlePayload>, ...RecordEnvelope<IngestionCandidatePayload>[]];
export function publishSourceIdentity(sources:Sources):unknown {
  return sources.map(({recordId,schemaId,payload})=>({recordId,schemaId,payload}));
}
export async function verifyPublishSources(store:RecordStore,sources:Sources):Promise<void> {
  if(!store.transactionRequest)return;
  const current=await Promise.all(sources.map(source=>store.get(source.recordId)));
  if(current.some(source=>!source)||contentHash(publishSourceIdentity(current as Sources))!==contentHash(publishSourceIdentity(sources)))
    throw new Error('The approved import changed. Reconcile the committed chunks before preparing a new import.');
}
/** Chunk receipts retain result IDs as well as source identity, so replay reconstructs the original manifest. */
export async function publishItems<T>(store:RecordStore,sources:Sources,stage:string,items:readonly T[],outputs:string[][],apply:(items:readonly T[])=>Promise<void>):Promise<void> {
  const chunks=await recordChunks(store,{operationId:'ingestion/items/'+sources[0].recordId+'/'+stage,input:publishSourceIdentity(sources),message:'Publish ingestion '+stage},items,async chunk=>{
    await verifyPublishSources(store,sources);
    const lengths=outputs.map(output=>output.length);
    try { await apply(chunk);return outputs.map((output,i)=>output.slice(lengths[i])); }
    finally { outputs.forEach((output,i)=>{output.length=lengths[i]!;}); }
  },16);
  for(const chunk of chunks)chunk.forEach((ids,i)=>outputs[i]!.push(...ids));
}
