import {resolveSequenceProjects,sequenceProjectFields,sequenceProjectLinks} from './SequenceProjectScope.js';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {SequenceService} from './SequenceService.js';
import {AnalysisRunner} from '../analysis/analysisRunner.js';
import {RecordRevisionService,contentHash,object,revisionRef,withRecordLock} from '../revisions/RecordRevisionService.js';
import {conservationSnapshot,readConservationSet} from './ConservationWorkspace.js';
import {readPrimerDecision} from './PrimerDesignWorkspace.js';
import {readSequenceArtifact} from './sequenceArtifacts.js';
import {executeSequenceMethod,resolveSequences,sequenceConfig} from './sequenceRuntime.js';
import {type AlphabetSpec,type PcrParameters} from './sequenceEngine.js';
import {validatePcrEvidence} from './pcrEvidence.js';
import {parseBlastEvidence} from './blastEvidence.js';
import {summarizeSpecificity,specificityFail as fail} from './specificityEvidence.js';
const common='https://computable-lab.com/schema/computable-lab/';
export const specificityPolicy=()=>parse(readFileSyncPolicy()) as Record<string,any>;
import {readFileSync} from 'node:fs';
const readFileSyncPolicy=()=>readFileSync(new URL('../../../config/sequence-analysis/specificity.yaml',import.meta.url),'utf8');
const keys=(v:Record<string,unknown>)=>Object.keys(v).sort();
const equal=(a:unknown,b:unknown)=>contentHash(a)===contentHash(b);
export async function specificityAdapterHash(){
 const hash=createHash('sha256');
 for(const name of ['SpecificityWorkspace','specificityEvidence','pcrEvidence','blastEvidence','sequenceRuntime','sequenceEngine','sequenceArtifacts']){
  try{hash.update(await readFile(new URL('./'+name+'.js',import.meta.url)))}catch{hash.update(await readFile(new URL('./'+name+'.ts',import.meta.url)))}
 }
 hash.update(readFileSyncPolicy());hash.update(await readFile(new URL('../../../config/sequence-analysis/alphabets.yaml',import.meta.url)));return hash.digest('hex');
}
export async function comparatorCollection(service:SequenceService,ctx:AppContext,id:string){
 service=service.forReading();
 const collection=await conservationSnapshot(service,ctx,id);if(collection.payload.kind!=='sequence-collection')fail('Choose a saved sequence collection for the comparator scope.');
 const refs=collection.payload.members as {id:string}[],members:Record<string,any>[]=[],seen=new Set<string>(),alphabets=await sequenceConfig('alphabets'),limits=(await sequenceConfig('capabilities')).limits;
 if(!refs.length||refs.length>limits.maxSequenceCount)fail('Choose a nonempty comparator collection within the configured sequence workload limit.');
 for(const ref of refs){
  const sequence=await conservationSnapshot(service,ctx,ref.id),p=sequence.payload;
  if(object(sequence.record.payload).kind!=='record-revision'||p.kind!=='sequence'||alphabets[String(p.alphabet)]?.family!=='dna')fail('Comparator members must be pinned DNA sequence revisions.');
  if(seen.has(sequence.sourceId))fail('Choose each comparator source once; do not mix revisions of the same source in one scope.');seen.add(sequence.sourceId);
  const bases=String(p.residues).toUpperCase();members.push({sequenceId:sequence.sourceId,revisionRef:revisionRef(ref.id),label:String(p.label??sequence.sourceId),accession:object(p.source).accession??null,sourceUrl:object(p.source).url??null,alphabet:p.alphabet,topology:p.topology??'linear',length:bases.length,ambiguousBases:[...bases].filter(c=>!/[ACGT]/.test(c)).length,residuesHash:contentHash(bases)});
 }
 if(members.reduce((n,m)=>n+m.length,0)>limits.maxReferenceResidues)fail('Comparator residues exceed the configured native workload limit.');
 return {recordId:collection.sourceId,label:collection.payload.label,members};
}
function scopeHash(p:Record<string,any>){return contentHash(Object.fromEntries(['label','studyId','designRef','assayRef','candidateRef','regionSetRef','comparatorSourceRef','includedCollectionRef','members','coverage','sourceSearchRefs','checks'].map(k=>[k,p[k]])))}
function scopeMembers(design:Awaited<ReturnType<typeof readPrimerDecision>>,members:Record<string,any>[],exclusions:Record<string,string>):Record<string,any>[]{
 if(keys(exclusions).some(id=>!members.some(m=>m.revisionRef.id===id))||Object.values(exclusions).some(reason=>typeof reason!=='string'||!reason.trim()))fail('Every exclusion must name a comparator revision and retain a reason.');
 return members.map(m=>({...m,objectiveRevisionId:design.source.rows.find(r=>r.sequenceId===m.sequenceId)?.revisionId??null,matchesObjectiveRevision:design.source.rows.some(r=>r.sequenceId===m.sequenceId&&r.revisionId===m.revisionRef.id),group:design.source.groups.target.includes(m.sequenceId)?'target':design.source.groups.outgroup.includes(m.sequenceId)?'outgroup':'background',included:!Object.hasOwn(exclusions,m.revisionRef.id),...(Object.hasOwn(exclusions,m.revisionRef.id)?{reason:exclusions[m.revisionRef.id]}:{})}));
}
function missingObjective(design:Awaited<ReturnType<typeof readPrimerDecision>>,members:Record<string,any>[]){return design.source.rows.filter(row=>(design.source.groups.target.includes(row.sequenceId)||design.source.groups.outgroup.includes(row.sequenceId))&&!members.some(m=>m.sequenceId===row.sequenceId&&m.revisionRef.id===row.revisionId)).map(row=>({sequenceId:row.sequenceId,revisionId:row.revisionId,group:design.source.groups.target.includes(row.sequenceId)?'target':'outgroup'}))}
export async function prepareSpecificity(service:SequenceService,ctx:AppContext,actor:string,req:Record<string,any>,hash:string,now:()=>string){
 const cfg=specificityPolicy(),designRef=await service.pin(req.designRef,['primer-design-decision']),design=await readPrimerDecision(service,ctx,designRef.id),comparatorSourceRef=await service.pin(req.comparatorRef,['sequence-collection']),collection=await comparatorCollection(service,ctx,comparatorSourceRef.id),members=scopeMembers(design,collection.members,req.exclusions),included=members.filter(m=>m.included);
 const filing=await resolveSequenceProjects(service,req,design.source);
 if(!included.length)fail('Include at least one comparator sequence.');if(!req.scopeDescription.trim())fail('Describe what this supplied comparator scope covers.');
 const includedCollection=await service.apply({operation:'save_collection',requestId:'specificity-references-'+hash.slice(0,24),label:req.label+' · included comparators',...sequenceProjectLinks(filing),members:included.map(m=>m.revisionRef)}),queries=Object.entries(design.oligos).map(([role,o])=>({role,ref:object(o).sequenceRef}));
 const queryCollection=await service.apply({operation:'save_collection',requestId:'specificity-queries-'+hash.slice(0,24),label:req.label+' · exact assay queries',...sequenceProjectLinks(filing),members:queries.map(q=>q.ref)}),checks:Record<string,any>={};
 for(const [kind,check] of Object.entries(req.checks) as [string,any][]){const policy=cfg.methods[kind];if(!policy)fail('Choose supported specificity checks.');const endpointRef=await service.pin(check.endpointRef,['sequence-endpoint']),ep=(await conservationSnapshot(service,ctx,endpointRef.id)).payload;if(ep.engine!==policy.engine||ep.version!==policy.qualifiedVersion||kind==='blastn'&&ep.runtime!=='local')fail('Choose the qualified '+policy.engine+' '+policy.qualifiedVersion+' endpoint.');checks[kind]={endpointRef,parameters:check.parameters};}
 const regions=await readConservationSet(service,ctx,String(object(design.payload.regionSetRef).id)),payload={kind:'specificity-scope',id:'SPSC-'+hash.slice(0,24),label:req.label,...filing,designRef,assayRef:design.payload.assayRef,candidateRef:design.payload.candidateRef,regionSetRef:design.payload.regionSetRef,comparatorSourceRef,includedCollectionRef:includedCollection.revisionRef,members,coverage:{description:req.scopeDescription,kind:'selected-collection-only',externalDatabases:'not-searched',completeness:'not-exhaustive',missingObjectiveMembers:missingObjective(design,members)},sourceSearchRefs:regions.payload.searchRefs??[],checks};
 const scope=await service.save({...payload,contentHash:scopeHash(payload)},common+'sequence-analysis/specificity-scope.schema.yaml'),scopeRef=await service.pin({id:scope.recordId},['specificity-scope']),runs:Record<string,any>={};
 for(const [kind,check] of Object.entries(checks)){
  const inputs:Record<string,any>={design:designRef,scope:scopeRef,references:includedCollection.revisionRef,...(kind==='blastn'?{queries:queryCollection.revisionRef}:{forward:design.payload.oligoRefs.forward_primer,reverse:design.payload.oligoRefs.reverse_primer,...(design.payload.oligoRefs.probe?{probe:design.payload.oligoRefs.probe}:{})})},parameters=check.parameters,key=contentHash([hash,kind]);
  if(kind==='pcr'&&(parameters.minLength>parameters.maxLength||parameters.exactThreePrime>Math.min(String(object(design.oligos.forward_primer).residues).length,String(object(design.oligos.reverse_primer).residues).length)))fail('Review product bounds and the exact 3′ rule against the actual primer lengths.');
  const method=await service.save({kind:'analysis-revision',id:'ANREV-'+key.slice(0,24),title:req.label+' · '+kind,entryScript:'# Registered native bounded specificity method.',sdkVersion:'0.1.0',sequenceMethod:{operation:cfg.methods[kind].operation,endpointRevisionRef:check.endpointRef,adapterSha256:await specificityAdapterHash()},parameterSchema:{type:'object'}},common+'analysis-revision.schema.yaml'),frozenRevisionRef=await service.pin({id:method.recordId},['analysis-revision']),runId='ANR-'+key.slice(0,24),at=now(),run={kind:'analysis-run',projectIds:filing.projectIds,id:runId,title:req.label+' · '+kind,status:'queued',revisionRef:{kind:'record',type:'analysis-revision',id:method.recordId},frozenRevisionRef,inputs,parameters,initiator:actor,createdAt:at,updatedAt:at,createdBy:actor},frozen=await new RecordRevisionService(ctx.store,now).capture({recordId:runId,schemaId:common+'analysis-run.schema.yaml',payload:run},actor,'research-use');
  await service.save({...run,frozenExecutionRef:revisionRef(frozen.recordId)},common+'analysis-run.schema.yaml');runs[kind]={recordId:runId,status:'queued'};
 }
 return {recordId:scope.recordId,scopeRef,runs,status:'queued',review:{scope:payload,checks}};
}
export async function readSpecificityScope(service:SequenceService,ctx:AppContext,id:string){
 service=service.forReading();
 const entry=await conservationSnapshot(service,ctx,id),p=entry.payload as Record<string,any>;if(p.kind!=='specificity-scope'||p.contentHash!==scopeHash(p))fail('The saved comparator scope changed.');
 const design=await readPrimerDecision(service,ctx,p.designRef.id),collection=await comparatorCollection(service,ctx,p.comparatorSourceRef.id),exclusions=Object.fromEntries(p.members.filter((m:any)=>!m.included).map((m:any)=>[m.revisionRef.id,m.reason])),expected=scopeMembers(design,collection.members,exclusions),included=(await conservationSnapshot(service,ctx,p.includedCollectionRef.id)).payload;
 if(!equal(expected,p.members)||!equal(included.members,expected.filter(m=>m.included).map(m=>m.revisionRef))||!equal(missingObjective(design,p.members),p.coverage.missingObjectiveMembers)||!['assayRef','candidateRef','regionSetRef'].every(k=>equal(p[k],design.payload[k]))||p.coverage.kind!=='selected-collection-only'||p.coverage.externalDatabases!=='not-searched'||p.coverage.completeness!=='not-exhaustive')fail('The comparator/assay lineage disagrees with its exact saved sources.');
 const regions=await readConservationSet(service,ctx,p.regionSetRef.id);if(!equal(p.sourceSearchRefs,regions.payload.searchRefs??[]))fail('The upstream retained source-search evidence changed.');
 return {...entry,payload:p,design,comparatorSourceId:collection.recordId};
}
async function validateMethodSources(service:SequenceService,ctx:AppContext,method:Record<string,any>,inputs:Record<string,any>,parameters:Record<string,any>,checkedScope?:Awaited<ReturnType<typeof readSpecificityScope>>){
 // The cache is confined to this actor's single read/save request. Sources and
 // permissions are checked once; there is no cross-request authorization cache.
 const scope=checkedScope&&checkedScope.record.recordId===inputs.scope.id?checkedScope:await readSpecificityScope(service,ctx,inputs.scope.id),kind=Object.keys(specificityPolicy().methods).find(k=>specificityPolicy().methods[k].operation===method.operation);if(!kind)fail('Choose a registered specificity method.');
 const check=scope.payload.checks[kind!];if(!check||!equal(check.endpointRef,method.endpointRevisionRef)||!equal(check.parameters,parameters)||!equal(inputs.design,scope.payload.designRef)||!equal(inputs.references,scope.payload.includedCollectionRef))fail('The selected native check differs from its frozen scope.');
 const expectedQueries=Object.entries(scope.design.oligos).map(([role,o])=>({role,ref:object(o).sequenceRef}));
 if(kind==='blastn'){const collection=(await conservationSnapshot(service,ctx,inputs.queries.id)).payload;if(!equal(collection.members,expectedQueries.map(q=>q.ref)))fail('BLAST queries differ from the chosen assay roles.');}
 else if(!equal(inputs.forward,scope.design.payload.oligoRefs.forward_primer)||!equal(inputs.reverse,scope.design.payload.oligoRefs.reverse_primer)||!equal(inputs.probe??null,scope.design.payload.oligoRefs.probe??null))fail('PCR primer/probe roles differ from the chosen assay.');
 const queries=[];for(const q of expectedQueries){const source=await conservationSnapshot(service,ctx,object(q.ref).id as string);queries.push({role:q.role,id:source.sourceId,revisionId:object(q.ref).id as string});}
 return {scope,kind:kind!,queries};
}
export async function executeSpecificityMethod(ctx:AppContext,method:Record<string,any>,inputs:Record<string,any>,parameters:Record<string,any>,dir:string,actor?:string){
 if(ctx.authorizationService&&!actor)fail('Use the authorized native specificity Run action.',403);
 if(method.adapterSha256!==await specificityAdapterHash())fail('The specificity adapter changed after review. Prepare a new reviewed attempt.');
 const checked=await validateMethodSources(new SequenceService(ctx,actor??'system'),ctx,method,inputs,parameters),native=checked.kind==='pcr'?'virtual-pcr':'blastn',manifest=await executeSequenceMethod(ctx,{...method,operation:native},inputs,parameters,dir,actor),name=checked.kind==='pcr'?'amplicons':'blast-evidence',evidence=manifest.artifacts.find(a=>a.name===name)!.value,report={kind:checked.kind,scopeHash:checked.scope.payload.contentHash,evidence,summary:summarizeSpecificity(checked.scope.payload,checked.kind,evidence,checked.queries)};
 manifest.artifacts.push({name:'specificity-report',dataKind:'sequence-hits',value:report});manifest.views.push({name:'Specificity evidence',artifact:'specificity-report',renderer:'table'});return manifest;
}
export async function reopenSpecificityRun(service:SequenceService,ctx:AppContext,id:string,pins:{artifactRef?:{id:string};dataRef?:{id:string}}={},checkedScope?:Awaited<ReturnType<typeof readSpecificityScope>>){
 service=service.forReading();
 const entry=await conservationSnapshot(service,ctx,id),run=entry.payload;if(run.kind!=='analysis-run')fail('Choose a native specificity run.');
 const plan=(await conservationSnapshot(service,ctx,String(object(run.frozenExecutionRef).id))).payload;for(const k of ['inputs','parameters','frozenRevisionRef'])if(!equal(run[k],plan[k]))fail('A frozen specificity input changed.');
 const method=(await conservationSnapshot(service,ctx,String(object(plan.frozenRevisionRef).id))).payload,checked=await validateMethodSources(service,ctx,object(method.sequenceMethod),object(plan.inputs),object(plan.parameters),checkedScope),endpoint=(await conservationSnapshot(service,ctx,String(object(object(method.sequenceMethod).endpointRevisionRef).id))).payload;
 let report:any=null,artifactRecordId:string|undefined,artifactPayload:Record<string,unknown>|undefined;
 if(run.status==='succeeded'){
  const manifest=object(run.outputManifest),id=String(object(object(manifest.artifactRefs)['specificity-report']).artifactRecordId),artifact=await conservationSnapshot(service,ctx,pins.artifactRef?.id??id),a=artifact.payload,declared=(manifest.artifacts as any[]).find(a=>a.name==='specificity-report');
  if(a.kind!=='analysis-output-artifact'||artifact.sourceId!==id||object(a.runRef).id!==entry.sourceId||!declared)fail('The specificity report belongs to another run.');
  const read=async(key:string)=>{if(!pins.dataRef)return service.read(key);const frozen=await conservationSnapshot(service,ctx,pins.dataRef.id);if(frozen.sourceId!==key)fail('The pinned evidence data belongs to another source.');return {...frozen.record,recordId:key,payload:frozen.payload}};
  report=await readSequenceArtifact(ctx,{...a,...(a.inlineValue!==undefined?{value:a.inlineValue}:{})},read);if(!equal(report,await readSequenceArtifact(ctx,declared,read)))fail('Specificity artifact and frozen manifest disagree.');
  const alphabets=await sequenceConfig('alphabets'),inputs=object(plan.inputs) as Record<string,any>,parameters=object(plan.parameters),references=await resolveSequences(ctx,inputs.references);let evidence;
  if(checked.kind==='blastn'){const queries=await resolveSequences(ctx,inputs.queries),parsed=parseBlastEvidence(report.evidence.raw,queries,references,parameters,alphabets.iupac_dna as AlphabetSpec);if(!Object.keys(parsed).every(k=>equal((parsed as any)[k],report.evidence[k])))fail('Saved BLAST evidence changed.');evidence=report.evidence;}
  else{const [f,r,p]=await Promise.all([resolveSequences(ctx,inputs.forward),resolveSequences(ctx,inputs.reverse),inputs.probe?resolveSequences(ctx,inputs.probe):Promise.resolve([])]);evidence=validatePcrEvidence(report.evidence,references,f[0]!.residues,r[0]!.residues,p[0]?.residues,parameters as unknown as PcrParameters,alphabets.iupac_dna as AlphabetSpec);}
  const expected={kind:checked.kind,scopeHash:checked.scope.payload.contentHash,evidence,summary:summarizeSpecificity(checked.scope.payload,checked.kind,evidence,checked.queries)};if(!equal(report,expected))fail('The saved findings do not match their exact scope and native evidence.');artifactRecordId=id;artifactPayload=a;
 }
 return {recordId:entry.sourceId,status:String(run.status),plan,endpoint,scope:checked.scope.payload,kind:checked.kind,report,artifactRecordId,artifactPayload};
}
export async function executeSpecificityRun(service:SequenceService,ctx:AppContext,actor:string,id:string){return withRecordLock(ctx.store,'specificity-execution:'+id,async()=>{
 const saved=await reopenSpecificityRun(service,ctx,id),record=await service.read(saved.recordId);if(ctx.authorizationService&&!await ctx.authorizationService.canAccess(actor,'write',record))fail('Specificity execution access denied.',403);
 if(saved.status==='succeeded')return saved;if(saved.status!=='queued')fail('Inspect the '+saved.status+' run. A new attempt requires an explicit action.');await new AnalysisRunner(ctx,undefined,undefined,ctx.authorizationService?actor:undefined).executeRun(saved.recordId);return reopenSpecificityRun(service,ctx,saved.recordId);
})}
export async function saveSpecificityFindings(service:SequenceService,ctx:AppContext,req:Record<string,any>,hash:string){
 const scopeRef=await service.pin(req.scopeRef,['specificity-scope']),scope=await readSpecificityScope(service,ctx,scopeRef.id);if(!equal(keys(scope.payload.checks),keys(req.runRefs)))fail('Complete every selected specificity check before saving findings.');const checks:Record<string,any>={};
 for(const [kind,ref] of Object.entries(req.runRefs) as [string,{id:string}][]){const run=await reopenSpecificityRun(service,ctx,ref.id,{},scope);if(run.status!=='succeeded'||!run.report||run.kind!==kind||!equal(object(run.plan.inputs).scope,scopeRef))fail('Selected checks require succeeded readable native results in this exact scope.');const artifactRef=await service.pin({id:run.artifactRecordId!},['analysis-output-artifact']),dataId=object(run.artifactPayload?.dataReferenceRef).id;checks[kind]={runRef:await service.pin({id:run.recordId},['analysis-run']),artifactRef,...(typeof dataId==='string'?{dataRef:await service.pin({id:dataId},['data-reference'])}:{}),reportHash:contentHash(run.report)};}
 if(req.supersedes)await readSpecificityDecision(service,ctx,req.supersedes.id);
 const saved=await service.save({kind:'specificity-decision',id:'SPSD-'+hash.slice(0,24),label:req.label,...sequenceProjectFields(scope.payload),designRef:scope.payload.designRef,assayRef:scope.payload.assayRef,candidateRef:scope.payload.candidateRef,regionSetRef:scope.payload.regionSetRef,scopeRef,checks,...(req.notes?{notes:req.notes}:{}),...(req.supersedes?{supersedes:req.supersedes}:{})},common+'sequence-analysis/specificity-decision.schema.yaml');return {recordId:saved.recordId,revisionRef:await service.pin({id:saved.recordId},['specificity-decision']),scopeRef,designRef:scope.payload.designRef,assayRef:scope.payload.assayRef,status:'saved'};
}
export async function readSpecificityDecision(service:SequenceService,ctx:AppContext,id:string){
 service=service.forReading();
 const entry=await conservationSnapshot(service,ctx,id),p=entry.payload as Record<string,any>;if(p.kind!=='specificity-decision')fail('Choose a saved specificity decision.');const scope=await readSpecificityScope(service,ctx,p.scopeRef.id);if(!equal(keys(p.checks),keys(scope.payload.checks))||!['designRef','assayRef','candidateRef','regionSetRef'].every(k=>equal(p[k],scope.payload[k])))fail('Saved specificity lineage changed.');const runs:Record<string,any>={};
 for(const [kind,pin] of Object.entries(p.checks) as [string,any][]){const run=await reopenSpecificityRun(service,ctx,pin.runRef.id,pin,scope);if(run.status!=='succeeded'||run.kind!==kind||!equal(object(run.plan.inputs).scope,p.scopeRef)||contentHash(run.report)!==pin.reportHash)fail('Saved findings do not match their native runs.');runs[kind]=run;}
 return {recordId:entry.sourceId,payload:p,scope:scope.payload,design:scope.design,runs};
}
