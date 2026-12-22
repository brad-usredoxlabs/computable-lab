import {useLayoutEffect,useRef} from 'react'
import {useAgentTask} from './AgentTaskProvider'
import {useSurfaceChatSession} from './SurfaceChatSessionContext'

/** Acquisition owns read context for the same conversation. Scientific editor
 * mutation handlers are released while its surface is away. */
export function TaskSurfaceContext({summary,fields,standaloneRoute}:{summary:string;fields:Record<string,unknown>;standaloneRoute?:string}){
  const task=useAgentTask(),shared=useSurfaceChatSession(),owner=useRef(Symbol('task-surface')).current
  const binding=task?.view?.state.binding
  useLayoutEffect(()=>{
    if (!shared) return
    if (!binding || !task?.interaction) {
      // A standalone intake has no task owner. Publish read context only,
      // retaining the current conversation without editor callbacks.
      if (standaloneRoute && !task?.interaction) {
        shared.publish(owner, {...shared.binding, aiContext:{
          surface:'analysis', summary, surfaceContext:{...fields, route:standaloneRoute},
        }}, undefined, 0)
      } else shared.release(owner)
      return
    }
    shared.publish(owner,{endpoint:binding.endpoint,...(binding.scope?{scope:binding.scope}:{}),aiContext:{surface:'analysis',summary,surfaceContext:{...fields,agentTask:{conversationId:task.interaction.conversationId,taskId:task.interaction.taskId,actionId:task.interaction.actionId}}}},undefined,2)
  })
  useLayoutEffect(()=>()=>shared?.release(owner),[shared?.release,owner])
  return null
}
