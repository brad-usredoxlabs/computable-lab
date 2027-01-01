/** Disposable real-runner fixture. No user acquisition, record or conversation is modified. */
import assert from 'node:assert/strict'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
import {createRecordStore} from '../../../server/src/store/RecordStoreImpl.ts'
import {AuthorizationService} from '../../../server/src/security/AuthorizationService.ts'
import {StorageService} from '../../../server/src/storage/StorageService.ts'
import {FormDraftService} from '../../../server/src/drafts/FormDraftService.ts'
import {AnalysisRunner} from '../../../server/src/analysis/analysisRunner.ts'
import {gcReviewPolicy} from '../../../server/src/analysis/GcReview.ts'
import {ChatTaskService} from '../../../server/src/agent-runtime/ChatTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
import {parse} from 'yaml'
const {directory,suffix,widths=[1440,390,320]}=JSON.parse(process.argv[2]!)
assert(Array.isArray(widths)&&widths.length&&new Set(widths).size===widths.length&&widths.every((w:number)=>[1440,390,320].includes(w)))
assert(/^\/tmp\/computable-stage5-[a-zA-Z0-9-]+$/.test(directory));assert(/^[A-Z0-9]+$/.test(suffix))
const source=join(directory,'source'),h=await recordHarness(join(directory,'data/worktrees/main'))
function acquisition(a:number,b:number){
 const n=6000,header=Buffer.alloc(6144),body=Buffer.alloc(n*2);header.writeUInt32BE(13,264);header[326]=3;Buffer.from([0x31,0,0x38,0]).copy(header,327);header.writeFloatBE(3000,282);header.writeFloatBE(300000,286);header.writeDoubleBE(0,4724);header.writeDoubleBE(1.302083401242271e-4,4732);
 let prior=0,delta=0;for(let i=0;i<n;i++){const t=.05+4.95*i/(n-1),v=Math.round(10000+a*Math.exp(-.5*((t-1)/.05)**2)+b*Math.exp(-.5*((t-3)/.06)**2)),d=v-prior;body.writeInt16BE(d-delta,i*2);prior=v;delta=d}return Buffer.concat([header,body])
}
try{
 h.ctx.store=createRecordStore(h.ctx.repoAdapter,h.ctx.validator,h.ctx.lintEngine,{seedDir:fileURLToPath(new URL('../../../records/seed',import.meta.url))});h.ctx.authorizationService=new AuthorizationService(h.ctx.store);h.ctx.storageService=new StorageService([{id:'stage5-gc',label:'Synthetic acquisitions',kind:'local-mount',mountPath:source,default:true}]);
 for(const [name,a,b]of [['STANDARD',20000,12000],['SAVED',24000,10000],['RAWB',10000,25000],['RAWC',30000,15000]] as const){const dir=join(source,name+'.D');await mkdir(join(dir,'ACQ.M'),{recursive:true});await writeFile(join(dir,'SAMPLE.XML'),'<Sample><Name>Stage 5 synthetic '+name+'</Name></Sample>');await writeFile(join(dir,'FID1A.CH'),acquisition(a,b));await writeFile(join(dir,'ACQ.M/ACQ.TXT'),'Acq. Method: TEST.M\n');for(const f of ['INJECTOR.MTH','I7673.MTH','INFO.MTH'])await writeFile(join(dir,'ACQ.M',f),'Identical synthetic acquisition asset')}
 const fixtures=[]
 for(const width of widths){
  const actor=`USR-STAGE5-${suffix}-${width}`,runId=`RUN-stage5-${suffix}-${width}`,foreignRunId=runId+'-foreign',methodId=`GCM-stage5-${suffix}-${width}`,threadId=`stage5-${suffix}-${width}`;
  const save=async(schema:string,payload:any)=>{const record=await create(h.ctx,schema,payload);await h.ctx.authorizationService.ensureOwnerPolicy(record,actor);return record};assert.equal(await h.ctx.store.get(actor),null);
  await save('user',{kind:'user',recordId:actor,username:`stage5-${suffix.toLowerCase()}-${width}`,displayName:'Stage 5 disposable browser scientist',email:`stage5-${suffix.toLowerCase()}-${width}@example.test`,status:'active'});
  for(const id of [runId,foreignRunId])await save('run',{kind:'run',recordId:id,title:'Stage 5 synthetic workflow '+width,status:'planned',createdBy:actor});
  await save('gc-method',{kind:'gc-method',id:methodId,name:'Stage 5 synthetic method',method_version:1,createdBy:actor});
  const native=new FormDraftService(h.ctx,actor),accept=async(intent:any)=>{const d=await native.compile({adapter:'gc-review',intent});assert(d.canAccept,JSON.stringify(d.diagnostics));return native.accept({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash})};
  const parameters={...Object.fromEntries(Object.entries(gcReviewPolicy().schema.$defs.parameters.properties).filter(([,v]:any)=>v.default!==undefined).map(([k,v]:any)=>[k,v.default])),area_reject_pa_min:0};
  const attached=await accept({operation:'attach-gc-package',runId:foreignRunId,methodId,deviceId:'stage5-gc',directoryKey:'SAVED.D'}),queued=await accept({operation:'integrate-gc',measurementId:attached.measurementId,parameters});
  await new AnalysisRunner(h.ctx,'/usr/bin/python3',fileURLToPath(new URL('../../../server/python-executor-service/src',import.meta.url)),actor).executeRun(String(queued.analysisRunId));
  const workspace={operation:'compose-workstate',tabs:[{surface:'gc-review',target:{recordId:runId}}],activeTab:{index:0}},binding={endpoint:'event-editor' as const,scope:runId,threadId},chat=new ChatTaskService(h.ctx,taskRoot(h.ctx));
  await chat.run(actor,'Review my GC standard','run-workspace',{runId,labwares:[],availableVerbs:[],eventSummary:'Synthetic release fixture, no chemical validity claimed.',journeyThread:{...binding,messageId:'stage5-start',originRoute:'/runs/'+runId}},async()=>({success:true,workstateProposal:workspace}),()=>{});
  const view=(await chat.attach(actor,binding))!,conversationId=view.state.conversationId,taskId=view.state.activeTaskId!,draft=await native.compile({adapter:'workstate',intent:workspace,taskOwner:{conversationId,taskId}});assert(draft.canAccept,JSON.stringify(draft.diagnostics));await native.accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
  const independentBinding={...binding,threadId:threadId+'-independent'},independentWorkspace={...workspace,tabs:[{surface:'gc-analysis',target:{recordId:runId}}]};
  await chat.run(actor,'Open an independent GC comparison','run-workspace',{runId,labwares:[],availableVerbs:[],eventSummary:'Independent entry fixture',journeyThread:{...independentBinding,messageId:'independent-start',originRoute:'/runs/'+runId}},async()=>({success:true,workstateProposal:independentWorkspace}),()=>{});
  const independent=(await chat.attach(actor,independentBinding))!,independentOwner={conversationId:independent.state.conversationId,taskId:independent.state.activeTaskId!},independentDraft=await native.compile({adapter:'workstate',intent:independentWorkspace,taskOwner:independentOwner});assert(independentDraft.canAccept);await native.accept({draftId:independentDraft.draftId,revision:independentDraft.revision,reviewHash:independentDraft.reviewHash});
  fixtures.push({independent:independentOwner,actor,runId,foreignRunId,methodId,threadId,conversationId,taskId,width,saved:{measurementId:attached.measurementId,analysisRunId:queued.analysisRunId},parameters});
 }
 console.log(JSON.stringify({directory,fixtures}))
}finally{await h.close()}
