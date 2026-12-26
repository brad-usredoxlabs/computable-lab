import { observeCompletion, streamingRequest } from './inferenceDiagnostics.js'
import type { InferenceConfig } from '../config/types.js'
import type { CompletionRequest, InferenceClient } from './types.js'

/** Collect an answer using the inference client's existing idle-timeout
 * stream. Reasoning echoes are transport progress, never answer JSON. */
export async function completionText(
  client: InferenceClient,
  request: CompletionRequest,
  config: InferenceConfig,
  stage: string,
) {
  const wire = streamingRequest(config, request)
  const observer = observeCompletion(config, wire, stage)
  let completed = false
  let content = ''
  let finishReason: string | null = null
  try {
    for await (const chunk of client.completeStream(wire)) {
      observer?.chunk(chunk)
      const choice = chunk.choices?.[0]
      const delta = choice?.delta as Record<string, unknown> | undefined
      const reasoning = [delta?.reasoning, delta?.reasoning_content].find(
        (value) => typeof value === 'string' && value.length,
      )
      if (typeof delta?.content === 'string' && delta.content !== reasoning) content += delta.content
      if (choice?.delta?.tool_calls?.length) finishReason = 'tool_calls'
      if (choice?.finish_reason && finishReason !== 'tool_calls') finishReason = choice.finish_reason
    }
    completed = true
    return { content, finishReason, diagnostic: observer?.diagnostic }
  } finally {
    observer?.finish(completed)
  }
}
