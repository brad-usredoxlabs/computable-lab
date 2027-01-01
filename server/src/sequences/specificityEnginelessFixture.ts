import {createHash} from 'node:crypto';
import {mkdir,writeFile,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {regionFixture} from './conservationNativeFixture.js';
import {declaration} from './conservationTestFixtures.js';
import {primerPolicy,primerInput,interpretPrimerOutput} from './primerDesign.js';
import {designSource,primerAdapterHash,thermodynamicHash} from './PrimerDesignWorkspace.js';
import {binaryHash} from './sequenceRuntime.js';
import {RecordRevisionService,revisionRef,object} from '../revisions/RecordRevisionService.js';
const common='https://computable-lab.com/schema/computable-lab/';
const actor='USR-CONTRACT';

/** Engineless fixture: the full native specificity lineage (region decision,
 * qualified endpoints, comparator scope, checks) without executing Primer3 or
 * BLAST. The design run is a synthetic, independently re-interpretable native
 * artifact: its saved result is exactly what the registered interpretation of
 * the recorded engine output yields, so every native reader re-verifies it.
 * It is a fixture, never a real-engine proof. */
export async function enginelessSpecificityFixture(){
 const f=await regionFixture(),template=Array.from({length:25},(_,i)=>[...createHash('sha256').update('native-primer-fixture-'+i).digest()].map(b=>'ACGT'[b%4]).join('')).join('');
 // Explicit design template references replace the tiny fixture alignment.
 const refs:Record<string,unknown>[]=[];
 for(let i=0;i<3;i++)refs.push(await f.service.apply({operation:'save_sequence',requestId:'engineless-ref-'+i,sequence:{label:'Engineless design reference '+i,residues:template,alphabet:'dna',topology:'linear',links:{studyId:f.project.recordId}}}));
 const rows=refs.map(ref=>({sequenceId:String(ref.recordId),revisionId:object(ref.revisionRef).id,aligned:template,coordinateMap:Array.from({length:template.length},(_,n)=>n+1)}));
 {const payload=object(f.artifact.payload);assert.equal((await f.ctx.store.update({envelope:{...f.artifact,payload:{...payload,inlineValue:rows}}})).success,true)}
 {const payload=object(f.run.payload);assert.equal((await f.ctx.store.update({envelope:{...f.run,payload:{...payload,outputManifest:{artifacts:[{name:'alignment',dataKind:'alignment',value:rows}],artifactRefs:{alignment:{artifactRecordId:f.artifact.recordId}}}}}})).success,true)}
 const groups={target:rows.slice(0,2).map(r=>r.sequenceId),outgroup:[rows[2]!.sequenceId],excluded:[]};
 const regions=await f.service.apply({...f.intent,requestId:'engineless-regions',declaration:declaration('target_outgroup_separation_v1',{groups}),regions:[{start:101,end:700}]});
 // A synthetic but real thermodynamic parameter directory and executable
 // identity: nothing executes them; the native readers only verify identity.
 const thermo=join(f.root,'engineless-thermo');await mkdir(thermo,{recursive:true});await writeFile(join(thermo,'primer3_template.params'),'# Engineless fixture thermodynamic parameters.\n');
 // The endpoint identity check only runs the version probe; the fixture
 // executable reports the qualified versions and never computes anything.
 const dummy=join(f.root,'engineless-engine');await writeFile(dummy,'#!/bin/sh\necho "engineless fixture 2.6.1 2.17.0"\n');await chmod(dummy,0o755);
 const endpoint=await f.service.apply({operation:'configure_endpoint',requestId:'engineless-endpoint',endpoint:{kind:'sequence-endpoint',id:'SEQEP-ENGINELESS-PRIMER3',label:'Engineless fixture Primer3 identity',engine:'primer3',runtime:'local',version:'2.6.1',executable:dummy,executableSha256:await binaryHash(dummy),thermodynamicParametersPath:thermo,thermodynamicParametersSha256:await thermodynamicHash(thermo),threads:1,timeoutSeconds:180}});
 const readout=await f.service.apply({operation:'save_readout',requestId:'engineless-readout',readout:{kind:'readout-definition',id:'RDEF-ENGINELESS',name:'Engineless fixture fluorescence',instrument_type:'qpcr',mode:'fluorescence',channel_label:'FAM'}});
 const source=await designSource(f.service,f.ctx,String(object(regions.revisionRef).id),rows[0]!.sequenceId,String((regions.intervalIds as string[])[0]));
 const gcOf=(s:string)=>100*[...s].filter(c=>c==='G'||c==='C').length/s.length;
 const forward={start:100,length:20},reverse={start:300,length:20},probe={start:199,length:20};
 const forwardSequence=template.slice(forward.start,forward.start+forward.length);
 const reverseSite=template.slice(reverse.start-reverse.length+1,reverse.start+1);
 const reverseSequence=[...reverseSite].reverse().map(c=>({A:'T',C:'G',G:'C',T:'A'}[c]!)).join('');
 const probeSequence=template.slice(probe.start,probe.start+probe.length);
 const cfg=primerPolicy(),gcValues=[gcOf(forwardSequence),gcOf(reverseSequence),gcOf(probeSequence)];
 const clamp=(n:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,n));
 const constraints=Object.fromEntries(Object.entries(cfg.fields).map(([key,v])=>[key,(v as any).example]));
 for(const [prefix,gcs] of [['PRIMER_',[gcValues[0]!,gcValues[1]!]],['PRIMER_INTERNAL_',[gcValues[2]!]]] as const){
  const lo=Math.floor(Math.min(...gcs))-10,hi=Math.ceil(Math.max(...gcs))+10;
  constraints[prefix+'MIN_GC']=clamp(lo,0,100);constraints[prefix+'MAX_GC']=clamp(hi,0,100);
  constraints[prefix+'MIN_TM']=50;constraints[prefix+'OPT_TM']=60;constraints[prefix+'MAX_TM']=70;
 }
 const settings={mode:'generate',placement:'within',pickProbe:true,requireAllTargets:true,productMin:100,productMax:250,constraints,excludedRegions:[]};
 primerInput(source,settings as unknown as Record<string,any>,thermo);
 const oligo=(type:string,i:{start:number;length:number},sequence:string,tm:number)=>['PRIMER_'+type+'_0='+i.start+','+i.length,'PRIMER_'+type+'_0_SEQUENCE='+sequence,'PRIMER_'+type+'_0_GC_PERCENT='+gcOf(sequence),'PRIMER_'+type+'_0_TM='+tm,'PRIMER_'+type+'_0_SELF_ANY_TH=0','PRIMER_'+type+'_0_SELF_END_TH=0','PRIMER_'+type+'_0_HAIRPIN_TH=0','PRIMER_'+type+'_0_PENALTY=0'];
 const productSize=(reverse.start+1)-(forward.start+1)+1;
 const raw=['# Engineless fixture: synthetic Primer3-format result, independently re-interpretable.',...oligo('LEFT',forward,forwardSequence,60),...oligo('RIGHT',reverse,reverseSequence,60),...oligo('INTERNAL',probe,probeSequence,60),'PRIMER_PAIR_0_PRODUCT_SIZE='+productSize,'PRIMER_PAIR_0_COMPL_ANY_TH=0','PRIMER_PAIR_0_COMPL_END_TH=0','PRIMER_PAIR_0_PENALTY=0','PRIMER_PAIR_NUM_RETURNED=1','SEQUENCE_TEMPLATE='+template,'=','#',''].join('\n');
 const result=interpretPrimerOutput(source,settings as unknown as Record<string,any>,raw,thermo);
 assert.equal(result.candidates[0]?.eligible,true,'The synthetic candidate must be eligible under its own recorded criteria.');
 const at='2026-01-01T00:00:00.000Z',method=await f.service.save({kind:'analysis-revision',id:'ANREV-ENGINELESS',title:'Engineless fixture design method (not a real-engine proof)',entryScript:'# Engineless fixture.',sdkVersion:'0.1.0',sequenceMethod:{operation:'primer-design',endpointRevisionRef:{kind:'record',type:'sequence-endpoint',id:endpoint.recordId},adapterSha256:await primerAdapterHash()},parameterSchema:{type:'object'}},common+'analysis-revision.schema.yaml');
 const runId='ANR-ENGINELESS',run:Record<string,unknown>={kind:'analysis-run',projectIds:source.projectIds??[],id:runId,title:'Engineless fixture design run (not a real-engine proof)',status:'succeeded',revisionRef:{kind:'record',type:'analysis-revision',id:method.recordId},frozenRevisionRef:{kind:'record',type:'analysis-revision',id:method.recordId},inputs:{regions:{kind:'record',type:'conservation-region-set',id:object(regions.revisionRef).id},region:{kind:'record',type:'conservation-interval',id:String(source.region.revisionRef.id)},reference:source.sourceRef},parameters:{referenceId:rows[0]!.sequenceId,regionId:String((regions.intervalIds as string[])[0]),settings},initiator:actor,createdAt:at,updatedAt:at,createdBy:actor};
 const frozen=await new RecordRevisionService(f.ctx.store).capture({recordId:runId,schemaId:common+'analysis-run.schema.yaml',payload:run},actor,'research-use');
 const savedRun=await f.service.save({...run,frozenExecutionRef:revisionRef(frozen.recordId),outputManifest:{artifacts:[{name:cfg.artifactName,dataKind:'model',value:result}],artifactRefs:{[cfg.artifactName]:{artifactRecordId:'AOUT-ENGINELESS'}}}},common+'analysis-run.schema.yaml');
 await f.service.save({kind:'analysis-output-artifact',id:'AOUT-ENGINELESS',title:'Engineless fixture design artifact (not a real-engine proof)',name:cfg.artifactName,runRef:{kind:'record',type:'analysis-run',id:savedRun.recordId},dataKind:'model',inlineValue:result},common+'analysis-output-artifact.schema.yaml');
 const design=await f.service.apply({operation:'save_primer_design_assay',requestId:'engineless-assay',label:'Engineless fixture specificity source assay',designRunRef:{kind:'record',type:'analysis-run',id:savedRun.recordId},candidateIndex:0,readoutRef:{kind:'record',type:'readout-definition',id:readout.recordId},modifications:{probe:[{position:'5-prime',label:'FAM',role:'reporter'}]},notes:'Engineless fixture lineage; no engine was executed.'});
 const blastEndpoint=await f.service.apply({operation:'configure_endpoint',requestId:'engineless-blast',endpoint:{kind:'sequence-endpoint',id:'SEQEP-ENGINELESS-BLAST',label:'Engineless fixture BLAST identity',engine:'blastn',runtime:'local',version:'2.17.0',executable:dummy,executableSha256:await binaryHash(dummy),databaseBuilder:dummy,databaseBuilderSha256:await binaryHash(dummy),threads:1,timeoutSeconds:180}});
 const pcrEndpoint=await f.service.apply({operation:'configure_endpoint',requestId:'engineless-pcr',endpoint:{kind:'sequence-endpoint',id:'SEQEP-ENGINELESS-PCR',label:'Engineless fixture virtual PCR identity',engine:'virtual-pcr',runtime:'builtin',version:'1.0.0',threads:1,timeoutSeconds:180}});
 const extras=[];
 for(const [i,seq] of [{label:'Engineless reverse comparator',residues:[...template.slice(0,300)].reverse().map(c=>({A:'T',C:'G',G:'C',T:'A'}[c]!)).join(''),topology:'linear'},{label:'Engineless negative comparator',residues:'C'.repeat(300),topology:'linear'},{label:'Engineless ambiguous comparator',residues:'N'.repeat(300),topology:'linear'}].entries())extras.push(await f.service.apply({operation:'save_sequence',requestId:'engineless-extra-'+i,sequence:{...seq,alphabet:'iupac_dna',links:{studyId:f.project.recordId},source:{accession:'SYNTHETIC-ENGINELESS-'+i+'.1'}}}));
 const collection=await f.service.apply({operation:'save_collection',requestId:'engineless-comparators',label:'Engineless fixture comparator scope',links:{studyId:f.project.recordId},members:[...rows.map(r=>({kind:'record',type:'record-revision',id:r.revisionId})),...extras.map(r=>r.revisionRef)]});
 const checks={blastn:{endpointRef:{kind:'record',type:'sequence-endpoint',id:blastEndpoint.recordId},parameters:{task:'blastn-short',evalue:10,maxHits:100,dust:false}},pcr:{endpointRef:{kind:'record',type:'sequence-endpoint',id:pcrEndpoint.recordId},parameters:{minLength:50,maxLength:1000,maxMismatches:0,exactThreePrime:3,maxProducts:100}}};
 return {...f,regions,endpoint,readout,design,blastEndpoint,pcrEndpoint,extras,collection,checks,template,specificityIntent:{operation:'prepare_specificity',label:'Engineless bounded specificity',designRef:{kind:'record',type:'primer-design-decision',id:design.recordId},comparatorRef:{kind:'record',type:'sequence-collection',id:collection.recordId},scopeDescription:'Only these selected synthetic sequence revisions; no external database was searched.',exclusions:{},checks}};
}
