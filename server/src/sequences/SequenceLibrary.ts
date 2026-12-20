import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {contentHash,object,token,RecordRevisionService,revisionRef} from '../revisions/RecordRevisionService.js';
import {SequenceService,SequenceError} from './SequenceService.js';
import {sequenceProjectIds,resolveSequenceProjects} from './SequenceProjectScope.js';
import {domainProfiles} from '../knowledge/DomainProfiles.js';
import {resolvePin,targetSetSchema} from '../knowledge/paper/TargetSet.js';
export const LIBRARY_SCHEMA='https://computable-lab.com/schema/computable-lab/sequence-analysis/sequence-library.schema.yaml';
export const libraryPolicy=()=>parse(readFileSync(new URL('../../../config/sequence-analysis/library.yaml',import.meta.url),'utf8')) as {adapter:string;nativeAdapter:string;catalogLimit:number;maxSourceBytes:number;editableFields:string[];readTool:string;evidenceLimits:string[];targetSetQuery:{template:string;joiner:string;gapMessage:string}};

export async function libraryRecord(ctx:AppContext,actor:string,id:string){
 const record=await new SequenceService(ctx,actor).forReading().read(id);
 const revision=object(record.payload).kind==='record-revision'?await new RecordRevisionService(ctx.store).read({id}):null;
 return {record,payload:revision?object(revision.payload.snapshot):object(record.payload),sourceId:revision?revision.payload.sourceRecordId:record.recordId,revision:token(record)??contentHash(record.payload)};
}
export async function libraryCatalog(ctx:AppContext,actor:string,projectIds?:string[]){
 const reader=new SequenceService(ctx,actor).forReading(),limit=libraryPolicy().catalogLimit;
 if(projectIds)await resolveSequenceProjects(reader,{projectIds});
 const result:Record<string,unknown[]>={projects:[],sequences:[],collections:[]};
 const authority=await ctx.authorizationService?.buildAclSnapshot();
 for(const [kind,key] of [['study','projects'],['sequence','sequences'],['sequence-collection','collections']] as const){
  const rows=await ctx.store.list({kind,limit:limit+1});
  if(rows.length>limit)throw new SequenceError('The library exceeds its declared catalogue limit. Narrow the repository before curation.');
  for(const record of rows){
   if(ctx.authorizationService&&!await ctx.authorizationService.canAccess(actor,'read',record,authority))continue;
   const p=object(record.payload),filing=sequenceProjectIds(p);
   if(kind!=='study'&&projectIds&&(projectIds.length?!filing.some(id=>projectIds.includes(id)):filing.length>0))continue;
   result[key]!.push({recordId:record.recordId,revision:token(record),label:String(p.label??p.title??record.recordId),projectIds:filing,...(kind==='sequence'?{alphabet:p.alphabet,length:String(p.residues??'').length,source:object(p.source).accession??null}:{members:Array.isArray(p.members)?p.members.length:0})});
  }
 }
 return result;
}
export async function inspectLibraryRecord(ctx:AppContext,actor:string,id:string){
 const row=await libraryRecord(ctx,actor,id);
 if(!['sequence','sequence-collection'].includes(String(row.payload.kind)))throw new SequenceError('Select a sequence or collection.');
 const members=[];
 for(const ref of row.payload.members as Array<{id:string}>??[]){const member=await libraryRecord(ctx,actor,ref.id);if(member.payload.kind!=='sequence')throw new SequenceError('A collection member is not a sequence.');members.push({ref,recordId:member.sourceId,label:member.payload.label,alphabet:member.payload.alphabet,length:String(member.payload.residues).length});}
 const families=new Set(members.map(m=>String(m.alphabet).includes('rna')?'rna':String(m.alphabet).includes('dna')?'dna':'protein'));
 const pinned=object(row.record.payload).kind==='record-revision';
 return {...row,payload:row.payload,members,projectIds:sequenceProjectIds(row.payload),...(pinned&&row.payload.kind==='sequence-collection'?{handoff:{handoffType:'library',collectionRef:revisionRef(id)}}:{}),canAlign:row.payload.kind==='sequence-collection'&&members.length>=2&&families.size===1&&!families.has('protein')};
}
/** Reuse existing sequence writers. Curation is independent of the MAFFT constraints. */
export async function stageSequenceLibrary(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string){
 const shape=ctx.validator.validate(intent,LIBRARY_SCHEMA);
 if(!shape.valid)throw new SequenceError(shape.errors.map(e=>e.path+' '+e.message).join('; '));
 if(intent.operation==='finish-sequence-library'){
  const id=String(object(intent.collectionRef).id),saved=await inspectLibraryRecord(ctx,actor,id);
  if(saved.payload.kind!=='sequence-collection'||object(saved.record.payload).kind!=='record-revision')throw new SequenceError('Finish with a saved collection revision.');
  return {recordId:saved.sourceId,revisionRef:revisionRef(id),handoff:{handoffType:'library',collectionRef:revisionRef(id)},operation:intent.operation};
 }
 const request=structuredClone(intent);delete request.suppliedInput;
 const result=await new SequenceService(ctx,actor,now).apply(request);
 return {...result,operation:intent.operation,...(intent.operation==='save_collection'?{handoff:{handoffType:'library',collectionRef:result.revisionRef}}:{})};
}

/** Sequence equality alone is not provenance equality. Inspection never pins or writes. */
export async function libraryReuseCandidates(ctx:AppContext,actor:string,sequences:Array<Record<string,unknown>>,supplied?:{text:string;name:string}){
 if(!Array.isArray(sequences)||sequences.length>1000||Buffer.byteLength(JSON.stringify(sequences))>libraryPolicy().maxSourceBytes)throw new SequenceError('Supply a bounded sequence batch for reuse inspection.');
 const rows=await ctx.store.list({kind:'sequence',limit:libraryPolicy().catalogLimit+1});
 if(rows.length>libraryPolicy().catalogLimit)throw new SequenceError('The library exceeds its declared catalogue limit.');
 const authority=await ctx.authorizationService?.buildAclSnapshot();
 const visible:typeof rows=[];for(const row of rows)if(!ctx.authorizationService||await ctx.authorizationService.canAccess(actor,'read',row,authority))visible.push(row);
 const bases=(p:Record<string,unknown>)=>String(p.residues??'').replace(/\s/g,'').toUpperCase();
 const identity=(p:Record<string,unknown>)=>contentHash({label:p.label,residues:bases(p),alphabet:p.alphabet,topology:p.topology,source:p.source??null});
 return sequences.map((original,index)=>{const sequence=supplied&&!original.source?{...original,source:suppliedLibrarySource(supplied.text,supplied.name,String(original.label))}:original;return {index,exact:visible.filter(r=>identity(object(r.payload))===identity(sequence)).map(r=>({recordId:r.recordId,label:object(r.payload).label,revision:token(r)})),differentSource:visible.filter(r=>bases(object(r.payload))===bases(sequence)&&identity(object(r.payload))!==identity(sequence)).map(r=>({recordId:r.recordId,label:object(r.payload).label}))}});
}

export function suppliedLibrarySource(text:string,name:string,label:string){return {text:`Supplied FASTA: ${name || 'pasted input'}\n>${label}`,sha256:createHash('sha256').update(text).digest('hex')}}

export interface TargetSetQueryResult {query?:string;gaps:string[]}
/**
 * Pure, deterministic marker/taxon query over an evidence-backed target set.
 * The query shape is declared in config/sequence-analysis/library.yaml (data):
 * accepted member CURIE identities are stably sorted and deduplicated for
 * {taxa}; the scientist-declared marker term fills {marker}. A member whose
 * identity is missing or fails its declared domain profile's CURIE shape is a
 * visible gap — the function never guesses a query around it.
 */
export async function buildTargetSetQuery(set:Record<string,any>,marker:string):Promise<TargetSetQueryResult>{
 const declaration=libraryPolicy().targetSetQuery as {template:string;joiner:string;gapMessage:string};
 const gaps:string[]=[];
 const term=String(marker??'').trim();
 if(!term){gaps.push('Declare a marker term for the target-set search.');return {gaps}}
 const profile=typeof set.domainProfile==='string'?(await domainProfiles()).get(set.domainProfile):undefined;
 if(typeof set.domainProfile==='string'&&!profile)gaps.push(`Unknown domain profile '${set.domainProfile}'. Author it as data under schema/knowledge/domain-profiles/.`);
 const pattern=profile?.member?.identity?.curiePattern;
 const identities=new Set<string>();
 for(const raw of Array.isArray(set.members)?set.members:[]){
  const member=object(raw),identity=object(member.identity),label=String(member.label??'');
  const id=typeof identity.id==='string'?identity.id.trim():'';
  if(!id){gaps.push(`Member "${label}" has no CURIE taxon identity; declare it on the reviewed set before searching.`);continue}
  if(pattern&&!new RegExp(pattern).test(id)){gaps.push(`Member "${label}" identity "${id}" does not match the CURIE shape declared by domain profile '${set.domainProfile}'.`);continue}
  identities.add(id);
 }
 if(gaps.length)return {gaps};
 if(!identities.size)return {gaps:[declaration.gapMessage]};
 const taxa=[...identities].sort().join(String(declaration.joiner));
 return {query:String(declaration.template).replace('{taxa}',taxa).replace('{marker}',term),gaps};
}

/** The record's current (most recently captured) revision, deterministically. */
export async function currentRevision(ctx:Pick<AppContext,'store'>,id:string){
 const revisions=await new RecordRevisionService(ctx.store).list(id);
 return revisions.slice().sort((a,b)=>String(object(b.payload).createdAt).localeCompare(String(object(a.payload).createdAt)))[0];
}
/**
 * Resolve a target-set pin through the native target-set authority and refuse
 * a pin that no longer names the record's current revision: revisions are
 * immutable, but a curation is scoped to the exact reviewed set, so a revised
 * set makes the old pin stale (409, visible message).
 */
export async function resolveCurrentTargetSetPin(ctx:Pick<AppContext,'store'|'authorizationService'>,actor:string,pin:Record<string,unknown>){
 const record=await resolvePin(ctx,actor,pin as never,'target set');
 if(record.schemaId!==targetSetSchema)throw new SequenceError('The target-set pin does not name an evidence-backed set.',422);
 const current=await currentRevision(ctx,String(object(pin).id));
 if(current&&String(current.recordId)!==String(object(object(pin).revisionRef).id))throw new SequenceError('The reviewed target set revision changed. Review the current version before searching or saving.',409);
 return record;
}
/** Read the exact pinned revision of an evidence-backed target set for display.
 * Read-only: staleness of the pin is refused by the search/save authorities. */
export async function libraryTargetSet(ctx:AppContext,actor:string,id:string,revisionId?:string){
 const reader=new SequenceService(ctx,actor).forReading();
 const record=await reader.read(id);
 const source=object(record.payload).kind==='record-revision'?await reader.read(String(object(record.payload).sourceRecordId)):record;
 if(source.schemaId!==targetSetSchema||object(source.payload).kind!=='evidence-backed-set')throw new SequenceError('Select an evidence-backed target set.');
 const current=await currentRevision(ctx,id);
 const revision=revisionId?await new RecordRevisionService(ctx.store).read({id:revisionId},id):current;
 if(!revision)throw new SequenceError('The target-set revision is unavailable.');
 return {payload:object(revision.payload.snapshot),revisionRef:revisionRef(revision.recordId),current:current?current.recordId===revision.recordId:false};
}
