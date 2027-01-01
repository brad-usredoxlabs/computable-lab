/** Disposable source/provider fixture. Browser actions own collection, real
 * MAFFT/comparison, region decisions, real Primer3, BLAST and PCR. */
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {dirname,join} from 'node:path'
import {readFile} from 'node:fs/promises'
import {parse} from 'yaml'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
import {ChatTaskService} from '../../../server/src/agent-runtime/ChatTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
import {SequenceService} from '../../../server/src/sequences/SequenceService.ts'
import {StorageService} from '../../../server/src/storage/StorageService.ts'
import {binaryHash} from '../../../server/src/sequences/sequenceRuntime.ts'
import {thermodynamicHash} from '../../../server/src/sequences/PrimerDesignWorkspace.ts'
const {root,suffix,executable,primerExecutable,blastExecutable,configPath}=JSON.parse(process.argv[2]!)
assert(/^F22[A-Z0-9]+$/.test(suffix));assert(root==='/home/brad/.local/state/computable-cc-5192/data/worktrees/main')
const h=await recordHarness(root),actor='USR-CC11F-'+suffix,studyId='STU-cc11f-'+suffix,threadId='cc11f-'+suffix,endpointId='SEQEP-cc11f-'+suffix,primerEndpointId=endpointId+'-primer3',blastEndpointId=endpointId+'-blast',pcrEndpointId=endpointId+'-pcr',readoutId='RDEF-cc11f-'+suffix
try{
 assert.equal(await h.ctx.store.get(actor),null)
 const config=parse(await readFile(configPath,'utf8'));h.ctx.storageService=new StorageService(config.storageDevices)
 const save=async(schema:string,payload:Record<string,unknown>)=>{const record=await create(h.ctx,schema,payload);assert(schema==='user'||await h.ctx.authorizationService.ensureOwnerPolicy(record,actor));return record}
 await save('user',{kind:'user',recordId:actor,username:'cc11f-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC11f',email:'cc11f-'+suffix.toLowerCase()+'@example.test',status:'active'})
 await save('study',{kind:'study',recordId:studyId,title:'BROWSER TEST CC11f continuous genomics',shortSlug:'cc11f-'+suffix.toLowerCase()})
 const service=new SequenceService(h.ctx,actor),parameterPath=join(dirname(primerExecutable),'primer3_config'),builder=join(dirname(blastExecutable),'makeblastdb')
 for(const endpoint of [{id:endpointId,engine:'mafft',version:'7.526',executable},{id:primerEndpointId,engine:'primer3',version:'2.6.1',executable:primerExecutable,thermodynamicParametersPath:parameterPath,thermodynamicParametersSha256:await thermodynamicHash(parameterPath)},{id:blastEndpointId,engine:'blastn',version:'2.17.0',executable:blastExecutable,databaseBuilder:builder,databaseBuilderSha256:await binaryHash(builder)}])await service.apply({operation:'configure_endpoint',requestId:endpoint.id,endpoint:{kind:'sequence-endpoint',label:'BROWSER TEST CC11f '+endpoint.engine,runtime:'local',threads:1,timeoutSeconds:180,...endpoint,executableSha256:await binaryHash(endpoint.executable)}})
 await service.apply({operation:'configure_endpoint',requestId:pcrEndpointId,endpoint:{kind:'sequence-endpoint',id:pcrEndpointId,label:'BROWSER TEST CC11f native PCR',engine:'virtual-pcr',runtime:'builtin',version:'1.0.0',threads:1,timeoutSeconds:180}})
 await service.apply({operation:'save_readout',requestId:readoutId,readout:{kind:'readout-definition',id:readoutId,name:'CC11f reviewed fluorescence',instrument_type:'qpcr',mode:'fluorescence',channel_label:'FAM'}})
 const bases=Array.from({length:25},(_,i)=>[...createHash('sha256').update('native-primer-fixture-'+i).digest()].map(b=>'ACGT'[b%4]).join('')).join(''),sources=[bases,bases,[...bases].map((b,i)=>i%23===0?(b==='C'?'T':'C'):b).join('')].map((residues,i)=>({label:'CC11f reference '+(i+1),residues,alphabet:'iupac_dna',topology:'linear',source:{accession:'CC11F-REF'+(i+1)+'.1',url:'https://example.test/synthetic-source/'+i,retrievedAt:'2026-11-22T12:00:00Z'}}))
 const oligos=[]
 for(const [index,role] of ['primer','probe'].entries())oligos.push(await service.apply({operation:'create_oligo',requestId:'f-oligo-'+suffix+'-'+index,sequence:{label:'CC11f supplied '+role,alphabet:'iupac_dna',topology:'linear',residues:bases.slice(180+index*100,205+index*100),links:{studyId}},modifications:role==='probe'?[{position:'5-prime',label:'FAM',role:'reporter'}]:[]}))
 const prompt='Search and retain candidate sequences, select my collection, align with MAFFT, compare supplied oligos, find target/outgroup regions, design a primer/probe assay and check bounded specificity.',intent={operation:'compose-workstate',tabs:[{surface:'sequence-alignment',target:{recordId:studyId}}],activeTab:{index:0}},originRoute='/ingestion/dna/'+studyId
 await new ChatTaskService(h.ctx,taskRoot(h.ctx)).run(actor,prompt,'sequences',{studyId,labwares:[],availableVerbs:[],eventSummary:'Private synthetic source/provider fixture; no reference sequences imported.',journeyThread:{endpoint:'sequences',scope:studyId,threadId,messageId:'genomics-open-'+suffix,originRoute}},async()=>({success:true,workstateProposal:intent,notes:['Review the original genomics objective in its native intake.']}),()=>{})
 console.log(JSON.stringify({actor,studyId,threadId,endpointId,primerEndpointId,blastEndpointId,pcrEndpointId,readoutId,root,originRoute,prompt,sources,oligos}))
}finally{await h.close()}
