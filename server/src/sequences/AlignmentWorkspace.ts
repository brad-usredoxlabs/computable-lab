import type { AppContext } from '../server.js';
import type { RecordEnvelope } from '../store/types.js';
import { RecordRevisionService, object, revisionRef } from '../revisions/RecordRevisionService.js';
import { SequenceService, SequenceError } from './SequenceService.js';
import { sequenceConfig } from './sequenceRuntime.js';
import {hydrateSequenceManifest} from './sequenceArtifacts.js';

const at = (value: unknown, path: string): unknown => path.split('.').reduce((v,key)=>object(v)[key],value);
async function accessible(ctx: AppContext, actor: string, kind: string, limit: number) {
 const records=await ctx.store.list({kind,limit:limit+1});
 if(records.length>limit)throw new SequenceError('Sequence catalog exceeds its configured limit. Narrow the catalog before reviewing an alignment.');
 const allowed: RecordEnvelope[]=[];
 for(const record of records)if(!ctx.authorizationService||await ctx.authorizationService.canAccess(actor,'read',record))allowed.push(record);
 return allowed;
}
export async function alignmentCatalog(ctx: AppContext, actor: string, studyId?: string, markerId?: string) {
 const config=await sequenceConfig('alignment');
 const service=new SequenceService(ctx,actor).forReading();
 const marker=config.markers.find((m: {id:string})=>m.id===(markerId??config.defaultMarker));
 if(!marker)throw new SequenceError('Select a declared alignment marker.');
 const projects=await accessible(ctx,actor,config.projectKind,config.catalogLimit);
 const endpoints=(await accessible(ctx,actor,'sequence-endpoint',config.catalogLimit)).filter(r=>object(r.payload).engine===config.engine);
 if(!studyId)return {projects,endpoints,config,marker,candidates:[]};
 const project=await service.read(studyId);
 if(object(project.payload).kind!==config.projectKind)throw new SequenceError('Select a project for this alignment.');
 const sequences=(await accessible(ctx,actor,config.sequenceKind,config.catalogLimit)).filter(r=>at(r.payload,config.membershipPath)===studyId);
 const oligoSequences=new Set<string>();
 if(config.excludeOligoReferencesFromSuggestions)for(const oligo of await accessible(ctx,actor,'oligo-spec',config.catalogLimit)) {
  const ref=object(object(oligo.payload).sequenceRef);
  if(typeof ref.id==='string') {
   const source=await service.read(ref.id);
   oligoSequences.add(String(object(source.payload).sourceRecordId??source.recordId));
  }
 }
 const match=new RegExp(marker.pattern,'i'); const exclude=new RegExp(marker.excludePattern,'i');
 const candidates=sequences.map(record=>{
  const p=object(record.payload);const text=config.matchFields.map((field:string)=>String(at(p,field)??'')).join(' ');
  return {recordId:record.recordId,label:String(p.label??record.recordId),alphabet:String(p.alphabet),length:String(p.residues??'').length,
   eligible:config.alphabets.includes(p.alphabet),suggested:config.alphabets.includes(p.alphabet)&&match.test(text)&&!exclude.test(text)&&!oligoSequences.has(record.recordId)};
 }).sort((a,b)=>a.recordId.localeCompare(b.recordId));
 return {projects,project,endpoints,config,marker,candidates};
}

/** Registered with FormDraftService: reads are tracked and writes are staged there. */
export async function stageAlignmentCollection(ctx: AppContext, actor: string, intent: Record<string,unknown>, now:()=>string) {
 const config=await sequenceConfig('alignment');const service=new SequenceService(ctx,actor,now);
 const req=service.validate(intent);const studyId=object(req.links).studyId;
 if(typeof studyId!=='string')throw new SequenceError('Choose the project before reviewing its collection.');
 const project=await service.read(studyId);
 if(object(project.payload).kind!==config.projectKind)throw new SequenceError('The collection must belong to a project.');
 if(req.members.length<config.minimumMembers)throw new SequenceError(`Select at least ${config.minimumMembers} reference sequences.`);
 const alphabets=new Set<string>();
 for(const ref of req.members) {
  const record=await service.read(ref.id);const p=object(record.payload);
  if(p.kind!==config.sequenceKind||at(p,config.membershipPath)!==studyId)throw new SequenceError('Every selected sequence must be filed in this project.');
  if(!config.alphabets.includes(p.alphabet))throw new SequenceError('This alignment requires nucleotide reference sequences.');
  alphabets.add(config.alphabetFamilies[String(p.alphabet)]);
 }
 if(alphabets.size>1)throw new SequenceError('Review DNA and RNA sequences as separate alignments.');
 return service.apply(req);
}

export async function stageSequenceIngestion(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string) {
 const config=await sequenceConfig('alignment');const service=new SequenceService(ctx,actor,now);
 const req=service.validate(intent);const project=await service.read(String(req.studyId));
 if(object(project.payload).kind!==config.projectKind)throw new SequenceError('Choose a project for DNA ingestion.');
 for(const sequence of req.sequences)if(!config.alphabets.includes(sequence.alphabet))throw new SequenceError('Select nucleotide sequences for DNA ingestion.');
 return service.apply(req);
}

/** Reopen pinned records, never current sequence content or a client-supplied manifest. */
export async function reopenAlignment(ctx: AppContext, actor: string, id: string) {
 const service=new SequenceService(ctx,actor).forReading();const revisions=new RecordRevisionService(ctx.store);
 const record=await service.read(id);let collection=record;let run:RecordEnvelope|undefined;
 if(object(record.payload).kind==='analysis-run') {
  run=record;
  const methodRef=object(object(run.payload).frozenRevisionRef);
  await service.read(String(methodRef.id));
  const method=object((await revisions.read(methodRef as {id:string})).payload.snapshot);
  if(object(method.sequenceMethod).operation!=='mafft')throw new SequenceError('Select a saved MAFFT alignment.');
  collection=await service.read(String(object(object(object(run.payload).inputs).queries).id));
 }
 const pinned=object(collection.payload).kind==='record-revision';
 const snapshot=pinned?object((await revisions.read({id:collection.recordId})).payload.snapshot):object(collection.payload);
 if(snapshot.kind!=='sequence-collection')throw new SequenceError('Select a saved sequence collection or MAFFT alignment.');
 const studyId=String(object(snapshot.links).studyId??'');
 if(studyId)await service.read(studyId);
 const members=[];
 for(const ref of snapshot.members as Array<{id:string}>) {
  await service.read(ref.id);const revision=await revisions.read(ref);const p=object(revision.payload.snapshot);
  members.push({recordId:revision.payload.sourceRecordId,revisionId:revision.recordId,label:String(p.label??revision.payload.sourceRecordId),alphabet:p.alphabet,length:String(p.residues).length});
 }
 return {studyId,collection:{recordId:String(pinned?object(collection.payload).sourceRecordId:collection.recordId),label:String(snapshot.label??collection.recordId),revisionRef:pinned?revisionRef(collection.recordId):null},members,
  ...(run?{runId:run.recordId,status:object(run.payload).status,manifest:object(run.payload).outputManifest?await hydrateSequenceManifest(ctx,object(object(run.payload).outputManifest),id=>service.read(id)):undefined,parameters:object(run.payload).parameters}:{}),
  runs:(await accessible(ctx,actor,'analysis-run',10000)).filter(r=>object(object(object(r.payload).inputs).queries).id===collection.recordId).map(r=>({recordId:r.recordId,title:object(r.payload).title,status:object(r.payload).status}))};
}
