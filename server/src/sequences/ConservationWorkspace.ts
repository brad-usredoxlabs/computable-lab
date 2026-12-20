import type {AppContext} from '../server.js';
import type {SequenceService} from './SequenceService.js';
import {contentHash,object,RecordRevisionService,revisionRef} from '../revisions/RecordRevisionService.js';
import {readSequenceArtifact} from './sequenceArtifacts.js';
import {sequenceConfig} from './sequenceRuntime.js';
import {reverseComplement} from './sequenceEngine.js';
import {alignmentRowsFromSnapshot,planConservationIntervals} from './conservationPersist.js';
import {conservationPolicy,computeConservationIntervals,type AlignmentRow,type Region} from './conservationCompute.js';
import {hasSequenceProjectScope, resolveSequenceProjects, sequenceProjectFields, sequenceProjectIds} from './SequenceProjectScope.js';

const base='https://computable-lab.com/schema/computable-lab/sequence-analysis/';
const declarationContent=(d:Record<string,any>)=>Object.fromEntries(['kind','id','version','objective','metric','gap_policy','ambiguity_policy','coverage','coordinate_mapping','uncertainty','primer_suitability','groups'].filter(key=>d[key]!==undefined).map(key=>[key,d[key]]));
export class ConservationError extends Error{constructor(message:string,public status=422){super(message)}}
const fail=(message:string,status=422):never=>{throw new ConservationError(message,status)};
export async function conservationSnapshot(service:SequenceService,ctx:AppContext,id:string){
 const record=await service.read(id);
 if(object(record.payload).kind!=='record-revision')return {record,payload:object(record.payload),sourceId:record.recordId};
 const revision=await new RecordRevisionService(ctx.store).read({id});
 return {record,payload:object(revision.payload.snapshot),sourceId:revision.payload.sourceRecordId};
}
/** Read-only. Source rows are never accepted from an HTTP request. */
export async function readConservationAlignment(service:SequenceService,ctx:AppContext,id:string,pins:{producingRunRef?:{id:string};dataRef?:{id:string}}={}){
 service=service.forReading();
 let source=await conservationSnapshot(service,ctx,id);
 if(source.payload.kind==='analysis-run'){
  if(source.payload.status!=='succeeded')fail('Choose a successful saved alignment.');
  const manifest=object(source.payload.outputManifest),name=(manifest.artifacts as any[]??[]).find(a=>a.dataKind==='alignment')?.name;
  const artifactId=object(object(manifest.artifactRefs)[name]).artifactRecordId;
  if(typeof artifactId!=='string')fail('The saved alignment needs its native output artifact.');
  source=await conservationSnapshot(service,ctx,artifactId as string);
 }
 if(source.payload.kind!=='analysis-output-artifact'||source.payload.dataKind!=='alignment')fail('Choose a native alignment artifact.');
 const producing=await conservationSnapshot(service,ctx,pins.producingRunRef?.id??String(object(source.payload.runRef).id));
 if(producing.sourceId!==object(source.payload.runRef).id||producing.payload.kind!=='analysis-run'||producing.payload.status!=='succeeded')fail('The alignment must come from a successful pinned native run.');
 const artifact=source.payload,declared=(object(producing.payload.outputManifest).artifacts as any[]??[]).find(a=>a.name===artifact.name&&a.dataKind==='alignment');
 if(!declared)fail('The producing run does not declare this alignment artifact.');
 const read=async(key:string)=>{
  if(!pins.dataRef)return service.read(key);
  const data=await conservationSnapshot(service,ctx,pins.dataRef.id);
  if(data.sourceId!==key)fail('The pinned alignment bytes have a different source.');
  return {...data.record,recordId:key,payload:data.payload};
 };
 const rows=await readSequenceArtifact(ctx,{...artifact,...(artifact.inlineValue!==undefined?{value:artifact.inlineValue}:{})},read),manifestRows=await readSequenceArtifact(ctx,declared,read);
 if(contentHash(rows)!==contentHash(manifestRows))fail('The alignment artifact disagrees with its producing run.');
 const shaped=alignmentRowsFromSnapshot({dataKind:'alignment',inlineValue:rows});if(!shaped.ok)fail(shaped.diagnostics.join('; '));
 const aligned=(shaped as {ok:true;rows:AlignmentRow[]}).rows,policy=conservationPolicy(),alphabets=await sequenceConfig('alphabets'),members=[];
 if(aligned.length*aligned[0]!.aligned.length>policy.maxAlignmentCells)fail('This alignment exceeds the declared region review limit.');
 let family:string|undefined;const legacyProjects=new Set<string>();
 for(const row of aligned){
  if(!row.revisionId)fail('Every alignment row must pin its source sequence revision.');
  const saved=await conservationSnapshot(service,ctx,row.revisionId!),seq=saved.payload,alphabet=alphabets[String(seq.alphabet)];
  if(saved.payload.kind!=='sequence'||saved.sourceId!==row.sequenceId||!['dna','rna'].includes(alphabet?.family))fail('The row must name its original nucleotide sequence revision.');
  if(family&&family!==alphabet.family)fail('Do not mix DNA and RNA coordinate sources in one region calculation.');family=alphabet.family;
  for(const project of sequenceProjectIds(seq))legacyProjects.add(project);
  for(let col=0;col<row.aligned.length;col++){
   const position=row.coordinateMap[col];if(position===null)continue;
   const original=String(seq.residues)[position!-1];if(!original)fail('An alignment coordinate exceeds its pinned source sequence.');
   const expected=row.strand==='reverse_complement'?reverseComplement(original!,alphabet):original!;
   if(expected.toUpperCase()!==row.aligned[col]!.toUpperCase())fail('An alignment base disagrees with its pinned source coordinate.');
  }
  members.push({sequenceId:row.sequenceId,revisionId:row.revisionId,label:String(seq.label??row.sequenceId),accession:object(seq.source).accession??null,source:seq.source??null,unmappedSourcePositions:String(seq.residues).length-row.coordinateMap.filter(p=>p!==null).length});
 }
 const collectionRef=object(object(producing.payload.inputs).queries);
 const collection=typeof collectionRef.id==='string'?(await conservationSnapshot(service,ctx,collectionRef.id)).payload:{};
 const projectIds=hasSequenceProjectScope(producing.payload)?sequenceProjectIds(producing.payload):hasSequenceProjectScope(collection)?sequenceProjectIds(collection):legacyProjects.size===1?[...legacyProjects]:[];
 return {source,producing,artifact,rows:aligned,projectIds,studyId:projectIds[0]??'',members,artifactContentHash:contentHash(rows)};
}
export async function pinConservationAlignment(service:SequenceService,ctx:AppContext,id:string){
 const s=await readConservationAlignment(service,ctx,id),artifactRef=await service.pin({id:s.source.record.recordId},['analysis-output-artifact']),producingRunRef=await service.pin({id:s.producing.record.recordId},['analysis-run']);
 const dataId=object(s.artifact.dataReferenceRef).id;
 return {alignmentRunId:s.producing.sourceId,artifactRef,producingRunRef,...(typeof dataId==='string'?{dataRef:await service.pin({id:dataId},['data-reference'])}:{}),projectIds:s.projectIds,studyId:s.studyId};
}
export function makeConservationDeclaration(fields:Record<string,any>,actor:string,decision:string){
 const config=conservationPolicy(),method=config.metrics[fields.metric];
 if(!method)fail('Choose a supported conservation or separation metric.');
 const groups={target:[],outgroup:[],excluded:[],taxa:{}} as {target:string[];outgroup:string[];excluded:Array<{sequenceId:string;reason:string}>;taxa:Record<string,string>};
 for(const [id,value] of Object.entries(fields.membership??{})){
  const row=object(value);if(row.role==='target'||row.role==='outgroup')groups[row.role].push(id);else if(row.role==='excluded'&&typeof row.reason==='string'&&row.reason.trim())groups.excluded.push({sequenceId:id,reason:row.reason});else fail('Assign every row a group or an explicit exclusion reason.');
  if(row.taxonId)groups.taxa[id]=String(row.taxonId);
 }
 const d={kind:'conservation-analysis-declaration',id:'pending',version:config.version,objective:{kind:method.objective,question:fields.question,decided_by:actor,decision_ref:decision},metric:{id:fields.metric,unit:'per_column',numerator:method.numerator,denominator:fields.denominator,weighting:fields.weighting},gap_policy:{treatment:fields.gap,denominator_effect:config.gapEffects[fields.gap]},ambiguity_policy:{treatment:fields.ambiguity,codes:config.ambiguityCodes},coverage:{threshold:fields.coverage,denominator:fields.coverageDenominator,below_threshold:'unresolved'},coordinate_mapping:{source:'alignment.coordinateMap',strand:'as_aligned',convention:'one_based'},uncertainty:{method:config.uncertainty.id,reported_per_interval:true},primer_suitability:{claimed:false,note:'Computational column evidence, not a primer suitability or experimental performance claim.'},groups};
 return {...d,id:'CDECL-'+contentHash({...d,id:null}).slice(0,24)};
}
export async function previewConservation(service:SequenceService,ctx:AppContext,req:Record<string,any>){
 const source=await readConservationAlignment(service,ctx,req.alignmentRef.id,req);
 if(!req.declaration?.groups||!req.declaration?.objective?.question?.trim())fail('Record the scientific question and explicit group membership.');
 if(!req.regions?.length||req.regions.length>conservationPolicy().maxRegions)fail('Choose regions within the declared review limit.');
 const result=req.regions.map((region:Region)=>computeConservationIntervals(req.declaration,source.rows,region));
 for(const r of result)if(!r.ok)fail(r.diagnostics.join('; '));
 return {source,results:result as Array<Extract<ReturnType<typeof computeConservationIntervals>,{ok:true}>>};
}
const sourceScope='Only the pinned alignment and explicitly retained search results; no exhaustive public-database or experimental specificity claim';
function referencePaths(value:unknown,prefix=''):Array<{id:string;path:string}>{
 if(!value||typeof value!=='object')return [];
 if(Array.isArray(value))return value.flatMap((v,i)=>referencePaths(v,prefix+'['+i+']'));
 const obj=value as Record<string,unknown>,own=typeof obj.id==='string'&&(obj.kind==='record'||typeof obj.type==='string')?[{id:obj.id,path:prefix+'.id'}]:[];
 return [...own,...Object.entries(obj).filter(([k])=>k!=='supersedes').flatMap(([k,v])=>referencePaths(v,prefix?prefix+'.'+k:k))];
}
/** Exact structured references and frozen revision snapshots, never free-text matching. */
export async function affectedDependencies(service:SequenceService,ctx:AppContext,roots:Set<string>){
 const kinds=new Set(conservationPolicy().dependentKinds),nodes:Array<{id:string;recordId:string;payload:Record<string,unknown>;revisionId?:string}>=[];
 const limit=conservationPolicy().maxDependencyRecords,all=[];
 for(const kind of new Set<string>([...kinds as Set<string>,'record-revision']))all.push(...await ctx.store.list({kind,limit:limit+1}));
 if(all.length>limit)fail('Dependency review exceeds the declared record limit; no partial review will be saved.');
 for(const env of all){
  const p=object(env.payload);if(!kinds.has(String(p.kind))&&p.kind!=='record-revision')continue;
  try{await service.read(env.recordId)}catch{continue}
  if(p.kind==='record-revision'){const snap=object(p.snapshot);if(kinds.has(String(snap.kind)))nodes.push({id:env.recordId,recordId:String(p.sourceRecordId),payload:snap,revisionId:env.recordId})}
  else nodes.push({id:env.recordId,recordId:env.recordId,payload:p});
 }
 const affected=new Map<string,{node:typeof nodes[number];paths:string[]}>();
 let changed=true;
 while(changed){changed=false;for(const node of nodes){if(roots.has(node.id))continue;const paths=referencePaths(node.payload).filter(ref=>roots.has(ref.id)).map(ref=>ref.path);if(paths.length){roots.add(node.id);affected.set(node.id,{node,paths});changed=true}}}
 const result=[];
 for(const {node,paths} of affected.values()){
  const ref=node.revisionId?revisionRef(node.revisionId):await service.pin({id:node.recordId});
  result.push({recordId:node.recordId,revisionRef:ref,paths,reason:'A pinned upstream scientific decision was replaced. Retain this result and manual work until explicitly reviewed.'});
 }
 const merged=new Map<string,typeof result[number]>();
 for(const entry of result){const key=entry.recordId+':'+entry.revisionRef.id,previous=merged.get(key);merged.set(key,{...entry,paths:[...new Set([...(previous?.paths??[]),...entry.paths])].sort()})}
 return [...merged.values()].sort((a,b)=>a.recordId.localeCompare(b.recordId)||a.revisionRef.id.localeCompare(b.revisionRef.id));
}
export async function saveConservationRegions(service:SequenceService,ctx:AppContext,actor:string,req:Record<string,any>){
 if(req.declaration?.objective?.decided_by!==actor)fail('The accepted scientific decision must identify the acting scientist.',403);
 const {source,results}=await previewConservation(service,ctx,req),pins=await pinConservationAlignment(service,ctx,req.alignmentRef.id);
 const filing=await resolveSequenceProjects(service,req,source);
 if(req.producingRunRef)pins.producingRunRef=req.producingRunRef;if(req.dataRef)pins.dataRef=req.dataRef;
 const canonical=declarationContent(req.declaration);delete canonical.id;
 const inputGroups=object(canonical.groups);canonical.groups={target:[...(inputGroups.target as string[]??[])].sort(),outgroup:[...(inputGroups.outgroup as string[]??[])].sort(),excluded:[...(inputGroups.excluded as any[]??[])].sort((a,b)=>a.sequenceId.localeCompare(b.sequenceId)),taxa:Object.fromEntries(Object.entries(object(inputGroups.taxa)).sort(([a],[b])=>a.localeCompare(b)))};
 const declaration:Record<string,any>={...canonical,id:'CDECL-'+contentHash(canonical).slice(0,24)},savedDecl=await service.save(declaration,base+'conservation-analysis.schema.yaml'),declarationRef=await service.pin({id:savedDecl.recordId},['conservation-analysis-declaration']);
 const plan=planConservationIntervals(declaration,source.rows,req.regions,{artifactRevisionId:pins.artifactRef.id,artifactContentHash:source.artifactContentHash,declarationHash:contentHash(declaration)});if(!plan.ok)fail(plan.diagnostics.join('; '));
 const records=(plan as Extract<typeof plan,{ok:true}>).records,regions=[],searchRefs=[];
 for(const ref of req.searchRefs??[]){const s=await conservationSnapshot(service,ctx,ref.id);if(s.payload.kind!=='sequence-search-snapshot')fail('Choose readable retained search evidence.');searchRefs.push(ref)}
 const decisions=object(req.searchDecisions);
 for(const ref of searchRefs){const saved=(await conservationSnapshot(service,ctx,ref.id)).payload,candidates=saved.candidates as Array<{accession:string}>;for(const [accession,choice] of Object.entries(object(decisions[ref.id]))){const selected=object(choice);if(!candidates.some(c=>c.accession===accession)||!['selected','rejected','unreviewed'].includes(String(selected.status)))fail('A search decision names an unknown candidate or disposition.');if(selected.status==='selected'&&!source.members.some(m=>m.accession===accession))fail('Import and align new accessions before selecting them as alignment evidence.');if(selected.status==='rejected'&&!String(selected.reason??'').trim())fail('Record why a searched candidate was rejected.')}}
 for(const entry of records){const saved=await service.save({...entry.payload,provenance:{alignmentRunRef:pins.producingRunRef,artifactRef:pins.artifactRef,artifactContentHash:source.artifactContentHash,declarationRef,rowRevisions:source.rows.map(r=>revisionRef(r.revisionId!)),groupsHash:contentHash(declaration.groups)}},base+'conservation-interval.schema.yaml');regions.push(await service.pin({id:saved.recordId},['conservation-interval']))}
 const scienceHash=contentHash({artifactRef:pins.artifactRef,content:source.artifactContentHash,declaration:contentHash(declaration),regions,searchRefs,decisions}),recordId='CSET-'+contentHash({scienceHash,label:req.label??'Selected alignment regions',supersedes:req.supersedes??null,notes:req.notes??'',projectIds:filing.projectIds}).slice(0,24);
 let dependencyReviewRef;
 if(req.supersedes){
  const previous=await readConservationSet(service,ctx,req.supersedes.id);
  if(previous.payload.scienceHash!==scienceHash){
   const retained=new Set(regions.map(r=>r.id)),roots=new Set<string>([req.supersedes.id,previous.sourceId]);
   for(const ref of previous.payload.regions as Array<{id:string}>){if(!retained.has(ref.id)){roots.add(ref.id);roots.add((await conservationSnapshot(service,ctx,ref.id)).sourceId)}}
   const affected=await affectedDependencies(service,ctx,roots);
   if(affected.length){const review=await service.save({kind:'scientific-dependency-review',id:'SREV-'+contentHash({previous:req.supersedes,recordId,affected}).slice(0,24),upstreamFrom:req.supersedes,upstreamToId:recordId,status:'needs-review',affected},base+'scientific-dependency-review.schema.yaml');dependencyReviewRef=await service.pin({id:review.recordId},['scientific-dependency-review'])}
  }
 }
 const saved=await service.save({kind:'conservation-region-set',id:recordId,label:req.label??'Selected alignment regions',...filing,alignmentRunRef:pins.producingRunRef,artifactRef:pins.artifactRef,...(pins.dataRef?{dataRef:pins.dataRef}:{}),artifactContentHash:source.artifactContentHash,declarationRef,regions,searchRefs,searchDecisions:decisions,sourceScope,scienceHash,...(req.supersedes?{supersedes:req.supersedes}:{}),...(dependencyReviewRef?{dependencyReviewRef}:{}),...(req.notes?{notes:req.notes}:{})},base+'conservation-region-set.schema.yaml');
 return {recordId:saved.recordId,revisionRef:await service.pin({id:saved.recordId},['conservation-region-set']),declarationRef,artifactRef:pins.artifactRef,intervalIds:records.map(r=>r.id),regions,regionSet:object(saved.payload),...(dependencyReviewRef?{dependencyReviewRef}:{}),preview:results.map(r=>r.intervals[0])};
}
export async function readConservationSet(service:SequenceService,ctx:AppContext,id:string){
 service=service.forReading();
 const set=await conservationSnapshot(service,ctx,id),p=set.payload;
 if(p.kind!=='conservation-region-set')fail('Choose a saved region decision.');
 const d=await conservationSnapshot(service,ctx,String(object(p.declarationRef).id)),source=await readConservationAlignment(service,ctx,String(object(p.artifactRef).id),{producingRunRef:p.alignmentRunRef as {id:string},...(p.dataRef?{dataRef:p.dataRef as {id:string}}:{})});
 d.payload=declarationContent(d.payload);
 if(d.payload.kind!=='conservation-analysis-declaration'||source.artifactContentHash!==p.artifactContentHash)fail('The saved region source or declaration disagrees with its native provenance.');
 const intervals=[];
 for(const ref of p.regions as Array<{id:string}>){
  const row=await conservationSnapshot(service,ctx,ref.id),v=row.payload,computed=computeConservationIntervals(d.payload,source.rows,{start:Number(v.regionStart),end:Number(v.regionEnd)});
  if(!computed.ok)fail(computed.diagnostics.join('; '));
  if(v.kind!=='conservation-interval'||Object.entries((computed as Extract<typeof computed,{ok:true}>).intervals[0]!).some(([key,value])=>contentHash(value)!==contentHash(v[key])))fail('A saved region statistic or source map changed.');
  const provenance=object(v.provenance);if(contentHash(provenance.alignmentRunRef)!==contentHash(p.alignmentRunRef)||contentHash(provenance.artifactRef)!==contentHash(p.artifactRef)||provenance.artifactContentHash!==p.artifactContentHash||contentHash(provenance.declarationRef)!==contentHash(p.declarationRef)||provenance.groupsHash!==contentHash(d.payload.groups)||contentHash(provenance.rowRevisions)!==contentHash(source.rows.map(r=>revisionRef(r.revisionId!))))fail('A saved region lost its pinned lineage.');
  intervals.push({recordId:row.sourceId,revisionRef:ref,...v});
 }
 const scienceHash=contentHash({artifactRef:p.artifactRef,content:p.artifactContentHash,declaration:contentHash(d.payload),regions:p.regions,searchRefs:p.searchRefs,decisions:p.searchDecisions});
 if(scienceHash!==p.scienceHash)fail('The saved scientific decision fingerprint changed.');
 let dependencyReview=null;if(p.dependencyReviewRef){const review=await conservationSnapshot(service,ctx,String(object(p.dependencyReviewRef).id));if(review.payload.kind!=='scientific-dependency-review'||review.payload.upstreamToId!==set.sourceId)fail('The dependency review belongs to another decision.');dependencyReview=review.payload}
 const filing=sequenceProjectFields(p);
 return {...set,source:{...source,...filing,studyId:filing.studyId??''},declaration:d.payload,intervals,dependencyReview};
}
