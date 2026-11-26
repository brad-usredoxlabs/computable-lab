import {useCallback,useEffect,useRef,useState} from 'react'
import {useAgentTask} from '../agent/AgentTaskProvider'
import {agentTaskApi} from '../shared/api/agentTaskClient'
import type {TaskReview} from '../types/agentTask'

/** The component edits its native action; the shared task controller owns save/recovery. */
export function useSequenceLibraryTask(){
 const controller=useAgentTask(),state=controller?.view?.state,task=state?.tasks.find(t=>t.taskId===(state.activeTaskId??state.tasks.at(-1)?.taskId));
 const candidate=task?.actions.find(a=>a.actionId===(task.currentActionId??task.actions.at(-1)?.actionId)),action=candidate?.adapterId==='sequence-library'?candidate:undefined;
 const owned=action?.adapterId==='sequence-library'&&task?.taskId===state?.activeTaskId;
 const [pending,setPending]=useState<Record<string,unknown>>({}),[error,setError]=useState('');
 const current=useRef(controller);current.current=controller;
 const edits=useRef<Record<string,unknown>>({}),timer=useRef<ReturnType<typeof setTimeout>>(),chain=useRef<Promise<void>>(Promise.resolve());
 const flush=useCallback(async()=>{
  clearTimeout(timer.current);const fields=edits.current;
  if(!Object.keys(fields).length){await chain.current;return}
  edits.current={};
  const owner=current.current,actionId=owner?.interaction?.actionId;
  const write=chain.current.then(()=>{if(!owner||current.current?.interaction?.actionId!==actionId)throw new Error('The library action changed before its fields could be saved.');return owner.update(values=>({...values,fields:{...(values.fields as Record<string,unknown>??{}),...fields}}))});
  chain.current=write.catch(()=>{});
  try{await write;setPending({...edits.current});setError('')}catch(cause){if(current.current?.interaction?.actionId!==actionId)throw cause;edits.current={...fields,...edits.current};setError((cause as Error).message);throw cause}
 },[]);
 useEffect(()=>owned?controller?.registerWorkingFlush?.(flush):undefined,[owned,controller?.registerWorkingFlush,flush]);
 const patch=useCallback((fields:Record<string,unknown>)=>{if(!current.current?.interaction)return;current.current.beginEdit();edits.current={...edits.current,...fields};setPending({...edits.current});clearTimeout(timer.current);timer.current=setTimeout(()=>void flush().catch(()=>{}),350)},[flush]);
 useEffect(()=>{const save=()=>void flush().catch(()=>{});window.addEventListener('pagehide',save);return()=>{window.removeEventListener('pagehide',save);clearTimeout(timer.current);save()}},[flush]);
 useEffect(()=>{edits.current={};setPending({});setError('')},[action?.actionId]);
 const scope=useCallback(async()=>{await flush();const view=await current.current?.refresh();if(!view?.state.activeTaskId)throw new Error('Reopen the active library curation.');const task=view.state.tasks.find(t=>t.taskId===view.state.activeTaskId)!;return {conversationId:view.state.conversationId,taskId:task.taskId,actionId:task.currentActionId!,expectedRevision:view.state.revision}},[flush]);
 const compile=useCallback(async(intent:Record<string,unknown>)=>{const {conversationId,...input}=await scope();const result=await agentTaskApi.compileReview(conversationId,{...input,intent});current.current?.observe(result.view);return result.compiled},[scope]);
 const accept=useCallback(async(review:TaskReview)=>{await flush();await current.current?.saveReview(review)},[flush]);
 const reject=useCallback(async()=>{const {conversationId,...input}=await scope();current.current?.observe(await agentTaskApi.rejectReview(conversationId,{...input,workingValues:{}}))},[scope]);
 return {controller,task,action,owned,fields:{...(action?.workingValues.fields as Record<string,unknown>??{}),...pending},patch,flush,scope,compile,accept,reject,error};
}
