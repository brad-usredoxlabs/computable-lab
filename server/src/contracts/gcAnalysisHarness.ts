/** Synthetic table truth for control-plane/math tests. Not instrument evidence. */
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parse} from 'yaml';
import {recordHarness,create} from './recordHarness.js';
import {StorageService} from '../storage/StorageService.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {gcReviewPolicy} from '../analysis/GcReview.js';
import {object} from '../revisions/RecordRevisionService.js';
import {acquireDataReference} from '../storage/acquisition.js';
export const gcTestActor='USR-CONTRACT';
export const gcTuple=(d:{draftId:string;revision:number;reviewHash:string})=>({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash});
export async function gcAnalysisHarness(groupBasis?:'unresolved'|'declared-fraction',workflowVersion:'legacy-v1'|'evidence-v2'='legacy-v1'){
 const h=await recordHarness(),ctx=h.ctx,source=join(h.root,'gc-source');
 // Legacy native contracts select their version explicitly; working fixtures opt into evidence-v2.
 h.ctx.appConfig={...h.ctx.appConfig,analysis:{...h.ctx.appConfig?.analysis,workflowVersions:{'gc-review':workflowVersion,'gc-analysis':workflowVersion}}} as any;await mkdir(source,{recursive:true});ctx.storageService=new StorageService([{id:'source',label:'Synthetic table contract inputs',kind:'local-mount',mountPath:source,default:true}]);
 const owned=async(schema:string,payload:Record<string,unknown>)=>{const record=await create(ctx,schema,payload);await ctx.authorizationService.ensureOwnerPolicy(record,gcTestActor);return record};
 await owned('run',{kind:'run',recordId:'RUN-GCA-TEST',title:'Synthetic control-plane fixture',status:'planned'});await owned('gc-method',{kind:'gc-method',id:'GCM-GCA-TEST',name:'Synthetic table method',method_version:1});
 for(const id of ['ENG-PEAKINTEG-1','ENG-PEAKINTEG-2','ENG-PEAKINTEG-2-1','ENG-GCRELATIVE-1','ENG-GCCALIBRATION-1','ENG-GCQUANTREPORT-1']){const p=parse(await readFile(new URL('../../../records/seed/analysis-engine/'+id+'.yaml',import.meta.url),'utf8'));delete p.$schema;await owned('analysis-engine',p)}
 const native=new FormDraftService(ctx,gcTestActor),review=async(intent:Record<string,unknown>)=>{const draft=await native.compile({adapter:'gc-review',intent});if(!draft.canAccept)throw new Error(JSON.stringify(draft.diagnostics));return {draft,result:await native.accept(gcTuple(draft))}};
 const parameters=Object.fromEntries(Object.entries(gcReviewPolicy().schema.$defs.parameters.properties).filter(([,v])=>(v as any).default!==undefined).map(([k,v])=>[k,(v as any).default]));
 async function integration(name:string,areas:number[],runId='RUN-GCA-TEST'){
  const dir=join(source,name+'.D');await mkdir(join(dir,'ACQ.M'),{recursive:true});await writeFile(join(dir,'SAMPLE.XML'),'<Sample><Name>Synthetic fixture</Name></Sample>');await writeFile(join(dir,'FID1A.CH'),'Integrity-only source; test tables are synthetic.');await writeFile(join(dir,'ACQ.M/ACQ.TXT'),'Acq. Method: TEST.M\n');for(const file of ['INJECTOR.MTH','I7673.MTH','INFO.MTH'])await writeFile(join(dir,'ACQ.M',file),'Identical synthetic acquisition asset');
  const attached=(await review({operation:'attach-gc-package',runId,methodId:'GCM-GCA-TEST',deviceId:'source',directoryKey:name+'.D'})).result;
  const queued=(await review({operation:'integrate-gc',measurementId:attached.measurementId,parameters})).result,id=String(queued.analysisRunId),peakId='AOUT-'+name+'-PEAKS',signalId='AOUT-'+name+'-SIGNAL',rows=areas.map((area,i)=>({peak:i+1,rt_min:i+1,height_pa:area,area_pa_min:area,width_min:.05,area_percent:area/areas.reduce((a,b)=>a+b)*100,symmetry:1,saturated:false,flags:[]}));
  await owned('analysis-output-artifact',{kind:'analysis-output-artifact',id:peakId,title:'Synthetic mathematical fixture',runRef:{kind:'record',type:'analysis-run',id},name:'peak_table',dataKind:'table',inlineValue:{columns:['peak','rt_min','area_pa_min','saturated','flags'],rows}});
  await owned('analysis-output-artifact',{kind:'analysis-output-artifact',id:signalId,title:'Synthetic signal',runRef:{kind:'record',type:'analysis-run',id},name:'signal_plus_baseline',dataKind:'signal',inlineValue:{axis:[0,1,2,3],values:[0,...areas,0],baseline:[0,0,0,0],axis_units:'min',value_units:'pA'}});
  const run=(await ctx.store.get(id))!;const saved=await ctx.store.update({envelope:{...run,payload:{...object(run.payload),status:'succeeded',outputManifest:{artifactRefs:{peak_table:{artifactRecordId:peakId},signal_plus_baseline:{artifactRecordId:signalId}}},engineProvenance:{engineRecordId:'ENG-PEAKINTEG-2-1',engineRef:{kind:'record',type:'analysis-engine',id:'ENG-PEAKINTEG-2-1'},engineVersion:'2.1.0',adapter:'python-entry-script',interpreterPath:'/synthetic-fixture',interpreterVersion:'synthetic truth fixture',packages:[],probedAt:new Date().toISOString()}}},actor:gcTestActor});if(!saved.success)throw new Error(JSON.stringify(saved));
  return {measurementId:attached.measurementId,methodId:attached.methodId,packageId:attached.packageId,analysisRunId:id,peakId};
 }
 const standard=await integration('STANDARD',[10,20]),sample=await integration('SAMPLE',[20,10]),matches=[{standardPeak:1,samplePeak:1,nominalFraction:.04,rtWindowMin:.05,compoundRef:{kind:'ontology',id:'FAME-LOCAL:synthetic-a',namespace:'FAME-LOCAL',label:'Synthetic A'}},{standardPeak:2,samplePeak:2,nominalFraction:.02,rtWindowMin:.05,compoundRef:{kind:'ontology',id:'FAME-LOCAL:synthetic-b',namespace:'FAME-LOCAL',label:'Synthetic B'}}];
 for(const match of matches)await review({operation:'assign-gc-peak',measurementId:standard.measurementId,analysisRunId:standard.analysisRunId,peak:match.standardPeak,compoundRef:match.compoundRef,rtWindowMin:match.rtWindowMin});
 if(groupBasis)await review({operation:'identify-gc-standard',measurementId:standard.measurementId,methodId:standard.methodId,analysisRunId:standard.analysisRunId,assignments:[{peak:1,rtWindowMin:.05,assignmentState:'verified',group:{id:'GRP-SYNTHETIC',basis:groupBasis,members:[matches[0]!.compoundRef,{kind:'ontology',id:'FAME-LOCAL:synthetic-c',namespace:'FAME-LOCAL',label:'Synthetic C'}].map((compoundRef,i)=>({compoundRef,...(groupBasis==='declared-fraction'?{declaredFraction:i===0?.6:.4}:{})}))}}]});
 const published=await review({operation:'finish-gc-review',measurementId:standard.measurementId,analysisRunId:standard.analysisRunId,unassignedReason:'Synthetic two-component test; no biological inference.'});
 await writeFile(join(source,'certificate.txt'),'Synthetic certificate for algorithm tests; not a real material lot.');const certificate=await acquireDataReference(ctx,{deviceId:'source',path:'certificate.txt',dataKind:'binary'});const record=(await ctx.store.get(certificate.recordId))!;await ctx.authorizationService.ensureOwnerPolicy(record,gcTestActor);
 const intent={operation:'compare-gc',annotatedStandardRef:published.result.annotatedStandardRef,runId:'RUN-GCA-TEST',standardMeasurementId:standard.measurementId,standardRunId:standard.analysisRunId,sampleMeasurementId:sample.measurementId,sampleRunId:sample.analysisRunId,matches,attestations:{compatibleAcquisition:true,provisionalIdentity:true,selectedSubset:true,commonResponseAssumption:true},unassignedReason:'Two selected synthetic components; no original-sample mass claim.'};
 return {...h,source,native,review,integration,standard:{...standard,annotatedStandardRef:published.result.annotatedStandardRef},sample,intent,certificateId:certificate.recordId};
}
