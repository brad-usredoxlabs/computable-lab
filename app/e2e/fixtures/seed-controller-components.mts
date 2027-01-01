/** Deterministic original proposals/source extraction; actual native owners/save APIs.
 * Guarded to new disposable CC16 identities in an explicitly supplied data root. */
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
import {ChatTaskService} from '../../../server/src/agent-runtime/ChatTaskService.ts'
import {AgentTaskRuntime} from '../../../server/src/agent-runtime/AgentTaskRuntime.ts'
import {EquipmentCreationTaskService} from '../../../server/src/agent-runtime/EquipmentCreationTaskService.ts'
import {FormDraftService} from '../../../server/src/drafts/FormDraftService.ts'
import {ProtocolTaskService} from '../../../server/src/agent-runtime/ProtocolTaskService.ts'
import {draftSource} from '../../../server/src/ingestion/__fixtures__/reviewedSource.ts'
const {root,suffix}=JSON.parse(process.argv[2]!) as {root:string;suffix:string}
assert(/^[A-Z0-9]+$/.test(suffix));assert.equal(resolve(root),'/home/brad/.local/state/computable-cc-5192/data/worktrees/main')
const actor='USR-CC16-'+suffix,h=await recordHarness(root),threads=join(root,'var/ai-threads')
try{
 assert.equal(await h.ctx.store.get(actor),null,'Never reuse a scientist or earlier fixture identity')
 const user=await create(h.ctx,'user',{kind:'user',recordId:actor,username:'cc16-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC16',email:'cc16-'+suffix.toLowerCase()+'@example.test',status:'active'})
 await h.ctx.authorizationService.ensureOwnerPolicy(user,actor)
 const results:Record<string,unknown>={actor,suffix}
 for(const family of ['equipment','protocol']){
  const runId='RUN-cc16-'+suffix+'-'+family,threadId='cc16-'+suffix+'-'+family,prompt=family==='equipment'?'Create our local equipment named CC16 '+suffix:'Review this supplied protocol source and attach it to this run.'
  const run=await create(h.ctx,'run',{kind:'run',recordId:runId,title:'BROWSER TEST CC16 '+family,status:'planned',createdBy:actor});await h.ctx.authorizationService.ensureOwnerPolicy(run,actor)
  const binding={endpoint:'event-editor' as const,scope:runId,threadId}
  await new ChatTaskService(h.ctx,threads).run(actor,prompt,'run-workspace',{runId,labwares:[],eventSummary:'',availableVerbs:[],vocabPackId:'general',journeyThread:{...binding,messageId:'original',originRoute:'/runs/'+runId}},async()=>({success:true,notes:['Review the native fixture.'],...(family==='equipment'?{recordCreations:[{kind:'equipment',name:'CC16 '+suffix,source:'user-description' as const}]}:{})}),async()=>({success:true}))
  const state=await new AgentTaskRuntime(h.ctx,threads,actor).attach({binding}),taskId=state.activeTaskId!,owner={conversationId:state.conversationId,taskId}
  if(family==='equipment'){
   const view=await new EquipmentCreationTaskService(h.ctx,threads,actor).start({...owner,expectedRevision:state.revision,creationIndex:0})
   results[family]={runId,threadId,view}
  }else{
   const drafts=new FormDraftService(h.ctx,actor),entry=await drafts.compile({adapter:'workstate',intent:{operation:'compose-workstate',tabs:[{surface:'protocol-workbench',target:{recordId:runId}}],activeTab:{index:0}},taskOwner:owner})
   assert(entry.canAccept);await drafts.accept({draftId:entry.draftId,revision:entry.revision,reviewHash:entry.reviewHash})
   await draftSource(h.ctx,actor,runId,'VPDF-CC16-'+suffix)
   results[family]={runId,threadId,view:await new ProtocolTaskService(h.ctx,threads,actor).get(owner.conversationId)}
  }
 }
 console.log(JSON.stringify(results))
}finally{await h.close()}
