import type { RecordStore, RecordEnvelope } from '../../store/types.js';
import type { RepoAdapter } from '../../repo/types.js';
import { token } from '../../revisions/RecordRevisionService.js';
import { recordRepository } from '../../transactions/recordOperation.js';

/** Runtime promotion uses the validated store; the adjacent provenance file joins its unit. */
export async function persistPromotion(store:RecordStore,repoAdapter:RepoAdapter|undefined,envelope:RecordEnvelope,overwrite:boolean,provenance:unknown):Promise<{exists:true}|{exists:false;path:string;sidecarPath?:string}> {
  const previous=await store.get(envelope.recordId);
  if(previous&&!overwrite)return {exists:true};
  const result=previous?await store.update({envelope,...(token(previous)?{expectedSha:token(previous)!}:{})}):await store.create({envelope});
  if(!result.success)throw new Error(result.error??'Could not publish the promoted record.');
  const saved=await store.get(envelope.recordId),path=saved?.meta?.path??envelope.recordId;
  // Compiler staging stores have no repository and must never emit a file to the backing adapter.
  const repository=store.transactionRepository?.()??(!store.transactionRequest?repoAdapter:undefined);
  if(!repository)return {exists:false,path};
  const sidecarPath=path+'.promotion.json',old=await repository.getFile(sidecarPath),content=JSON.stringify(provenance,null,2)+'\n';
  const written=old?await recordRepository({store,repoAdapter:repository}).updateFile({path:sidecarPath,sha:old.sha,content,message:'Record promotion provenance'})
    :await recordRepository({store,repoAdapter:repository}).createFile({path:sidecarPath,content,message:'Record promotion provenance'});
  if(!written.success)throw new Error(written.error??'Could not publish promotion provenance.');
  return {exists:false,path,sidecarPath};
}
