/** Disposable actor/project, real configured MAFFT and a fixture navigation
 * proposal. DNA import, collection and execution are performed by the browser. */
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
import {ChatTaskService} from '../../../server/src/agent-runtime/ChatTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
import {SequenceService} from '../../../server/src/sequences/SequenceService.ts'
import {binaryHash} from '../../../server/src/sequences/sequenceRuntime.ts'
const {root,suffix,executable}=JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix));assert(/^\/home\/brad\/\.local\/state\/computable-(cc-5192\/data|5174\/preview-data|5193\/preview-data)\/worktrees\/main$/.test(root))
const h=await recordHarness(root),actor='USR-CC10-'+suffix,studyId='STU-cc10-'+suffix,threadId='cc10-'+suffix,endpointId='SEQEP-cc10-'+suffix
try{
 assert.equal(await h.ctx.store.get(actor),null)
 const save=async(schema:string,payload:Record<string,unknown>)=>{const record=await create(h.ctx,schema,payload);assert(schema==='user'||await h.ctx.authorizationService.ensureOwnerPolicy(record,actor));return record}
 await save('user',{kind:'user',recordId:actor,username:'cc10-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC10',email:'cc10-'+suffix.toLowerCase()+'@example.test',status:'active'})
 await save('study',{kind:'study',recordId:studyId,title:'BROWSER TEST CC10 DNA alignment',shortSlug:'cc10-'+suffix.toLowerCase()})
 await new SequenceService(h.ctx,actor).apply({operation:'configure_endpoint',requestId:'cc10-engine-'+suffix,endpoint:{kind:'sequence-endpoint',id:endpointId,label:'BROWSER TEST CC10 real MAFFT',engine:'mafft',runtime:'local',version:'7.526',executable,executableSha256:await binaryHash(executable),threads:1,timeoutSeconds:60}})
 const intent={operation:'compose-workstate',tabs:[{surface:'sequence-alignment',target:{recordId:studyId}}],activeTab:{index:0}}
 await new ChatTaskService(h.ctx,taskRoot(h.ctx)).run(actor,'Import these actual DNA sequences, review the collection and align it with MAFFT.','sequences',{studyId,labwares:[],availableVerbs:[],eventSummary:'Private project; no sequences imported yet.',journeyThread:{endpoint:'sequences',scope:studyId,threadId,messageId:'dna-open-'+suffix,originRoute:'/ingestion/dna/'+studyId}},async()=>({success:true,workstateProposal:intent,notes:['Review the DNA workspace.']}),()=>{})
 console.log(JSON.stringify({actor,studyId,threadId,endpointId,root}))
}finally{await h.close()}
