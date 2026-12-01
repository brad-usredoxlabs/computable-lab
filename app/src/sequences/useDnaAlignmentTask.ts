import {useCallback,useEffect,useRef,useState} from 'react'
import {useAgentTask} from '../agent/AgentTaskProvider'
import {agentTaskApi} from '../shared/api/agentTaskClient'
import {sequenceApi} from './api'
import type {NativeCompilation} from './nativeDraft'
import type {AgentTaskView,TaskReview} from '../types/agentTask'

type Fields=Record<string,any>
type Source={fasta:string;sourceRows:any[]}
const actionOf=(view:AgentTaskView|null|undefined)=>{const task=view?.state.tasks.find(t=>t.taskId===view.state.activeTaskId);return task?.actions.find(a=>a.actionId===task.currentActionId)}

/** Debounced browser edits are flushed before native actions. The server owns
 * review/execution receipts; another device's edits never replace dirty fields. */
export function useDnaAlignmentTask(studyId:string,inspection=false){
  const task=useAgentTask(),action=actionOf(task?.view),owned=!inspection&&action?.adapterId==='dna-alignment'&&action.input.studyId===studyId
  const interaction=owned?task?.interaction:undefined
  const current=useRef({task,interaction});current.current={task,interaction}
  const [snapshot,setSnapshot]=useState<{fields:Fields;source:Source;review:NativeCompilation|null;key:string}|null>(null)
  const [pendingFields,setPendingFields]=useState<Fields>({}),[error,setError]=useState('')
  const edits=useRef<{fields:Fields;source?:Source}>({fields:{}}),timer=useRef<ReturnType<typeof setTimeout>>(),dirty=useRef(false),chain=useRef<Promise<void>>(Promise.resolve())
  const flush=useCallback(async()=>{
    clearTimeout(timer.current)
    const batch=edits.current;if(!Object.keys(batch.fields).length&&!batch.source){await chain.current;return}
    edits.current={fields:{}}
    const owner=current.current
    if(!owner.interaction||!owner.task)return
    const write=chain.current.then(()=>{if(current.current.interaction?.actionId!==owner.interaction?.actionId)throw new Error('The analysis action changed before its edits could be saved.');return owner.task!.update(values=>({...values,fields:{...(values.fields as Fields??{}),...batch.fields},...(batch.source?{source:batch.source}:{})}))})
    chain.current=write.catch(()=>{})
    try{await write;dirty.current=Boolean(Object.keys(edits.current.fields).length||edits.current.source);setPendingFields({...edits.current.fields});setError('')}
    catch(cause){edits.current={fields:{...batch.fields,...edits.current.fields},...(edits.current.source?{source:edits.current.source}:batch.source?{source:batch.source}:{})};setError((cause as Error).message);throw cause}
  },[])
  useEffect(()=>owned?task?.registerWorkingFlush?.(flush):undefined,[owned,task?.registerWorkingFlush,flush])
  const patch=useCallback((fields:Fields={},source?:Source)=>{
    if(!current.current.interaction)return
    current.current.task!.beginEdit();dirty.current=true
    edits.current={fields:{...edits.current.fields,...fields},...(source?{source}:edits.current.source?{source:edits.current.source}:{})}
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
    void Promise.all([
      sequenceApi<Source>(`/task-source/${encodeURIComponent(interaction.conversationId)}`),
      action!.review?agentTaskApi.nativeReview(interaction.conversationId):Promise.resolve(null),
    ]).then(([source,review])=>{
      if(active&&!dirty.current)setSnapshot({fields:values.fields as Fields??{},source,review:review as unknown as NativeCompilation|null,key:identity+':'+revision})
    }).catch(cause=>{if(active)setError((cause as Error).message)})
    return()=>{active=false}
  },[identity,revision]) // Field hydration follows server action revisions, never chat tokens.
  const compile=useCallback(async(body:{intent:Record<string,unknown>})=>{
    await flush();const owner=current.current;if(!owner.task||!owner.interaction)throw new Error('The DNA interaction is unavailable.')
    const view=await owner.task.refresh(),scope=owner.interaction
    if(!view)throw new Error('Reload the original DNA task.')
    const result=await agentTaskApi.compileReview(scope.conversationId,{taskId:scope.taskId,actionId:scope.actionId,expectedRevision:view.state.revision,intent:body.intent})
    owner.task.observe(result.view)
    return result.compiled as unknown as NativeCompilation
  },[flush])
  const accept=useCallback(async(review:TaskReview)=>{
    await flush();const owner=current.current;if(!owner.task||!owner.interaction)throw new Error('The DNA interaction is unavailable.')
    await owner.task.saveReview(review)
    const view=await owner.task.refresh(),saved=actionOf(view)?.workingValues.receipts as Array<{result:Record<string,any>}>|undefined
    return saved?.at(-1)?.result??{}
  },[flush])
  const reject=useCallback(async()=>{
    await flush();const owner=current.current;if(!owner.task||!owner.interaction)return
    const view=await owner.task.refresh();if(!view)return
    const result=await agentTaskApi.rejectReview(owner.interaction.conversationId,{taskId:owner.interaction.taskId,actionId:owner.interaction.actionId,expectedRevision:view.state.revision,workingValues:{}})
    owner.task.observe(result)
  },[flush])
  const run=useCallback(async(newAttempt:boolean)=>{await flush();if(!current.current.task)throw new Error('The DNA task is unavailable.');await current.current.task.saveInput({operation:'execute-mafft',...(newAttempt?{newAttempt:true}:{})})},[flush])
  const search=useCallback(async(query:string)=>{await flush();const owner=current.current;if(!owner.task||!owner.interaction)throw new Error('The original DNA task is unavailable.');const view=await owner.task.refresh();if(!view)return;owner.task.observe(await sequenceApi('/alignment/task/'+encodeURIComponent(owner.interaction.conversationId)+'/search',{taskId:owner.interaction.taskId,actionId:owner.interaction.actionId,expectedRevision:view.state.revision,query,filters:{}}))},[flush])
  return {workflow:action?.workflow,displayedAlignmentId:owned?action?.input.displayedAlignmentId as string|undefined:undefined,owned,ready:!owned||Boolean(snapshot),snapshot,fields:owned?{...(action?.workingValues.fields as Fields??{}),...pendingFields}:{},collection:owned?action?.workingValues.collection as Fields|undefined:undefined,execution:owned?action?.workingValues.execution as Fields|undefined:undefined,error,patch,flush,compile,accept,reject,run,search,searchRefs:action?.workingValues.searches??[],conversationId:task?.view?.state.conversationId,studyId}
}
