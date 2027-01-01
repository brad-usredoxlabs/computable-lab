/** Disposable review of copied real acquisition bytes. No preparation/calibration claim. */
import assert from 'node:assert/strict'
import {readFile,mkdir,cp} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {parse} from 'yaml'
import {ChatTaskService} from '../../../server/src/agent-runtime/ChatTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
import {createRecordStore} from '../../../server/src/store/RecordStoreImpl.ts'
import {AuthorizationService} from '../../../server/src/security/AuthorizationService.ts'
import {StorageService} from '../../../server/src/storage/StorageService.ts'
import {FormDraftService} from '../../../server/src/drafts/FormDraftService.ts'
import {AnalysisRunner} from '../../../server/src/analysis/analysisRunner.ts'
import {gcReviewPolicy} from '../../../server/src/analysis/GcReview.ts'
import {gcMeasuredResult} from '../../../server/src/analysis/GcWorkflow.ts'
import {readJourneyView} from '../../../server/src/journeys/JourneyViewService.ts'
const {root,suffix,configPath}=JSON.parse(process.argv[2]!)
assert(root==='/home/brad/.local/state/computable-cc-5192/data/worktrees/main');assert(/^JCC[A-Z0-9]+$/.test(suffix))
const actor='USR-'+suffix,runId='RUN-'+suffix,methodId='GCM-'+suffix,h=await recordHarness(root)
try{
 h.ctx.store=createRecordStore(h.ctx.repoAdapter,h.ctx.validator,h.ctx.lintEngine,{seedDir:fileURLToPath(new URL('../../../records/seed',import.meta.url))});h.ctx.authorizationService=new AuthorizationService(h.ctx.store)
 const config=parse(await readFile(configPath,'utf8'));h.ctx.storageService=new StorageService(config.storageDevices)
 const save=async(schema:string,payload:any)=>{const r=await create(h.ctx,schema,payload);assert(schema==='user'||await h.ctx.authorizationService.ensureOwnerPolicy(r,actor));return r}
 assert.equal(await h.ctx.store.get(actor),null);await save('user',{kind:'user',recordId:actor,username:suffix.toLowerCase(),displayName:'BROWSER TEST JCC',email:suffix.toLowerCase()+'@example.test',status:'active'});await save('run',{kind:'run',recordId:runId,title:'JCC real GC recovery proof',status:'planned',createdBy:actor});await save('gc-method',{kind:'gc-method',id:methodId,name:'JCC provisional integration',method_version:1,createdBy:actor})
 const device=config.storageDevices.find((d:any)=>d.id==='vast'),directoryKey='jcc-proof-20261123/'+suffix+'.D';assert(device?.mountPath==='/mnt/vast/computable-lab-data');await mkdir(device.mountPath+'/jcc-proof-20261123',{recursive:true});await cp('/mnt/vast/gc-fid/machine1/20201024-RESTEK-RESTEK-H.D',device.mountPath+'/'+directoryKey,{recursive:true,errorOnExist:true,force:false})
 const native=new FormDraftService(h.ctx,actor),accept=async(intent:any)=>{const d=await native.compile({adapter:'gc-review',intent});assert(d.canAccept,JSON.stringify(d.diagnostics));return native.accept({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash})},runner=new AnalysisRunner(h.ctx,'/usr/bin/python3',fileURLToPath(new URL('../../../server/python-executor-service/src',import.meta.url)),actor),defaults=Object.fromEntries(Object.entries(gcReviewPolicy().schema.$defs.parameters.properties).filter(([,v]:any)=>v.default!==undefined).map(([k,v]:any)=>[k,v.default])),parameters={...defaults,peak_width_s:12,min_width_factor:.05}
 const attached=await accept({operation:'attach-gc-package',runId,methodId,deviceId:'vast',directoryKey,note:'Copied historical acquisition; sample preparation and calibration unknown.'}),measurementId=String(attached.measurementId),first=await accept({operation:'integrate-gc',measurementId,parameters});await runner.executeRun(String(first.analysisRunId));const measured=await gcMeasuredResult(h.ctx,actor,{measurementId,analysisRunId:first.analysisRunId}),candidate=measured.rows.find(r=>Number(r.rt_min)>7)!;assert(candidate)
 await accept({operation:'assign-gc-peak',measurementId,analysisRunId:first.analysisRunId,peak:candidate.peak,rtWindowMin:.15,compoundRef:{kind:'ontology',id:'CHEBI:77322',namespace:'CHEBI',label:'methyl hexanoate (provisional test assignment)'}})
 const windows=measured.rows.map(r=>({start:Number(r.start_min),end:Number(r.end_min)})).sort((a,b)=>a.start-b.start),gap=windows.findIndex((w,i)=>i>0&&Number.isFinite(w.start)&&Number.isFinite(windows[i-1]!.end)&&w.start-windows[i-1]!.end>.01);assert(gap>0,'Real measured windows must provide an explicit gap for this refusal fixture');const refusedSplit=(windows[gap]!.start+windows[gap-1]!.end)/2;
 const failed=await accept({operation:'integrate-gc',measurementId,parameters:{...parameters,manual_splits:[{at_min:refusedSplit}]}});await assert.rejects(()=>runner.executeRun(String(failed.analysisRunId)),/SPLIT_OUTSIDE_PEAK/)
 const projection=await readJourneyView(h.ctx,root,actor,'gc-review',{measurementId});assert.equal(projection.lanes[0]!.steps.find(s=>s.id==='integrate')!.completion,'saved')
 const threadId='jcc-'+suffix;await new ChatTaskService(h.ctx,taskRoot(h.ctx)).run(actor,'Inspect the GC standard, keep my saved identities, and review the failed integration attempt','run-workspace',{runId,labwares:[],availableVerbs:[],eventSummary:'Historical acquisition; preparation and calibration unknown.',journeyThread:{endpoint:'event-editor',scope:runId,threadId,messageId:'jcc-open-'+suffix,originRoute:'/runs/'+runId}},async()=>({success:true,workstateProposal:{operation:'compose-workstate',tabs:[{surface:'gc-review',target:{recordId:runId}}],activeTab:{index:0}}}),()=>{})
 console.log(JSON.stringify({threadId,actor,runId,methodId:attached.methodId,measurementId,first,failed,projection,sourceCopy:device.mountPath+'/'+directoryKey,root}))
}finally{await h.close()}
