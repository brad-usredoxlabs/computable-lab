import type { AnchorHTMLAttributes } from 'react'
import { Link, useInRouterContext } from 'react-router-dom'
import {useAgentTask} from './AgentTaskProvider'

/** Journey doors change the working pane without reloading the conversation.
 * Isolated non-routed previews retain an ordinary, inspectable anchor. */
export function JourneyDoorLink({ href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  const routed = useInRouterContext()
  const task=useAgentTask()
  const onClick:AnchorHTMLAttributes<HTMLAnchorElement>['onClick']=event=>{
    props.onClick?.(event)
    if(!event.defaultPrevented&&task&&href&&new URL(href,window.location.origin).searchParams.has('taskAdapter')&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&event.button===0){event.preventDefault();void task.launch(href).catch(()=>{})}
  }
  return routed && href ? <Link to={href} {...props} onClick={onClick}/> : <a {...(href ? { href } : {})} {...props} onClick={onClick}/>
}
