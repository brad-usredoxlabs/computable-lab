import {createHash} from 'node:crypto';
import {mkdir,writeFile,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {regionFixture} from './conservationNativeFixture.js';
import {declaration} from './conservationTestFixtures.js';
import {primerPolicy} from './primerDesign.js';
import {thermodynamicHash} from './PrimerDesignWorkspace.js';
import {binaryHash} from './sequenceRuntime.js';
import {object} from '../revisions/RecordRevisionService.js';

/** Engineless primer fixture: the native Primer3 design lineage (saved region
 * decision, qualified endpoint identity, readout) without executing Primer3.
 * The endpoint executable reports a version string and never computes
 * anything; the native readers only verify endpoint identity. It is a
 * fixture, never a real-engine proof. */
export async function primerDesignEnginelessFixture(){
 const f=await regionFixture();
 const template=Array.from({length:25},(_,i)=>[...createHash('sha256').update('engineless-primer-'+i).digest()].map(b=>'ACGT'[b%4]).join('')).join('');
 const refs:Record<string,unknown>[]=[];
 for(let i=0;i<3;i++)refs.push(await f.service.apply({operation:'save_sequence',requestId:'engineless-primer-ref-'+i,sequence:{label:'Engineless primer reference '+i,residues:template,alphabet:'dna',topology:'linear',links:{studyId:f.project.recordId}}}));
 const rows=refs.map(ref=>({sequenceId:String(ref.recordId),revisionId:object(ref.revisionRef).id,aligned:template,coordinateMap:Array.from({length:template.length},(_,n)=>n+1)}));
 {const payload=object(f.artifact.payload);assert.equal((await f.ctx.store.update({envelope:{...f.artifact,payload:{...payload,inlineValue:rows}}})).success,true)}
 {const payload=object(f.run.payload);assert.equal((await f.ctx.store.update({envelope:{...f.run,payload:{...payload,outputManifest:{artifacts:[{name:'alignment',dataKind:'alignment',value:rows}],artifactRefs:{alignment:{artifactRecordId:f.artifact.recordId}}}}}})).success,true)}
 const groups={target:rows.slice(0,2).map(r=>r.sequenceId),outgroup:[rows[2]!.sequenceId],excluded:[]};
 const regions=await f.service.apply({...f.intent,requestId:'engineless-primer-regions',declaration:declaration('target_outgroup_separation_v1',{groups}),regions:[{start:101,end:700}]});
 // A synthetic thermodynamic parameter directory: nothing executes it; the
 // native readers only verify the endpoint identity.
 const thermo=join(f.root,'engineless-primer-thermo');await mkdir(thermo,{recursive:true});await writeFile(join(thermo,'primer3_template.params'),'# Engineless fixture thermodynamic parameters.\n');
 const dummy=join(f.root,'engineless-primer-engine');await writeFile(dummy,'#!/bin/sh\necho "engineless primer fixture 2.6.1"\n');await chmod(dummy,0o755);
 const endpoint=await f.service.apply({operation:'configure_endpoint',requestId:'engineless-primer-endpoint',endpoint:{kind:'sequence-endpoint',id:'SEQEP-ENGINELESS-PRIMER3',label:'Engineless fixture Primer3 identity',engine:'primer3',runtime:'local',version:'2.6.1',executable:dummy,executableSha256:await binaryHash(dummy),thermodynamicParametersPath:thermo,thermodynamicParametersSha256:await thermodynamicHash(thermo),threads:1,timeoutSeconds:180}});
 const readout=await f.service.apply({operation:'save_readout',requestId:'engineless-primer-readout',readout:{kind:'readout-definition',id:'RDEF-ENGINELESS-PRIMER',name:'Engineless fixture fluorescence',instrument_type:'qpcr',mode:'fluorescence',channel_label:'FAM'}});
 const cfg=primerPolicy();
 const settings={mode:'generate',placement:'within',pickProbe:true,requireAllTargets:true,productMin:100,productMax:250,constraints:Object.fromEntries(Object.entries(cfg.fields).map(([key,v])=>[key,(v as any).example])),excludedRegions:[]};
 const intent={operation:'prepare_primer_design',label:'Engineless primer design',regionSetRef:regions.revisionRef,regionId:(regions.intervalIds as string[])[0],referenceId:rows[0]!.sequenceId,endpointRef:{kind:'record',type:'sequence-endpoint',id:endpoint.recordId},settings};
 return {...f,regions,rows,endpoint,readout,settings,intent};
}