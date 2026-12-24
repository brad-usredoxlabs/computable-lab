import { AsyncLocalStorage } from 'node:async_hooks'
import type { InferenceConfig } from '../config/types.js'
import type { PromptSink } from './promptInspection.js'
import { inspectRequest } from './promptInspection.js'
import type { CompletionRequest, StreamChunk } from './types.js'

export interface DiagnosticSink {
  onLocalModelOutput?: (text: string) => void
  onPromptInspection?: PromptSink
}
const scope = new AsyncLocalStorage<{
  sink: DiagnosticSink
  turn: string
  calls: number
  validation?: (message: string) => void
}>()

export function withInferenceDiagnostics<T>(sink: DiagnosticSink, turn: string, work: () => T): T {
  return scope.run({ sink, turn, calls: 0 }, work)
}

export function localOutputEnabled(config: InferenceConfig) {
  return config.liveQwenOutput && config.provider === 'openai-compatible' && /^qwen/i.test(config.model)
}
export function canInspectPrompts(actor: string) {
  return !!process.env.CL_PROMPT_INSPECTORS?.split(',').some((id) => id.trim() === actor)
}

// Some local servers buffer every delta (including reasoning) until they can
// validate JSON. These text collectors already parse and validate the result.
// Preserve strict schema requests, other providers and unobserved calls.
export function streamingRequest(config: InferenceConfig, request: CompletionRequest): CompletionRequest {
  if (
    !scope.getStore()?.sink.onLocalModelOutput ||
    !localOutputEnabled(config) ||
    request.response_format?.type !== 'json_object' ||
    request.tools?.length
  )
    return request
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

// Diagnostic data goes only to the current connection or a private, short-lived job buffer.
export function observeCompletion(config: InferenceConfig, request: CompletionRequest, stage: string) {
  const context = scope.getStore()
  const output = context?.sink.onLocalModelOutput
  if (context) delete context.validation
  if (!context || !output || !localOutputEnabled(config)) return
  const label = context.turn + ' · ' + stage + ' · call ' + ++context.calls
  inspectRequest(request, context.sink.onPromptInspection, label)
  const observer = traceOutput(output, label)
  context.validation = observer.diagnostic
  return observer
}

export function traceOutput(output: (text: string) => void, label: string) {
  function send(text: string) {
    try {
      output(text)
    } catch {
      /* A disconnected observer cannot fail the operation. */
    }
  }
  send('\n── ' + label + ' ──\n')
  let section = ''
  let sawReasoning = false
  function display(name: string, value: unknown) {
    if (typeof value !== 'string' || !value) return
    send(section === name ? value : '\n── ' + name + ' ──\n' + value)
    section = name
  }
  return {
    chunk(chunk: StreamChunk) {
      const delta = chunk.choices?.[0]?.delta
      const reasoning = delta?.reasoning_content || delta?.reasoning
      if (reasoning) sawReasoning = true
      display('Thinking', reasoning)
      if (delta?.content !== reasoning) display('Response', delta?.content)
      if (Array.isArray(delta?.tool_calls))
        for (const [index, tool] of delta.tool_calls.entries()) {
          const number = (tool as { index?: number }).index ?? index
          display('Tool ' + (number + 1), tool.function?.name)
          display('Arguments ' + (number + 1), tool.function?.arguments)
        }
    },
    finish(ok: boolean) {
      if (!ok) send('\n── Stream interrupted ──\n')
      else if (!sawReasoning) send('\n── No reasoning stream received from the provider. ──\n')
    },
    diagnostic(message: string) {
      display('Validation', message + '\n')
    },
  }
}

export function reportValidation(message: string) {
  const ctx = scope.getStore()
  ctx?.validation?.(message)
}
