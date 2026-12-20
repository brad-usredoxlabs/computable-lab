import type {AppContext} from '../server.js';
import type {ReadContext} from '../readContext.js';
import type {RecordEnvelope} from '../store/types.js';
import {RecordRevisionReader, contentHash, object} from '../revisions/RecordRevisionService.js';
import {gcReviewContext,gcMeasuredResult,gcPin,readGcRecord,stageGcAttachment,writeGcRecord} from './GcWorkflow.js';
import {readAnnotatedStandard,readAnnotatedStandardRecord,type GcStandardPin} from './GcAnnotatedStandard.js';
import {verifyAcquisitionPackage} from '../storage/acquisitionPackage.js';
import {hashStream} from '../storage/acquisition.js';
import {verifyGcAcquisitionCompatibility} from './GcAcquisitionCompatibility.js';
import type {AclSnapshot} from '../security/AuthorizationService.js';

export const GC_COLLECTION_SCHEMA='https://computable-lab.com/schema/computable-lab/gc-sample-collection.schema.yaml';
export const GC_COLLECTION_REQUEST='https://computable-lab.com/schema/computable-lab/workflow/gc-sample-collection.schema.yaml';
export interface GcCollectionMember {
 id:string;label:string;state:'awaiting-integration'|'ready';measurementRef:GcStandardPin;methodRef:GcStandardPin;acquisitionRef:GcStandardPin;sourceRunRef:GcStandardPin;
 integrationRef?:GcStandardPin;peakArtifactRef?:GcStandardPin;signalArtifactRef?:GcStandardPin;artifactDataRefs?:GcStandardPin[];
}
export interface GcSampleCollection {
 kind:'gc-sample-collection';id:string;schemaVersion:1;title:string;createdAt:string;createdBy:string;review:{draftId:string;revision:number};
 runRef:GcStandardPin;annotatedStandardRef:GcStandardPin;previousRef?:GcStandardPin;samples:GcCollectionMember[];
}
const sourceIdentity=(pkg:Record<string,unknown>)=>contentHash([pkg.storageDeviceId,pkg.directoryKey]);
const measurementContext=(p:Record<string,unknown>)=>Object.fromEntries(['sourceRunRef','gcMethodRef','acquisitionPackageRef','gcSourceContext','eventGraphRef','measurementContextRef'].filter(key=>p[key]!==undefined).map(key=>[key,p[key]]));

/** Accepted, immutable membership. Opening it never acquires files or executes. */
export async function readGcSampleCollection(ctx:ReadContext,actor:string,raw:unknown,snapshot?:AclSnapshot){
 if(!ctx.validator.validate(raw,GC_COLLECTION_SCHEMA+'#/$defs/reference').valid)throw new Error('Choose a saved, revision-pinned GC sample collection.');
 const ref=raw as GcStandardPin,record=await readGcRecord(ctx,actor,ref.id,'gc-sample-collection',snapshot),snapshots=new RecordRevisionReader(ctx.store);
 await readGcRecord(ctx,actor,ref.revisionRef.id,'record-revision',snapshot);const frozen=await snapshots.read(ref.revisionRef,ref.id),payload=frozen.payload.snapshot as unknown as GcSampleCollection;
 if(object(payload).schemaVersion===2)throw new Error('This frozen analysis is read through its saved analysis decision. Use the analysis viewer to create a new version.');
 if(!ctx.validator.validate(payload,GC_COLLECTION_SCHEMA).valid||contentHash(record.payload)!==frozen.payload.contentHash)throw new Error('The GC sample collection changed; select its accepted version again.');
 const receipt=object((await readGcRecord(ctx,actor,payload.review.draftId,'form-draft',snapshot)).payload),writes=object(receipt.compiled).writes;
 if(receipt.status!=='accepted'||receipt.revision!==payload.review.revision||object(receipt.input).adapter!=='gc-review'||!Array.isArray(writes)||!writes.some(w=>object(w).recordId===ref.id&&contentHash(object(w).payload)===contentHash(payload)))throw new Error('The GC sample collection has no matching accepted native review.');
 await readGcRecord(ctx,actor,payload.runRef.id,'run',snapshot);await readGcRecord(ctx,actor,payload.runRef.revisionRef.id,'record-revision',snapshot);await snapshots.read(payload.runRef.revisionRef,payload.runRef.id);return {record,payload,ref};
}

/** Metadata checks are used by the browser; full checks admit native use. */
export async function verifyGcCollectionMember(ctx:ReadContext,actor:string,member:GcCollectionMember,full=true,snapshot?:AclSnapshot){
 const snapshots=new RecordRevisionReader(ctx.store),pins=[member.measurementRef,member.methodRef,member.acquisitionRef,member.sourceRunRef,member.integrationRef,member.peakArtifactRef,member.signalArtifactRef,...member.artifactDataRefs??[]].filter((p):p is GcStandardPin=>!!p);
 for(const pin of pins){
  const head=await readGcRecord(ctx,actor,pin.id,undefined,snapshot);await readGcRecord(ctx,actor,pin.revisionRef.id,'record-revision',snapshot);const frozen=await snapshots.read(pin.revisionRef,pin.id);
  const current=object(head.payload),prior=object(frozen.payload.snapshot);
  if(pin.id===member.sourceRunRef.id)continue; // unrelated run history may advance
  if(contentHash(pin.id===member.measurementRef.id?measurementContext(current):current)!==contentHash(pin.id===member.measurementRef.id?measurementContext(prior):prior))throw new Error('A pinned GC sample source changed: '+member.label+'. Review its selection again.');
  if(full&&current.kind==='data-reference'){
   const hash=await hashStream(await ctx.storageService.getProvider(String(current.storageDeviceId)).read(String(current.path)));
   if(hash.contentHash!==current.contentHash||hash.sizeBytes!==current.sizeBytes)throw new Error('Pinned GC sample artifact bytes changed: '+member.label+'.');
  }
 }
 const source=await gcReviewContext(ctx,actor,{measurementId:member.measurementRef.id},snapshot);
 if(source.method.recordId!==member.methodRef.id||source.pkg.recordId!==member.acquisitionRef.id||source.run.recordId!==member.sourceRunRef.id)throw new Error('The GC sample source lineage changed.');
 if(full){
  for(const file of object(source.pkg.payload).files as Array<{dataReferenceRef:{id:string}}>)await readGcRecord(ctx,actor,file.dataReferenceRef.id,'data-reference');
  await verifyAcquisitionPackage(ctx,source.pkg.recordId);
  if(member.integrationRef){
   const measured=await gcMeasuredResult(ctx,actor,{measurementId:member.measurementRef.id,analysisRunId:member.integrationRef.id});
   if(measured.artifacts[measured.recipe.outputs.peaks]!.recordId!==member.peakArtifactRef?.id||measured.artifacts[measured.recipe.outputs.signal]!.recordId!==member.signalArtifactRef?.id)throw new Error('The selected GC integration output changed.');
   if(object(object(measured.analysisRun.payload).engineProvenance).engineRecordId!==object(object(measured.revision.payload).engineRef).id)throw new Error('The selected integration has no matching execution-engine provenance.');
  }
 }
 return source;
}

export async function verifyGcCollectionIntegration(ctx:AppContext,actor:string,ref:unknown,measurementId:unknown){
 const collection=await readGcSampleCollection(ctx,actor,ref),member=collection.payload.samples.find(row=>row.measurementRef.id===measurementId);
 if(!member)throw new Error('Choose a sample belonging to the reviewed GC collection.');
 const standard=await readAnnotatedStandard(ctx,actor,collection.payload.annotatedStandardRef),source=await verifyGcCollectionMember(ctx,actor,member);
 await verifyGcAcquisitionCompatibility(ctx,actor,object(standard.source.pkg.payload),object(source.pkg.payload));
 return {collection,member,standard,source};
}

export async function stageGcSampleCollection(ctx:AppContext,actor:string,intent:Record<string,any>,now:()=>string){
 const run=await readGcRecord(ctx,actor,intent.runId,'run');if(!await ctx.authorizationService.canAccess(actor,'write',run))throw new Error('Write access to the analysis run is required.');
 const standard=await readAnnotatedStandard(ctx,actor,intent.annotatedStandardRef),pin=(record:RecordEnvelope)=>gcPin(ctx,actor,record,now);
 if(intent.previousRef){const previous=await readGcSampleCollection(ctx,actor,intent.previousRef);if(previous.payload.runRef.id!==run.recordId)throw new Error('The previous GC collection belongs to another analysis run.');}
 const request=String(intent.requestId??''),last=request.lastIndexOf('-');if(last<=0||!/^\d+$/.test(request.slice(last+1)))throw new Error('The collection has no reviewed-draft identity.');
 const seen=new Set<string>(),samples:GcCollectionMember[]=[],inputs:Record<string,unknown>[]=[];
 for(const [index,input]of (intent.samples as Record<string,any>[]).entries()){
  let measurementId=input.measurementId;
  if(input.folder){
   const attached=await stageGcAttachment(ctx,actor,{operation:'attach-gc-package',requestId:request+':sample:'+index,runId:run.recordId,methodId:standard.source.method.recordId,...object(input.folder)},now,standard.source.method);
   measurementId=attached.measurementId;
  }
  const source=await gcReviewContext(ctx,actor,{measurementId}),key=sourceIdentity(object(source.pkg.payload));
  if(key===sourceIdentity(object(standard.source.pkg.payload)))throw new Error('The annotated standard acquisition cannot also be a sample.');
  if(seen.has(key))throw new Error('A GC acquisition is selected more than once. Remove the duplicate sample.');seen.add(key);
  for(const file of object(source.pkg.payload).files as Array<{dataReferenceRef:{id:string}}>)await readGcRecord(ctx,actor,file.dataReferenceRef.id,'data-reference');
  await verifyAcquisitionPackage(ctx,source.pkg.recordId);await verifyGcAcquisitionCompatibility(ctx,actor,object(standard.source.pkg.payload),object(source.pkg.payload));
  const member:GcCollectionMember={id:'sample-'+key.slice(0,16),label:input.label??String(object(source.target.payload).title??source.target.recordId),state:'awaiting-integration',measurementRef:await pin(source.target),methodRef:await pin(source.method),acquisitionRef:await pin(source.pkg),sourceRunRef:await pin(source.run)};
  if(input.analysisRunId){
   const measured=await gcMeasuredResult(ctx,actor,{measurementId,analysisRunId:input.analysisRunId});
   if(object(object(measured.analysisRun.payload).engineProvenance).engineRecordId!==object(object(measured.revision.payload).engineRef).id)throw new Error('The selected integration has no matching execution-engine provenance.');
   member.state='ready';member.integrationRef=await pin(measured.analysisRun);member.peakArtifactRef=await pin(measured.artifacts[measured.recipe.outputs.peaks]!);member.signalArtifactRef=await pin(measured.artifacts[measured.recipe.outputs.signal]!);member.artifactDataRefs=[];
   for(const artifact of Object.values(measured.artifacts)){const ref=object(object(artifact.payload).dataReferenceRef);if(ref.id)member.artifactDataRefs.push(await pin(await readGcRecord(ctx,actor,ref.id,'data-reference')))}
  }
  samples.push(member);inputs.push({measurementId,...(input.analysisRunId?{analysisRunId:input.analysisRunId}:{}),label:member.label});
 }
 const id='GCCOL-'+contentHash([actor,request]).slice(0,24).toUpperCase(),payload:GcSampleCollection={kind:'gc-sample-collection',id,schemaVersion:1,title:intent.title,createdAt:now(),createdBy:actor,review:{draftId:request.slice(0,last),revision:Number(request.slice(last+1))},runRef:await pin(run),annotatedStandardRef:standard.ref,...(intent.previousRef?{previousRef:intent.previousRef}:{}),samples};
 const record=await writeGcRecord(ctx,actor,{recordId:id,schemaId:GC_COLLECTION_SCHEMA,payload}),ref=await pin(record);
 return {collectionId:id,collectionRevisionId:ref.revisionRef.id,collectionRef:ref,annotatedStandardRef:standard.ref,sampleInputs:inputs,collectionTitle:payload.title,standardMeasurementId:standard.payload.sources.measurement.id,standardRunId:standard.payload.sources.integration.id,summary:`Save ${samples.length} GC sample(s); ${samples.filter(s=>s.state==='ready').length} have a selected successful integration. Integration runs only with an explicit Run action.`,recordFields:[{label:'Collection',value:payload.title},{label:'Samples',value:samples.map(s=>s.label+' · '+s.state).join('\n')},{label:'Annotated standard',value:standard.record.recordId}]};
}

export async function readGcSampleCollectionView(ctx:ReadContext,actor:string,ref:unknown,snapshot?:AclSnapshot){
 const acl=snapshot??await ctx.authorizationService.buildAclSnapshot(),collection=await readGcSampleCollection(ctx,actor,ref,acl),rows=[];
 for(const member of collection.payload.samples){
  let diagnostic='';const attempts=[];
  try{
   const source=await verifyGcCollectionMember(ctx,actor,member,false,acl);
   for(const raw of object(source.target.payload).gcRunRefs as Array<{id:string}>??[]){
    const run=await readGcRecord(ctx,actor,raw.id,'analysis-run',acl),revision=await readGcRecord(ctx,actor,object(object(run.payload).revisionRef).id,'analysis-revision',acl);
    if(object(object(object(revision.payload).gcReview).measurementRef).id!==source.target.recordId)continue;
    attempts.push({analysisRunId:run.recordId,status:object(run.payload).status,error:object(run.payload).error??null});
   }
  }catch(error){diagnostic=(error as Error).message}
  rows.push({...member,available:!diagnostic,...(diagnostic?{diagnostic}:{}),attempts});
 }
 return {recordId:collection.record.recordId,ref:collection.ref,payload:{...collection.payload,samples:rows}};
}
/** Restore the selected acquisition set without scanning other collections or reports. */
export async function readGcSelectedCollection(ctx:AppContext,actor:string,runId:string,collectionId:string,revisionId:string){
 const acl=await ctx.authorizationService.buildAclSnapshot();
 const run=await readGcRecord(ctx,actor,runId,'run',acl);
 const ref={kind:'record',type:'gc-sample-collection',id:collectionId,revisionRef:{kind:'record',type:'record-revision',id:revisionId}};
 const collection=await readGcSampleCollectionView(ctx,actor,ref,acl);
 if(collection.payload.runRef.id!==runId)throw new Error('The selected sample collection belongs to another run.');
 const standard=await readAnnotatedStandardRecord(ctx,actor,collection.payload.annotatedStandardRef,acl);
 return {
  run:{recordId:run.recordId,payload:{title:object(run.payload).title}},
  annotatedStandards:[{recordId:standard.record.recordId,ref:standard.ref,payload:{title:standard.payload.title},available:true}],
  sampleCollections:[collection],sampleSources:[],
 };
}
export async function listGcSampleCollections(ctx:AppContext,actor:string,runId:string,snapshot?:AclSnapshot){
 const collections=[],acl=snapshot??await ctx.authorizationService.buildAclSnapshot();
 for(const record of await ctx.store.list({kind:'gc-sample-collection'})){
  if(object(object(record.payload).runRef).id!==runId||!await ctx.authorizationService.canAccess(actor,'read',record,acl))continue;
  try{
   const receipt=await readGcRecord(ctx,actor,object(object(record.payload).review).draftId,'form-draft',acl),ref=object(object(receipt.payload).compiled).result;
   collections.push(await readGcSampleCollectionView(ctx,actor,object(ref).collectionRef,acl));
  }catch{continue} // an unaccepted or altered record is never offered as a source
 }
 return collections;
}

/** A catalogue of candidates, not qualification of their sources. No bytes or
 * signal tables are loaded until the scientist selects them for native review. */
export async function gcCollectionSourceOptions(ctx:AppContext,actor:string,measurements:RecordEnvelope[],snapshot?:AclSnapshot){
 const sources=[],acl=snapshot??await ctx.authorizationService.buildAclSnapshot();
 for(const record of measurements){
  if(object(record.payload).workingAnalysis)continue;
  const runs=[];
  for(const raw of (object(record.payload).gcRunRefs??[]) as Array<{id:string}>){
   try{
    const run=await ctx.store.get(raw.id);
    if(!run||object(run.payload).kind!=='analysis-run'||!await ctx.authorizationService.canAccess(actor,'read',run,acl))continue;
    const revisionId=object(object(run.payload).revisionRef).id;if(typeof revisionId!=='string')continue;
    const revision=await ctx.store.get(revisionId);
    if(!revision||object(revision.payload).kind!=='analysis-revision'||!await ctx.authorizationService.canAccess(actor,'read',revision,acl))continue;
    if(object(object(object(revision.payload).gcReview).measurementRef).id===record.recordId)runs.push({analysisRunId:run.recordId,status:object(run.payload).status});
   }catch{continue}
  }
  sources.push({measurementId:record.recordId,label:String(object(record.payload).title??record.recordId),sourceRunId:object(object(record.payload).sourceRunRef).id,runs});
 }
 return sources;
}
