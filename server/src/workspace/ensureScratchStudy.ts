import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parse} from 'yaml';
import type {RecordStore} from '../store/types.js';
import {object} from '../revisions/RecordRevisionService.js';

const ID='STU-scratch';
const SCHEMA='https://computable-lab.com/schema/computable-lab/study.schema.yaml';

/** The shared workspace is a real study. Persist it before indexing or chat
 * captures source revisions; a read-only seed fallback is not a durable revision.
 * Never overwrite a lab's existing scratch study or assign it a guessed owner. */
export async function ensureScratchStudy(store:RecordStore,seedDir:string):Promise<'created'|'reused'> {
 const existing=await store.get(ID);
 if(existing){
  if(object(existing.payload).kind!=='study')throw new Error(`${ID} is occupied by a non-study record.`);
  if(existing.meta?.commitSha!=='seed')return 'reused';
 }
 const {$schema,...payload}=parse(await readFile(join(seedDir,'study',ID+'__scratch.yaml'),'utf8'));
 if($schema!==SCHEMA||payload.kind!=='study'||payload.recordId!==ID)throw new Error('The scratch study seed is invalid.');
 const saved=await store.create({envelope:{recordId:ID,schemaId:SCHEMA,payload},message:'Initialize the shared scratch workspace study'});
 if(!saved.success)throw new Error(`Cannot initialize the scratch study: ${saved.error??JSON.stringify(saved.validation??saved.lint)}`);
 return 'created';
}
