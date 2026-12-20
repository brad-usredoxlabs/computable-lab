/**
 * The run-attachment re-point after a realization commit is an
 * optimistic-concurrency PUT: the realization's own deck/fork commits can land
 * between reading the run and committing the re-point (the check-2-2 race),
 * which rolls the write back with a conflict and would strand the run on the
 * pre-fork version behind a manual-retry banner. The re-point therefore
 * re-reads the run and retries a bounded number of times; the banner's Retry
 * re-issues the re-point itself, not a mere refetch.
 */
import {describe,it,expect,vi} from 'vitest'
import {repointRunAttachment} from './repointRunAttachment'

const RUN='RUN-1'
const runRecord=(refId:string)=>({recordId:RUN,payload:{kind:'run',id:RUN,localProtocolRefs:[{kind:'record',type:'local-protocol',id:refId,label:'CellROX method'}]}})

describe('repointRunAttachment',()=>{
 it('re-reads the run and retries once when the first re-point hits a head conflict',async()=>{
  const updateRecord=vi.fn(async (_id:string,_payload:Record<string,unknown>):Promise<{recordId:string}>=>({recordId:RUN}))
   .mockRejectedValueOnce(new Error('RECORD_SAVE_FAILED: No changes were published. Repository head changed; review against a new committed snapshot.'))
   .mockResolvedValue({recordId:RUN})
  const getRecord=vi.fn(async()=>runRecord('LPR-old'))
  const result=await repointRunAttachment({getRecord,updateRecord} as never,RUN,'LPR-old',{id:'LPR-forked',revisionRef:{id:'REV-1'}})
  expect(result).toBeTruthy()
  expect(getRecord.mock.calls.length,'the retry re-reads the run so the refs carry the fresh head').toBe(2)
  expect(updateRecord.mock.calls.length).toBe(2)
  const refs=updateRecord.mock.calls[1][1].localProtocolRefs as Array<Record<string,unknown>>
  expect(refs[0].id,'the retry re-points at the forked bound method').toBe('LPR-forked')
  expect(refs[0].revisionRef).toEqual({id:'REV-1'})
 },30000)
 it('throws after the bounded attempts so the caller surfaces a visible failure',async()=>{
  const updateRecord=vi.fn(async (_id:string,_payload:Record<string,unknown>):Promise<never>=>{throw new Error('conflict')})
  const getRecord=vi.fn(async()=>runRecord('LPR-old'))
  await expect(repointRunAttachment({getRecord,updateRecord} as never,RUN,'LPR-old',{id:'LPR-forked'})).rejects.toThrow(/conflict/)
  expect(updateRecord.mock.calls.length,'the retry is bounded, not unbounded').toBe(2)
 },30000)
 it('preserves refs it does not own and adds no revisionRef when the fork carries none',async()=>{
  const updateRecord=vi.fn(async (_id:string,_payload:Record<string,unknown>):Promise<{recordId:string}>=>({recordId:RUN}))
  const getRecord=vi.fn(async()=>({recordId:RUN,payload:{kind:'run',id:RUN,localProtocolRefs:[
   {kind:'record',type:'local-protocol',id:'LPR-old'},
   {kind:'record',type:'universal-protocol',id:'UPRT-1',label:'universal'},
  ]}}))
  await repointRunAttachment({getRecord,updateRecord} as never,RUN,'LPR-old',{id:'LPR-forked'})
  const refs=updateRecord.mock.calls[0][1].localProtocolRefs
  // The re-point owns only the matched ref; the others pass through exactly
  // as protocolRefsOf read them (the pre-existing inline behavior, ported).
  expect(refs).toEqual([
   {kind:'record',type:'local-protocol',id:'LPR-forked'},
   {id:'UPRT-1',label:'universal'},
  ])
 },30000)
 it('returns null when the record is not a run, leaving the attachment untouched',async()=>{
  const updateRecord=vi.fn(async (_id:string,_payload:Record<string,unknown>):Promise<{recordId:string}>=>({recordId:RUN}))
  const getRecord=vi.fn(async()=>({recordId:'X-1',payload:{kind:'labware-definition',id:'X-1'}}))
  const result=await repointRunAttachment({getRecord,updateRecord} as never,RUN,'LPR-old',{id:'LPR-forked'})
  expect(result).toBeNull()
  expect(updateRecord.mock.calls.length).toBe(0)
 },30000)
})