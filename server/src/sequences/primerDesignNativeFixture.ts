import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {dirname,join} from 'node:path';
import {StorageService} from '../storage/StorageService.js';
import {regionFixture} from './conservationNativeFixture.js';
import {declaration} from './conservationTestFixtures.js';
import {primerPolicy} from './primerDesign.js';
import {thermodynamicHash} from './PrimerDesignWorkspace.js';
import {binaryHash} from './sequenceRuntime.js';
import {object} from '../revisions/RecordRevisionService.js';
const executable=process.env.CL_TEST_PRIMER3,parameters=process.env.CL_TEST_PRIMER3_PARAMETERS??(executable?join(dirname(executable),'primer3_config'):'');

export async function designFixture(){
 const f=await regionFixture();f.ctx.storageService=new StorageService([{id:'test',label:'Native Primer3 artifacts',kind:'local-mount',mountPath:join(f.root,'artifacts'),default:true}]);const template=Array.from({length:25},(_,i)=>[...createHash('sha256').update('native-primer-fixture-'+i).digest()].map(b=>'ACGT'[b%4]).join('')).join(''),rows=[];
 for(let i=0;i<3;i++){const seq=await f.service.apply({operation:'save_sequence',requestId:'design-ref-'+i,sequence:{label:'Design reference '+i,residues:i===2?[...template].map((c,n)=>n%23===0?(c==='A'?'T':'A'):c).join(''):template,alphabet:'dna',topology:'linear',links:{studyId:f.project.recordId}}});const saved=await f.service.read(String(seq.recordId));rows.push({sequenceId:String(seq.recordId),revisionId:object(seq.revisionRef).id,aligned:String(object(saved.payload).residues),coordinateMap:Array.from({length:template.length},(_,n)=>n+1)})}
 for(const env of [f.artifact,f.run]){const payload=object(env.payload),next:Record<string,unknown>=env.recordId===f.artifact.recordId?{...payload,inlineValue:rows}:{...payload,outputManifest:{artifacts:[{name:'alignment',dataKind:'alignment',value:rows}],artifactRefs:{alignment:{artifactRecordId:f.artifact.recordId}}}};assert.equal((await f.ctx.store.update({envelope:{...env,payload:next}})).success,true)}
 const regions=await f.service.apply({...f.intent,requestId:'design-regions',declaration:declaration('target_outgroup_separation_v1',{groups:{target:rows.slice(0,2).map(r=>r.sequenceId),outgroup:[rows[2]!.sequenceId],excluded:[]}}),regions:[{start:101,end:700}]});
 const endpoint=await f.service.apply({operation:'configure_endpoint',requestId:'design-endpoint',endpoint:{kind:'sequence-endpoint',id:'SEQEP-PRIMER3-FIXTURE',label:'Qualified real Primer3',engine:'primer3',runtime:'local',version:'2.6.1',executable,executableSha256:await binaryHash(executable!),thermodynamicParametersPath:parameters,thermodynamicParametersSha256:await thermodynamicHash(parameters),threads:1,timeoutSeconds:180}});
 const readout=await f.service.apply({operation:'save_readout',requestId:'design-readout',readout:{kind:'readout-definition',id:'RDEF-PRIMER-FIXTURE',name:'Reviewed fixture fluorescence',instrument_type:'qpcr',mode:'fluorescence',channel_label:'FAM'}}),cfg=primerPolicy();
 const settings={mode:'generate',placement:'within',pickProbe:true,requireAllTargets:true,productMin:100,productMax:250,constraints:Object.fromEntries(Object.entries(cfg.fields).map(([key,v])=>[key,(v as any).example])),excludedRegions:[]};
 const intent={operation:'prepare_primer_design',label:'Native real Primer3 design',regionSetRef:regions.revisionRef,regionId:(regions.intervalIds as string[])[0],referenceId:rows[0]!.sequenceId,endpointRef:{id:endpoint.recordId,kind:'record',type:'sequence-endpoint'},settings};return {...f,regions,rows,endpoint,readout,intent};
}
