import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'

// ESSENTIAL DEBUGGING FEATURE — preserve the full local Qwen transcript.
// Users compare distant passages to spot loops. Keep the beginning readable
// during generation and after completion until the next request. A rolling
// tail, repetition score or progress indicator alone loses that evidence.
// Keep ephemeral provider output off the message object, including while a
// chat export is taken. Batch rendering independently of inference speed.
const buffers = new Map<string, string>()
const subscribers = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined
function notify() {
  subscribers.forEach(listener => listener())
}
function subscribe(listener: () => void) {
  subscribers.add(listener)
  return () => { subscribers.delete(listener) }
}
export function appendLiveOutput(id: string, fragment: string) {
  buffers.set(id, (buffers.get(id) ?? '') + fragment)
  if (!timer) timer = setTimeout(() => {
    timer = undefined
    notify()
  }, 120)
}
export function clearLiveOutput() {
  if (!buffers.size) return
  buffers.clear()
  notify()
}

export function LiveModelOutput({ id, streaming }: { id: string, streaming?: boolean }) {
  const text = useSyncExternalStore(subscribe, () => buffers.get(id))
  const body = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useLayoutEffect(() => {
    if (body.current && follow.current) body.current.scrollTop = body.current.scrollHeight
  }, [text])
  if (!text) return null
  return <details open style={{ marginBlock: '0.5rem' }}>
    <summary style={{ cursor: 'pointer' }}>Qwen output · {streaming ? 'live' : 'until next message'}</summary>
    <div ref={body} aria-live="off" style={{
      whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', overflowY: 'auto',
      maxHeight: '14rem', fontSize: '0.9em', padding: '0.5rem', borderLeft: '2px solid currentColor',
    }} onScroll={({ currentTarget: el }) => {
      follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
    }}>{text}</div>
  </details>
}
