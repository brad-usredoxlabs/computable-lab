/** CC-11c private disposable records, a real MAFFT backbone, and a deterministic
 * navigation proposal. Browser actions own comparison, child save and revision. */
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {parse} from 'yaml'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
import {ChatTaskService} from '../../../server/src/agent-runtime/ChatTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
import {SequenceService} from '../../../server/src/sequences/SequenceService.ts'
import {StorageService} from '../../../server/src/storage/StorageService.ts'
import {binaryHash} from '../../../server/src/sequences/sequenceRuntime.ts'
const {root,suffix,executable,configPath}=JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix));assert(/^\/home\/brad\/\.local\/state\/computable-(cc-5192\/data|5174\/preview-data|5193\/preview-data)\/worktrees\/main$/.test(root))
const h=await recordHarness(root),actor='USR-CC11C-'+suffix,studyId='STU-cc11c-'+suffix,threadId='cc11c-'+suffix,endpointId='SEQEP-cc11c-'+suffix
try{
 assert.equal(await h.ctx.store.get(actor),null)
 const config=parse(await readFile(configPath,'utf8'));h.ctx.storageService=new StorageService(config.storageDevices)
 const save=async(schema:string,payload:Record<string,unknown>)=>{const record=await create(h.ctx,schema,payload);assert(schema==='user'||await h.ctx.authorizationService.ensureOwnerPolicy(record,actor));return record}
 await save('user',{kind:'user',recordId:actor,username:'cc11c-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC11c',email:'cc11c-'+suffix.toLowerCase()+'@example.test',status:'active'})
 await save('study',{kind:'study',recordId:studyId,title:'BROWSER TEST CC11c oligo comparison',shortSlug:'cc11c-'+suffix.toLowerCase()})
 const service=new SequenceService(h.ctx,actor),bases='AGCTGATCGATTCGACGTAGCTAGCGATGCTACGATCGTAGCTAGCATGCTAGCTAGCTGACTGATCGTAGCTGATGCTAGCTAGCTGATCGTACGATCGTAGC'
 await service.apply({operation:'configure_endpoint',requestId:'cc11c-engine-'+suffix,endpoint:{kind:'sequence-endpoint',id:endpointId,label:'BROWSER TEST CC11c real MAFFT',engine:'mafft',runtime:'local',version:'7.526',executable,executableSha256:await binaryHash(executable),threads:1,timeoutSeconds:60}})
 const imported=await service.apply({operation:'import_sequences',requestId:'cc11c-sources-'+suffix,studyId,sequences:[bases,bases.slice(0,49)+bases.slice(50),[...bases].map((b,i)=>i%4===0?(b==='C'?'T':'C'):b).join('')].map((residues,i)=>({label:'CC11c reference '+(i+1),residues,alphabet:'iupac_dna',topology:'linear',source:{accession:'CC11C-REF'+(i+1)+'.1',url:'https://example.test/synthetic-source/'+i,retrievedAt:'2026-11-22T12:00:00Z'}}))})
 const collection=await service.apply({operation:'save_collection',requestId:'cc11c-collection-'+suffix,label:'CC11c fixed backbone',links:{studyId},members:(imported.sequences as any[]).map(row=>({kind:'record',type:'sequence',id:row.recordId}))})
 const alignment=await service.apply({operation:'run_mafft',requestId:'cc11c-backbone-'+suffix,label:'CC11c real MAFFT backbone',endpointRef:{kind:'record',type:'sequence-endpoint',id:endpointId},inputs:{queries:collection.revisionRef},parameters:{strategy:'auto',maxIterations:0}})
 assert.equal(alignment.status,'succeeded')
 const intent={operation:'compose-workstate',tabs:[{surface:'sequence-regions',target:{recordId:alignment.recordId}}],activeTab:{index:0}}
 const originRoute='/ingestion/dna/'+studyId+'?alignment='+alignment.recordId
 await new ChatTaskService(h.ctx,taskRoot(h.ctx)).run(actor,'Find target-conserved regions separated from my supplied outgroup.','sequences',{studyId,labwares:[],availableVerbs:[],eventSummary:'Private real MAFFT backbone and a supplied modified probe.',journeyThread:{endpoint:'sequences',scope:studyId,threadId,messageId:'region-open-'+suffix,originRoute}},async()=>({success:true,workstateProposal:intent,notes:['Review the native conservation and region workspace.']}),()=>{})
 console.log(JSON.stringify({actor,studyId,threadId,endpointId,alignmentRunId:alignment.recordId,root,originRoute}))
}finally{await h.close()}
