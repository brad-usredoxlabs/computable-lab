/**
 * Journey 16S capstone seed (disposable, task-scoped).
 *
 * Seeds THIS task's :5220 stack with the literature-backed PREREQUISITES of the
 * capstone journey, using the real services against the stack's durable data
 * root (the same bridge pattern as sequence-target-set-search.mts). The browser
 * e2e (journey-16s-capstone.spec.ts) then DRIVES the journey itself: Sequence
 * Library search/selection/collection save, the explicit MSA Run, interactive
 * region selection, primer/probe design and bounded specificity — this seed
 * never performs those scientific steps.
 *
 *   1. an evidence-backed target set (cohort + prevalence meaning + evidence
 *      pins) created through the real store, with its exact-revision pin;
 *   2. qualified sequence-analysis endpoint records over the real local
 *      engines (MAFFT / Primer3 / BLAST + the builtin virtual-PCR), a reviewed
 *      readout definition, and an explicit comparator collection — the inputs
 *      the native surfaces read from the catalog, never baked-in stubs;
 *   3. the chat objective through the real ChatTaskService: a stub inference
 *      path selects the capstone route marker (the stub planner identity is
 *      declared, never presented as a live model), and the REAL
 *      PromptJourneyService.plan compiles and persists the durable five-step
 *      plan, with the real ActionProvenanceService capturing the actor-private
 *      planning provenance.
 *
 * The actor and study are created by the spec through the admin API first;
 * this script never invents them. Usage:
 *   npx tsx journey-16s-capstone-seed.mts '{"root":"...","tasks":"...","actor":"...","studyId":"...","suffix":"..."}'
 * It prints one JSON proof line on stdout.
 *
 * The live backend serves this same data root, so its repository head can move
 * while this cross-process seed commits. Every conflict-sensitive write below
 * is therefore retried on the declared optimistic-concurrency conflict
 * ('Repository head changed'): sequence-service operations are receipt-
 * idempotent per requestId and the target-set create is existence-guarded, so
 * a retry never duplicates a record.
 */
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {homedir} from 'node:os'
import {recordHarness} from '../../../server/src/contracts/recordHarness.ts'
import {ChatTaskService} from '../../../server/src/agent-runtime/ChatTaskService.ts'
import {AgentTaskRuntime} from '../../../server/src/agent-runtime/AgentTaskRuntime.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
import {ActionProvenanceService} from '../../../server/src/provenance/ActionProvenanceService.ts'
import {SequenceService} from '../../../server/src/sequences/SequenceService.ts'
import {targetSetSchema} from '../../../server/src/knowledge/paper/TargetSet.ts'
import {object,RecordRevisionService} from '../../../server/src/revisions/RecordRevisionService.ts'
import {binaryHash,discoverEndpoints} from '../../../server/src/sequences/sequenceRuntime.ts'
import {thermodynamicHash} from '../../../server/src/sequences/PrimerDesignWorkspace.ts'

const {root,tasks,actor,studyId,suffix}=JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix),'suffix must be an uppercase alphanumeric id')
process.env.AI_THREADS_ROOT=tasks
const actorId=actor,threadId='capstone-'+suffix
const ROUTE_ID='sequence-library/align-collection/dna-alignment/review-regions/sequence-regions/design-assay/primer-design/check-specificity'
const PROMPT='Review the 16S target panel then design primer and probe candidates and check specificity.'

// ── Qualified local engines: env override, else the documented install root.
// Absent engines produce an honest failure here (the required acceptance run
// has them); the seed never stubs an engine result.
const toolRoot=join(homedir(),'.local','state','computable-sequence-tools')
const resolveEngine=(env:string,...relative:string[])=>{const explicit=process.env[env];if(explicit)return existsSync(explicit)?explicit:undefined;const candidate=join(toolRoot,...relative);return existsSync(candidate)?candidate:undefined}
const mafftExecutable=resolveEngine('CL_TEST_MAFFT','mafft-linux64','mafft.bat')
const primer3Executable=resolveEngine('CL_TEST_PRIMER3','primer3-2.6.1','src','primer3_core')
const primer3Parameters=process.env.CL_TEST_PRIMER3_PARAMETERS??(primer3Executable?join(dirname(primer3Executable),'primer3_config'):'')
const blastExecutable=resolveEngine('CL_TEST_BLAST','ncbi-blast-2.17.0+','bin','blastn')
const makeblastdbExecutable=process.env.CL_TEST_MAKEBLASTDB??(blastExecutable?blastExecutable.replace(/blastn$/,'makeblastdb'):'')

const h=await recordHarness(root)
try{
 // The actor and study already exist (created by the spec through the admin
 // API against this same stack); never fabricate them here.
 assert((await h.ctx.store.get(actorId))?.payload,'the spec must create the seeded actor first')
 assert((await h.ctx.store.get(studyId))?.payload,'the spec must create the seeded study first')
 const service=new SequenceService(h.ctx,actorId)
 // The live backend can commit to the same repository head while this
 // cross-process seed runs. Retry the declared optimistic-concurrency conflict:
 // a refused publication commits nothing and sequence-service operations are
 // receipt-idempotent per requestId, so a retry is always safe here.
 const conflict=(error:unknown)=>/head changed|new committed snapshot/i.test(String(error instanceof Error?error.message:error))
 const retry=async(work:()=>Promise<any>):Promise<any>=>{for(let attempt=0;;attempt++){try{return await work()}catch(error){if(!conflict(error)||attempt>=5)throw error;await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)))}}}
 // 1. The literature-backed target panel: cohort, prevalence meaning, evidence pins.
 const targetSetId='ETS-CAPSTONE-'+suffix
 // Existence-guarded create: a retry after a lost publication never duplicates.
 const existingSet=await h.ctx.store.get(targetSetId)
 const created=existingSet?{success:true as const,envelope:existingSet}:await retry(()=>h.ctx.store.create({envelope:{recordId:targetSetId,schemaId:targetSetSchema,payload:{kind:'evidence-backed-set',id:targetSetId,title:'16S capstone target panel',ownerUserId:actorId,domainProfile:'taxon',
  cohort:'Fixture mouse and rat cohorts under comparable treatment conditions',
  prevalence:{meaning:'proportion of the cohort in which the member was observed'},
  members:[
   {identity:{id:'NCBI:txid10090'},label:'Mouse',evidenceRefs:[{recordId:'CLAIM-CAPSTONE',revisionId:'REV-CAPSTONE',kind:'claim'}]},
   {identity:{id:'NCBI:txid10116'},label:'Rat',evidenceRefs:[{recordId:'CLAIM-CAPSTONE-2',revisionId:'REV-CAPSTONE-2',kind:'evidence'}]},
  ],
  sourceRevisions:[{recordId:'PAPER-CAPSTONE',revisionId:'REV-CAPSTONE-3',kind:'paper-source'}]}}}))
 assert(created.success&&created.envelope,JSON.stringify(created.error))
 const revision=await retry(()=>new RecordRevisionService(h.ctx.store,undefined,actorId).capture(created.envelope,actorId,'research-use'))
 await retry(()=>h.ctx.authorizationService.ensureOwnerPolicy(created.envelope,actorId))
 const pin={kind:'record' as const,type:'evidence-backed-set' as const,id:targetSetId,revisionRef:{kind:'record' as const,type:'record-revision' as const,id:revision.recordId},contentHash:revision.payload.contentHash}
 // 2. Qualified engine endpoints over the real local binaries, a reviewed
 //    readout, and an explicit comparator collection. These are catalog inputs
 //    the native surfaces read; no engine is executed here (the browser drives
 //    every Run), and nothing is stubbed.
 const discovered=await discoverEndpoints()
 const discoveredFor=(engine:string)=>discovered.find(endpoint=>endpoint.engine===engine)
 const mafftDiscovered=object(discoveredFor('mafft')),primerDiscovered=object(discoveredFor('primer3')),blastDiscovered=object(discoveredFor('blastn'))
 const mafftVersion=String(mafftDiscovered.versionOutput??'').match(/v?(\d+\.\d+[\d.]*)/)?.[1]??'7.526'
 const primerVersion=String(primerDiscovered.versionOutput??'').match(/(\d+\.\d+[\d.]*)/)?.[1]??'2.6.1'
 const blastVersion=String(blastDiscovered.versionOutput??'').match(/(\d+\.\d+[\d.]*)/)?.[1]??'2.17.0'
 const mafftEndpoint=await retry(async()=>service.apply({operation:'configure_endpoint',requestId:'capstone-mafft-endpoint-'+suffix,endpoint:{kind:'sequence-endpoint',id:'SEQEP-CAPSTONE-MAFFT-'+suffix,label:'Qualified real MAFFT',engine:'mafft',runtime:'local',version:mafftVersion,executable:mafftExecutable!,executableSha256:await binaryHash(mafftExecutable!),threads:1,timeoutSeconds:120}}))
 assert(primer3Executable&&primer3Parameters&&existsSync(primer3Parameters),'a qualified Primer3 executable and thermodynamic parameters are required')
 assert(blastExecutable&&makeblastdbExecutable&&existsSync(makeblastdbExecutable),'a qualified BLAST executable and database builder are required')
 const primer3Endpoint=await retry(async()=>service.apply({operation:'configure_endpoint',requestId:'capstone-primer3-endpoint-'+suffix,endpoint:{kind:'sequence-endpoint',id:'SEQEP-CAPSTONE-PRIMER3-'+suffix,label:'Qualified real Primer3',engine:'primer3',runtime:'local',version:primerVersion,executable:primer3Executable,executableSha256:await binaryHash(primer3Executable),thermodynamicParametersPath:primer3Parameters,thermodynamicParametersSha256:await thermodynamicHash(primer3Parameters),threads:1,timeoutSeconds:180}}))
 const blastEndpoint=await retry(async()=>service.apply({operation:'configure_endpoint',requestId:'capstone-blast-endpoint-'+suffix,endpoint:{kind:'sequence-endpoint',id:'SEQEP-CAPSTONE-BLAST-'+suffix,label:'Qualified actual BLAST',engine:'blastn',runtime:'local',version:blastVersion,executable:blastExecutable,executableSha256:await binaryHash(blastExecutable),databaseBuilder:makeblastdbExecutable,databaseBuilderSha256:await binaryHash(makeblastdbExecutable),threads:1,timeoutSeconds:180}}))
 const pcrEndpoint=await retry(()=>service.apply({operation:'configure_endpoint',requestId:'capstone-pcr-endpoint-'+suffix,endpoint:{kind:'sequence-endpoint',id:'SEQEP-CAPSTONE-PCR-'+suffix,engine:'virtual-pcr',runtime:'builtin',version:'1.0.0',threads:1,timeoutSeconds:180}}))
 const readout=await retry(()=>service.apply({operation:'save_readout',requestId:'capstone-readout-'+suffix,readout:{kind:'readout-definition',id:'RDEF-CAPSTONE-'+suffix,name:'Capstone reviewed fluorescence',instrument_type:'qpcr',mode:'fluorescence',channel_label:'FAM'}}))
 // The explicit comparator scope: two bounded synthetic references (a negative
 // and a fixed decoy) the specificity step may search; external databases are
 // never searched.
 const comparatorNegative=await retry(()=>service.apply({operation:'save_sequence',requestId:'capstone-comparator-negative-'+suffix,sequence:{label:'Capstone negative comparator',residues:'C'.repeat(300),alphabet:'iupac_dna',topology:'linear',links:{studyId},source:{accession:'SYNTHETIC-CAPSTONE-NEG.1'}}}))
 const comparatorDecoy=await retry(()=>service.apply({operation:'save_sequence',requestId:'capstone-comparator-decoy-'+suffix,sequence:{label:'Capstone decoy comparator',residues:'ACGT'.repeat(75),alphabet:'iupac_dna',topology:'linear',links:{studyId},source:{accession:'SYNTHETIC-CAPSTONE-DECOY.1'}}}))
 const comparators=await retry(()=>service.apply({operation:'save_collection',requestId:'capstone-comparators-'+suffix,label:'Capstone explicit comparator scope',links:{studyId},members:[comparatorNegative.revisionRef,comparatorDecoy.revisionRef]}))
 // 3. The chat objective: the stub planner selects the declared capstone route
 //    marker; the real ChatTaskService compiles and persists the durable plan
 //    (PromptJourneyService) and captures the actor-private planning
 //    provenance (ActionProvenanceService). The stub model identity names the
 //    stub; it is never presented as a live model.
 const provenance=new ActionProvenanceService(h.ctx,tasks)
 h.ctx.actionProvenance=provenance
 const marker={routeId:ROUTE_ID,mode:'start' as const,entry:'sequence-library',destinations:['dna-alignment','sequence-regions','primer-design','sequence-specificity'],model:'capstone-seed-planner (stub, not a live model)'}
 await new ChatTaskService(h.ctx,taskRoot(h.ctx)).run(actorId,PROMPT,'sequences',{studyId,labwares:[],availableVerbs:[],eventSummary:'Seeded 16S capstone target panel, engine endpoints and comparator scope.',journeyThread:{endpoint:'sequences',scope:studyId,threadId,messageId:'capstone-objective-'+suffix,originRoute:'/project/'+studyId}},async()=>({success:true,notes:['The declared 16S journey is compiled from the registered handoffs. Alignment, design and specificity remain separate explicit native actions.'],promptJourney:marker}),()=>{})
 // Read the conversation back the same durable way the browser does.
 const state=await new AgentTaskRuntime(h.ctx,taskRoot(h.ctx),actorId).attach({binding:{endpoint:'sequences',scope:studyId,threadId}})
 const task=state.tasks.find(t=>t.taskId===state.activeTaskId)??state.tasks.at(-1)
 const plan=task?.promptJourney
 assert(plan,'the seeded conversation must carry the durable plan')
 assert.deepEqual(plan.steps.map(step=>step.component),['sequence-library','dna-alignment','sequence-regions','primer-design','sequence-specificity'])
 assert.deepEqual(plan.origin.edges.map(edge=>edge.id),['align-collection','review-regions','design-assay','check-specificity'])
 console.log(JSON.stringify({actor:actorId,studyId,threadId,conversationId:state.conversationId,taskId:task.taskId,targetSetId,targetSetRevisionId:revision.recordId,targetSetPin:pin,planId:plan.id,originRoute:'/project/'+studyId,prompt:PROMPT,endpoints:{mafft:String(mafftEndpoint.recordId),primer3:String(primer3Endpoint.recordId),blastn:String(blastEndpoint.recordId),virtualPcr:String(pcrEndpoint.recordId)},readoutId:String(object(readout).recordId??readout),comparatorCollectionId:String(comparators.recordId)}))
}finally{await h.close()}