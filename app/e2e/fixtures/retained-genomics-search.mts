/** The real retained-search owner with a deterministic provider response. */
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {recordHarness} from '../../../server/src/contracts/recordHarness.ts'
import {DnaAlignmentTaskService} from '../../../server/src/agent-runtime/DnaAlignmentTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
import {ToolRegistry} from '../../../server/src/ai/ToolRegistry.ts'
const {fixturePath,conversationId,input}=JSON.parse(process.argv[2]!),fixture=JSON.parse((await readFile(fixturePath,'utf8')).trim().split('\n').at(-1)!)
assert(/^USR-CC11F-F22[A-Z0-9]+$/.test(fixture.actor));assert(fixture.root==='/home/brad/.local/state/computable-cc-5192/data/worktrees/main')
const h=await recordHarness(fixture.root)
try{
 const service=new DnaAlignmentTaskService(h.ctx,taskRoot(h.ctx),fixture.actor),state=await service.runtime.get(conversationId);assert.equal(state.binding.scope,fixture.studyId)
 const registry=new ToolRegistry();registry.register({name:'ncbi_nucleotide_search',description:'Synthetic provider fixture; not a live NCBI query',inputSchema:{type:'object'},handler:async(args:any)=>({content:[{type:'text',text:JSON.stringify({fixture:true,observedQuery:args,total:50,queryTranslation:'CC11f bounded source query',results:[...fixture.sources.map((r:any)=>({accessionVersion:r.source.accession,title:r.label,url:r.source.url})),{accessionVersion:'CC11F-EXCLUDED.2',title:'Synthetic rejected candidate'}]})}]})} as any)
 console.log(JSON.stringify(await service.searches().search(conversationId,input,registry)))
}finally{await h.close()}
