import { useState, useSyncExternalStore } from 'react'
import type { PromptCapture, PromptFrame } from '../../types/ai'
import { copyPlainText } from '../copyPlainText'

// Connection-only diagnostics. Never attach request bodies to chat messages.
const captures = new Map<string, PromptCapture[]>()
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function receivePromptFrame(id: string, frame: PromptFrame) {
  const prior = captures.get(id) ?? []
  if ('body' in frame) captures.set(id, [...prior, frame])
  else if (prior.length) captures.set(id, prior.map(p => p.id === frame.id ? {...p, ...frame} : p))
  listeners.forEach(listener => listener())
}
export function clearPromptFrames() {
  captures.clear()
  listeners.forEach(listener => listener())
}

const readable = {whiteSpace:'pre-wrap', overflowWrap:'anywhere', maxHeight:'16rem', overflow:'auto', userSelect:'text'} as const

function RequestView({capture, index}: {capture:PromptCapture; index:number}) {
  const [status, setStatus] = useState('')
  const [manual, setManual] = useState('')
  const wire = JSON.parse(capture.body)
  const sections = capture.sections.map(section => {
    const [kind, position, format] = section.path.split('.')
    const item = wire[kind][Number(position)]
    const text:string = kind === 'tools' || format === 'json'
      ? JSON.stringify(item) : item.content.slice(section.start, section.end)
    return {...section, text, estimatedTokens:Math.ceil(text.length / 4)}
  })
  const estimate = sections.reduce((total, section) => total + section.estimatedTokens, 0)
  const copy = async (value:string) => {
    const ok = await copyPlainText(value)
    setManual(ok ? '' : value)
    setStatus(ok ? 'Copied.' : 'Select and copy the text below.')
  }
  return <details style={{marginBlock:'0.5rem'}}>
    <summary style={{cursor:'pointer'}}>
      {index+1} · {capture.stage} · {wire.model} · {capture.promptTokens ?? '≈'+estimate} prompt tokens
    </summary>
    <div className="chat-log-message-actions">
      <button type="button" onClick={() => void copy(capture.body)}>Copy request JSON</button>
      <button type="button" onClick={() => void copy(JSON.stringify({...capture,body:wire,sections},null,2))}>Copy diagnostics</button>
      <span role="status">{status}</span>
    </div>
    {manual && <textarea aria-label="Request to copy" readOnly value={manual} rows={5}
      style={{width:'100%'}} onFocus={e=>e.currentTarget.select()} />}
    {capture.accounting && <p>
      {capture.accounting.version} · <code title={capture.accounting.digest}>{capture.accounting.digest.slice(0,12)}</code>
      {' · '}{capture.accounting.requestBytes} bytes on wire · {capture.accounting.messagesBytes} message bytes
      {' '}({capture.accounting.systemBytes} bytes of system text) · {capture.accounting.toolsBytes} tool bytes
    </p>}
    <p>{capture.promptTokens == null ? 'Provider total unavailable.' : 'Total reported by the provider.'} Section estimates use four characters per token and exclude template overhead.</p>
    {sections.map((section, i) => <details key={i}>
      <summary style={{cursor:'pointer'}}>{section.source} · ≈{section.estimatedTokens} tokens</summary>
      <pre style={readable}>{section.text}</pre>
    </details>)}
    <details><summary>Full request body</summary><pre style={readable}>{JSON.stringify(wire,null,2)}</pre></details>
  </details>
}

export function PromptInspector({id}:{id:string}) {
  const entries = useSyncExternalStore(subscribe, () => captures.get(id))
  return <PromptList entries={entries} retention="until the next message"/>
}
export function PromptList({entries,retention}:{entries?:PromptCapture[];retention:string}) {
  const [open,setOpen] = useState(false)
  if (!entries?.length) return null
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary style={{cursor:'pointer'}}>Prompt inspector · {entries.length} {entries.length===1?'request':'requests'}</summary>
    <p>Available {retention}. Check for private lab data before sharing.</p>
    {open && entries.map((capture,index)=><RequestView key={capture.id} capture={capture} index={index}/>)}
  </details>
}
