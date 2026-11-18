import type { CompletionRequest, InferenceClient } from './types.js';

/** Collect an answer using the inference client's existing idle-timeout
 * stream. Reasoning echoes are transport progress, never answer JSON. */
export async function completionText(client: InferenceClient, request: CompletionRequest) {
  let content = '';
  let finishReason: string | null = null;
  for await (const chunk of client.completeStream(request)) {
    const choice = chunk.choices?.[0];
    const delta = choice?.delta as Record<string, unknown> | undefined;
    const reasoning = [delta?.reasoning, delta?.reasoning_content].find(value => typeof value === 'string' && value.length);
    if (typeof delta?.content === 'string' && delta.content !== reasoning) content += delta.content;
    if (choice?.finish_reason) finishReason = choice.finish_reason;
  }
  return { content, finishReason };
}
