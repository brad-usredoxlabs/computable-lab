import {expect,it} from 'vitest'
import {matchingReview} from './matchingReview.js'
import type {AgentTaskState} from './types.js'

function fixture() {
  const scope={actor:'user',binding:{scope:'run',threadId:'thread'},activeTaskId:'task'}
  const checkpoint={originRecordRevisions:[{record_id:'run',revision:'v1'}]}
  const question={kind:'material',query:'blue dye',id:'q',pendingCheckpoint:checkpoint,
    journey:{doors:[{surface:'search',capabilityRef:'find'}]}}
  const task={taskId:'task',prompt:'implement step 4',context:{}}
  const current={...scope,tasks:[{...task,status:'active',turns:[{delivery:{result:{clarificationRequests:[question]}}}]}]}
  const review={actionId:'a',status:'pending',review:{draftId:'review'},surfaceId:'search',capabilityId:'find',
    input:{checkpoint:structuredClone(checkpoint),requestId:'q',query:'Blue Dye'},workingValues:{vendorCandidate:{title:'Candidate'}}}
  const previous={...scope,binding:{...scope.binding},tasks:[{...task,status:'waiting',currentActionId:'a',actions:[review]}]}
  return {previous,review,match:()=>matchingReview(current as unknown as AgentTaskState,previous as unknown as AgentTaskState,'q')}
}
it('identifies an unfinished review for the same request without selecting it',()=>{
  const {match,review}=fixture()
  expect(match()).toEqual({title:'Candidate'})
  review.status='consumed'
  expect(match()).toBeUndefined()
})
it.each(['thread','actor','revision','query','instruction'])('rejects a different %s',key=>{
  const {previous,review,match}=fixture()
  if(key==='thread') previous.binding.threadId='other'
  if(key==='actor') previous.actor='other'
  if(key==='revision') review.input.checkpoint.originRecordRevisions[0]!.revision='v2'
  if(key==='query') review.input.query='orange'
  if(key==='instruction') previous.tasks[0]!.prompt='implement step 6'
  expect(match()).toBeUndefined()
})
