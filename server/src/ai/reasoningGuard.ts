import type { JobKind } from './inferenceJob.js'
import type { CompletionRequest, InferenceClient, StreamChunk } from './types.js'

// The prompt here is the scientist's request, excluding retrieved context and instructions.
export function thinkingAllowance(kind: JobKind, prompt: string, limit?: number) {
  const target =
    kind === 'repair' || kind === 'clarify'
      ? 512
      : kind === 'explain'
        ? 4096
        : kind === 'revise'
          ? 1024
          : prompt.length <= 200
            ? 1024
            : prompt.length <= 1200
              ? 2048
              : 4096
  return limit && limit > 0 ? Math.min(target, Math.max(1, Math.floor(limit / 2))) : target
}

// Measure repeated phrases across disjoint windows, independent of transport chunk boundaries.
// Keep only hashed phrases and the current window. Never use reasoning as an answer or retry input.
export class ReasoningGuard {
  private tail = ''
  private words: string[] = []
  private history: Set<number>[] = []
  private repeats = 0
  push(text: string) {
    const parts = (this.tail + text).toLowerCase().split(/[^\p{L}\p{N}]+/u)
    this.tail = (parts.pop() ?? '').slice(-100)
    for (const part of parts) {
      if (!part) continue
      this.words.push(part)
      if (this.words.length < 128) continue
      const phrases = new Set<number>()
      for (let i = 0; i <= this.words.length - 5; i++) {
        let h = 0
        for (const c of this.words.slice(i, i + 5).join(' ')) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0
        phrases.add(h)
      }
      const known = [...phrases].filter((h) => this.history.some((window) => window.has(h))).length
      this.repeats = known >= phrases.size * 0.55 ? this.repeats + 1 : 0
      this.history.push(phrases)
      if (this.history.length > 8) this.history.shift()
      this.words = []
      if (this.repeats >= 2) return true
    }
    return false
  }
}

export async function* guardedCompletion(
  client: Pick<InferenceClient, 'completeStream'>,
  request: CompletionRequest,
  onRetry: () => void,
): AsyncGenerator<StreamChunk> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const guard = new ReasoningGuard()
    let loop = false
    let started = false
    for await (const chunk of client.completeStream(request)) {
      const delta = chunk.choices?.[0]?.delta
      if (delta?.content || delta?.tool_calls?.length) started = true
      const reasoning = delta?.reasoning_content || delta?.reasoning
      if (!started && reasoning && guard.push(reasoning)) {
        loop = true
        break
      }
      yield chunk
    }
    if (!loop) return
    if (attempt || request.enableThinking === false)
      throw new Error('Repeated reasoning stopped. No answer or tool call was produced.')
    onRetry()
    const { reasoning_budget_tokens: _budget, ...rest } = request
    request = {
      ...rest,
      enableThinking: false,
      chat_template_kwargs: { ...rest.chat_template_kwargs, enable_thinking: false },
    }
  }
}
