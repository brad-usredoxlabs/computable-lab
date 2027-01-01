import {useCallback,useRef} from 'react'
import {useAgentTask} from '../agent/AgentTaskProvider'
import type {WorkstateAdapter} from '../shared/ai/useWorkstateProposalFlow'

/** The scientist's explicit board action uses the same actor-bound native
 * compiler and save transport as AI review, without a redundant second gate. */
export function useTaskDecision(adapter:WorkstateAdapter){
  const task=useAgentTask()
  const pending=useRef<{key:string;promise:ReturnType<NonNullable<typeof task>['draftTransport']['accept']>}|null>(null)
  return useCallback((intent:Record<string,unknown>)=>{
    if(!task)throw new Error('The original scientific task is unavailable.')
    const key=JSON.stringify(intent)
    if(pending.current){if(pending.current.key===key)return pending.current.promise;throw new Error('Finish saving the current scientific decision first.')}
    const promise=(async()=>{
      await task.flushWorkingEdits();const compiled=await task.draftTransport.compile({adapter,intent})
      if(!compiled.canAccept)throw new Error(compiled.diagnostics.map(item=>item.message).join('\n')||'Review the missing scientific inputs.')
      return task.draftTransport.accept({draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash})
    })().finally(()=>{pending.current=null})
    pending.current={key,promise};return promise
  },[adapter,task?.draftTransport])
}
