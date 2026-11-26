import type {AppContext} from '../server.js';
import type {NativeReadTools} from '../ai/NativeReadTools.js';
import {contentHash,object,token,RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {SequenceService,SequenceError} from './SequenceService.js';
import {readConservationAlignment} from './ConservationWorkspace.js';
import {sequenceConfig} from './sequenceRuntime.js';

export const ANALYSIS_SCHEMA='https://computable-lab.com/schema/computable-lab/sequence-analysis/alignment-component.schema.yaml';
export const analysisLimits=[
 'Alignment columns and source positions are 1-based inclusive; null source coordinates are gaps. Row strand is retained explicitly.',
 'A saved alignment describes the pinned input residues, engine and settings. Current proposed settings do not change that result.',
 'Selecting rows or columns changes inspection only. Trimming, removing input rows or realigning requires a new explicit native run.',
 'MAFFT does not expose a per-column optimization decision trace through this native wrapper; saved residues, coordinates, producing settings and logs are evidence, not a replay of internal scoring decisions.',
 'Computational alignment and conservation do not establish experimental specificity, primer suitability or biological replication.',
];

/** Authorized observations only: no pin capture, native acceptance or engine work. */
export async function alignmentEvidence(ctx:AppContext,actor:string,input:{collectionRef?:string;runId?:string;artifactRef?:string;dataRef?:string}){
 const reader=new SequenceService(ctx,actor).forReading(),revisions=new RecordRevisionService(ctx.store),sources:any[]=[];
 const observe=async(role:string,id:string)=>{const record=await reader.read(id);const p=object(record.payload),payload=p.kind==='record-revision'?object((await revisions.read({id})).payload.snapshot):p;sources.push({role,recordId:id,revision:token(record)??contentHash(p),artifacts:[]});return {record,payload}};
 let producing:any=null,rows:any[]=[],run:any=null,collectionId=input.collectionRef;
 if(input.runId){
  const saved=await observe('displayed-alignment',input.runId);run=saved.payload;
  if(run.kind!=='analysis-run'||run.status!=='succeeded')throw new SequenceError('Inspect a successful saved alignment. Failed attempts remain separate from displayed evidence.');
  const s=await readConservationAlignment(reader,ctx,input.artifactRef??input.runId,input.artifactRef?{producingRunRef:{id:input.runId},...(input.dataRef?{dataRef:{id:input.dataRef}}:{})}:{});rows=s.rows;
  collectionId=String(object(object(run.inputs).queries).id);
  const artifact=await observe('alignment-artifact',s.source.record.recordId);
  sources[0].artifacts=[{role:'alignment',recordId:artifact.record.recordId,revision:token(artifact.record)??contentHash(artifact.payload)}];
  const dataId=input.dataRef??object(artifact.payload.dataReferenceRef).id;if(typeof dataId==='string')await observe('alignment-data',dataId);
  const methodId=String(object(run.frozenRevisionRef).id),method=(await observe('producing-method',methodId)).payload,sequenceMethod=object(method.sequenceMethod);
  if(sequenceMethod.operation!=='mafft')throw new SequenceError('This component supports saved MAFFT alignments.');
  const endpointId=String(object(sequenceMethod.endpointRevisionRef).id),endpoint=(await observe('producing-engine',endpointId)).payload;
  if(endpoint.engine!=='mafft'||!endpoint.version||!endpoint.executableSha256)throw new SequenceError('The saved producing engine identity is incomplete.');
  producing={runId:input.runId,methodRevisionId:methodId,endpointRevisionId:endpointId,engine:'mafft',version:endpoint.version,executableSha256:endpoint.executableSha256,parameters:run.parameters,logs:object(run.outputManifest).logs??null,artifactId:artifact.record.recordId};
 }
 if(!collectionId)throw new SequenceError('Choose an immutable sequence collection.');
 const collection=await observe('collection',collectionId);
 if(object(collection.record.payload).kind!=='record-revision'||collection.payload.kind!=='sequence-collection')throw new SequenceError('Choose the exact saved collection revision.');
 const members=[];
 for(const ref of collection.payload.members as Array<{id:string}>??[]){const saved=await observe('sequence',ref.id);if(saved.payload.kind!=='sequence')throw new SequenceError('A collection member is not a sequence.');const row=rows.find(row=>row.revisionId===ref.id);
  if(input.runId){if(!row||row.aligned.replace(/-/g,'').toUpperCase()!==String(saved.payload.residues).toUpperCase())throw new SequenceError('The saved MAFFT row does not preserve all pinned input residues.');let position=0;for(let col=0;col<row.aligned.length;col++)if(row.coordinateMap[col]!== (row.aligned[col]==='-'?null:++position))throw new SequenceError('The saved MAFFT coordinate map does not preserve its full input sequence.');}
  members.push({sequenceId:object(saved.record.payload).sourceRecordId,revisionId:ref.id,label:saved.payload.label,alphabet:saved.payload.alphabet,length:String(saved.payload.residues).length});}
 const config=await sequenceConfig('alignment'),families=new Set(members.map(m=>config.alphabetFamilies[String(m.alphabet)]));
 if(members.length<config.minimumMembers||families.size!==1||families.has(undefined))throw new SequenceError('Align at least two nucleotide sequences from the same DNA or RNA family.');
 if(input.runId&&(rows.length!==members.length||members.some(member=>!rows.some(row=>row.sequenceId===member.sequenceId&&row.revisionId===member.revisionId))))throw new SequenceError('The saved alignment does not contain the exact collection members.');
 return {collectionId,collection:collection.payload,members,rows,producing,displayedSources:sources,coordinateConvention:'one-based-inclusive',gapCoordinate:null};
}

export function validateAlignmentSelection(rows:any[],raw:unknown){
 const value=object(raw);if(!Object.keys(value).length)return;
 if(Object.keys(value).some(key=>!['sequenceIds','start','end'].includes(key))||!Array.isArray(value.sequenceIds)||value.sequenceIds.some(id=>typeof id!=='string'||!rows.some(row=>row.sequenceId===id))||new Set(value.sequenceIds).size!==value.sequenceIds.length)throw new SequenceError('Select distinct rows from the displayed alignment.');
 if(!Number.isInteger(value.start)||!Number.isInteger(value.end)||Number(value.start)<1||Number(value.end)<Number(value.start)||Number(value.end)>String(rows[0]?.aligned??'').length)throw new SequenceError('Choose 1-based inclusive columns within the displayed alignment.');
}

/** Region calculations also support older native alignments whose engine
 * contract is unavailable. Their saved coordinates remain verifiable. */
export async function regionAlignmentEvidence(ctx:AppContext,actor:string,input:{artifactRef:string;runRef:string;dataRef?:string}){
 const reader=new SequenceService(ctx,actor).forReading(),revisions=new RecordRevisionService(ctx.store),source=await readConservationAlignment(reader,ctx,input.artifactRef,{producingRunRef:{id:input.runRef},...(input.dataRef?{dataRef:{id:input.dataRef}}:{})}),displayedSources:any[]=[];
 const observe=async(role:string,id:string)=>{const record=await reader.read(id),p=object(record.payload);displayedSources.push({role,recordId:id,revision:token(record)??contentHash(p),artifacts:[]});return p.kind==='record-revision'?object((await revisions.read({id})).payload.snapshot):p;};
 const run=await observe('producing-run',input.runRef);await observe('alignment-artifact',input.artifactRef);if(input.dataRef)await observe('alignment-data',input.dataRef);
 for(const row of source.rows)await observe('sequence',row.revisionId!);
 const methodId=object(run.frozenRevisionRef).id??object(run.revisionRef).id,method=typeof methodId==='string'?await observe('producing-method',methodId):null,endpointId=object(object(method?.sequenceMethod).endpointRevisionRef).id,endpoint=typeof endpointId==='string'?await observe('producing-engine',endpointId):null;
 const producing={runId:source.producing.sourceId,parameters:run.parameters??null,logs:object(run.outputManifest).logs??null,methodRef:methodId??null,endpointRef:endpointId??null,engine:object(method?.sequenceMethod).operation==='mafft'&&endpoint?.engine==='mafft'?'mafft':'unknown',version:endpoint?.version??null,executableSha256:endpoint?.executableSha256??null,replaySupported:Boolean(endpoint?.engine==='mafft'&&endpoint.version&&endpoint.executableSha256)};
 return {source,rows:source.rows,members:source.members,producing,displayedSources};
}

export function inspectAlignmentWindow(rows:any[],args:Record<string,unknown>,selection:unknown={}){
 const chosen=object(selection),start=Number(args.start??chosen.start??1),end=Number(args.end??chosen.end??String(rows[0]?.aligned??'').length),ids=args.sequenceIds??chosen.sequenceIds??[];
 validateAlignmentSelection(rows,{sequenceIds:ids,start,end});
 const selected=rows.filter(row=>!(ids as string[]).length||(ids as string[]).includes(row.sequenceId));
 if(selected.length*(end-start+1)>50000)throw new SequenceError('This inspection exceeds 50,000 cells. Request fewer rows or a narrower column range; no evidence has been silently omitted.');
 return {coordinateConvention:'one-based-inclusive',start,end,totalRows:rows.length,totalColumns:String(rows[0]?.aligned??'').length,returnedRows:selected.length,filtered:selected.length!==rows.length||start!==1||end!==String(rows[0]?.aligned??'').length,rows:selected.map(row=>({...row,strand:row.strand??'forward',aligned:row.aligned.slice(start-1,end),coordinateMap:row.coordinateMap.slice(start-1,end)}))};
}

export const mafftSemantics={engine:'mafft',scope:'All explicitly pinned nucleotide collection members; input residues are preserved. No implicit trimming or source editing.',parameters:{strategy:{unit:'enum',values:['auto','globalpair','localpair'],meaning:'auto lets MAFFT choose its algorithm; globalpair uses global pairwise alignment; localpair uses local pairwise alignment. These are algorithm choices, not conservation thresholds.'},maxIterations:{unit:'iterations',meaning:'Nonnegative maximum iterative refinement count for globalpair/localpair, passed as --maxiterate; 0 disables that iterative refinement. Under auto this setting is ignored: MAFFT chooses its own algorithm and refinement strategy.'}},execution:'The configured endpoint pins version, executable checksum, threads and timeout. Runtime verifies the endpoint. A saved run freezes its method and parameters; current configuration is not a replay of a different version.'};

/** A bundle is bound to one captured task, selection and source set. */
export function analysisReadTools(name:string,captured:Record<string,any>,rebuild:()=>Promise<Record<string,any>>,read:(args:Record<string,unknown>)=>Promise<unknown>,sections=['alignment','sources','settings','working','regions','searches']):NativeReadTools{
 const identity=(snapshot:Record<string,any>)=>contentHash({fields:snapshot.fields,sources:snapshot.displayedSources,basis:snapshot.proposalBasis});
 const verifyCurrent=async()=>{if(identity(await rebuild())!==identity(captured))throw new SequenceError('The displayed analysis, selection or working settings changed. Refresh before continuing.');};
 return {definitions:[{type:'function',function:{name,description:'Inspect the selected native analysis and exact source coordinates. Read-only; no new fetch, save, pin or engine submission.',parameters:{type:'object',additionalProperties:false,required:['section'],properties:{section:{type:'string',enum:sections},sequenceIds:{type:'array',uniqueItems:true,items:{type:'string'}},start:{type:'integer',minimum:1},end:{type:'integer',minimum:1}}}}}],verifyCurrent,execute:async(tool,args)=>{if(tool!==name)throw new SequenceError('Undeclared analysis inspection tool.');await verifyCurrent();const result=await read(args);await verifyCurrent();return result;}};
}

/** Native staged metadata review; execution remains exclusively SequenceService.run_mafft. */
export async function stageAlignmentReview(ctx:AppContext,actor:string,intent:Record<string,any>,now:()=>string){
 const shape=ctx.validator.validate(intent,ANALYSIS_SCHEMA);if(!shape.valid)throw new SequenceError(shape.errors.map(e=>e.path+' '+e.message).join('; '));
 if(intent.operation==='use_saved_alignment'){const evidence=await alignmentEvidence(ctx,actor,{runId:intent.alignmentRef.id});return {analysisRunId:intent.alignmentRef.id,collectionRevisionId:evidence.collectionId};}
 const evidence=await alignmentEvidence(ctx,actor,{collectionRef:intent.collectionRef.id}),service=new SequenceService(ctx,actor,now),endpointRef=await service.pin(intent.endpointRef,['sequence-endpoint']),endpoint=object((await new RecordRevisionService(ctx.store).read(endpointRef)).payload.snapshot);
 if(endpoint.engine!=='mafft')throw new SequenceError('Choose a MAFFT endpoint.');
 return {collectionRevisionId:evidence.collectionId,endpointRef,endpointId:object((await service.read(endpointRef.id)).payload).sourceRecordId,parameters:intent.parameters};
}
