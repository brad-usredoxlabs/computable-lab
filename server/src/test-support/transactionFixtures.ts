import { join } from 'node:path';
import { createEmbeddedGitRepoAdapter } from '../repo/EmbeddedGitRepoAdapter.js';
import type { RecordStore, RecordEnvelope } from '../store/types.js';
import { object } from '../revisions/RecordRevisionService.js';
import { createHash } from 'node:crypto';
import { parseRecord } from '../store/RecordParser.js';
import type { RepoAdapter } from '../repo/types.js';
/** Real disposable publication; native tests must not imply serial filesystem writes are atomic. */
export async function createTestGitRepoAdapter(root: string) {
  const adapter = createEmbeddedGitRepoAdapter({ repoId: 'main', dataDir: join(root, 'repository'), branch: 'main', recordsDir: 'records', authorName: 'Contract fixture', authorEmail: 'contract@example.test' });
  await adapter.initialize();
  return adapter;
}
/** Read generations may advance while record content stays unchanged. */
export function withoutReadGeneration(record: RecordEnvelope): RecordEnvelope {
  const copy=structuredClone(record);if(copy.meta)delete copy.meta.gitCommit;return copy;
}
export function isDraftMetadata(record:RecordEnvelope):boolean {
  const payload=object(record.payload);
  return payload.kind==='form-draft'||payload.kind==='access-policy'&&object(payload.resourceRef).type==='form-draft';
}
export async function canonicalRecords(store:RecordStore):Promise<RecordEnvelope[]> {
  return (await store.list()).filter(record=>!isDraftMetadata(record)).map(withoutReadGeneration);
}
export async function canonicalFileFingerprint(repo:RepoAdapter):Promise<string>{
  const snapshot=await repo.captureSnapshot?.(),hash=createHash('sha256');
  for(const path of await repo.listFiles({directory:'records',recursive:true,pattern:'*.yaml'},snapshot)){
    const file=await repo.getFile(path,snapshot);if(!file)continue;
    const record=parseRecord(file.content,path).envelope;if(record&&isDraftMetadata(record))continue;
    hash.update(path);hash.update(file.content);
  }
  return hash.digest('hex');
}
