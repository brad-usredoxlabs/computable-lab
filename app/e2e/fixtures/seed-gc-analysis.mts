/** Real source files are selected by the browser. This seeds only a disposable
 * actor, run, review method and deterministic controller navigation proposal. */
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {parse} from 'yaml'
import {createRecordStore} from '../../../server/src/store/RecordStoreImpl.ts'
import {AuthorizationService} from '../../../server/src/security/AuthorizationService.ts'
import {StorageService} from '../../../server/src/storage/StorageService.ts'
import {FormDraftService} from '../../../server/src/drafts/FormDraftService.ts'
import {AnalysisRunner} from '../../../server/src/analysis/analysisRunner.ts'
import {gcReviewPolicy} from '../../../server/src/analysis/GcReview.ts'
import {getAnalysisArtifactContent} from '../../../server/src/analysis/analysisArtifactContent.ts'
import {object} from '../../../server/src/revisions/RecordRevisionService.ts'
import {fileURLToPath} from 'node:url' 
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
import {ChatTaskService} from '../../../server/src/agent-runtime/ChatTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
const {root,suffix}=JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix));assert(/^\/home\/brad\/\.local\/state\/computable-(5174|5193)\/preview-data\/worktrees\/main$/.test(root))
const actor='USR-CC13-'+suffix,runId='RUN-cc13-'+suffix,graphId='EVG-cc13-'+suffix,methodId='GCM-cc13-'+suffix,threadId='cc13-'+suffix,h=await recordHarness(root)
try{
 h.ctx.store=createRecordStore(h.ctx.repoAdapter,h.ctx.validator,h.ctx.lintEngine,{seedDir:fileURLToPath(new URL('../../../records/seed',import.meta.url))});h.ctx.authorizationService=new AuthorizationService(h.ctx.store)
 const save=async(schema:string,payload:Record<string,unknown>)=>{const record=await create(h.ctx,schema,payload);await h.ctx.authorizationService.ensureOwnerPolicy(record,actor);return record}
 assert.equal(await h.ctx.store.get(actor),null)
 await save('user',{kind:'user',recordId:actor,username:'cc13-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC13',email:'cc13-'+suffix.toLowerCase()+'@example.test',status:'active'})
 const stranger=actor+'S';const other=await create(h.ctx,'user',{kind:'user',recordId:stranger,username:'cc13-stranger-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC13 other scientist',email:'cc13-stranger-'+suffix.toLowerCase()+'@example.test',status:'active'});await h.ctx.authorizationService.ensureOwnerPolicy(other,stranger);
 await save('event-graph',{kind:'event-graph',id:graphId,runId,name:'BROWSER TEST CC13 empty working canvas',events:[],labwares:[],methodContext:{runId,vocabId:'liquid-handling/v1',platform:'manual',deckVariant:'manual_freeform',locked:false}})
 await save('run',{kind:'run',recordId:runId,title:'BROWSER TEST CC13 archived GC standard',status:'planned',createdBy:actor,methodEventGraphId:graphId})
 // An explicit empty working method: no instrument setpoints, sample
 // preparation, experimental execution or analytical validation is invented.
 await save('gc-method',{kind:'gc-method',id:methodId,name:'BROWSER TEST CC13 integration review',method_version:1,createdBy:actor})
 const config=parse(await readFile(root.split('/preview-data')[0]+'/preview.yaml','utf8'));h.ctx.storageService=new StorageService(config.storageDevices)
 const native=new FormDraftService(h.ctx,actor),accept=async(intent:any)=>{const d=await native.compile({adapter:'gc-review',intent});assert(d.canAccept,JSON.stringify(d.diagnostics));return native.accept({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash})},runner=new AnalysisRunner(h.ctx,'/usr/bin/python3',fileURLToPath(new URL('../../../server/python-executor-service/src',import.meta.url)),actor)
 const defaults=Object.fromEntries(Object.entries(gcReviewPolicy().schema.$defs.parameters.properties).filter(([,v]:any)=>v.default!==undefined).map(([k,v]:any)=>[k,v.default]));const params={...defaults,peak_width_s:12,min_width_factor:.05,timed_events:[{at_min:1.788,integration:'off'},{at_min:6.802,integration:'on'}]}
 const integrate=async(directoryKey:string)=>{const attached=await accept({operation:'attach-gc-package',runId,methodId,deviceId:'gc-fid-nas',directoryKey,note:'Historical acquisition. Absolute vial dilution, lot certificate and sample preparation are unknown. Provisional selected-subset comparison only.',sourceDocuments:[{deviceId:'gc-fid-nas',path:'manual/ChemStation-FAME-Manual.md',role:'manual'},{deviceId:'gc-fid-nas',path:'manual/restek35077-compounds.txt',role:'standard-composition'}]});const {area_reject_pa_min:_,...parameters}=params;const job=await accept({operation:'integrate-gc',measurementId:attached.measurementId,parameters,areaReject:{value:100,unit:'pA*s'}});await runner.executeRun(String(job.analysisRunId));const record=(await h.ctx.store.get(String(job.analysisRunId)))!,refs=object(object(record.payload.outputManifest).artifactRefs),artifactId=String(object(refs.peak_table).artifactRecordId),value=object((await h.ctx.store.get(artifactId))!.payload).inlineValue??(await getAnalysisArtifactContent(h.ctx,artifactId)).content;return {measurementId:String(attached.measurementId),analysisRunId:String(job.analysisRunId),artifactId,rows:object(value).rows as any[]}}
 const standard=await integrate('machine1/20201024-RESTEK-RESTEK-H.D'),sample=await integrate('machine1/20201025-RESTEK-H-KERRYGOLD.D')
 const candidates=[{id:'CHEBI:77322',label:'methyl hexanoate',std:7.3448,sample:7.2199,fraction:.04},{id:'CHEBI:87432',label:'methyl octanoate',std:10.0473,sample:9.9691,fraction:.04}],matches=[]
 for(const c of candidates){const a=standard.rows.filter(r=>Math.abs(r.rt_min-c.std)<.01),b=sample.rows.filter(r=>Math.abs(r.rt_min-c.sample)<.01);assert.equal(a.length,1);assert.equal(b.length,1);const compoundRef={kind:'ontology',namespace:'CHEBI',id:c.id,label:c.label};await accept({operation:'assign-gc-peak',measurementId:standard.measurementId,analysisRunId:standard.analysisRunId,peak:a[0].peak,compoundRef,rtWindowMin:.04});matches.push({standardPeak:a[0].peak,samplePeak:b[0].peak,compoundRef,nominalFraction:c.fraction,rtWindowMin:.04})}
 const unassignedReason='Only two explicit provisional correspondences (C6 and C8) are reviewed. The matched standard has '+standard.rows.length+' candidates, below the manual expectation of 36. Remaining identities and complete profile are unresolved; no absolute concentrations, original-butter percentages or confirmed fatty-acid composition are asserted.'
 await accept({operation:'finish-gc-review',measurementId:standard.measurementId,analysisRunId:standard.analysisRunId,unassignedReason})
 const intent={operation:'compose-workstate',tabs:[{surface:'gc-analysis',target:{recordId:runId}}],activeTab:{index:0}}
 await new ChatTaskService(h.ctx,taskRoot(h.ctx)).run(actor,'Compare the Kerrygold sample against the matched 35077 standard, reviewing provisional relative response quantities','run-workspace',{runId,labwares:[],eventSummary:'Historical acquisition; no experimental execution asserted',availableVerbs:[],journeyThread:{endpoint:'event-editor',scope:runId,threadId,messageId:'gc-open-'+suffix,originRoute:'/runs/'+runId}},async()=>({success:true,workstateProposal:intent,notes:['Open native GC review for the original run.']}),()=>{})
 console.log(JSON.stringify({actor,stranger,runId,graphId,methodId,threadId,standard,sample,matches,unassignedReason}))
}finally{await h.close()}
