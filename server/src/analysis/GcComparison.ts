import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {FastifyInstance} from 'fastify';
import type {AppContext} from '../server.js';
import type {ReadContext} from '../readContext.js';
import type {AclSnapshot} from '../security/AuthorizationService.js';
import {RecordRevisionReader, contentHash, object} from '../revisions/RecordRevisionService.js';
import {gcPin,readGcRecord,writeGcRecord} from './GcWorkflow.js';
import {readAnnotatedStandard,readAnnotatedStandardRecord,type GcStandardPin} from './GcAnnotatedStandard.js';
import {readGcSampleCollection,verifyGcCollectionMember} from './GcSampleCollection.js';
import {getAnalysisArtifactContent} from './analysisArtifactContent.js';

export const GC_COMPARISON_SCHEMA='https://computable-lab.com/schema/computable-lab/gc-comparison.schema.yaml';
export const GC_COMPARISON_REQUEST='https://computable-lab.com/schema/computable-lab/workflow/gc-comparison.schema.yaml';
type MatrixMetric = {id:string; label:string; unit:string; definition:string};
export function gcMatrixPolicy(scope?: 'working') {
 const {workingMetrics, ...policy} = parse(readFileSync(new URL('../../../config/analysis/gc-comparison.yaml',import.meta.url),'utf8')) as {
  version:number; defaultMetric:string; workingDefaultMetric:string; interpretation:string; metrics:MatrixMetric[]; workingMetrics?:MatrixMetric[];
 };
 // The original comparison policy is also part of the evidence hash in v1 records.
 return scope === 'working' ? {...policy, metrics:[...(workingMetrics ?? []), ...policy.metrics]} : policy;
}
type Peak=Record<string,unknown>;
export interface GcMatrixMatch {sampleId:string;standardPeak:number;samplePeak:number|null;reason?:string}
interface Target {standardPeak:number;label:string;compoundRef?:Record<string,unknown>;group?:Record<string,unknown>;rtMin:number|null;rtWindowMin:number;supported:boolean;diagnostic:string}
interface Sample {id:string;label:string;state:string;rows:Peak[];diagnostic:string}
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const area=(row:Peak|undefined)=>row&&!row.saturated&&finite(row.area_pa_min)&&row.area_pa_min>=0?row.area_pa_min:null;

async function peakTable(ctx:ReadContext,actor:string,pin:GcStandardPin,runId:string,acl:AclSnapshot){
 const record=await readGcRecord(ctx,actor,pin.id,'analysis-output-artifact',acl),payload=object(record.payload);
 if(object(payload.runRef).id!==runId||payload.name!=='peak_table')throw new Error('A GC comparison peak table belongs to another integration.');
 if(payload.dataReferenceRef)await readGcRecord(ctx,actor,object(payload.dataReferenceRef).id,'data-reference',acl);
 const value=object(payload.inlineValue??(await getAnalysisArtifactContent(ctx,record.recordId)).content),rows=value.rows;
 if(!Array.isArray(rows)||!rows.length||rows.some(row=>!finite(object(row).peak))||new Set(rows.map(row=>object(row).peak)).size!==rows.length)throw new Error('The selected integration has no unambiguous accepted peak table.');
 return rows as Peak[];
}

/** Loads accepted tables only. Never captures revisions, acquires folders or runs an engine. */
async function comparisonContext(ctx:ReadContext,actor:string,ref:unknown,full=false,snapshot?:AclSnapshot){
 const acl=snapshot??await ctx.authorizationService.buildAclSnapshot(),collection=await readGcSampleCollection(ctx,actor,ref,acl);
 const standard=await readAnnotatedStandardRecord(ctx,actor,collection.payload.annotatedStandardRef,acl);
 if(full)await readAnnotatedStandard(ctx,actor,collection.payload.annotatedStandardRef);
 const standardRows=await peakTable(ctx,actor,standard.payload.sources.peaks,standard.payload.sources.integration.id,acl),targets:Target[]=[],samples:Sample[]=[];
 const identities=new Map<string,number>();
 const identity=(assignment:Record<string,unknown>)=>{const compound=object(assignment.compound_ref),group=object(assignment.group);return typeof compound.id==='string'?'compound:'+compound.id:typeof group.id==='string'?'group:'+group.id:null};
 for(const assignment of standard.payload.assignments){const id=identity(assignment);if(id)identities.set(id,(identities.get(id)??0)+1)}
 for(const assignment of standard.payload.assignments){
  const provenance=object(assignment.provenance),standardPeak=Number(provenance.source_peak_label),rows=standardRows.filter(row=>row.peak===standardPeak),compound=object(assignment.compound_ref);
  if(!Number.isFinite(standardPeak)||targets.some(t=>t.standardPeak===standardPeak)||rows.length!==1||object(provenance.source_run_ref).id!==standard.payload.sources.integration.id)throw new Error('A standard identity has no unique measured peak in its frozen integration.');
  const group=object(assignment.group),id=identity(assignment),row=rows[0]!,supported=id!==null&&identities.get(id)===1&&finite(row.rt_min)&&finite(assignment.rt_window_min)&&assignment.rt_window_min>0;
  // A group binds one measured peak. Its standard fractions never allocate a sample area.
  targets.push({standardPeak,label:assignment.label,...(compound.id?{compoundRef:compound}:group.id?{group:structuredClone(group)}:{}),rtMin:finite(row.rt_min)?row.rt_min:null,rtWindowMin:assignment.rt_window_min,supported,diagnostic:supported?'':'Duplicate or missing identity, or missing measured RT; matching is unavailable.'});
 }
 for(const member of collection.payload.samples){
  let rows:Peak[]=[],diagnostic='';
  try{
   const source=await verifyGcCollectionMember(ctx,actor,member,full,acl);
   if(full){
    const active=object(object(source.run.payload).activeExecutionRunRef).id,actual=object(source.sourceContext.actualExecutionRef).id;
    if(active!==actual&&(active||actual))throw new Error('The sample belongs to a different experimental execution.');
   }
   if(member.state==='ready')rows=await peakTable(ctx,actor,member.peakArtifactRef!,member.integrationRef!.id,acl);
  }catch(error){if(full)throw error;diagnostic=(error as Error).message}
  samples.push({id:member.id,label:member.label,state:member.state,rows,diagnostic});
 }
 const evidenceHash=contentHash({collectionRef:collection.ref,standard:standard.ref,assignments:standard.payload.assignmentHash,standardRows,samples,policy:gcMatrixPolicy()});
 return {collection,standard,standardRows,targets,samples,evidenceHash};
}
type Context=Awaited<ReturnType<typeof comparisonContext>>;
/** expectedRts maps `sampleId:standardPeak` to the retention time the standard
 * peak is expected at in that sample (e.g. through an applied retention
 * alignment). Absent keys fall back to the measured standard RT, so callers
 * without alignment behavior is unchanged. */
export type GcExpectedTimes=Record<string,number>;
/** nativeBasis marks `sampleId:standardPeak` cells of an aligned sample that
 * fall outside the alignment's anchor bracket: they keep the ordinary
 * native-RT matching rule and are labelled with the standard-rt basis. */
export type GcNativeBasis=Record<string,true>;
const expectedTime=(target:Target,sampleId:string,expectedRts:GcExpectedTimes)=>expectedRts[sampleId+':'+target.standardPeak]??target.rtMin;
const candidates=(target:Target,sample:Sample,expectedRts:GcExpectedTimes={})=>{const expected=expectedTime(target,sample.id,expectedRts);return target.supported&&expected!==null?sample.rows.filter(row=>finite(row.rt_min)&&Math.abs(row.rt_min-expected)<=target.rtWindowMin+1e-9):[]};
export function suggestGcMatrixMatches(context:Pick<Context,'targets'|'samples'>,selection:number[],expectedRts:GcExpectedTimes={}):GcMatrixMatch[]{
 const targets=context.targets.filter(t=>selection.includes(t.standardPeak));
 return context.samples.flatMap(sample=>targets.map(target=>{
  const choices=candidates(target,sample,expectedRts),peak=choices.length===1?choices[0]!.peak:null;
  // Overlapping RT windows never silently reuse one sample peak for two compounds.
  const unique=peak!==null&&!targets.some(other=>other!==target&&candidates(other,sample,expectedRts).some(row=>row.peak===peak));
  return {sampleId:sample.id,standardPeak:target.standardPeak,samplePeak:unique?peak as number:null};
 }));
}

export function buildGcComparisonMatrix(context:Pick<Context,'targets'|'samples'|'standardRows'>,selection:number[],matches:GcMatrixMatch[],expectedRts:GcExpectedTimes={},nativeBasis:GcNativeBasis={}){
 if(!selection.length||new Set(selection).size!==selection.length||selection.some(peak=>!context.targets.some(t=>t.standardPeak===peak)))throw new Error('Select a nonempty subset of the annotated standard’s measured compound peaks.');
 const targets=context.targets.filter(t=>selection.includes(t.standardPeak)),wanted=new Set(context.samples.flatMap(s=>targets.map(t=>s.id+':'+t.standardPeak))),seen=new Set<string>();
 for(const match of matches){const key=match.sampleId+':'+match.standardPeak;if(!wanted.has(key)||seen.has(key))throw new Error('Each selected compound needs exactly one match decision per collection sample.');seen.add(key)}
 if(seen.size!==wanted.size)throw new Error('Each selected compound needs an explicit peak or unresolved decision for every sample.');
 const columns=[{id:'standard-reference',label:'Standard (reference)',role:'standard-reference' as const,denominator:null as number|null,diagnostic:''},...context.samples.map(s=>({id:s.id,label:s.label,role:'sample' as const,denominator:null as number|null,diagnostic:s.diagnostic}))];
 type Cell={peak:number|null;state:'matched'|'unresolved'|'awaiting-integration'|'unusable';diagnostic:string;selected_area_percent:number|null;area_pa_min:number|null;rt_min:number|null;height_pa:number|null;area_percent:number|null;matchBasis?:'standard-rt'|'aligned-rt';alignedExpectedRtMin?:number|null};
 const rows=targets.map(t=>({standardPeak:t.standardPeak,label:t.label,...(t.compoundRef?{compoundRef:t.compoundRef}:t.group?{group:t.group}:{}),cells:{} as Record<string,Cell>}));
 for(const column of columns){
  const sample=context.samples.find(s=>s.id===column.id),table=sample?.rows??context.standardRows,used=new Set<number>();
  const allAreas=table.map(area),total=allAreas.length&&allAreas.every(a=>a!==null)?allAreas.reduce<number>((sum,a)=>sum+a!,0):null;
  for(const [index,target]of targets.entries()){
   const match=sample?matches.find(m=>m.sampleId===sample.id&&m.standardPeak===target.standardPeak):undefined,peak=sample?match!.samplePeak:target.standardPeak,row=table.find(r=>r.peak===peak);
   if(sample&&peak!==null){
    if(!target.supported)throw new Error('An unresolved standard identity cannot establish an individual sample match.');
    if(!row||!finite(row.rt_min)||used.has(peak))throw new Error('Choose one distinct measured sample peak per compound.');used.add(peak);
    if(Math.abs(row.rt_min-expectedTime(target,sample.id,expectedRts)!)>target.rtWindowMin+1e-9&&!match?.reason?.trim())throw new Error('A match outside the standard RT window needs an explicit override reason.');
   }
   const usable=target.supported&&!sample?.diagnostic?area(row):null;
   const state:Cell['state']=sample?.diagnostic||!target.supported?'unusable':sample?.state==='awaiting-integration'?'awaiting-integration':!row?'unresolved':usable===null?'unusable':'matched';
   const count=sample?candidates(target,sample,expectedRts).length:0;
   const diagnostic=sample?.diagnostic||target.diagnostic||(state==='awaiting-integration'?'No successful integration is selected.':state==='unresolved'?(count>1?'Multiple RT candidates; choose a measured peak.':count===1?'No peak selected; review the candidate and any overlapping RT windows.':'No accepted peak selected in the RT window; absence is not established.'):state==='unusable'?'Saturated, negative or missing area.':match?.reason??'');
   // A matched cell whose expectation came from an applied alignment is
   // labelled with its aligned basis and the expected time behind it. The
   // measured rt_min above is never rewritten by the alignment.
   const expected=sample?expectedRts[sample.id+':'+target.standardPeak]:undefined,
     alignedBasis=state==='matched'&&expected!==undefined&&target.rtMin!==null&&expected!==target.rtMin,
     native=state==='matched'&&sample!==undefined&&nativeBasis[sample.id+':'+target.standardPeak]===true;
   rows[index]!.cells[column.id]={peak,state,diagnostic:[diagnostic,...(target.group?['Co-eluting group: combined measured peak only; member amounts are not determined.']:[])].filter(Boolean).join(' '),selected_area_percent:null,area_pa_min:usable,rt_min:row&&finite(row.rt_min)?row.rt_min:null,height_pa:row&&finite(row.height_pa)&&row.height_pa>=0?row.height_pa:null,area_percent:usable!==null&&total!==null&&Number.isFinite(total)&&total>0?100*(usable/total):null,...(alignedBasis?{matchBasis:'aligned-rt' as const,alignedExpectedRtMin:expected}:native?{matchBasis:'standard-rt' as const}:{})};
  }
  const values=rows.map(row=>row.cells[column.id]!.area_pa_min),sum=values.every(value=>value!==null)?values.reduce<number>((n,value)=>n+value!,0):null;
  column.denominator=sum!==null&&Number.isFinite(sum)&&sum>0?sum:null;
  if(column.denominator!==null)for(const row of rows)row.cells[column.id]!.selected_area_percent=100*(row.cells[column.id]!.area_pa_min!/column.denominator);
  else column.diagnostic=column.diagnostic||'Selected-area percentage unavailable: every selected area must be usable and their sum must be positive.';
 }
 return {columns,rows};
}

/** Accepted result verification; no source data are returned without current source access. */
export async function readGcComparison(ctx:ReadContext,actor:string,raw:unknown,acl?:AclSnapshot,verifySources=true){
 acl??=await ctx.authorizationService.buildAclSnapshot();
 if(!ctx.validator.validate(raw,GC_COMPARISON_SCHEMA+'#/$defs/reference').valid)throw new Error('Choose a revision-pinned GC comparison.');
 const ref=raw as GcStandardPin,record=await readGcRecord(ctx,actor,ref.id,'gc-comparison',acl);
 await readGcRecord(ctx,actor,ref.revisionRef.id,'record-revision',acl);
 const frozen=await new RecordRevisionReader(ctx.store).read(ref.revisionRef,ref.id),payload=object(frozen.payload.snapshot);
 if(payload.schemaVersion===2)return (await import('./GcFrozenReports.js')).readFrozenGcResult(ctx,actor,raw,'comparison');
 if(!ctx.validator.validate(payload,GC_COMPARISON_SCHEMA).valid||contentHash(record.payload)!==frozen.payload.contentHash)throw new Error('The saved GC comparison changed.');
 const receipt=object((await readGcRecord(ctx,actor,object(payload.review).draftId,'form-draft',acl)).payload),writes=object(receipt.compiled).writes;
 if(receipt.status!=='accepted'||receipt.revision!==object(payload.review).revision||object(receipt.input).adapter!=='gc-review'||!Array.isArray(writes)||!writes.some(w=>object(w).recordId===ref.id&&contentHash(object(w).payload)===contentHash(payload)))throw new Error('The GC comparison has no matching accepted native review.');
 const collection=await readGcSampleCollection(ctx,actor,payload.collectionRef,acl);
 if(object(payload.runRef).id!==collection.payload.runRef.id||contentHash(payload.annotatedStandardRef)!==contentHash(collection.payload.annotatedStandardRef))throw new Error('The GC comparison source lineage changed.');
 if(verifySources){
  await readAnnotatedStandardRecord(ctx,actor,collection.payload.annotatedStandardRef,acl);
  for(const member of collection.payload.samples)await verifyGcCollectionMember(ctx,actor,member,false,acl);
 }
 return {record,ref,payload};
}

export async function inspectGcComparison(ctx:AppContext,actor:string,runId:string,input:Record<string,any>){
 const valid=ctx.validator.validate(input,GC_COMPARISON_REQUEST+'#/$defs/inspection');if(!valid.valid)throw new Error('Invalid GC comparison inspection: '+JSON.stringify(valid.errors));
 const context=await comparisonContext(ctx,actor,input.collectionRef);
 if(context.collection.payload.runRef.id!==runId)throw new Error('The GC collection belongs to another analysis run.');
 const saved=input.comparisonRef?await readGcComparison(ctx,actor,input.comparisonRef):null;
 if(saved&&contentHash(saved.payload.collectionRef)!==contentHash(context.collection.ref))throw new Error('The comparison belongs to another collection version.');
 const selectedPeaks=(input.selectedPeaks??saved?.payload.selectedPeaks??context.targets.filter(t=>t.supported).map(t=>t.standardPeak)) as number[];
 const matches=(input.matches??(input.selectedPeaks?undefined:saved?.payload.matches)??suggestGcMatrixMatches(context,selectedPeaks)) as GcMatrixMatch[];
 if(saved&&saved.payload.evidenceHash!==context.evidenceHash)throw new Error('Saved GC comparison source evidence changed; review a new version.');
 let matrix=null,matrixDiagnostic='';
 try{matrix=saved&&input.selectedPeaks===undefined&&input.matches===undefined?saved.payload.matrix as ReturnType<typeof buildGcComparisonMatrix>:selectedPeaks.length?buildGcComparisonMatrix(context,selectedPeaks,matches):null}catch(error){matrixDiagnostic=(error as Error).message}
 return {collectionRef:context.collection.ref,sources:{annotatedStandardRef:context.standard.ref,standardPeaks:context.standard.payload.sources.peaks,samples:context.collection.payload.samples.map(member=>({sampleId:member.id,measurementRef:member.measurementRef,integrationRef:member.integrationRef??null,peakArtifactRef:member.peakArtifactRef??null}))},evidenceHash:context.evidenceHash,compounds:context.targets,samples:context.samples,selectedPeaks,matches,matrix,matrixDiagnostic,policy:gcMatrixPolicy(),saved:saved?{ref:saved.ref,title:saved.payload.title,notes:saved.payload.notes,selectedPeaks:saved.payload.selectedPeaks,matches:saved.payload.matches}:null};
}

/** Verify the saved calculation's observed evidence without recomputing values. */
export async function verifyGcComparisonSources(ctx:ReadContext,actor:string,ref:unknown,full=false,snapshot?:AclSnapshot){
 const comparison=await readGcComparison(ctx,actor,ref,snapshot);if(comparison.payload.schemaVersion===2)throw new Error('Refine the saved analysis in the visual analyzer to create a new version.');const context=await comparisonContext(ctx,actor,comparison.payload.collectionRef,full,snapshot);
 if(comparison.payload.evidenceHash!==context.evidenceHash)throw new Error('The saved comparison evidence changed. Review a new comparison before reporting.');
 return {comparison,collection:context.collection,standard:context.standard};
}

export async function stageGcComparison(ctx:AppContext,actor:string,intent:Record<string,any>,now:()=>string){
 if(!String(intent.title??'').trim()||!String(intent.notes??'').trim())throw new Error('Name the comparison and retain review notes.');
 const context=await comparisonContext(ctx,actor,intent.collectionRef,true),run=await readGcRecord(ctx,actor,intent.runId,'run');
 if(context.collection.payload.runRef.id!==run.recordId||!await ctx.authorizationService.canAccess(actor,'write',run))throw new Error('Write access to the collection’s analysis run is required.');
 if(!context.samples.length)throw new Error('Add at least one sample to the collection before comparing.');
 if(intent.evidenceHash!==context.evidenceHash)throw new Error('The displayed GC comparison evidence changed. Reload the collection’s peak tables before reviewing.');
 if(intent.previousRef){const old=await readGcComparison(ctx,actor,intent.previousRef,undefined,false);if(object(old.payload.runRef).id!==run.recordId)throw new Error('The previous comparison belongs to another run.');}
 const matrix=buildGcComparisonMatrix(context,intent.selectedPeaks,intent.matches),request=String(intent.requestId??''),split=request.lastIndexOf('-');
 if(split<=0||!/^\d+$/.test(request.slice(split+1)))throw new Error('The GC comparison has no native draft identity.');
 const id='GCCMP-'+contentHash([actor,request]).slice(0,24).toUpperCase(),policy=gcMatrixPolicy();
 const payload={kind:'gc-comparison',id,schemaVersion:1,title:intent.title,createdAt:now(),createdBy:actor,review:{draftId:request.slice(0,split),revision:Number(request.slice(split+1))},runRef:await gcPin(ctx,actor,run,now),collectionRef:context.collection.ref,annotatedStandardRef:context.collection.payload.annotatedStandardRef,evidenceHash:context.evidenceHash,selectedPeaks:intent.selectedPeaks,matches:intent.matches,notes:intent.notes,matrix,metrics:policy.metrics,interpretation:policy.interpretation,...(intent.previousRef?{previousRef:intent.previousRef}:{})};
 const record=await writeGcRecord(ctx,actor,{recordId:id,schemaId:GC_COMPARISON_SCHEMA,payload}),ref=await gcPin(ctx,actor,record,now);
 return {comparisonId:id,comparisonRef:ref,collectionRef:context.collection.ref,summary:'Save the reviewed multi-sample peak matches and within-sample selected-area matrix. Source integrations are unchanged.',recordFields:[{label:'Comparison',value:intent.title},{label:'Selected compounds / groups',value:String(matrix.rows.length)},{label:'Samples',value:String(context.samples.length)},{label:'Percentage basis',value:policy.metrics[0]!.definition},{label:'Unresolved sample denominators',value:String(matrix.columns.filter(c=>c.role==='sample'&&c.denominator===null).length)},{label:'Review notes',value:intent.notes}]};
}

export async function listGcComparisons(ctx:AppContext,actor:string,runId:string,acl:AclSnapshot){
 const results=[];
 for(const record of await ctx.store.list({kind:'gc-comparison'})){
  const p=object(record.payload);if(object(p.runRef).id!==runId||!await ctx.authorizationService.canAccess(actor,'read',record,acl))continue;
  try{
   const receipt=await readGcRecord(ctx,actor,object(p.review).draftId,'form-draft',acl),ref=object(object(receipt.payload).compiled).result;
   const saved=await readGcComparison(ctx,actor,object(ref).comparisonRef,acl);
   results.push({ref:saved.ref,title:p.title,collectionRef:p.collectionRef,available:true});
  }catch{ /* Invalid or unavailable scientific results are not offered as current evidence. */ }
 }
 return results;
}

export function registerGcComparisonRoutes(app:FastifyInstance,ctx:AppContext){
 app.post<{Params:{runId:string};Body:Record<string,unknown>}>('/runs/:runId/gc-comparison/inspect',async(request,reply)=>{
  reply.header('Cache-Control','no-store');
  const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});
  try{return await inspectGcComparison(ctx,actor.userId,request.params.runId,request.body)}catch(error){return reply.code(422).send({error:'GC_COMPARISON_UNAVAILABLE',message:(error as Error).message})}
 });
}
