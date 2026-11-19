import {createHash} from 'node:crypto';
import type {AppContext} from '../server.js';
import type {RecordEnvelope} from '../store/types.js';
import {object} from '../revisions/RecordRevisionService.js';
import {sequenceConfig} from './sequenceRuntime.js';
type Reader=(id:string)=>Promise<RecordEnvelope>;
/** The existing analysis store owns bytes; this reader verifies their declared identity. */
export async function readSequenceArtifact(ctx:AppContext,artifact:Record<string,any>,read?:Reader):Promise<any> {
 if(artifact.value!==undefined)return artifact.value;
 const id=object(artifact.dataReferenceRef).id;if(typeof id!=='string')throw new Error('Saved analysis artifact has no data.');
 const envelope=read?await read(id):await ctx.store.get(id);if(!envelope)throw new Error('Saved analysis data was removed.');
 const p=object(envelope.payload);
 if(p.kind!=='data-reference'||typeof p.storageDeviceId!=='string'||typeof p.path!=='string'||typeof p.contentHash!=='string')throw new Error('Saved analysis data reference is incomplete.');
 const limit=(await sequenceConfig('capabilities')).limits.maxArtifactBytes;
 const chunks:Buffer[]=[];let size=0;const stream=await ctx.storageService.getProvider(p.storageDeviceId).read(p.path);
 for await(const chunk of stream as AsyncIterable<Buffer|string>){const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=bytes.length;if(size>limit)throw new Error('Saved analysis artifact exceeds the configured read limit.');chunks.push(bytes);}
 const bytes=Buffer.concat(chunks);
 if(createHash('sha256').update(bytes).digest('hex')!==p.contentHash)throw new Error('Saved analysis artifact checksum changed.');
 return JSON.parse(bytes.toString('utf8'));
}
export async function hydrateSequenceManifest(ctx:AppContext,manifest:Record<string,any>,read:Reader) {
 return {...manifest,artifacts:await Promise.all((manifest.artifacts??[]).map(async(artifact:Record<string,any>)=>({...artifact,value:await readSequenceArtifact(ctx,artifact,read)})))};
}
