import { getCurrentUserId } from './base'
import { request } from './client'
import type { TaskInteraction } from '../../types/agentTask'
import type { ProductExtraction } from '../../types/vendorProductIntake'

type Target = {labwareDraft?:true;url:string; task?:TaskInteraction}
type Status = {status:'running';stage:string;elapsed:number}|{status:'ready';result:ProductExtraction}|{status:'failed';error:string}
type Notice = {draftUrl?:string;key:string;route:string;message:string;user:string|null;done:boolean}
let notices:Notice[]=[]
const watching=new Map<string,symbol>()
const listeners=new Set<()=>void>()
export const subscribeJobs=(listener:()=>void)=>{listeners.add(listener);return ()=>{listeners.delete(listener)}}
export const productNotices=()=>notices
export function dismissJob(key:string){
  notices=notices.filter(n=>n.key!==key)
  listeners.forEach(fn=>fn())
}
export function jobKey({url,task,labwareDraft}:Target){
  return (labwareDraft?'cl.labware.product.':'cl.product.')+JSON.stringify([getCurrentUserId(),task?.conversationId,task?.taskId,task?.actionId,url])
}
export function pendingProductJob(target:Target){
  try{return sessionStorage.getItem(jobKey(target))}catch{return null}
}

// The API owns the work. The tab retains only the opaque job ID for reloads.
// Leaving the review detaches its consumer without cancelling the download.
export async function backgroundIntake(body:Target & {title:string;documentUrl?:string;upload?:unknown;pastedSource?:unknown},signal?:AbortSignal){
  const key=jobKey(body),user=getCurrentUserId(),route=location.pathname+location.search
  const watcher=Symbol()
  watching.set(key,watcher)
  const resumed=!body.documentUrl&&!body.upload&&!body.pastedSource&&pendingProductJob(body)
  let id:string|undefined
  try{
    id=resumed||(await request<{jobId:string}>('/vendor-product-intake',{
    method:'POST',headers:{Prefer:'respond-async'},body:JSON.stringify(body)
  })).jobId
    if(!id)throw new Error('Intake did not return a job ID.')
    if(watching.get(key)!==watcher)throw new Error('The review has moved to another request.')
  }catch(error){
    if(watching.get(key)===watcher)watching.delete(key)
    throw error
  }
  try{sessionStorage.setItem(key,id)}catch{/* The server still owns the job. */}
  const notify=(message:string,done=false,draftUrl?:string)=>{
    notices=[...notices.filter(n=>n.key!==key),{key,user,route,message,done,...(draftUrl?{draftUrl}:{})}]
    listeners.forEach(fn=>fn())
  }
  notify('Intake queued')
  try{
    for(;;){
      if(getCurrentUserId()!==user)throw new Error('Reopen the review as the original user.')
      const job=await request<Status>('/vendor-product-intake/jobs/'+encodeURIComponent(id),{signal:AbortSignal.timeout(20_000)})
      if(watching.get(key)!==watcher)throw new Error('The review has moved to another request.')
      if(job.status==='failed')throw new Error(job.error)
      if(job.status==='ready'){
        if(signal?.aborted)notify('Product review ready',true,body.labwareDraft?'/record/'+encodeURIComponent(job.result.extractionId):undefined)
        else dismissJob(key)
        return resumed?{...job.result,requiresReview:true}:job.result
      }
      notify(job.stage+' · '+job.elapsed+'s')
      await new Promise(resolve=>setTimeout(resolve,2000))
    }
  }catch(error){
    if(watching.get(key)!==watcher)throw error
    if(signal?.aborted)notify('Product intake needs attention',true)
    else dismissJob(key)
    throw error
  }finally{
    if(watching.get(key)===watcher){
      watching.delete(key)
      if(!signal?.aborted && pendingProductJob(body)===id)sessionStorage.removeItem(key)
    }
  }
}
