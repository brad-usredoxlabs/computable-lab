/**
 * Seeds the isolated RUN-RT-ALIGNMENT-QA preview store for the two-landmark
 * retention alignment browser review (M5). One standard trace and three
 * independently timed samples with known correspondences:
 *
 *   standard peaks: 30.00 / 33.60 / 35.10 / 36.60 min
 *   sample A shrinks  (anchors 33.80/36.70, slope 29/30, held-out 35.10 -> 35.25)
 *   sample B stretches (anchors 33.70/37.00, slope 11/10, held-out 35.10 -> 35.35)
 *   sample C translates (+0.30 min, slope 1, anchors 33.90/36.90)
 *
 * Synthetic fixture truth only; nothing here touches a real lab store.
 *
 * Usage: npx tsx app/e2e/fixtures/seed-gc-rt-alignment.mts <previewRoot> <outJson>
 */
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {parse} from 'yaml'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.js'
import {StorageService} from '../../../server/src/storage/StorageService.js'
import {FormDraftService} from '../../../server/src/drafts/FormDraftService.js'
import {gcReviewPolicy} from '../../../server/src/analysis/GcReview.js'
import {object} from '../../../server/src/revisions/RecordRevisionService.js'

const [rootArg,outArg]=process.argv.slice(2)
if(!rootArg||!outArg)throw new Error('usage: seed-gc-rt-alignment.mts <previewRoot> <outJson>')
const root=rootArg.replace(/\/$/,''),source=join(root,'gc-source')

export const RUN_ID='RUN-RT-ALIGNMENT-QA'
export const ACTOR='USR-RTQA'
const DEVICE='source'

/** Deterministic Gaussian peaks over 0..40 min. */
function signal(peaks:readonly (readonly [number,number])[],width=0.08){
  const values:number[]=[]
  for(let i=0;i<=8000;i++){
    const t=i*0.005
    let v=0.002
    for(const [at,area] of peaks)v+=area*Math.exp(-((t-at)**2)/(2*width*width))
    values.push(Math.round(v*1e6)/1e6)
  }
  return values
}

async function main(){
  // Default git backend: embedded adapter at <root>/repository with repoId
  // 'main' — exactly the layout the preview server's embedded-git config opens.
  const h=await recordHarness(root)
  const ctx=h.ctx
  await mkdir(source,{recursive:true})
  ctx.storageService=new StorageService([{id:DEVICE,label:'RT alignment QA source',kind:'local-mount',mountPath:source,default:true}])
  const owned=async(schema:string,payload:Record<string,unknown>)=>{const record=await create(ctx,schema,payload);await ctx.authorizationService.ensureOwnerPolicy(record,ACTOR);return record}
  if(!(await ctx.store.get(ACTOR)))await owned('user',{kind:'user',recordId:ACTOR,username:'rt-alignment-qa',displayName:'RT Alignment QA Operator',email:'rtqa@example.test',status:'active'})
  await owned('run',{kind:'run',recordId:RUN_ID,title:'Retention alignment browser QA',status:'planned',createdBy:ACTOR})
  await owned('gc-method',{kind:'gc-method',id:'GCM-RTQA',name:'RT alignment QA method',method_version:1})
  for(const id of ['ENG-PEAKINTEG-1','ENG-PEAKINTEG-2','ENG-PEAKINTEG-2-1','ENG-GCRELATIVE-1','ENG-GCCALIBRATION-1','ENG-GCQUANTREPORT-1']){
    const p=parse(await readFile(new URL('../../../records/seed/analysis-engine/'+id+'.yaml',import.meta.url),'utf8'))
    delete p.$schema
    try{await owned('analysis-engine',p)}catch{/* already seeded */}
  }

  const native=new FormDraftService(ctx,ACTOR)
  const review=async(intent:Record<string,unknown>)=>{const draft=await native.compile({adapter:'gc-review',intent});if(!draft.canAccept)throw new Error(JSON.stringify(draft.diagnostics));return {draft,result:await native.accept(gcTuple(draft))}}
  const parameters=Object.fromEntries(Object.entries(gcReviewPolicy().schema.$defs.parameters.properties).filter(([,v])=>(v as any).default!==undefined).map(([k,v])=>[k,(v as any).default]))

  async function integration(name:string,peaks:readonly (readonly [number,number])[]){
    const dir=join(source,name+'.D')
    await mkdir(join(dir,'ACQ.M'),{recursive:true})
    await writeFile(join(dir,'SAMPLE.XML'),'<Sample><Name>RT alignment QA fixture</Name></Sample>')
    await writeFile(join(dir,'FID1A.CH'),'Integrity-only source; test tables are synthetic.')
    await writeFile(join(dir,'ACQ.M','ACQ.TXT'),'Acq. Method: TEST.M\n')
    for(const file of ['INJECTOR.MTH','I7673.MTH','INFO.MTH'])await writeFile(join(dir,'ACQ.M',file),'Identical synthetic acquisition asset')
    const attached=(await review({operation:'attach-gc-package',runId:RUN_ID,methodId:'GCM-RTQA',deviceId:DEVICE,directoryKey:name+'.D'})).result
    const queued=(await review({operation:'integrate-gc',measurementId:attached.measurementId,parameters})).result
    const id=String(queued.analysisRunId)
    const total=peaks.reduce((sum,[,area])=>sum+area,0)
    const rows=peaks.map(([rt,area],i)=>({peak:i+1,rt_min:rt,height_pa:Math.round(area/(Math.sqrt(2*Math.PI)*0.08)),area_pa_min:area,width_min:.08,area_percent:area/total*100,symmetry:1,saturated:false,flags:[]}))
    const peakId='AOUT-RTQA-'+name+'-PEAKS',signalId='AOUT-RTQA-'+name+'-SIGNAL'
    await owned('analysis-output-artifact',{kind:'analysis-output-artifact',id:peakId,title:'Synthetic RT alignment fixture',runRef:{kind:'record',type:'analysis-run',id},name:'peak_table',dataKind:'table',inlineValue:{columns:['peak','rt_min','area_pa_min','height_pa','saturated','flags'],rows}})
    await owned('analysis-output-artifact',{kind:'analysis-output-artifact',id:signalId,title:'Synthetic RT alignment signal',runRef:{kind:'record',type:'analysis-run',id},name:'signal_plus_baseline',dataKind:'signal',inlineValue:{axis:Array.from({length:8001},(_,i)=>i*0.005),values:signal(peaks),baseline:Array.from({length:8001},()=>0),axis_units:'min',value_units:'pA'}})
    const run=(await ctx.store.get(id))!
    const saved=await ctx.store.update({envelope:{...run,payload:{...object(run.payload),status:'succeeded',outputManifest:{artifactRefs:{peak_table:{artifactRecordId:peakId},signal_plus_baseline:{artifactRecordId:signalId}}},engineProvenance:{engineRecordId:'ENG-PEAKINTEG-2-1',engineRef:{kind:'record',type:'analysis-engine',id:'ENG-PEAKINTEG-2-1'},engineVersion:'2.1.0',adapter:'python-entry-script',interpreterPath:'/synthetic-fixture',interpreterVersion:'synthetic truth fixture',packages:[],probedAt:new Date().toISOString()}}},actor:ACTOR})
    if(!saved.success)throw new Error(JSON.stringify(saved))
    return {measurementId:attached.measurementId,methodId:attached.methodId,packageId:attached.packageId,analysisRunId:id,peakId}
  }

  // Standard: 30.00 sits outside the alignment bracket on purpose (native-basis control).
  const standard=await integration('STANDARD',[[30.0,50000],[33.6,90000],[35.1,60000],[36.6,70000]])
  const sampleA=await integration('SAMPLEA',[[30.06,48000],[33.8,88000],[35.25,59000],[36.7,68000]])
  const sampleB=await integration('SAMPLEB',[[30.22,51000],[33.7,91000],[35.35,61000],[37.0,71000]])
  const sampleC=await integration('SAMPLEC',[[30.30,49500],[33.9,89000],[35.4,60500],[36.9,69000]])

  const out={actor:ACTOR,runId:RUN_ID,deviceId:DEVICE,
    standard:{measurementId:standard.measurementId,analysisRunId:standard.analysisRunId},
    samples:[
      {id:'sample-rtqa-a',label:'Sample RTQA-A (shrinks)',measurementId:sampleA.measurementId,analysisRunId:sampleA.analysisRunId},
      {id:'sample-rtqa-b',label:'Sample RTQA-B (stretches)',measurementId:sampleB.measurementId,analysisRunId:sampleB.analysisRunId},
      {id:'sample-rtqa-c',label:'Sample RTQA-C (translates)',measurementId:sampleC.measurementId,analysisRunId:sampleC.analysisRunId},
    ],
    expected:{
      standardPeakRts:[30.0,33.6,35.1,36.6],
      sampleA:{anchors:[{standardPeak:2,samplePeak:2},{standardPeak:4,samplePeak:4}],slope:29/30,intercept:33.8-(29/30)*33.6,heldOut:{standardPeak:3,measuredSampleRt:35.25,predictedRt:35.25}},
      sampleB:{anchors:[{standardPeak:2,samplePeak:2},{standardPeak:4,samplePeak:4}],slope:11/10,intercept:33.7-(11/10)*33.6,heldOut:{standardPeak:3,measuredSampleRt:35.35,predictedRt:35.35}},
      sampleC:{anchors:[{standardPeak:2,samplePeak:2},{standardPeak:4,samplePeak:4}],slope:1,intercept:0.3,heldOut:{standardPeak:3,measuredSampleRt:35.4,predictedRt:35.4}},
    }}
  await writeFile(outArg,JSON.stringify(out,null,2)+'\n','utf8')
  console.log(`seeded ${RUN_ID}:`,JSON.stringify({standard:standard.measurementId,samples:out.samples.map(s=>s.measurementId)}))
  await h.close()
  process.exit(0)
}

function gcTuple(d:{draftId:string;revision:number;reviewHash:string}){return {draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash}}

await main().catch((error)=>{console.error(error);process.exit(1)})