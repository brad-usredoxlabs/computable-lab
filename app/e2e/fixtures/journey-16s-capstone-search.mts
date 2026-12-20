/** The real Sequence Library search/fetch owner with a deterministic 16S panel
 * provider. Used by app/e2e/journey-16s-capstone.spec.ts through Playwright
 * route interception so the e2e never calls live NCBI and never bakes a
 * provider mock into production code.
 *
 * The panel is the SAME hash-derived 800bp backbone the server capstone test
 * uses: a conserved block (101-600) identical across all ten members, variable
 * flanks. Fixture bases only; ten accession versions JQC000001.1..JQC000010.1
 * across two CURIE taxa (NCBI:txid10090 mouse, NCBI:txid10116 rat). */
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {recordHarness} from '../../../server/src/contracts/recordHarness.ts'
import {SequenceLibraryTaskService} from '../../../server/src/agent-runtime/SequenceLibraryTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
import {ToolRegistry} from '../../../server/src/ai/ToolRegistry.ts'

const {conversationId,input,fixturePath}=JSON.parse(process.argv[2]!)
const fixture=JSON.parse((await readFile(fixturePath,'utf8')).trim().split('\n').at(-1)!)
assert(/^USR-CAPSTONE-[A-Z0-9]+$/.test(fixture.actor),'disposable e2e actor only')
assert(typeof fixture.root==='string'&&fixture.root.startsWith('/'),'this task stack\u2019s data root required')
assert(typeof fixture.tasks==='string'&&fixture.tasks.startsWith('/'),'this task stack\u2019s task root required')
// The live stack's task state lives in its git worktree, not the harness bridge
// root; point the runtime at the real task directory.
process.env.AI_THREADS_ROOT=fixture.tasks

const PANEL_SIZE=10,CONSERVED_START=101,CONSERVED_END=600,BACKBONE_LENGTH=25
const backbone=Array.from({length:BACKBONE_LENGTH},(_,i)=>[...createHash('sha256').update('capstone-16s-backbone-'+i).digest()].map(b=>'ACGT'[b%4]).join('')).join('')
const panelResidues=(index:number)=>[...backbone].map((base,n)=>{const position=n+1;if(position>CONSERVED_START&&position<CONSERVED_END+1)return base;return (n*7+index*13)%100<25?(base==='A'?'T':'A'):base}).join('')
const accessionAt=(index:number)=>'JQC'+String(index+1).padStart(6,'0')+'.1'

const h=await recordHarness(fixture.root)
try{
 const service=new SequenceLibraryTaskService(h.ctx,taskRoot(h.ctx),fixture.actor)
 // The live backend serves this same data root and can commit to the same
 // repository head mid-search. Retry the declared optimistic-concurrency
 // conflict ('Repository head changed'): the retained-search owner resumes
 // from its draft/review state and recompiles under the same idempotency key,
 // so a retry can never duplicate a retained search.
 const conflict=(error:unknown)=>/head changed|new committed snapshot/i.test(String(error instanceof Error?error.message:error))
 const retry=async(work:()=>Promise<any>):Promise<any>=>{for(let attempt=0;;attempt++){try{return await work()}catch(error){if(!conflict(error)||attempt>=5)throw error;await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)))}}}
 const registry=new ToolRegistry()
 if(typeof (input as {accession?:unknown}).accession==='string'){
  const accession=String((input as {accession:string}).accession)
  const match=/^JQC(\d{6})\.1$/.exec(accession);assert(match,'unknown fixture accession '+accession)
  const index=Number(match[1])-1
  registry.register({name:'ncbi_sequence_fetch',description:'Synthetic panel provider fixture; not a live NCBI retrieval',inputSchema:{type:'object'},handler:async()=>({content:[{type:'text',text:JSON.stringify({sequence:`>${accession} Fixture 16S panel member ${(index+1)}\n${panelResidues(index)}`,url:`https://example.test/${accession}`})}]})} as never)
  console.log(JSON.stringify(await service.fetch(conversationId,input,registry)))
 }else{
  registry.register({name:'ncbi_nucleotide_search',description:'Synthetic panel provider fixture; not a live NCBI query',inputSchema:{type:'object'},handler:async()=>({content:[{type:'text',text:JSON.stringify({total:PANEL_SIZE,queryTranslation:'capstone panel fixture query',results:Array.from({length:PANEL_SIZE},(_,i)=>({accessionVersion:accessionAt(i),title:'Fixture 16S panel member '+(i+1),taxId:i%2===0?10090:10116,url:'https://example.test/'+accessionAt(i)}))})}]})} as never)
  console.log(JSON.stringify(await retry(()=>service.searches().search(conversationId,input,registry))))
 }
}finally{await h.close()}