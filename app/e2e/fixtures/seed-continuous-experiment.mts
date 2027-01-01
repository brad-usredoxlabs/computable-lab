/** Start with empty private runs. No deck, material, protocol or events are seeded. */
import assert from 'node:assert/strict'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
const {root,suffix}=JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix));assert(/^\/home\/brad\/\.local\/state\/computable-(5174|5193)\/preview-data\/worktrees\/main$/.test(root))
const h=await recordHarness(root),actor='USR-CC09-'+suffix,runId='RUN-cc09-'+suffix,branchRunId='RUN-cc09-branch-'+suffix,threadId='cc09-'+suffix
try{
 assert.equal(await h.ctx.store.get(actor),null)
 const save=async(schema:string,payload:Record<string,unknown>)=>{const r=await create(h.ctx,schema,payload);const policy=await h.ctx.authorizationService.ensureOwnerPolicy(r,actor);assert(schema==='user'||policy);return r}
 await save('user',{kind:'user',recordId:actor,username:'cc09-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC09',email:'cc09-'+suffix.toLowerCase()+'@example.test',status:'active'})
 for(const run of [runId,branchRunId]){const graph='EVG-'+run.slice(4);await save('event-graph',{kind:'event-graph',id:graph,runId:run,name:'BROWSER TEST CC09 empty experiment',events:[],labwares:[],methodContext:{runId:run,vocabId:'liquid-handling/v1',platform:'manual',deckVariant:'manual_single_plate',locked:false}});await save('run',{kind:'run',recordId:run,title:'BROWSER TEST CC09 '+(run===runId?'continuous experiment':'independent 384-well branch'),status:'planned',createdBy:actor,methodEventGraphId:graph})}
 console.log(JSON.stringify({actor,runId,branchRunId,graphId:'EVG-'+runId.slice(4),branchGraphId:'EVG-'+branchRunId.slice(4),threadId}))
}finally{await h.close()}
