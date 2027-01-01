/** Real source files are selected by the browser. This seeds only a disposable
 * actor, run, review method and deterministic controller navigation proposal. */
import assert from 'node:assert/strict'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
import {ChatTaskService} from '../../../server/src/agent-runtime/ChatTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
const {root,suffix}=JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix));assert(/^\/home\/brad\/\.local\/state\/computable-(5174|5193)\/preview-data\/worktrees\/main$/.test(root))
const actor='USR-CC12-'+suffix,runId='RUN-cc12-'+suffix,graphId='EVG-cc12-'+suffix,methodId='GCM-cc12-'+suffix,threadId='cc12-'+suffix,h=await recordHarness(root)
try{
 const save=async(schema:string,payload:Record<string,unknown>)=>{const record=await create(h.ctx,schema,payload);await h.ctx.authorizationService.ensureOwnerPolicy(record,actor);return record}
 assert.equal(await h.ctx.store.get(actor),null)
 await save('user',{kind:'user',recordId:actor,username:'cc12-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC12',email:'cc12-'+suffix.toLowerCase()+'@example.test',status:'active'})
 const stranger=actor+'S';const other=await create(h.ctx,'user',{kind:'user',recordId:stranger,username:'cc12-stranger-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC12 other scientist',email:'cc12-stranger-'+suffix.toLowerCase()+'@example.test',status:'active'});await h.ctx.authorizationService.ensureOwnerPolicy(other,stranger);
 await save('event-graph',{kind:'event-graph',id:graphId,runId,name:'BROWSER TEST CC12 empty working canvas',events:[],labwares:[],methodContext:{runId,vocabId:'liquid-handling/v1',platform:'manual',deckVariant:'manual_freeform',locked:false}})
 await save('run',{kind:'run',recordId:runId,title:'BROWSER TEST CC12 archived GC standard',status:'planned',createdBy:actor,methodEventGraphId:graphId})
 // An explicit empty working method: no instrument setpoints, sample
 // preparation, experimental execution or analytical validation is invented.
 await save('gc-method',{kind:'gc-method',id:methodId,name:'BROWSER TEST CC12 integration review',method_version:1,createdBy:actor})
 const intent={operation:'compose-workstate',tabs:[{surface:'gc-review',target:{recordId:runId}}],activeTab:{index:0}}
 await new ChatTaskService(h.ctx,taskRoot(h.ctx)).run(actor,'Review the archived 35077 GC standard and its provisional peak identities','run-workspace',{runId,labwares:[],eventSummary:'Historical acquisition; no experimental execution asserted',availableVerbs:[],journeyThread:{endpoint:'event-editor',scope:runId,threadId,messageId:'gc-open-'+suffix,originRoute:'/runs/'+runId}},async()=>({success:true,workstateProposal:intent,notes:['Open native GC review for the original run.']}),()=>{})
 console.log(JSON.stringify({actor,stranger,runId,graphId,methodId,threadId}))
}finally{await h.close()}
