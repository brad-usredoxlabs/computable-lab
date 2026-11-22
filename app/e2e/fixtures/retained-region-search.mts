/** Deterministic provider fixture, executing the actual native search owner.
 * Used by the browser's search route only; it never represents a live NCBI query. */
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {parse} from 'yaml'
import {recordHarness} from '../../../server/src/contracts/recordHarness.ts'
import {ConservationTaskService} from '../../../server/src/agent-runtime/ConservationTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
import {ToolRegistry} from '../../../server/src/ai/ToolRegistry.ts'
const {fixturePath,conversationId,input,configPath}=JSON.parse(process.argv[2]!)
const fixture=JSON.parse((await readFile(fixturePath,'utf8')).trim().split('\n').at(-1)!)
assert(/^USR-CC11C-[A-Z0-9]+$/.test(fixture.actor));assert(fixture.root==='/home/brad/.local/state/computable-cc-5192/data/worktrees/main')
const h=await recordHarness(fixture.root)
try{
 h.ctx.appConfig=parse(await readFile(configPath,'utf8'))
 const service=new ConservationTaskService(h.ctx,taskRoot(h.ctx),fixture.actor),state=await service.runtime.get(conversationId)
 assert(state.binding.scope===fixture.studyId)
 const registry=new ToolRegistry()
 registry.register({name:'ncbi_nucleotide_search',description:'Explicit synthetic provider fixture, not a public search',inputSchema:{type:'object'},handler:async(args:any)=>({content:[{type:'text',text:JSON.stringify({fixture:true,observedQuery:args,results:[{accession:'CC11C-REF1.1',title:'Supplied synthetic target',url:'https://example.test/synthetic-source/0'},{accession:'CC11C-EXCLUDED.2',title:'Synthetic rejected candidate'},{accession:'CC11C-UNREVIEWED.1',title:'Synthetic unresolved candidate'}],total:50,queryTranslation:['Synthetic fixture query translation']})}]})} as any)
 const result=await service.search(conversationId,input,registry)
 console.log(JSON.stringify(result))
}finally{await h.close()}
