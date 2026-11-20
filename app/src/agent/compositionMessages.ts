import type {ChatMessage} from '../types/ai'

/** A planned clarification has one interaction owner. Removing its typed card
 * must also remove the derived compatibility card, while retaining the prose. */
export function compositionMessages(messages:ChatMessage[],owned:ReadonlySet<string|undefined>):ChatMessage[]{
 if(!owned.size)return messages
 return messages.map(message=>{
  const remaining=message.clarificationRequests?.filter(request=>!owned.has(request.id))
  if(!remaining||remaining.length===message.clarificationRequests?.length)return message
  const {clarification:_legacy,...rest}=message
  return {...rest,clarificationRequests:remaining}
 })
}
