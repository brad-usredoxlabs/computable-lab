import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createSchemaRegistry} from '../schema/SchemaRegistry.js';
import {loadAllSchemas} from '../schema/SchemaLoader.js';
import {createValidator} from '../validation/AjvValidator.js';
import {LintEngine} from '../lint/LintEngine.js';
import {PolicyBundleService} from '../policy/PolicyBundleService.js';
import {createTestGitRepoAdapter,canonicalRecords} from '../test-support/transactionFixtures.js';
import {createRecordStore} from '../store/RecordStoreImpl.js';
import {StorageService} from '../storage/StorageService.js';
import type {AppContext} from '../server.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {SequenceService} from './SequenceService.js';
import {binaryHash} from './sequenceRuntime.js';
import {placementOptions,reopenPlacement,executePlacement,verifyPlacementResult} from './OligoPlacementWorkspace.js';
import {object,contentHash,RecordRevisionService,revisionRef} from '../revisions/RecordRevisionService.js';
import {reopenAlignment} from './AlignmentWorkspace.js';
import {sequenceConfig,oligoPlacementAdapterHash} from './sequenceRuntime.js';
import {scorePlacement,comparePlacementOrientations} from './oligoPlacement.js';
import {reverseComplement} from './sequenceEngine.js';
let ctx:AppContext;let root:string;let service:SequenceService;let baseline:any;let oligo:any;let primer:any;
const common='https://computable-lab.com/schema/computable-lab/';const bio='https://computable-lab.com/schema/bio/';
const ref=(id:string,type='sequence')=>({kind:'record',type,id});
const bases='AGCTGATCGATTCGACGTAGCTAGCGATGCTACGATCGTAGCTAGCATGCTAGCTAGCTGACTGATCGTAGCTGATGCTAGCTAGCTGATCGTACGATCGTAGC';
beforeAll(async()=>{
 root=await mkdtemp(join(tmpdir(),'cl-oligo-placement-'));const registry=createSchemaRegistry();const loaded=await loadAllSchemas({basePath:fileURLToPath(new URL('../../../schema',import.meta.url)),recursive:true});expect(loaded.errors).toEqual([]);registry.addSchemas(loaded.entries);
 const validator=createValidator();for(const id of registry.getTopologicalOrder()){const e=registry.getById(id);if(e)validator.addSchema(e.schema,id);}
 const policyBundleService=new PolicyBundleService();policyBundleService.loadFromDir(fileURLToPath(new URL('../../../schema/core/policy-bundles',import.meta.url)));
 ctx={store:createRecordStore(await createTestGitRepoAdapter(root),validator,new LintEngine()),validator,schemaRegistry:registry,policyBundleService,storageService:new StorageService([{id:'test',label:'Test artifacts',kind:'local-mount',mountPath:join(root,'artifacts'),default:true}]),workspaceRoot:root,recordsDir:root} as AppContext;
 service=new SequenceService(ctx,'USR-TEST');
 const project=await ctx.store.create({envelope:{recordId:'STU-placement',schemaId:common+'study.schema.yaml',payload:{kind:'study',recordId:'STU-placement',shortSlug:'placement',title:'Placement project'}}});expect(project.success).toBe(true);
 const inputs=[];for(const [i,residues] of [bases,bases.slice(0,49)+bases.slice(50)].entries())inputs.push(await service.apply({operation:'save_sequence',requestId:`reference-${i}`,sequence:{label:`Reference ${i}`,residues,alphabet:'iupac_dna',topology:'linear',links:{studyId:'STU-placement'}}}));
 const collection=await service.apply({operation:'save_collection',requestId:'references',label:'Fixed references',links:{studyId:'STU-placement'},members:inputs.map(i=>ref(i.recordId))});
 const executable=process.env.CL_TEST_MAFFT??'/test/mafft-must-not-run-during-compile';
 await service.save({kind:'sequence-endpoint',id:'EP-placement',label:'MAFFT',engine:'mafft',runtime:'local',version:'7.526',executable,executableSha256:process.env.CL_TEST_MAFFT?await binaryHash(executable):'0'.repeat(64),threads:1,timeoutSeconds:60},bio+'sequence-endpoint.schema.yaml');
 const endpointRevisionRef=await service.pin({id:'EP-placement'});
 const method=await service.save({kind:'analysis-revision',id:'ANREV-base-fixture',title:'Fixed alignment fixture',entryScript:'# fixture',sdkVersion:'0.1.0',sequenceMethod:{operation:'mafft',endpointRevisionRef}},common+'analysis-revision.schema.yaml');
 const frozenRevisionRef=await service.pin({id:method.recordId});
 const rows=inputs.map((input,i)=>({sequenceId:input.recordId,revisionId:input.revisionRef.id,aligned:i===0?bases:bases.slice(0,49)+'-'+bases.slice(50),coordinateMap:[...bases].map((_,col)=>i===1&&col===49?null:col+1-(i===1&&col>49?1:0))}));
 baseline=await service.save({kind:'analysis-run',id:'ANR-base-fixture',title:'Fixed reference alignment',status:'succeeded',revisionRef:ref(method.recordId,'analysis-revision'),frozenRevisionRef,inputs:{queries:collection.revisionRef},parameters:{strategy:'auto',maxIterations:0},outputManifest:{version:1,artifacts:[{name:'alignment',dataKind:'alignment',value:rows}],logs:[],views:[],metrics:[]}},common+'analysis-run.schema.yaml');
 primer=await service.apply({operation:'save_sequence',requestId:'primer',sequence:{label:'Reverse primer for comparison',residues:'GTAGCATCGCTAGCTACGTCGA',alphabet:'iupac_dna',topology:'linear',links:{studyId:'STU-placement'}}});
 oligo=await service.apply({operation:'save_oligo',requestId:'probe',oligo:{kind:'oligo-spec',id:'OLIGO-placement',label:'Probe',sequenceRef:primer.revisionRef,modifications:[{position:'5-prime',label:'FAM',role:'reporter'}]}});
},30000);
afterAll(async()=>{await rm(root,{recursive:true,force:true});});
const intent=(alignmentId='ANR-base-fixture')=>({operation:'prepare_oligo_placement',label:'Primer and probe comparison',alignmentRef:ref(alignmentId,'analysis-run'),endpointRef:ref('EP-placement','sequence-endpoint'),oligos:[{ref:ref('OLIGO-placement','oligo-spec'),role:'probe'}]});
const accept=(draft:any,actor='USR-TEST')=>new FormDraftService(ctx,actor).accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
describe('reviewed oligo placement',()=>{
 it('offers actual readable oligos and project DNA, while leaving the backbone out of the candidate list',async()=>{
  const data=await placementOptions(service,ctx,baseline.recordId);
  expect(data.candidates.map((r:any)=>r.recordId)).toEqual(expect.arrayContaining([primer.recordId,'OLIGO-placement']));
  expect(data.candidates).toHaveLength(2);
 });
 it('compiles without engine execution or canonical writes, then accepts the exact pinned plan once',async()=>{
  const before=await canonicalRecords(ctx.store);
  const draft=await new FormDraftService(ctx,'USR-TEST').compile({adapter:'oligo-placement',intent:intent()});
  expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
  expect(await canonicalRecords(ctx.store)).toEqual(before);
  expect(draft.result.review).toMatchObject({oligos:[{recordId:'OLIGO-placement',role:'probe',residues:'GTAGCATCGCTAGCTACGTCGA',modifications:[{label:'FAM'}]}]});
  await expect(accept(draft,'USR-OTHER')).rejects.toThrow(/actor|access/i);
  const [a,b]=await Promise.all([accept(draft),accept(draft)]);expect(a).toEqual(b);
  const saved=await reopenPlacement(service,ctx,String(a.recordId));
  expect(saved.status).toBe('queued');expect(saved.alignmentRunId).toBe(baseline.recordId);
  expect(saved.review.oligos[0]).toMatchObject({role:'probe',recordId:'OLIGO-placement'});
  expect(contentHash((await ctx.store.get(baseline.recordId))!.payload)).toBe(contentHash(baseline.payload));
 });
 it('blocks stale selections, invalid roles, failed backbones and inaccessible sources',async()=>{
  const drafts=new FormDraftService(ctx,'USR-TEST');const draft=await drafts.compile({adapter:'oligo-placement',intent:intent()});
  const source=(await ctx.store.get('OLIGO-placement'))!;await ctx.store.update({envelope:{...source,payload:{...object(source.payload),label:'Updated elsewhere'}}});
  await expect(accept(draft)).rejects.toThrow(/stale|changed/i);
  const invalid=await drafts.compile({adapter:'oligo-placement',intent:{...intent(),oligos:[{ref:ref('OLIGO-placement','oligo-spec'),role:'invented'}]}});expect(invalid.canAccept).toBe(false);
  const denied={...ctx,authorizationService:{ensureOwnerPolicy:async()=>({}),canAccess:async(_actor:string,_action:string,r:{recordId:string})=>r.recordId!=='OLIGO-placement'}} as unknown as AppContext;
  const blocked=await new FormDraftService(denied,'USR-TEST').compile({adapter:'oligo-placement',intent:intent()});expect(blocked.canAccept).toBe(false);
  expect(blocked.diagnostics.some(d=>/access denied/i.test(d.message))).toBe(true);
  await service.save({...object(baseline.payload),id:'ANR-failed-base',status:'failed'},common+'analysis-run.schema.yaml');
  const failed=await drafts.compile({adapter:'oligo-placement',intent:intent('ANR-failed-base')});expect(failed.canAccept).toBe(false);expect(failed.diagnostics.some(d=>/successful saved alignment/i.test(d.message))).toBe(true);
 });
 it.skipIf(!process.env.CL_TEST_MAFFT)('executes real MAFFT fragment placement, keeps reference bytes fixed, saves artifacts and reopens without rerunning',async()=>{
  const drafts=new FormDraftService(ctx,'USR-TEST');const draft=await drafts.compile({adapter:'oligo-placement',intent:intent()});const saved=await accept(draft);
  const before=contentHash((await ctx.store.get(baseline.recordId))!.payload);
  const [first,duplicate]=await Promise.all([executePlacement(service,ctx,'USR-TEST',String(saved.recordId)),executePlacement(service,ctx,'USR-TEST',String(saved.recordId))]);expect(duplicate).toEqual(first);
  const result=await reopenPlacement(service,ctx,String(saved.recordId));expect(result.status).toBe('succeeded');
  expect(result.comparison.backbone).toEqual(object(object(baseline.payload).outputManifest).artifacts[0].value);
  expect(result.comparison.oligos[0].orientations).toHaveLength(2);
  expect(result.comparison.oligos[0].preferredOrientation).toBe('reverse-complement');
  expect(contentHash((await ctx.store.get(baseline.recordId))!.payload)).toBe(before);
  const count=(await ctx.store.list()).length;expect((await reopenPlacement(service,ctx,String(saved.recordId))).comparison).toEqual(result.comparison);expect((await ctx.store.list()).length).toBe(count);
  const changed=(await ctx.store.get(String(saved.recordId)))!;await ctx.store.update({envelope:{...changed,payload:{...object(changed.payload),parameters:{sourceAlignmentId:'invented-live-edit'}}}});
  expect((await reopenPlacement(service,ctx,String(saved.recordId))).review).toEqual(result.review);
 },30000);
 it('verifies hard constraints against the actual base maps of a succeeded comparison without any engine',async()=>{
  const config=await sequenceConfig('oligo-placement');const alphabets=await sequenceConfig('alphabets');const alphabet=alphabets.iupac_dna;
  const rows=object(object(baseline.payload).outputManifest).artifacts[0].value as Array<{sequenceId:string;revisionId:string;aligned:string;coordinateMap:Array<number|null>}>,width=rows[0]!.aligned.length;
  const exactQuery=bases.substring(10,31),gapQuery=bases.substring(10,20)+bases.substring(21,31),unmappedQuery=bases.substring(11,32);
  // Fixture maps are built from the query residues so every mapped base still
  // agrees with the fixed backbone byte; the gap fixture skips column 21 and
  // the unmapped fixture leaves oligo position 1 without a column.
  const buildMap=(residues:string,startColumn:number,unused:(column:number)=>boolean,mute:(oligoPosition:number)=>boolean):Array<number|null>=>{
   const map:Array<number|null>=[];let column=startColumn;
   for(let j=0;j<residues.length;j++){
    if(mute(j+1)){map.push(null);continue}
    while(unused(column))column++;
    if(residues[j]!==bases[column-1]!.toUpperCase())throw new Error('fixture map disagrees with the backbone');
    map.push(column);column++;
   }
   return map;
  };
  const maps={exact:buildMap(exactQuery,11,()=>false,()=>false),gap:buildMap(gapQuery,11,column=>column===21,()=>false),unmapped:buildMap(unmappedQuery,13,()=>false,column=>column===1)};
  for(const [name,residues] of [['exact',exactQuery],['gap',gapQuery],['unmapped',unmappedQuery]] as const){
   const sequence=await service.apply({operation:'save_sequence',requestId:'fixture-'+name,sequence:{label:'Constraint fixture '+name,residues,alphabet:'iupac_dna',topology:'linear',links:{studyId:'STU-placement'}}});
   const oligoRef=await service.pin({id:sequence.recordId},['sequence','oligo-spec']);
   const runId=`ANR-constraint-${name}`;
   const orientations=(['as-supplied','reverse-complement'] as const).map(orientation=>{
    const query=orientation==='as-supplied'?residues:reverseComplement(residues,alphabet);
    const map=maps[name]!;
    const alignedChars=Array.from({length:width},()=> '-');map.forEach((column,j)=>{if(column!==null)alignedChars[column-1]=query[j]!});const aligned=alignedChars.join('');
    const perReference=rows.map(reference=>scorePlacement(reference,query,map,orientation,alphabet,config.policy));
    return {orientation,residues:query,aligned,coordinateMap:map.map((column,index)=>({oligoPosition:orientation==='as-supplied'?index+1:map.length-index,alignmentColumn:column})),perReference,score:perReference.reduce((total,row)=>total+row.score,0),mappedBases:map.filter(column=>column!==null).length,unmappedBases:map.filter(column=>column===null).length};
   });
   const oligo={recordId:sequence.recordId,revisionId:oligoRef.id,label:'Constraint fixture '+name,role:name==='gap'?'primer':'probe',residues,orientations,preferredOrientation:comparePlacementOrientations(orientations[0]!,orientations[1]!),perReference:rows.map((reference,index)=>({referenceId:reference.sequenceId,preferredOrientation:comparePlacementOrientations(orientations[0]!.perReference[index]!,orientations[1]!.perReference[index]!)}))};
   const comparison={sourceAlignmentId:baseline.recordId,policy:config.policy,backbone:rows,oligos:[oligo]};
   const artifact=await service.save({kind:'analysis-output-artifact',id:`AOUT-constraint-${name}`,title:'Constraint fixture artifact',name:config.artifactName,dataKind:'sequence-hits',runRef:{kind:'record',type:'analysis-run',id:runId},inlineValue:comparison},common+'analysis-output-artifact.schema.yaml');
   const method=await service.save({kind:'analysis-revision',id:`ANREV-constraint-${name}`,title:'Synthetic constraint comparison',entryScript:'# fixture',sdkVersion:'0.1.0',sequenceMethod:{operation:config.operation,endpointRevisionRef:await service.pin({id:'EP-placement'}),adapterSha256:await oligoPlacementAdapterHash()}},common+'analysis-revision.schema.yaml');
   const alignmentRef=await service.pin({id:baseline.recordId},['analysis-run']);
   const inputs:Record<string,{kind:'record';type:'record-revision';id:string}>={alignment:alignmentRef,oligo_0:oligoRef};
   const parameters={sourceAlignmentId:baseline.recordId,selection:[{input:'oligo_0',recordId:sequence.recordId,label:'Constraint fixture '+name,role:name==='gap'?'primer':'probe'}],policy:config.policy};
   const at=new Date().toISOString();
   const payload={kind:'analysis-run',projectIds:[],id:runId,title:'Constraint fixture '+name,status:'succeeded',revisionRef:{kind:'record',id:method.recordId,type:'analysis-revision'},frozenRevisionRef:await service.pin({id:method.recordId},['analysis-revision']),inputs,parameters,outputManifest:{version:1,artifacts:[{name:config.artifactName,dataKind:'sequence-hits',value:comparison}],logs:[],views:[],metrics:[],artifactRefs:{[config.artifactName]:{artifactRecordId:artifact.recordId}}},initiator:'USR-TEST',createdAt:at,updatedAt:at,createdBy:'USR-TEST'};
   const frozen=await new RecordRevisionService(ctx.store).capture({recordId:runId,schemaId:common+'analysis-run.schema.yaml',payload},'USR-TEST','research-use');
   await service.save({...payload,frozenExecutionRef:revisionRef(frozen.recordId)},common+'analysis-run.schema.yaml');
   const checked=await verifyPlacementResult(service,ctx,runId,alignmentRef.id);
   expect(checked.constraints).toHaveLength(1);
   const [status]=checked.constraints;
   if(name==='exact')expect(status).toMatchObject({recordId:sequence.recordId,status:'pass'});
   if(name==='gap')expect(status).toMatchObject({recordId:sequence.recordId,status:'fail',orientations:[{status:'fail',violations:[{constraint:'internal-query-gap',columns:[21]}]},{status:'fail',violations:[{constraint:'internal-query-gap',columns:[21]}]}]});
   // Base letters always come from the as-given residues at the reported (as-given)
  // position, never from the orientation-local reverse-complement string.
  if(name==='unmapped'){expect(status).toMatchObject({recordId:sequence.recordId,status:'fail',orientations:[{status:'fail',violations:[{constraint:'unmapped-base',positions:[{oligoPosition:1,base:residues[0]}]}]},{status:'fail',violations:[{constraint:'unmapped-base',positions:[{oligoPosition:residues.length,base:residues[residues.length-1]}]}]}]})}
   // The read surface exposes the same server-evaluated evidence.
   const reopened=await reopenPlacement(service,ctx,runId);expect(reopened.constraints).toEqual(checked.constraints);
  }
 },60000);
 it('rejects non-boolean hard constraint values at the Ajv boundary',async()=>{
  const config=await sequenceConfig('oligo-placement');
  const base={sourceAlignmentId:baseline.recordId,selection:[{input:'oligo_0',recordId:'OLIGO-placement',label:'Probe',role:'probe'}],policy:{...config.policy}};
  for(const [field,value] of [['forbidInternalQueryGaps','yes'],['forbidUnmappedQueryBases',1],['forbidInternalQueryGaps',null]] as const){
   const result=ctx.validator.validate({...base,policy:{...base.policy,[field]:value}},bio+'oligo-placement-parameters.schema.yaml');
   expect(result.valid,`${field}=${JSON.stringify(value)}`).toBe(false);
  }
  // Omitted fields stay valid and inherit the declared default of true.
  expect(ctx.validator.validate(base,bio+'oligo-placement-parameters.schema.yaml').valid).toBe(true);
  expect(ctx.validator.validate({...base,policy:{...base.policy,forbidInternalQueryGaps:false}},bio+'oligo-placement-parameters.schema.yaml').valid).toBe(true);
 });
 it('attributes constraint evidence per oligo in a multi-oligo comparison, never inheriting another oligo violation',async()=>{
  const config=await sequenceConfig('oligo-placement');const alphabets=await sequenceConfig('alphabets');const alphabet=alphabets.iupac_dna;
  const rows=object(object(baseline.payload).outputManifest).artifacts[0].value as Array<{sequenceId:string;revisionId:string;aligned:string;coordinateMap:Array<number|null>}>,width=rows[0]!.aligned.length;
  // First oligo violates internal-query-gap; second is exact. Under a leaked
  // accumulator the clean second oligo would inherit the first one's violation.
  const gapQuery=bases.substring(10,20)+bases.substring(21,31),exactQuery=bases.substring(10,31);
  const buildMap=(residues:string,startColumn:number,unused:(column:number)=>boolean):Array<number|null>=>{
   const map:Array<number|null>=[];let column=startColumn;
   for(let j=0;j<residues.length;j++){while(unused(column))column++;if(residues[j]!==bases[column-1]!.toUpperCase())throw new Error('fixture map disagrees with the backbone');map.push(column);column++;}
   return map;
  };
  const buildOligo=async(name:string,residues:string,map:Array<number|null>,role:string)=>{
   const sequence=await service.apply({operation:'save_sequence',requestId:'fixture-multi-'+name,sequence:{label:'Multi fixture '+name,residues,alphabet:'iupac_dna',topology:'linear',links:{studyId:'STU-placement'}}});
   const oligoRef=await service.pin({id:sequence.recordId},['sequence','oligo-spec']);
   const orientations=(['as-supplied','reverse-complement'] as const).map(orientation=>{
    const query=orientation==='as-supplied'?residues:reverseComplement(residues,alphabet);
    const alignedChars=Array.from({length:width},()=> '-');map.forEach((column,j)=>{if(column!==null)alignedChars[column-1]=query[j]!});const aligned=alignedChars.join('');
    const perReference=rows.map(reference=>scorePlacement(reference,query,map,orientation,alphabet,config.policy));
    return {orientation,residues:query,aligned,coordinateMap:map.map((column,index)=>({oligoPosition:orientation==='as-supplied'?index+1:map.length-index,alignmentColumn:column})),perReference,score:perReference.reduce((total,row)=>total+row.score,0),mappedBases:map.filter(column=>column!==null).length,unmappedBases:0};
   });
   return {sequence,oligoRef,entry:{recordId:sequence.recordId,revisionId:oligoRef.id,label:'Multi fixture '+name,role,residues,orientations,preferredOrientation:comparePlacementOrientations(orientations[0]!,orientations[1]!),perReference:rows.map((reference,index)=>({referenceId:reference.sequenceId,preferredOrientation:comparePlacementOrientations(orientations[0]!.perReference[index]!,orientations[1]!.perReference[index]!)}))}};
  };
  const gap=await buildOligo('gap',gapQuery,buildMap(gapQuery,11,column=>column===21),'primer');
  const exact=await buildOligo('exact',exactQuery,buildMap(exactQuery,11,()=>false),'probe');
  const runId='ANR-constraint-multi';
  const comparison={sourceAlignmentId:baseline.recordId,policy:config.policy,backbone:rows,oligos:[gap.entry,exact.entry]};
  const artifact=await service.save({kind:'analysis-output-artifact',id:'AOUT-constraint-multi',title:'Multi oligo constraint fixture',name:config.artifactName,dataKind:'sequence-hits',runRef:{kind:'record',type:'analysis-run',id:runId},inlineValue:comparison},common+'analysis-output-artifact.schema.yaml');
  const method=await service.save({kind:'analysis-revision',id:'ANREV-constraint-multi',title:'Synthetic multi oligo comparison',entryScript:'# fixture',sdkVersion:'0.1.0',sequenceMethod:{operation:config.operation,endpointRevisionRef:await service.pin({id:'EP-placement'}),adapterSha256:await oligoPlacementAdapterHash()}},common+'analysis-revision.schema.yaml');
  const alignmentRef=await service.pin({id:baseline.recordId},['analysis-run']);
  const inputs:Record<string,{kind:'record';type:'record-revision';id:string}>={alignment:alignmentRef,oligo_0:gap.oligoRef,oligo_1:exact.oligoRef};
  const parameters={sourceAlignmentId:baseline.recordId,selection:[{input:'oligo_0',recordId:gap.sequence.recordId,label:'Multi fixture gap',role:'primer'},{input:'oligo_1',recordId:exact.sequence.recordId,label:'Multi fixture exact',role:'probe'}],policy:config.policy};
  const at=new Date().toISOString();
  const payload={kind:'analysis-run',projectIds:[],id:runId,title:'Multi oligo constraint comparison',status:'succeeded',revisionRef:{kind:'record',id:method.recordId,type:'analysis-revision'},frozenRevisionRef:await service.pin({id:method.recordId},['analysis-revision']),inputs,parameters,outputManifest:{version:1,artifacts:[{name:config.artifactName,dataKind:'sequence-hits',value:comparison}],logs:[],views:[],metrics:[],artifactRefs:{[config.artifactName]:{artifactRecordId:artifact.recordId}}},initiator:'USR-TEST',createdAt:at,updatedAt:at,createdBy:'USR-TEST'};
  const frozen=await new RecordRevisionService(ctx.store).capture({recordId:runId,schemaId:common+'analysis-run.schema.yaml',payload},'USR-TEST','research-use');
  await service.save({...payload,frozenExecutionRef:revisionRef(frozen.recordId)},common+'analysis-run.schema.yaml');
  const checked=await verifyPlacementResult(service,ctx,runId,alignmentRef.id);
  expect(checked.constraints.map(c=>[c.recordId,c.status])).toEqual([[gap.sequence.recordId,'fail'],[exact.sequence.recordId,'pass']]);
  expect(checked.constraints[0]!.orientations[0]!.violations).toEqual([{constraint:'internal-query-gap',orientation:'as-supplied',referenceId:null,columns:[21],positions:[]}]);
  // The read surface exposes the same per-oligo evidence.
  const reopened=await reopenPlacement(service,ctx,runId);expect(reopened.constraints).toEqual(checked.constraints);
 },60000);
 it('hydrates storage-backed alignment artifacts, pins their metadata and refuses changed bytes',async()=>{
  const bytes=Buffer.from(JSON.stringify(object(object(baseline.payload).outputManifest).artifacts[0].value));
  await mkdir(join(root,'artifacts'),{recursive:true});await writeFile(join(root,'artifacts','backbone.json'),bytes);
  await service.save({kind:'data-reference',id:'DREF-backbone',title:'Stored backbone',storageDeviceId:'test',path:'backbone.json',contentHash:createHash('sha256').update(bytes).digest('hex'),sizeBytes:bytes.length,dataKind:'alignment'},common+'data-reference.schema.yaml');
  const basePayload=object(baseline.payload);const manifest={...object(basePayload.outputManifest),artifacts:[{name:'alignment',dataKind:'alignment',dataReferenceRef:ref('DREF-backbone','data-reference')}]};
  const stored=await service.save({...basePayload,id:'ANR-storage-base',outputManifest:manifest},common+'analysis-run.schema.yaml');
  const reopened=await reopenAlignment(ctx,'USR-TEST',stored.recordId);expect(reopened.manifest!.artifacts[0].value).toEqual(JSON.parse(bytes.toString()));
  const draft=await new FormDraftService(ctx,'USR-TEST').compile({adapter:'oligo-placement',intent:intent(stored.recordId)});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
  const accepted=await accept(draft);const run=(await ctx.store.get(String(accepted.recordId)))!;
  expect(object(object(run.payload).inputs).alignmentData).toMatchObject({type:'record-revision'});
  const data=(await ctx.store.get('DREF-backbone'))!;await ctx.store.update({envelope:{...data,payload:{...object(data.payload),path:'moved-elsewhere.json'}}});
  expect((await reopenPlacement(service,ctx,String(accepted.recordId))).status).toBe('queued');
  await writeFile(join(root,'artifacts','backbone.json'),Buffer.from('[]'));
  await expect(reopenPlacement(service,ctx,String(accepted.recordId))).rejects.toThrow(/checksum changed/i);
 });
});
