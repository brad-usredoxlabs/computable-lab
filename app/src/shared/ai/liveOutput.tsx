import { ScientificMarkdown } from './ScientificMarkdown'
import { clearPromptFrames } from './PromptInspector'
import { copyPlainText } from '../copyPlainText'
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'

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
  clearPromptFrames()
  if (!buffers.size) return
  buffers.clear()
  notify()
}

export function LiveModelOutput({ id, streaming }: { id: string, streaming?: boolean }) {
  const text = useSyncExternalStore(subscribe, () => buffers.get(id))
  return <ModelOutput text={text} snapshot={() => buffers.get(id)} streaming={!!streaming} retention="until next message" key={id}/>
}

export function ModelOutput({text, snapshot, streaming, retention}:{
  text?:string; snapshot:()=>string|undefined; streaming:boolean; retention:string
}) {
  const body = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [formatted, setFormatted] = useState(false)
  useLayoutEffect(() => {
    if (body.current && follow.current) body.current.scrollTop = body.current.scrollHeight
  }, [text, formatted])
  if (!text) return null
  return <details open style={{ marginBlock: '0.5rem' }}>
    <summary style={{ cursor: 'pointer' }}>Model output · {streaming ? 'live' : retention}</summary>
    <button type="button" onClick={() => setFormatted(value => !value)}>{formatted ? 'Show raw output' : 'Show formatted output'}</button>
    <CopyOutput read={snapshot} streaming={streaming} />
    <div ref={body} aria-live="off" style={{
      userSelect: 'text', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', overflowY: 'auto',
      maxHeight: '14rem', fontSize: '0.9em', padding: '0.5rem', borderLeft: '2px solid currentColor',
    }} onScroll={({ currentTarget: el }) => {
      follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
    }}>{formatted ? <ScientificMarkdown text={text} streaming={streaming}/> : text}</div>
  </details>
}

function CopyOutput({ read, streaming }: { read: ()=>string|undefined, streaming: boolean }) {
  const [status, setStatus] = useState('')
  const [manual, setManual] = useState('')
  async function copy() {
    // Include fragments that arrived since the last batched render.
    const snapshot = read()
    if (!snapshot) return
    const copied = await copyPlainText(snapshot)
    if (!read()) return
    setManual(copied ? '' : snapshot)
    setStatus(copied ? (streaming ? 'Copied output so far.' : 'Output copied.') : 'Select and copy the text below.')
  }
  return <>
    <div className="chat-log-message-actions">
      <button type="button" onClick={() => void copy()}>Copy output</button>
      <span role="status">{status}</span>
    </div>
    {manual && <textarea aria-label="Model output to copy" readOnly rows={6} style={{width:'100%'}}
      value={manual} onFocus={event => event.currentTarget.select()} />}
  </>
}
