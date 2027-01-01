/** Explicit synthetic downstream lineage fixture, not an algorithm-designed oligo. */
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {parse} from 'yaml'
import {recordHarness} from '../../../server/src/contracts/recordHarness.ts'
import {SequenceService} from '../../../server/src/sequences/SequenceService.ts'
import {readConservationSet} from '../../../server/src/sequences/ConservationWorkspace.ts'
import {StorageService} from '../../../server/src/storage/StorageService.ts'
const {fixturePath,regionSetId,configPath}=JSON.parse(process.argv[2]!),fixture=JSON.parse((await readFile(fixturePath,'utf8')).trim().split('\n').at(-1)!)
assert(/^USR-CC11C-[A-Z0-9]+$/.test(fixture.actor));assert(fixture.root==='/home/brad/.local/state/computable-cc-5192/data/worktrees/main')
const h=await recordHarness(fixture.root)
try{
 const config=parse(await readFile(configPath,'utf8'));h.ctx.storageService=new StorageService(config.storageDevices)
 const service=new SequenceService(h.ctx,fixture.actor),set=await readConservationSet(service,h.ctx,regionSetId)
 assert(set.payload.studyId===fixture.studyId)
 const seq=await service.save({kind:'sequence',id:'SEQ-CC11C-DEPENDENT-'+fixture.actor,label:'Explicit synthetic region descendant',residues:'ACGT',alphabet:'dna',topology:'linear',links:{studyId:fixture.studyId},derivedFromRevisionRef:set.payload.regions[0],keywords:['manual annotation retained']},'https://computable-lab.com/schema/bio/sequence.schema.yaml')
 const oligo=await service.apply({operation:'save_oligo',requestId:'fixture-dependent',oligo:{kind:'oligo-spec',id:'OLIGO-CC11C-DEPENDENT-'+fixture.actor,label:'Synthetic manually reviewed oligo',sequenceRef:await service.pin({id:seq.recordId}),modifications:[{position:'5-prime',label:'FAM',role:'reporter'}],keywords:['retain this manual annotation']}})
 const unrelated=await service.apply({operation:'save_sequence',requestId:'fixture-independent',sequence:{label:'Independent manual sequence',residues:'AAAA',alphabet:'dna',topology:'linear',links:{studyId:fixture.studyId}}})
 console.log(JSON.stringify({oligoId:oligo.recordId,unrelatedId:unrelated.recordId}))
}finally{await h.close()}
