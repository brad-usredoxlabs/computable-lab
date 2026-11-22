/** CC-11e private disposable records, a real MAFFT backbone, and a deterministic
 * navigation proposal. Browser actions own native design, assay save and revision. */
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {dirname,join} from 'node:path'
import {executePrimerDesign} from '../../../server/src/sequences/PrimerDesignWorkspace.ts'
import {primerPolicy} from '../../../server/src/sequences/primerDesign.ts'
import {reverseComplement} from '../../../server/src/sequences/sequenceEngine.ts'
import {sequenceConfig} from '../../../server/src/sequences/sequenceRuntime.ts'
import {thermodynamicHash} from '../../../server/src/sequences/PrimerDesignWorkspace.ts'
import {makeConservationDeclaration} from '../../../server/src/sequences/ConservationWorkspace.ts'
import {readFile} from 'node:fs/promises'
import {parse} from 'yaml'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
import {ChatTaskService} from '../../../server/src/agent-runtime/ChatTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
import {SequenceService} from '../../../server/src/sequences/SequenceService.ts'
import {StorageService} from '../../../server/src/storage/StorageService.ts'
import {binaryHash} from '../../../server/src/sequences/sequenceRuntime.ts'
const {root,suffix,executable,primerExecutable,blastExecutable,configPath}=JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix));assert(/^\/home\/brad\/\.local\/state\/computable-(cc-5192\/data|5174\/preview-data|5193\/preview-data)\/worktrees\/main$/.test(root))
const h=await recordHarness(root),actor='USR-CC11E-'+suffix,studyId='STU-cc11e-'+suffix,threadId='cc11e-'+suffix,endpointId='SEQEP-cc11e-'+suffix
try{
 assert.equal(await h.ctx.store.get(actor),null)
 const config=parse(await readFile(configPath,'utf8'));h.ctx.storageService=new StorageService(config.storageDevices)
 const save=async(schema:string,payload:Record<string,unknown>)=>{const record=await create(h.ctx,schema,payload);assert(schema==='user'||await h.ctx.authorizationService.ensureOwnerPolicy(record,actor));return record}
 await save('user',{kind:'user',recordId:actor,username:'cc11e-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC11e',email:'cc11e-'+suffix.toLowerCase()+'@example.test',status:'active'})
 await save('study',{kind:'study',recordId:studyId,title:'BROWSER TEST CC11e primer design',shortSlug:'cc11e-'+suffix.toLowerCase()})
 const service=new SequenceService(h.ctx,actor),bases=Array.from({length:25},(_,i)=>[...createHash('sha256').update('native-primer-fixture-'+i).digest()].map(b=>'ACGT'[b%4]).join('')).join('')
 await service.apply({operation:'configure_endpoint',requestId:'cc11e-engine-'+suffix,endpoint:{kind:'sequence-endpoint',id:endpointId,label:'BROWSER TEST CC11e real MAFFT',engine:'mafft',runtime:'local',version:'7.526',executable,executableSha256:await binaryHash(executable),threads:1,timeoutSeconds:60}})
 const imported=await service.apply({operation:'import_sequences',requestId:'cc11e-sources-'+suffix,studyId,sequences:[bases,bases,[...bases].map((b,i)=>i%23===0?(b==='C'?'T':'C'):b).join('')].map((residues,i)=>({label:'CC11e reference '+(i+1),residues,alphabet:'iupac_dna',topology:'linear',source:{accession:'CC11E-REF'+(i+1)+'.1',url:'https://example.test/synthetic-source/'+i,retrievedAt:'2026-11-22T12:00:00Z'}}))})
 const collection=await service.apply({operation:'save_collection',requestId:'cc11e-collection-'+suffix,label:'CC11e fixed backbone',links:{studyId},members:(imported.sequences as any[]).map(row=>({kind:'record',type:'sequence',id:row.recordId}))})
 const alignment=await service.apply({operation:'run_mafft',requestId:'cc11e-backbone-'+suffix,label:'CC11e real MAFFT backbone',endpointRef:{kind:'record',type:'sequence-endpoint',id:endpointId},inputs:{queries:collection.revisionRef},parameters:{strategy:'auto',maxIterations:0}})
 assert.equal(alignment.status,'succeeded')
 const primerEndpointId=endpointId+'-primer3',readoutId='RDEF-cc11e-'+suffix,parameterPath=join(dirname(primerExecutable),'primer3_config')
 await service.apply({operation:'configure_endpoint',requestId:'primer-engine-'+suffix,endpoint:{kind:'sequence-endpoint',id:primerEndpointId,label:'BROWSER TEST CC11e real Primer3',engine:'primer3',runtime:'local',version:'2.6.1',executable:primerExecutable,executableSha256:await binaryHash(primerExecutable),thermodynamicParametersPath:parameterPath,thermodynamicParametersSha256:await thermodynamicHash(parameterPath),threads:1,timeoutSeconds:180}})
 await service.apply({operation:'save_readout',requestId:'primer-readout-'+suffix,readout:{kind:'readout-definition',id:readoutId,name:'CC11e reviewed fluorescence',instrument_type:'qpcr',mode:'fluorescence',channel_label:'FAM'}})
 const ids=(imported.sequences as any[]).map(row=>row.recordId),fields={question:'Design primers and a probe for the supplied target group',metric:'target_outgroup_separation_v1',denominator:'non_gap_columns',weighting:'sequence_count',gap:'exclude_column',ambiguity:'exclude_column',coverage:0,coverageDenominator:'all_columns',membership:Object.fromEntries(ids.map((id,i)=>[id,{role:i===2?'outgroup':'target'}]))}
 const regions=await service.apply({operation:'save_conservation_intervals',requestId:'primer-regions-'+suffix,label:'CC11e saved regions',alignmentRef:{kind:'record',type:'analysis-output-artifact',id:(alignment.artifactRefs as any).alignment.artifactRecordId},declaration:makeConservationDeclaration(fields,actor,'Explicit synthetic fixture decision'),regions:[{start:101,end:700}]})
 const p=primerPolicy(),settings={mode:'generate',placement:'within',pickProbe:true,requireAllTargets:true,productMin:100,productMax:250,excludedRegions:[],constraints:Object.fromEntries(Object.entries(p.fields).map(([k,v])=>[k,(v as any).example]))}
 const preparation=await service.apply({operation:'prepare_primer_design',requestId:'specificity-design-'+suffix,label:'CC11e actual designed assay',regionSetRef:regions.revisionRef,regionId:(regions.intervalIds as string[])[0],referenceId:ids[0],endpointRef:{kind:'record',type:'sequence-endpoint',id:primerEndpointId},settings})
 const designed=await executePrimerDesign(service,h.ctx,actor,String(preparation.recordId))
 const design=await service.apply({operation:'save_primer_design_assay',requestId:'specificity-assay-'+suffix,label:'CC11e primer/probe assay',designRunRef:{kind:'record',type:'analysis-run',id:designed.recordId},candidateIndex:0,readoutRef:{kind:'record',type:'readout-definition',id:readoutId},modifications:{probe:[{position:'5-prime',label:'FAM',role:'reporter'},{position:'3-prime',label:'BHQ1',role:'quencher'}]},notes:'Keep the original assay annotations and chemistry'})
 const blastEndpointId=endpointId+'-blast',pcrEndpointId=endpointId+'-pcr',builder=join(dirname(blastExecutable),'makeblastdb')
 await service.apply({operation:'configure_endpoint',requestId:'blast-engine-'+suffix,endpoint:{kind:'sequence-endpoint',id:blastEndpointId,label:'BROWSER TEST CC11e actual BLAST',engine:'blastn',runtime:'local',version:'2.17.0',executable:blastExecutable,executableSha256:await binaryHash(blastExecutable),databaseBuilder:builder,databaseBuilderSha256:await binaryHash(builder),threads:1,timeoutSeconds:180}})
 await service.apply({operation:'configure_endpoint',requestId:'pcr-engine-'+suffix,endpoint:{kind:'sequence-endpoint',id:pcrEndpointId,label:'BROWSER TEST CC11e native PCR',engine:'virtual-pcr',runtime:'builtin',version:'1.0.0',threads:1,timeoutSeconds:180}})
 const pair=designed.result!.candidates[0],amplicon=designed.source.template.slice(pair.product.start-1,pair.product.end),alphabet=(await sequenceConfig('alphabets')).iupac_dna,cut=Math.floor(amplicon.length/2),extras=[]
 for(const [i,row] of [{label:'CC11e reverse comparator',residues:reverseComplement(amplicon,alphabet),topology:'linear'},{label:'CC11e circular comparator',residues:amplicon.slice(cut)+amplicon.slice(0,cut),topology:'circular'},{label:'CC11e negative comparator',residues:'C'.repeat(300),topology:'linear'},{label:'CC11e ambiguous comparator',residues:'N'.repeat(300),topology:'linear'}].entries())extras.push(await service.apply({operation:'save_sequence',requestId:'scope-extra-'+suffix+'-'+i,sequence:{...row,alphabet:'iupac_dna',links:{studyId},source:{accession:'CC11E-COMPARATOR-'+i+'.1'}}}))
 const comparators=await service.apply({operation:'save_collection',requestId:'scope-comparators-'+suffix,label:'CC11e explicit comparator scope',links:{studyId},members:[...(imported.sequences as any[]).map(r=>r.revisionRef),...extras.map(r=>r.revisionRef)]})
 const intent={operation:'compose-workstate',tabs:[{surface:'sequence-specificity',target:{recordId:design.recordId}}],activeTab:{index:0}}
 const originRoute='/ingestion/dna/'+studyId+'?alignment='+alignment.recordId
 await new ChatTaskService(h.ctx,taskRoot(h.ctx)).run(actor,'Check the specificity of my chosen assay against an explicit comparator scope.','sequences',{studyId,labwares:[],availableVerbs:[],eventSummary:'Explicit synthetic source groups on a real MAFFT backbone.',journeyThread:{endpoint:'sequences',scope:studyId,threadId,messageId:'primer-open-'+suffix,originRoute}},async()=>({success:true,workstateProposal:intent,notes:['Review the native bounded specificity workspace.']}),()=>{})
 console.log(JSON.stringify({actor,studyId,threadId,endpointId,primerEndpointId,readoutId,designId:design.recordId,designRunId:designed.recordId,blastEndpointId,pcrEndpointId,comparatorCollectionId:comparators.recordId,extras:extras.map(r=>r.recordId),alignmentRunId:alignment.recordId,regionSetId:regions.recordId,regionId:(regions.intervalIds as any[])[0],referenceId:ids[0],root,originRoute}))
}finally{await h.close()}
