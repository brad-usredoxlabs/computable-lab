import {API_BASE,getCurrentUserId,getSessionToken} from '../../shared/api/base'
import {ApiError} from '../../shared/api/errors'

/** Explicit local download using the same actor/session identity as JSON API reads. */
export async function downloadGcReport(runId:string,reportId:string,format:'csv'|'json'|'html'|'md'){
 const headers:Record<string,string>={},actor=getCurrentUserId(),session=getSessionToken()
 if(actor)headers['x-user-id']=actor
 if(session)headers['x-cl-session']=session
 const response=await fetch(`${API_BASE}/runs/${encodeURIComponent(runId)}/gc-reports/${encodeURIComponent(reportId)}/download?format=${format}`,{headers,cache:'no-store'})
 if(!response.ok)throw await ApiError.fromResponse(response)
 const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement('a')
 link.href=url;link.download=reportId.replace(/[^A-Za-z0-9-]/g,'_')+'.'+format
 document.body.appendChild(link)
 try{link.click()}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}
}
