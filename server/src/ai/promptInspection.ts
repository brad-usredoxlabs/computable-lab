import { promptAccounting } from './universalPrompt.js'
import type { CompletionRequest } from './types.js'

export type PromptPart = { source: string; text: string }
export type PromptFrame =
  | { id: string; stage: string; body: string; accounting?: NonNullable<ReturnType<typeof promptAccounting>>; sections: {source:string; path:string; start:number; end:number}[] }
  | { id: string; promptTokens: number }
export type PromptSink = (frame: PromptFrame) => void

// Keep observers off the wire, the prefix cache and the conversation history.
const observers = new WeakMap<CompletionRequest, { send: PromptSink; stage: string; parts: Map<number,PromptPart[]>; id?:string }>()
export function inspectRequest(request:CompletionRequest, send:PromptSink|undefined, stage:string, parts=new Map<number,PromptPart[]>()) {
  if (send) observers.set(request,{send,stage,parts})
  return request
}

// Match only ordered, verbatim spans of the final message. If a later
// transformation rewrote it, show the whole message without guessing.
export function captureRequest(request:CompletionRequest, body:string) {
  const observer=observers.get(request)
  if (!observer) return
  try {
    const id=crypto.randomUUID()
    observer.id=id
    const wire=JSON.parse(body) as CompletionRequest
    const sections:Extract<PromptFrame,{body:string}>['sections']=[]
    wire.messages.forEach((m,i)=>{
      const path='messages.'+i
      const content=typeof m.content==='string'?m.content:''
      if (!content || m.tool_calls?.length) {
        sections.push({path:path+'.json',source:m.role+' payload',start:0,end:JSON.stringify(m).length})
        return
      }
      const parts=observer.parts.get(i)
      let offset=0
      const spans=parts?.filter(p=>p.text).map(({source,text})=>{
        const start=content.indexOf(text,offset)
        offset=start+text.length
        return {path,source,start,end:offset}
      })
      if(spans?.length && spans.every((s,n)=>s.start>=0 && /^\s*(?:---)?\s*$/.test(content.slice(spans[n-1]?.end??0,s.start))) && offset===content.length)
        sections.push(...spans)
      else if(content) sections.push({path,source:m.role+' message',start:0,end:content.length})
    })
    wire.tools?.forEach((tool,i)=>sections.push({path:'tools.'+i,source:'Tool · '+tool.function.name,start:0,end:JSON.stringify(tool).length}))
    const accounting=promptAccounting(body,wire)
    observer.send({id,stage:observer.stage,body,sections,...(accounting?{accounting}:{})})
  } catch { /* Inspection must never interrupt inference. */ }
}

export function captureUsage(request:CompletionRequest,promptTokens:number|undefined) {
  const observer=observers.get(request)
  if(observer?.id && promptTokens!==undefined) {
    try { observer.send({id:observer.id,promptTokens}) } catch { /* disconnected */ }
  }
}
