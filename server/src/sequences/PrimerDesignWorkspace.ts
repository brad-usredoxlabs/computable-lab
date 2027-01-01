import {hasSequenceProjectScope,resolveSequenceProjects,sequenceProjectFields,sequenceProjectLinks} from './SequenceProjectScope.js';
import {affectedDependencies} from './ConservationWorkspace.js';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import type {AppContext} from '../server.js';
import {SequenceService} from './SequenceService.js';
import {RecordRevisionService,revisionRef,object,contentHash,withRecordLock} from '../revisions/RecordRevisionService.js';
import {readConservationSet,conservationSnapshot} from './ConservationWorkspace.js';
import {readSequenceArtifact} from './sequenceArtifacts.js';
import {AnalysisRunner} from '../analysis/analysisRunner.js';
import {primerPolicy,primerInput,interpretPrimerOutput,PrimerDesignError,type DesignSource} from './primerDesign.js';
import {sequenceConfig,type Endpoint} from './sequenceRuntime.js';
const common='https://computable-lab.com/schema/computable-lab/',bio='https://computable-lab.com/schema/bio/';
const fail=(s:string,status=422):never=>{throw new PrimerDesignError(s,status)};
export async function thermodynamicHash(path:string){
 if(!isAbsolute(path)||/[\r\n]/.test(path))fail('Select an absolute thermodynamic parameter directory.');
 const hash=createHash('sha256');let count=0;
 async function visit(dir:string,relative=''){for(const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){const rel=relative+entry.name,p=join(dir,entry.name);if(entry.isSymbolicLink())fail('Thermodynamic parameter bundles must not contain symbolic links.');if(entry.isDirectory())await visit(p,rel+'/');else if(entry.isFile()){hash.update(rel+'\0').update(await readFile(p));count++}}}
 await visit(path);if(!count)fail('The thermodynamic parameter directory is empty.');return hash.digest('hex');
}
export async function primerAdapterHash(){const hash=createHash('sha256');for(const name of ['primerDesign','PrimerDesignWorkspace','sequenceRuntime','sequenceArtifacts']){try{hash.update(await readFile(new URL('./'+name+'.js',import.meta.url)))}catch{hash.update(await readFile(new URL('./'+name+'.ts',import.meta.url)))}}hash.update(await readFile(new URL('../../../config/sequence-analysis/primer-design.yaml',import.meta.url)));return hash.digest('hex')}
export async function designSource(service:SequenceService,ctx:AppContext,regionSetId:string,referenceId:string,regionId:string):Promise<DesignSource>{
 service=service.forReading();
 const saved=await readConservationSet(service,ctx,regionSetId),reference=saved.source.rows.find(r=>r.sequenceId===referenceId),region=saved.intervals.find(r=>r.recordId===regionId||r.revisionRef.id===regionId),groups=saved.declaration.groups as DesignSource['groups'];
 if(!reference||!groups.target.includes(referenceId))fail('Choose an explicit target reference from the saved region decision.');if(!region)fail('Choose a region in the exact saved region decision.');
 const seq=await conservationSnapshot(service,ctx,reference!.revisionId!);if((await sequenceConfig('alphabets'))[String(seq.payload.alphabet)]?.family!=='dna')fail('Primer3 design supports DNA; explicitly convert other alphabets before this step.');
 return {template:String(seq.payload.residues).toUpperCase(),reference:reference!,rows:saved.source.rows,region:region!,groups,projectIds:saved.source.projectIds,studyId:saved.source.studyId,regionSetId:saved.sourceId,regionId:region!.recordId,sourceRef:revisionRef(reference!.revisionId!),scope:String(saved.payload.sourceScope)};
}
export async function preparePrimerDesign(service:SequenceService,ctx:AppContext,actor:string,req:Record<string,any>,hash:string,now:()=>string){
 const cfg=primerPolicy(),regionSetRef=await service.pin(req.regionSetRef,['conservation-region-set']),source=await designSource(service,ctx,regionSetRef.id,req.referenceId,req.regionId),endpointRef=await service.pin(req.endpointRef,['sequence-endpoint']),ep=await conservationSnapshot(service,ctx,endpointRef.id);
 const filing=await resolveSequenceProjects(service,req,source);
 if(ep.payload.engine!==cfg.engine||ep.payload.version!==cfg.engineVersion||ep.payload.runtime!=='local')fail('Choose the qualified local Primer3 '+cfg.engineVersion+' endpoint.');
 primerInput(source,req.settings,String(ep.payload.thermodynamicParametersPath));
 const inputs={regions:regionSetRef,region:await service.pin({id:source.regionId},['conservation-interval']),reference:source.sourceRef},parameters={referenceId:source.reference.sequenceId,regionId:source.regionId,settings:req.settings};
 const method=await service.save({kind:'analysis-revision',id:'ANREV-'+hash.slice(0,24),title:req.label,entryScript:'# Registered Primer3 region design; no model-authored executable.',sdkVersion:'0.1.0',sequenceMethod:{operation:'primer-design',endpointRevisionRef:endpointRef,adapterSha256:await primerAdapterHash()},parameterSchema:{type:'object',additionalProperties:false,required:['referenceId','regionId','settings'],properties:{referenceId:{type:'string'},regionId:{type:'string'},settings:{$ref:bio+'primer-design-parameters.schema.yaml'}}}},common+'analysis-revision.schema.yaml');
 const frozenRevisionRef=await service.pin({id:method.recordId},['analysis-revision']),runId='ANR-'+hash.slice(0,24),at=now(),payload={kind:'analysis-run',projectIds:filing.projectIds,id:runId,title:req.label,status:'queued',revisionRef:{kind:'record',type:'analysis-revision',id:method.recordId},frozenRevisionRef,inputs,parameters,initiator:actor,createdAt:at,updatedAt:at,createdBy:actor};
 const frozen=await new RecordRevisionService(ctx.store,now).capture({recordId:runId,schemaId:common+'analysis-run.schema.yaml',payload},actor,'research-use');
 await service.save({...payload,frozenExecutionRef:revisionRef(frozen.recordId)},common+'analysis-run.schema.yaml');
 return {recordId:runId,status:'queued',review:{source:{regionSetId:source.regionSetId,regionId:source.regionId,referenceId:source.reference.sequenceId},endpoint:ep.payload.label,endpointVersion:ep.payload.version,parameters}};
}
export async function executePrimerMethod(ctx:AppContext,method:Record<string,any>,inputs:Record<string,{id:string}>,parameters:Record<string,any>,dir:string,endpoint:Endpoint,command:(args:string[])=>Promise<string>,actor?:string){
 if(ctx.authorizationService&&!actor)fail('Use the authorized native design execution action.',403);
 if(method.adapterSha256!==await primerAdapterHash())fail('The design adapter changed after review; prepare a new reviewed attempt.');
 const service=new SequenceService(ctx,actor??'system'),source=await designSource(service,ctx,inputs.regions!.id,parameters.referenceId,parameters.regionId),ep=endpoint as Endpoint&{thermodynamicParametersPath:string;thermodynamicParametersSha256:string};
 if(source.sourceRef.id!==inputs.reference!.id||source.region.revisionRef.id!==inputs.region!.id)fail('The design source references disagree with the frozen plan.');
 const input=primerInput(source,parameters.settings,ep.thermodynamicParametersPath),path=join(dir,'primer3.input');await writeFile(path,input.boulder);
 const raw=await command([...primerPolicy().engineArguments,path]);return interpretPrimerOutput(source,parameters.settings,raw,ep.thermodynamicParametersPath);
}
export async function reopenPrimerDesign(service:SequenceService,ctx:AppContext,id:string,pins:{artifactRef?:{id:string};dataRef?:{id:string}}={}){
 service=service.forReading();
 const entry=await conservationSnapshot(service,ctx,id);if(entry.payload.kind!=='analysis-run')fail('Choose a saved native design run.');const run=entry.payload,plan=(await conservationSnapshot(service,ctx,String(object(run.frozenExecutionRef).id))).payload;
 for(const key of ['inputs','parameters','frozenRevisionRef'])if(contentHash(run[key])!==contentHash(plan[key]))fail('A frozen native design field changed.');
 const method=(await conservationSnapshot(service,ctx,String(object(plan.frozenRevisionRef).id))).payload,m=object(method.sequenceMethod);
 if(m.operation!=='primer-design')fail('Choose a Primer3 design run.');const inputs=object(plan.inputs),params=object(plan.parameters),source=await designSource(service,ctx,String(object(inputs.regions).id),String(params.referenceId),String(params.regionId)),endpoint=(await conservationSnapshot(service,ctx,String(object(m.endpointRevisionRef).id))).payload;
 if(source.sourceRef.id!==object(inputs.reference).id||source.region.revisionRef.id!==object(inputs.region).id)fail('The native source mapping changed.');
 let result:Record<string,any>|null=null,artifactRecordId:string|undefined,artifactPayload:Record<string,unknown>|undefined;
 if(run.status==='succeeded'){
  const manifest=object(run.outputManifest),artifactId=object(object(manifest.artifactRefs)[primerPolicy().artifactName]).artifactRecordId;
  const artifact=await conservationSnapshot(service,ctx,pins.artifactRef?.id??String(artifactId)),a=artifact.payload,declared=(manifest.artifacts as any[]??[]).find(v=>v.name===primerPolicy().artifactName);
  if(a.kind!=='analysis-output-artifact'||artifact.sourceId!==artifactId||object(a.runRef).id!==entry.sourceId||!declared)fail('The design artifact belongs to another native run.');
  const read=async(key:string)=>{if(!pins.dataRef)return service.read(key);const data=await conservationSnapshot(service,ctx,pins.dataRef.id);if(data.sourceId!==key)fail('The pinned design data belongs to another source.');return {...data.record,recordId:key,payload:data.payload}};
  const value=await readSequenceArtifact(ctx,{...a,...(a.inlineValue!==undefined?{value:a.inlineValue}:{})},read),declaredValue=await readSequenceArtifact(ctx,declared,read);
  if(contentHash(value)!==contentHash(declaredValue))fail('The native artifact and manifest disagree.');
  const verified=interpretPrimerOutput(source,params.settings as Record<string,any>,String(value.raw),String(endpoint.thermodynamicParametersPath));if(contentHash(verified)!==contentHash(value))fail('The saved candidates or coordinate/criterion evidence changed.');
  result=value;artifactRecordId=artifact.sourceId;artifactPayload=a;
 }
 const filing=sequenceProjectFields(hasSequenceProjectScope(plan)?plan:source);
 return {recordId:entry.sourceId,status:String(run.status),run:entry,plan,source:{...source,...filing,studyId:filing.studyId??''},endpoint,result,artifactRecordId,artifactPayload};
}
export async function executePrimerDesign(service:SequenceService,ctx:AppContext,actor:string,id:string){return withRecordLock(ctx.store,'primer-execution:'+id,async()=>{
 const saved=await reopenPrimerDesign(service,ctx,id),record=await service.read(saved.recordId);
 if(ctx.authorizationService&&!await ctx.authorizationService.canAccess(actor,'write',record))fail('Design execution access denied.',403);
 if(saved.status==='succeeded')return saved;if(saved.status!=='queued')fail('Inspect the existing '+saved.status+' attempt. A failed run needs an explicit new attempt.');
 await new AnalysisRunner(ctx,undefined,undefined,ctx.authorizationService?actor:undefined).executeRun(saved.recordId);return reopenPrimerDesign(service,ctx,saved.recordId);
})}
export async function savePrimerAssay(service:SequenceService,ctx:AppContext,req:Record<string,any>,hash:string){
 const saved=await reopenPrimerDesign(service,ctx,req.designRunRef.id),candidate=saved.result?.candidates[req.candidateIndex];
 if(saved.status!=='succeeded'||!candidate||!candidate.eligible||!saved.artifactRecordId)fail('Select an eligible candidate from a succeeded, verified design run. Failed or unresolved required criteria cannot be accepted.');
 const artifactRef=await service.pin({id:saved.artifactRecordId!},['analysis-output-artifact']),dataId=object(saved.artifactPayload?.dataReferenceRef).id,dataRef=typeof dataId==='string'?await service.pin({id:dataId},['data-reference']):undefined;
 const runRef=await service.pin({id:saved.recordId},['analysis-run']),inputs=object(saved.plan.inputs),source=saved.source,readoutRef=await service.pin(req.readoutRef,['readout-definition']),readout=(await conservationSnapshot(service,ctx,readoutRef.id)).payload;
 if(!['qpcr','plate_reader','other'].includes(String(readout.instrument_type)))fail('Choose a PCR-compatible readout instrument type.');
 for(const [role,mods] of Object.entries(req.modifications) as [string,any[]][])for(const m of mods)if(m.position==='internal'&&(!Number.isInteger(m.baseIndex)||m.baseIndex<1||m.baseIndex>candidate.oligos[role]?.sequence.length))fail('Internal modifications need an actual oligo base position.');
 if(Object.keys(req.modifications).some(role=>!candidate.oligos[role]))fail('A modification was attached to an absent oligo role.');
 const p=await service.save({kind:'primer-design-candidate',id:'PDC-'+contentHash({artifact:artifactRef,index:candidate.index}).slice(0,24),regionSetRef:inputs.regions,regionRef:inputs.region,sourceRef:inputs.reference,analysisRunRef:runRef,artifactRef,algorithm:saved.result!.algorithm,origin:candidate.origin,candidate,artifactContentHash:contentHash(saved.result),...(dataRef?{dataRef}:{}),inputHash:saved.result!.inputHash},common+'sequence-analysis/primer-design-candidate.schema.yaml'),candidateRef=await service.pin({id:p.recordId},['primer-design-candidate']);
 const oligoRefs:Record<string,unknown>={};
 for(const [role,oligo] of Object.entries(candidate.oligos) as [string,any][]){
  const key=contentHash([hash,role]),seq=await service.save({kind:'sequence',id:'SEQ-'+key.slice(0,24),label:req.label+' · '+role,residues:oligo.sequence,alphabet:'dna',topology:'linear',...sequenceProjectLinks(source),parentRevisionRef:inputs.reference,derivedFromRevisionRef:candidateRef},bio+'sequence.schema.yaml');
  const o=await service.apply({operation:'save_oligo',requestId:key,oligo:{kind:'oligo-spec',id:'OLIGO-'+key.slice(0,24),label:req.label+' · '+role,sequenceRef:await service.pin({id:seq.recordId},['sequence']),derivedFromRevisionRef:candidateRef,modifications:req.modifications[role]??[]}});oligoRefs[role]=o.revisionRef;
 }
 const collection=await service.apply({operation:'save_collection',requestId:'references-'+hash.slice(0,24),label:req.label+' · supplied comparator scope',...sequenceProjectLinks(source),members:source.rows.filter(r=>source.groups.target.includes(r.sequenceId)||source.groups.outgroup.includes(r.sequenceId)).map(r=>revisionRef(r.revisionId!))});
 const assay=await service.apply({operation:'save_assay',requestId:'assay-'+hash.slice(0,24),assay:{kind:'assay-definition',id:'ASSAY-'+hash.slice(0,24),name:req.label,projectIds:source.projectIds??[],assay_type:'PCR primer/probe computational design',instrument_type:readout.instrument_type,derivedFromRevisionRef:candidateRef,readout_def_refs:[readoutRef],oligos:Object.entries(oligoRefs).map(([role,oligoRef])=>({role,oligoRef,...(role==='probe'?{readoutRef}:{})})),expectedProductLength:candidate.pair.productLength,referenceCollectionRef:collection.revisionRef,...(req.notes?{notes:req.notes}:{})}}),assayRef=await service.pin({id:String(assay.recordId)},['assay-definition']);
 let dependencyReviewRef;
 if(req.supersedes){
  const previous=await readPrimerDecision(service,ctx,req.supersedes.id);
  const mods=(oligos:Record<string,any>,values:Record<string,any>)=>Object.fromEntries(Object.keys(oligos).sort().map(role=>[role,values[role]??[]]));
  const before={oligos:previous.candidate.candidate.oligos,regionSetRef:previous.payload.regionSetRef,readoutRef:(previous.assay.readout_def_refs as unknown[])[0],modifications:mods(previous.candidate.candidate.oligos,Object.fromEntries(Object.entries(previous.oligos).map(([role,oligo])=>[role,object(oligo).modifications??[]])))},after={oligos:candidate.oligos,regionSetRef:inputs.regions,readoutRef,modifications:mods(candidate.oligos,req.modifications)};
  if(contentHash(before)!==contentHash(after)){
   const affected=await affectedDependencies(service,ctx,new Set([req.supersedes.id,previous.recordId]));
   if(affected.length){const review=await service.save({kind:'scientific-dependency-review',id:'SREV-'+contentHash({previous:req.supersedes,target:'PDD-'+hash.slice(0,24),affected}).slice(0,24),upstreamFrom:req.supersedes,upstreamToId:'PDD-'+hash.slice(0,24),status:'needs-review',affected},common+'sequence-analysis/scientific-dependency-review.schema.yaml');dependencyReviewRef=await service.pin({id:review.recordId},['scientific-dependency-review'])}
  }
 }
 const decision=await service.save({kind:'primer-design-decision',id:'PDD-'+hash.slice(0,24),label:req.label,...sequenceProjectFields(source),candidateRef,assayRef,collectionRef:collection.revisionRef,regionSetRef:inputs.regions,analysisRunRef:runRef,oligoRefs,...(dependencyReviewRef?{dependencyReviewRef}:{}),...(req.notes?{notes:req.notes}:{}),...(req.supersedes?{supersedes:req.supersedes}:{})},common+'sequence-analysis/primer-design-decision.schema.yaml');
 return {recordId:decision.recordId,assayId:assay.recordId,candidateId:p.recordId,revisionRef:await service.pin({id:decision.recordId},['primer-design-decision']),assayRef,candidateRef,analysisRunRef:runRef,artifactRef,regionSetRef:inputs.regions,specificityInputs:{references:collection.revisionRef,...oligoRefs},decision:object(decision.payload),status:'saved'};
}
export async function readPrimerDecision(service:SequenceService,ctx:AppContext,id:string){
 service=service.forReading();
 const entry=await conservationSnapshot(service,ctx,id),p=entry.payload as Record<string,any>;if(p.kind!=='primer-design-decision')fail('Choose a saved design decision.');
 const c=(await conservationSnapshot(service,ctx,String(object(p.candidateRef).id))).payload as Record<string,any>,saved=await reopenPrimerDesign(service,ctx,String(object(p.analysisRunRef).id),{artifactRef:c.artifactRef,...(c.dataRef?{dataRef:c.dataRef}:{})}),assay=(await conservationSnapshot(service,ctx,String(object(p.assayRef).id))).payload;
 if(!saved.result||c.kind!=='primer-design-candidate'||contentHash(c.candidate)!==contentHash(saved.result.candidates[c.candidate.index])||c.algorithm!==saved.result.algorithm||c.origin!==c.candidate.origin||contentHash(c.sourceRef)!==contentHash(object(saved.plan.inputs).reference)||contentHash(c.regionRef)!==contentHash(object(saved.plan.inputs).region)||contentHash(c.regionSetRef)!==contentHash(object(saved.plan.inputs).regions)||c.inputHash!==saved.result.inputHash||contentHash(c.regionSetRef)!==contentHash(p.regionSetRef)||contentHash(c.analysisRunRef)!==contentHash(p.analysisRunRef)||c.artifactContentHash!==contentHash(saved.result)||contentHash(assay.derivedFromRevisionRef)!==contentHash(p.candidateRef))fail('The saved design lineage disagrees with its native evidence.');
 if(contentHash(Object.keys(p.oligoRefs).sort())!==contentHash(Object.keys(c.candidate.oligos).sort())||(assay.oligos as any[]).length!==Object.keys(p.oligoRefs).length)fail('The saved assay roles disagree with its selected candidate.');
 const oligos:Record<string,unknown>={};for(const [role,ref] of Object.entries(p.oligoRefs as Record<string,any>)){
  const o=(await conservationSnapshot(service,ctx,String(object(ref).id))).payload,sequence=(await conservationSnapshot(service,ctx,String(object(o.sequenceRef).id))).payload,expected=c.candidate.oligos[role];
  if(!expected||o.kind!=='oligo-spec'||sequence.residues!==expected.sequence||contentHash(o.derivedFromRevisionRef)!==contentHash(p.candidateRef)||contentHash(sequence.derivedFromRevisionRef)!==contentHash(p.candidateRef)||!(assay.oligos as any[]).some(v=>v.role===role&&contentHash(v.oligoRef)===contentHash(ref)))fail('An accepted oligo, contextual role or source binding changed.');oligos[role]={...o,residues:sequence.residues};
 }
 const collection=(await conservationSnapshot(service,ctx,String(object(p.collectionRef).id))).payload,expectedRefs=saved.source.rows.filter(r=>saved.source.groups.target.includes(r.sequenceId)||saved.source.groups.outgroup.includes(r.sequenceId)).map(r=>revisionRef(r.revisionId!));if(contentHash(collection.members)!==contentHash(expectedRefs)||contentHash(assay.referenceCollectionRef)!==contentHash(p.collectionRef))fail('The explicit comparator scope changed.');
 for(const r of assay.readout_def_refs as {id:string}[])if((await conservationSnapshot(service,ctx,r.id)).payload.kind!=='readout-definition')fail('The saved readout is unavailable.');
 if(p.dependencyReviewRef){const review=(await conservationSnapshot(service,ctx,p.dependencyReviewRef.id)).payload;if(review.kind!=='scientific-dependency-review'||review.upstreamToId!==entry.sourceId)fail('The dependency review belongs to a different assay decision.');}
 return {recordId:entry.sourceId,payload:p,source:{...saved.source,...sequenceProjectFields(p),studyId:sequenceProjectFields(p).studyId??''},candidate:c,assay,oligos,specificityInputs:{references:p.collectionRef,...p.oligoRefs as Record<string,unknown>},run:saved};
}
