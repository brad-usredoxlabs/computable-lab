import type {AclSnapshot} from '../security/AuthorizationService.js';
import type {AppContext} from '../server.js';
import type {ReadContext} from '../readContext.js';
import type {RecordEnvelope} from '../store/types.js';
import {RecordRevisionReader, contentHash, object, RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {gcHistoricalResult,gcPin,gcRef,readGcRecord,writeGcRecord,verifyGcAnalysisSources} from './GcWorkflow.js';
import {getCompoundClassRegistry} from '../registry/CompoundClassRegistry.js';
import {hashStream} from '../storage/acquisition.js';

export const GC_STANDARD_SCHEMA='https://computable-lab.com/schema/computable-lab/gc-annotated-standard.schema.yaml';
export type GcStandardPin=ReturnType<typeof gcRef>&{revisionRef:{kind:'record';type:'record-revision';id:string}};
export interface GcAnnotatedStandard {
 kind:'gc-annotated-standard';id:string;schemaVersion:1;title:string;createdBy:string;createdAt:string;
 adoption?:Record<string,unknown>;
 review:{draftId:string;revision:number};sources:Record<'measurement'|'method'|'acquisition'|'integration'|'integrationRevision'|'engine'|'peaks'|'signal',GcStandardPin>&Partial<Record<'peakData'|'signalData',GcStandardPin>>;
 parameters:Record<string,unknown>;engineProvenance:Record<string,unknown>;assignments:Record<string,any>[];assignmentHash:string;
 unavailable:Record<string,unknown>[];unassignedPeaks:number[];unassignedReason?:string;limitations:string[];
 library?:{id:string;revision:string;snapshot:Record<string,unknown>};orderingAssumption?:string;
}

/** Called only inside the native completion's staging store. Preview and reject
 * cannot publish a standard. The accepted native receipt is verified on use. */
export async function stageAnnotatedStandard(ctx:AppContext,actor:string,source:Awaited<ReturnType<typeof gcHistoricalResult>>,assignments:Record<string,any>[],review:GcAnnotatedStandard['review'],unassignedReason:unknown,now:()=>string,adoption?:Record<string,unknown>){
 const pin=(record:RecordEnvelope)=>gcPin(ctx,actor,record,now),analysis=object(object(source.method.payload).analysis),declared=object(analysis.standard);
 const engine=await readGcRecord(ctx,actor,object(object(source.revision.payload).engineRef).id,'analysis-engine');
 // Use the exact engine revision reviewed for the integration, even if its
 // installation metadata has subsequently changed.
 const engineRef=object(object(source.revision.payload).engineRef),engineRevision=object(engineRef.revisionRef);
 if(!engineRevision.id)throw new Error('The standard integration has no pinned engine revision.');
 await readGcRecord(ctx,actor,engineRevision.id,'record-revision');
 await new RecordRevisionService(ctx.store).read({id:String(engineRevision.id)},engine.recordId);
 const library=typeof declared.libraryId==='string'?getCompoundClassRegistry().get(declared.libraryId):undefined;
 if(declared.libraryId&&!library)throw new Error('The declared standard library is unavailable.');
 const artifactData:Partial<Record<'peakData'|'signalData',GcStandardPin>>={};
 for(const [role,name]of [['peakData',source.recipe.outputs.peaks],['signalData',source.recipe.outputs.signal]] as const){
  const ref=object(object(source.artifacts[name]!.payload).dataReferenceRef);
  if(ref.id)artifactData[role]=await pin(await readGcRecord(ctx,actor,ref.id,'data-reference'));
 }
 const id='GCSTD-'+contentHash([actor,review]).slice(0,24).toUpperCase();
 const payload:GcAnnotatedStandard={kind:'gc-annotated-standard',id,schemaVersion:1,title:String(object(source.target.payload).title??'GC standard')+' · reviewed standard',createdBy:actor,createdAt:now(),review,...(adoption?{adoption}:{}),
  sources:{...artifactData,measurement:await pin(source.target),method:await pin(source.method),acquisition:await pin(source.pkg),integration:await pin(source.analysisRun),integrationRevision:await pin(source.revision),engine:engineRef as GcStandardPin,peaks:await pin(source.artifacts[source.recipe.outputs.peaks]!),signal:await pin(source.artifacts[source.recipe.outputs.signal]!)},
  parameters:object(object(source.analysisRun.payload).parameters),engineProvenance:object(object(source.analysisRun.payload).engineProvenance),assignments,assignmentHash:contentHash(assignments),unavailable:Array.isArray(declared.unavailable)?declared.unavailable:[],
  unassignedPeaks:source.rows.filter(row=>!assignments.some(a=>object(a.provenance).source_peak_label===String(row[source.recipe.peakFields.id]))).map(row=>Number(row[source.recipe.peakFields.id])),
  ...(unassignedReason?{unassignedReason:String(unassignedReason)}:{}),...(library?{library:{id:library.id,revision:contentHash(library),snapshot:structuredClone(library) as unknown as Record<string,unknown>}}:{}),...(declared.elutionOrderAssumption?{orderingAssumption:String(declared.elutionOrderAssumption)}:{}),
  limitations:['Reviewed peak identities and measured retention times apply to these acquisition conditions.','Unavailable or unassigned components are unresolved, not zero quantities.','This handoff does not establish calibration, absolute concentration or original-sample composition.']};
 const record=await writeGcRecord(ctx,actor,{recordId:id,schemaId:GC_STANDARD_SCHEMA,payload});
 return {record,ref:await pin(record)};
}

/** Resolve an explicit versioned handoff. Mutable method captions are never the
 * identity authority for this standard. All source reads retain ordinary ACLs. */
export async function readAnnotatedStandardRecord(ctx:ReadContext,actor:string,raw:unknown,snapshot?:AclSnapshot){
 const shape=ctx.validator.validate(raw,GC_STANDARD_SCHEMA+'#/$defs/reference');
 if(!shape.valid)throw new Error('Choose a saved, revision-pinned annotated standard.');
 const ref=raw as GcStandardPin,record=await readGcRecord(ctx,actor,ref.id,'gc-annotated-standard',snapshot),revisions=new RecordRevisionReader(ctx.store);
 await readGcRecord(ctx,actor,ref.revisionRef.id,'record-revision',snapshot);
 const frozen=await revisions.read(ref.revisionRef,ref.id),payload=frozen.payload.snapshot as unknown as GcAnnotatedStandard;
 if(!ctx.validator.validate(payload,GC_STANDARD_SCHEMA).valid||contentHash(record.payload)!==frozen.payload.contentHash)throw new Error('The annotated standard changed; select its accepted version again.');
 const receipt=object((await readGcRecord(ctx,actor,payload.review.draftId,'form-draft',snapshot)).payload),compiled=object(receipt.compiled),writes=Array.isArray(compiled.writes)?compiled.writes:[];
 if(receipt.status!=='accepted'||receipt.revision!==payload.review.revision||object(receipt.input).adapter!=='gc-review'||!writes.some(write=>object(write).recordId===record.recordId&&contentHash(object(write).payload)===contentHash(payload)))throw new Error('The annotated standard has no matching accepted native review.');
 const snapshots:Record<string,RecordEnvelope>={};
 for(const [role,pin]of Object.entries(payload.sources)){
  const head=await readGcRecord(ctx,actor,pin.id,undefined,snapshot);await readGcRecord(ctx,actor,pin.revisionRef.id,'record-revision',snapshot);
  const saved=await revisions.read(pin.revisionRef,pin.id);
  // Naming and receipt history can change on the source measurement/method.
  // Executed results and acquired bytes cannot silently change underneath it.
  if(!['measurement','method','engine'].includes(role)&&contentHash(head.payload)!==saved.payload.contentHash)throw new Error('A pinned annotated-standard source changed: '+role+'.');
  snapshots[role]={...head,payload:saved.payload.snapshot};
 }
 return {record,payload,ref,snapshots};
}

export async function readAnnotatedStandard(ctx:ReadContext,actor:string,raw:unknown,peaksOnly=false){
 const acl=await ctx.authorizationService.buildAclSnapshot();
 const {record,payload,ref,snapshots}=await readAnnotatedStandardRecord(ctx,actor,raw,acl);
 const source=await gcHistoricalResult(ctx,actor,{measurementId:payload.sources.measurement.id,analysisRunId:payload.sources.integration.id},acl,peaksOnly);
 for(const [role,id]of [['method',source.method.recordId],['acquisition',source.pkg.recordId],['integrationRevision',source.revision.recordId],['peaks',source.artifacts[source.recipe.outputs.peaks]!.recordId],['signal',source.artifacts[source.recipe.outputs.signal]!.recordId]])if(payload.sources[role as keyof typeof payload.sources]?.id!==id)throw new Error('The annotated standard source lineage differs from its integration.');
 const frozenAssignments=(object(object(snapshots.method!.payload).analysis).compound_assignments??[]) as Record<string,any>[];
 if(contentHash(payload.assignments)!==payload.assignmentHash||contentHash(frozenAssignments.filter(a=>object(object(a.provenance).source_run_ref).id===source.analysisRun.recordId))!==payload.assignmentHash)throw new Error('The annotated standard identities differ from their frozen method.');
 const resolved={...source,target:snapshots.measurement!,method:snapshots.method!,pkg:snapshots.acquisition!,sourceContext:object(object(snapshots.measurement!.payload).gcSourceContext)};
 await verifyGcAnalysisSources(ctx,actor,resolved,source.revision,acl);
 for(const artifact of Object.values(source.artifacts)){
  const dataRef=object(object(artifact.payload).dataReferenceRef);if(!dataRef.id)continue;
  const data=object((await readGcRecord(ctx,actor,dataRef.id,'data-reference',acl)).payload),hash=await hashStream(await ctx.storageService.getProvider(String(data.storageDeviceId)).read(String(data.path)));
  if(hash.contentHash!==data.contentHash||hash.sizeBytes!==data.sizeBytes)throw new Error('Pinned annotated-standard artifact bytes changed.');
 }
 return {record,payload,ref,source:resolved};
}

export async function listAnnotatedStandards(ctx:AppContext,actor:string,snapshot?:AclSnapshot){
 const standards=[],acl=snapshot??await ctx.authorizationService.buildAclSnapshot();
 const summary=(payload:Record<string,unknown>)=>Object.fromEntries(['title','schemaVersion','createdAt','sources','assignments','unavailable','unassignedPeaks','unassignedReason','limitations','orderingAssumption'].filter(key=>payload[key]!==undefined).map(key=>[key,payload[key]]));
 for(const record of await ctx.store.list({kind:'gc-annotated-standard'})){
  if(!await ctx.authorizationService.canAccess(actor,'read',record,acl))continue;
  const payload=object(record.payload),receipt=await ctx.store.get(String(object(payload.review).draftId));
  // The output revision is already in the accepted receipt; listing never
  // captures a new revision or repairs an old review.
  if(!receipt||!await ctx.authorizationService.canAccess(actor,'read',receipt,acl))continue;
  const result=object(object(object(receipt.payload).compiled).result),ref=result.annotatedStandardRef??object(result.completion).annotatedStandardRef;
  if(object(ref).id!==record.recordId)continue;
  try{const verified=await readAnnotatedStandardRecord(ctx,actor,ref,acl);standards.push({recordId:record.recordId,payload:summary(verified.payload as unknown as Record<string,unknown>),ref,available:true,evidenceCheck:'saved-metadata; source bytes checked on selection and use'})}
  catch(error){standards.push({recordId:record.recordId,payload:summary(payload),ref,available:false,diagnostic:(error as Error).message})}
 }
 return standards;
}
