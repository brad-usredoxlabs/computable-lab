/** The real Sequence Library search/fetch owner with a deterministic provider
 * response. Used by app/e2e/sequence-target-set.spec.ts through Playwright
 * route interception so the e2e never calls live NCBI and never bakes a
 * provider mock into production code. */
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {recordHarness} from '../../../server/src/contracts/recordHarness.ts'
import {SequenceLibraryTaskService} from '../../../server/src/agent-runtime/SequenceLibraryTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
import {ToolRegistry} from '../../../server/src/ai/ToolRegistry.ts'

const {conversationId,input,fixturePath}=JSON.parse(process.argv[2]!)
const fixture=JSON.parse((await readFile(fixturePath,'utf8')).trim().split('\n').at(-1)!)
assert(/^USR-SEQTS-[A-Z0-9]+$/.test(fixture.actor),'disposable e2e actor only')
assert(typeof fixture.root==='string'&&fixture.root.startsWith('/'),'this task stack\u2019s data root required')
assert(typeof fixture.tasks==='string'&&fixture.tasks.startsWith('/'),'this task stack\u2019s task root required')
// The live stack's task state lives in its git worktree, not in the harness
// bridge root; point the runtime at the real task directory.
process.env.AI_THREADS_ROOT=fixture.tasks
const h=await recordHarness(fixture.root)
try{
 const service=new SequenceLibraryTaskService(h.ctx,taskRoot(h.ctx),fixture.actor)
 const registry=new ToolRegistry()
 if(typeof (input as {accession?:unknown}).accession==='string'){
  const accession=String((input as {accession:string}).accession)
  registry.register({name:'ncbi_sequence_fetch',description:'Synthetic provider fixture; not a live NCBI retrieval',inputSchema:{type:'object'},handler:async()=>({content:[{type:'text',text:JSON.stringify({sequence:`>${accession} Fixture mouse reference\nACGTACGTAA`,url:`https://example.test/${accession}`})}]})} as never)
  console.log(JSON.stringify(await service.fetch(conversationId,input,registry)))
 }else{
  registry.register({name:'ncbi_nucleotide_search',description:'Synthetic provider fixture; not a live NCBI query',inputSchema:{type:'object'},handler:async()=>({content:[{type:'text',text:JSON.stringify({total:20,queryTranslation:'sequence-target-set fixture query',results:[
   {accessionVersion:'AB123456.2',title:'Fixture mouse reference',taxId:10090,url:'https://example.test/AB123456.2'},
   {accessionVersion:'AB987654.1',title:'Fixture rat reference',taxId:10116,url:'https://example.test/AB987654.1'},
  ]})}]})} as never)
  console.log(JSON.stringify(await service.searches().search(conversationId,input,registry)))
 }
}finally{await h.close()}