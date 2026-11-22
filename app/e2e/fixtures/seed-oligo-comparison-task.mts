/** Private disposable records, a real MAFFT backbone, and a deterministic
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
const h=await recordHarness(root),actor='USR-CC11B-'+suffix,studyId='STU-cc11b-'+suffix,threadId='cc11b-'+suffix,endpointId='SEQEP-cc11b-'+suffix
try{
 assert.equal(await h.ctx.store.get(actor),null)
 const config=parse(await readFile(configPath,'utf8'));h.ctx.storageService=new StorageService(config.storageDevices)
 const save=async(schema:string,payload:Record<string,unknown>)=>{const record=await create(h.ctx,schema,payload);assert(schema==='user'||await h.ctx.authorizationService.ensureOwnerPolicy(record,actor));return record}
 await save('user',{kind:'user',recordId:actor,username:'cc11b-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC11b',email:'cc11b-'+suffix.toLowerCase()+'@example.test',status:'active'})
 await save('study',{kind:'study',recordId:studyId,title:'BROWSER TEST CC11b oligo comparison',shortSlug:'cc11b-'+suffix.toLowerCase()})
 const service=new SequenceService(h.ctx,actor),bases='AGCTGATCGATTCGACGTAGCTAGCGATGCTACGATCGTAGCTAGCATGCTAGCTAGCTGACTGATCGTAGCTGATGCTAGCTAGCTGATCGTACGATCGTAGC'
 await service.apply({operation:'configure_endpoint',requestId:'cc11b-engine-'+suffix,endpoint:{kind:'sequence-endpoint',id:endpointId,label:'BROWSER TEST CC11b real MAFFT',engine:'mafft',runtime:'local',version:'7.526',executable,executableSha256:await binaryHash(executable),threads:1,timeoutSeconds:60}})
 const imported=await service.apply({operation:'import_sequences',requestId:'cc11b-sources-'+suffix,studyId,sequences:[bases,bases.slice(0,49)+bases.slice(50)].map((residues,i)=>({label:'CC11b reference '+(i+1),residues,alphabet:'iupac_dna',topology:'linear'}))})
 const collection=await service.apply({operation:'save_collection',requestId:'cc11b-collection-'+suffix,label:'CC11b fixed backbone',links:{studyId},members:(imported.sequences as any[]).map(row=>({kind:'record',type:'sequence',id:row.recordId}))})
 const alignment=await service.apply({operation:'run_mafft',requestId:'cc11b-backbone-'+suffix,label:'CC11b real MAFFT backbone',endpointRef:{kind:'record',type:'sequence-endpoint',id:endpointId},inputs:{queries:collection.revisionRef},parameters:{strategy:'auto',maxIterations:0}})
 assert.equal(alignment.status,'succeeded')
 const oligo=await service.apply({operation:'create_oligo',requestId:'cc11b-probe-'+suffix,sequence:{label:'CC11b library probe',residues:'GCATCGCTAGCTACGTCGAATCGATCAGCT',alphabet:'iupac_dna',topology:'linear',links:{studyId}},modifications:[{position:'5-prime',label:'FAM',role:'reporter'},{position:'3-prime',label:'BHQ-1',role:'quencher'}]})
 const intent={operation:'compose-workstate',tabs:[{surface:'oligo-comparison',target:{recordId:alignment.recordId}}],activeTab:{index:0}}
 const originRoute='/ingestion/dna/'+studyId+'?alignment='+alignment.recordId
 await new ChatTaskService(h.ctx,taskRoot(h.ctx)).run(actor,'Compare my supplied primers and probes against this fixed reference alignment.','sequences',{studyId,labwares:[],availableVerbs:[],eventSummary:'Private real MAFFT backbone and a supplied modified probe.',journeyThread:{endpoint:'sequences',scope:studyId,threadId,messageId:'oligo-open-'+suffix,originRoute}},async()=>({success:true,workstateProposal:intent,notes:['Review the oligo comparison workspace.']}),()=>{})
 console.log(JSON.stringify({actor,studyId,threadId,endpointId,alignmentRunId:alignment.recordId,oligoId:oligo.recordId,root,originRoute}))
}finally{await h.close()}
