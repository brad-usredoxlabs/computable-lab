import { useCallback, useEffect, useRef } from 'react'
import type { AgentTaskView } from '../types/agentTask'
import { request } from '../shared/api/client'

/** Only a committed conversation revision crosses this boundary. */
export function useNextChatWarm(
  state: AgentTaskView['state'] | undefined,
  thread: string | undefined,
  thinking: boolean,
  settled: boolean,
) {
  const id = settled && thread && state?.binding?.threadId === thread ? state.conversationId : undefined
  const revision = state?.revision
  const sent = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const ref = useRef<string | undefined>(undefined)
  const activity = useCallback(() => {
    if (!id || revision === undefined || sent.current || document.hidden) return
    const body = JSON.stringify({ conversationId: id, revision, ...(thinking ? { thinking: true } : {}) })
    sent.current = true
    ref.current = body
    void request('/ai/chat/warm', { method: 'POST', body }).catch(() => {})
  }, [id, revision, thinking])
  const cancel = useCallback(() => {
    clearTimeout(timer.current)
    const body = ref.current
    ref.current = undefined
    if (body) void request('/ai/chat/warm/cancel', { method: 'POST', body }).catch(() => {})
  }, [])
  useEffect(() => {
    sent.current = false
    if (!id) return
    timer.current = setTimeout(activity, 250)
    return cancel
  }, [id, revision, activity, cancel])
  return { activity, cancel }
}
