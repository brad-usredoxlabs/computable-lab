import {useEffect,useState} from 'react';
import {request} from '../api/client';
import type {WorkflowBinding} from '../../../../server/src/agent-runtime/WorkflowAdmissionTypes';
import type {TaskAction} from '../../types/agentTask';
/** Reads the server-owned routing contract without starting or accepting work. */
export function useWorkflowAdmission(component:string,conversationId?:string,action?:TaskAction){
 const [value,setValue]=useState<{key:string;workflow:WorkflowBinding|null;error:string}|null>(null),key=JSON.stringify([component,conversationId,action?.actionId]);
 useEffect(()=>{if(action?.workflow)return;let live=true;
  const query=conversationId&&action?new URLSearchParams({conversationId,actionId:action.actionId}).toString():'';
  void request<{workflow:WorkflowBinding|null}>('/agent/workflows/'+encodeURIComponent(component)+(query?'?'+query:'')).then(result=>{if(!result.workflow)throw new Error('This workflow has no available version.');if(live)setValue({key,workflow:result.workflow,error:''})}).catch(cause=>{if(live)setValue({key,workflow:null,error:(cause as Error).message})});
  return()=>{live=false};
 },[key,action?.workflow]);
 return {workflow:action?.workflow??(value?.key===key?value.workflow:null),pending:!action?.workflow&&value?.key!==key,error:action?.workflow?'':value?.key===key?value.error:''};
}
