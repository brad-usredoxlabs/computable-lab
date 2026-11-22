import {useSearchParams} from 'react-router-dom'

/** URL state selects a view only. No controller mutation or engine request. */
export function useJourneyPosition(mapId:string){
  const [params,setParams]=useSearchParams()
  const viewedStepId=params.get('journeyMap')===mapId?params.get('journeyStep'):null
  const onView=(stepId:string|null)=>setParams(previous=>{
    const next=new URLSearchParams(previous)
    if(stepId){next.set('journeyMap',mapId);next.set('journeyStep',stepId)}
    else {next.delete('journeyMap');next.delete('journeyStep')}
    return next
  },{replace:true,preventScrollReset:true})
  return {viewedStepId,onView}
}
