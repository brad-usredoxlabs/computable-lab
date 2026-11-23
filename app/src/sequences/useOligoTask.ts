import {useCallback,useEffect,useRef,useState} from 'react'
import {useAgentTask} from '../agent/AgentTaskProvider'
import {agentTaskApi} from '../shared/api/agentTaskClient'
import type {NativeCompilation} from './nativeDraft'
import type {AgentTaskView,TaskReview} from '../types/agentTask'

type Fields=Record<string,any>
const actionOf=(view:AgentTaskView|null|undefined)=>{const task=view?.state.tasks.find(t=>t.taskId===view.state.activeTaskId);return task?.actions.find(a=>a.actionId===task.currentActionId)}

/** Debounced browser edits are flushed before native actions. The server owns
 * review/execution receipts; another device's edits never replace dirty fields. */
export function useOligoTask(alignmentRunId:string,inspection=false,sourceActionId?:string){
  const controller=useAgentTask()
  const task=controller,action=actionOf(task?.view),owned=!inspection&&['oligo-comparison','oligo-intake'].includes(action?.adapterId??'')&&action?.input.alignmentRunId===alignmentRunId
  const interaction=owned?task?.interaction:undefined
  const current=useRef({task,interaction});current.current={task,interaction}
  const [snapshot,setSnapshot]=useState<{fields:Fields;review:NativeCompilation|null;key:string}|null>(null)
  const [pendingFields,setPendingFields]=useState<Fields>({}),[error,setError]=useState('')
  const edits=useRef<{fields:Fields}>({fields:{}}),timer=useRef<ReturnType<typeof setTimeout>>(),dirty=useRef(false),chain=useRef<Promise<void>>(Promise.resolve())
  const flush=useCallback(async()=>{
    clearTimeout(timer.current)
    const batch=edits.current;if(!Object.keys(batch.fields).length){await chain.current;return}
    edits.current={fields:{}}
    const owner=current.current
    if(!owner.interaction||!owner.task)return
    const write=chain.current.then(()=>owner.task!.update(values=>({...values,fields:{...(values.fields as Fields??{}),...batch.fields}})))
    chain.current=write.catch(()=>{})
    try{await write;dirty.current=Boolean(Object.keys(edits.current.fields).length);setPendingFields({...edits.current.fields});setError('')}
    catch(cause){edits.current={fields:{...batch.fields,...edits.current.fields}};setError((cause as Error).message);throw cause}
  },[])
  const patch=useCallback((fields:Fields={})=>{
    if(!current.current.interaction)return
    current.current.task!.beginEdit();dirty.current=true
    edits.current={fields:{...edits.current.fields,...fields}}
    setPendingFields(previous=>({...previous,...fields}));clearTimeout(timer.current)
    timer.current=setTimeout(()=>{void flush().catch(()=>{})},400)
  },[flush])
  const identity=interaction?`${interaction.conversationId}:${interaction.actionId}`:''
  useEffect(()=>{
    const save=()=>{void flush().catch(()=>{})}
    window.addEventListener('pagehide',save)
    return()=>{window.removeEventListener('pagehide',save);save()}
  },[flush])
  useEffect(()=>{setSnapshot(null);setPendingFields({});edits.current={fields:{}};dirty.current=false;setError('');return()=>clearTimeout(timer.current)},[identity])
  const revision=action?.revision
  useEffect(()=>{
    if(!interaction||!task||dirty.current)return
    let active=true
    const values=action!.workingValues
    void (action!.review?agentTaskApi.nativeReview(interaction.conversationId):Promise.resolve(null)).then(review=>{
      if(active&&!dirty.current)setSnapshot({fields:values.fields as Fields??{},review:review as unknown as NativeCompilation|null,key:identity+':'+revision})
    }).catch(cause=>{if(active)setError((cause as Error).message)})
    return()=>{active=false}
  },[identity,revision]) // Field hydration follows server action revisions, never chat tokens.
  const compile=useCallback(async(body:{intent:Record<string,unknown>})=>{
    await flush();const owner=current.current;if(!owner.task||!owner.interaction)throw new Error('The oligo interaction is unavailable.')
    const view=await owner.task.refresh(),scope=owner.interaction
    if(!view)throw new Error('Reload the original oligo task.')
    const result=await agentTaskApi.compileReview(scope.conversationId,{taskId:scope.taskId,actionId:scope.actionId,expectedRevision:view.state.revision,intent:body.intent})
    owner.task.observe(result.view)
    return result.compiled as unknown as NativeCompilation
  },[flush])
  const accept=useCallback(async(review:TaskReview)=>{
    await flush();const owner=current.current;if(!owner.task||!owner.interaction)throw new Error('The oligo interaction is unavailable.')
    const actionId=owner.interaction.actionId
    await owner.task.saveReview(review)
    const view=await owner.task.refresh()
    return view?.state.tasks.flatMap(task=>task.actions).find(action=>action.actionId===actionId)?.resolvedResult??{}
  },[flush])
  const reject=useCallback(async()=>{
    await flush();const owner=current.current;if(!owner.task||!owner.interaction)return
    const view=await owner.task.refresh();if(!view)return
    const result=await agentTaskApi.rejectReview(owner.interaction.conversationId,{taskId:owner.interaction.taskId,actionId:owner.interaction.actionId,expectedRevision:view.state.revision,workingValues:{}})
    owner.task.observe(result)
  },[flush])
  const run=useCallback(async(newAttempt=false)=>{await flush();if(!current.current.task)throw new Error('The comparison task is unavailable.');await current.current.task.saveInput({operation:'run-comparison',...(newAttempt?{newAttempt:true}:{})})},[flush])
  const save=useCallback(async(intent:Record<string,unknown>)=>{await flush();await current.current.task?.saveInput({operation:'save-oligo',intent})},[flush])
  const cancel=useCallback(async()=>{await flush();await current.current.task?.saveInput({operation:'cancel-intake'})},[flush])
  const add=useCallback(async(role:string)=>{await flush();await current.current.task?.dependency(role,'New oligo','oligo')},[flush])
  const completed=task?.view?.state.tasks.find(item=>item.taskId===task.view?.projection.taskId)
  const previous=completed?.actions.filter(item=>item.adapterId==='oligo-comparison'&&item.status==='consumed'&&item.input.alignmentRunId===alignmentRunId&&(!sourceActionId||item.actionId===sourceActionId)).at(-1)
  const canRevise=Boolean(previous)&&(!task?.view?.state.activeTaskId&&completed?.status==='completed'||task?.view?.state.activeTaskId===completed?.taskId&&action?.status==='pending'&&!action?.parent&&!action?.revisionReturnTo&&!['queued','running','uncertain'].includes(String((action?.workingValues.execution as Fields|undefined)?.phase)))
  const revise=async()=>{
    if(!canRevise||!task?.view||!completed||!previous)throw new Error('Open the saved comparison in its original conversation to revise it.')
    const next=await agentTaskApi.revise(task.view.state.conversationId,{taskId:completed.taskId,actionId:previous.actionId,expectedRevision:task.view.state.revision})
    task.observe(next)
  }
  return {owned,ready:!owned||Boolean(snapshot),snapshot,fields:{...(action?.workingValues.fields as Fields??{}),...pendingFields},execution:action?.workingValues.execution as Fields|undefined,error,patch,flush,compile,accept,reject,run,save,cancel,add,revise,canRevise,child:action?.adapterId==='oligo-intake',status:action?.status}
}
