import { act, renderHook } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SurfaceChat } from './useOwnedSurfaceChat'
import { useNavigationContinuation } from './useNavigationContinuation'

const request = {path:'/runs/RUN-1?mode=plan', editor:false, instruction:'Summarize this.', intendedUse:'design'}
function setup() {
  vi.useFakeTimers()
  const sendPrompt = vi.fn()
  const runtime = {current: {chat:{sendPrompt, threadId:'thread'}, flow:{card:null}} as unknown as SurfaceChat}
  const hook = renderHook(({ready, search}) => {
    const [text, setText] = useState('')
    const destination = useRef<string>()
    const start = useNavigationContinuation({
      pathname:'/runs/RUN-1', search, ready, runtime,
      options:{endpoint:'browser', aiContext:{surface:'analysis', summary:'', surfaceContext:{}}},
    }, setText, destination)
    return {start, text}
  }, {initialProps:{ready:false, search:'?mode=plan'}})
  act(() => hook.result.current.start(request))
  return {...hook, sendPrompt, runtime}
}
afterEach(() => {vi.useRealTimers()})

it('waits for the destination thread and sends exactly once with the selected intent', () => {
  const {rerender, sendPrompt} = setup()
  act(() => vi.advanceTimersByTime(300))
  expect(sendPrompt).not.toHaveBeenCalled()
  rerender({ready:true, search:'?mode=plan&ws=anything'})
  act(() => vi.advanceTimersByTime(16000))
  expect(sendPrompt).toHaveBeenCalledTimes(1)
  expect(sendPrompt).toHaveBeenCalledWith(request.instruction, undefined, {fromNavigation:true, intendedUse:'design'})
})

it.each(['timeout','route change','pending preview'])('restores the unsent instruction on %s', reason => {
  const {result, rerender, sendPrompt, runtime} = setup()
  if (reason === 'pending preview') runtime.current.chat.previewEvents = [{} as never]
  rerender({ready:reason !== 'timeout', search:reason === 'route change' ? '?mode=execute' : '?mode=plan'})
  act(() => vi.advanceTimersByTime(16000))
  expect(sendPrompt).not.toHaveBeenCalled()
  expect(result.current.text).toBe(request.instruction)
})

it('cancels the old request on a new command', () => {
  const {result, rerender, sendPrompt} = setup()
  act(() => result.current.start())
  rerender({ready:true, search:'?mode=plan'})
  act(() => vi.advanceTimersByTime(16000))
  expect(sendPrompt).not.toHaveBeenCalled()
})
