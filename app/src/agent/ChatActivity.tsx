import type {AiStreamEvent} from '../types/ai'

export function ChatActivity({events}:{events?:AiStreamEvent[]}) {
 const statuses=events?.flatMap(event=>event.type==='status'?[event.message]:[])??[]
 if(statuses.length<2)return null
 return <details className="chat-log__activity"><summary>Activity details</summary><ol>{statuses.map((message,index)=><li key={index}>{message}</li>)}</ol></details>
}
