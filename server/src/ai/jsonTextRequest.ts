import type { CompletionRequest } from './types.js'

export function jsonTextRequest(request: CompletionRequest): CompletionRequest {
  const { response_format, ...wire } = request
  const messages = [...request.messages]
  const first = messages[0]
  const instruction =
    'Return exactly one JSON object with the requested fields and types. Do not wrap the answer in Markdown or include any other text.'
  if (first?.role === 'system' && typeof first.content === 'string') {
    messages[0] = { ...first, content: first.content + '\n\n' + instruction }
  } else {
    messages.unshift({ role: 'system', content: instruction })
  }
  return { ...wire, messages }
}
