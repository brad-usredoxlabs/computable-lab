import { expect, it } from 'vitest'
import { guardedCompletion, thinkingAllowance, ReasoningGuard } from './reasoningGuard.js'
import type { CompletionRequest, StreamChunk } from './types.js'
const loop = 'repeat the same decision about an optional field '.repeat(90)
const chunk = (delta: object) => ({ choices: [{ delta }] }) as StreamChunk
it('reserves space for answers and varies the automatic budget by task', () => {
  expect(thinkingAllowance('interpret', 'short')).toBe(1024)
  expect(thinkingAllowance('interpret', 'x'.repeat(1900))).toBe(4096)
  expect(thinkingAllowance('repair', 'short')).toBe(512)
  expect(thinkingAllowance('explain', 'short', 1024)).toBe(512)
})
it('detects repeated phrases across split chunks but ignores distinct text', () => {
  const guard = new ReasoningGuard()
  expect(guard.push(Array.from({ length: 1024 }, (_, i) => String(i)).join(' '))).toBe(false)
  expect([...loop].some((c) => guard.push(c))).toBe(true)
})
it('closes the first stream before retrying once with thinking off', async () => {
  const calls: CompletionRequest[] = []
  let closed = false
  const client = {
    async *completeStream(req: CompletionRequest) {
      calls.push(req)
      if (calls.length === 1) {
        try {
          yield chunk({ reasoning_content: loop })
          throw Error('still running')
        } finally {
          closed = true
        }
      } else {
        expect(closed).toBe(true)
        yield chunk({ content: 'done' })
      }
    },
  }
  const out = []
  for await (const item of guardedCompletion(
    client,
    { model: 'm', messages: [], reasoning_budget_tokens: 256 },
    () => {},
  ))
    out.push(item)
  expect(calls).toHaveLength(2)
  expect(calls[1]?.enableThinking).toBe(false)
  expect(calls[1]?.reasoning_budget_tokens).toBeUndefined()
  expect(out).toEqual([chunk({ content: 'done' })])
})
it('does not retry after any visible answer or tool call', async () => {
  const client = {
    async *completeStream() {
      yield chunk({ content: 'visible' })
      yield chunk({ reasoning_content: loop })
    },
  }
  for await (const item of guardedCompletion(client, { model: 'm', messages: [] }, () => {
    throw Error('retried')
  }))
    expect(item).toBeTruthy()
})
