import {useAgentTask} from '../agent/AgentTaskProvider'
import {useEffect} from 'react'
import {useLocation,useNavigate} from 'react-router-dom'
import {journeyBoards} from './JourneyBoard'
import type {JourneyStep} from './JourneyMap'

export function focusJourneyBoard(id:string){
 const board=[...document.querySelectorAll<HTMLElement>('[data-journey-board]')].find(element=>element.dataset.journeyBoard===id)
 if(!board)return false
 if(board instanceof HTMLDetailsElement)board.open=true
 board.scrollIntoView?.({block:'start'});board.focus({preventScroll:true});return true
}
/** A view-only URL carries focus across mounting/loading of a native surface. */
export function useJourneyBoardNavigation(){
 const location=useLocation(),navigate=useNavigate(),controller=useAgentTask()
 useEffect(()=>{
  const id=new URLSearchParams(location.search).get('journeyBoard')
  if(!id||!journeyBoards.some(board=>board===id)||focusJourneyBoard(id))return
  const observer=new MutationObserver(()=>{if(focusJourneyBoard(id))observer.disconnect()})
  observer.observe(document.body,{subtree:true,childList:true})
  return()=>observer.disconnect()
 },[location.key,location.search])
 const open=(step:JourneyStep,fallback:string)=>{
  const url=new URL(step.href??fallback,window.location.origin)
  const current=new URLSearchParams(location.search)
  const sameOwner=url.pathname===location.pathname&&['agentConversation','agentTask','agentAction','agentInspect'].every(key=>!url.searchParams.has(key)||url.searchParams.get(key)===current.get(key))
  if(sameOwner&&step.board&&focusJourneyBoard(step.board))return
  if(step.board)url.searchParams.set('journeyBoard',step.board)
  navigate(url.pathname+url.search+url.hash)
 }
 return (step:JourneyStep,fallback:string)=>{if(!controller?.flushWorkingEdits){open(step,fallback);return}void controller.flushWorkingEdits().then(()=>open(step,fallback)).catch(error=>controller.reportError((error as Error).message))}
}
