import { v4 as uuidv4 } from 'uuid'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { API_BASE, getCurrentUserId, getSessionToken, setCurrentUserId } from '../shared/api/base'
import { apiClient } from '../shared/api/client'
import { ScientificMarkdown } from '../shared/ai/ScientificMarkdown'
import './PiChatPane.css'

type Message = {
  role: 'user' | 'assistant' | 'error' | 'tool' | 'note'
  text: string
  input?: string
  output?: string
  error?: boolean
}
type Chat = {
  busy: boolean
  review?: boolean
  version: number
  messages: Message[]
  failed?: boolean
  dialog?: { id: string; title: string; body: string; options: string[] }
}
const blank: Chat = { version: 0, busy: false, messages: [] }
const suggestions = [
  'SHOW OPERATIONS;',
  'Show my material inventory and check the links to vendor products.',
  'Find clofibrate in the local materials library.',
]
const tabKey = 'cl.pi.tab.' + (getCurrentUserId() ?? 'anonymous')

export function PiSwitch({ children }: { children: ReactNode }) {
  const [pi, setPi] = useState(() => sessionStorage.getItem('cl.pi.mode') !== 'classic')
  function choose(mode: boolean) {
    sessionStorage.setItem('cl.pi.mode', mode ? 'pi' : 'classic')
    setPi(mode)
  }
  return (
    <div className="pi-shell">
      <div className="pi-bar">
        <div className="pi-tabs" aria-label="Chat engine">
          <button aria-pressed={pi} onClick={() => choose(true)}>
            Pi-Lab
          </button>
          <button aria-pressed={!pi} onClick={() => choose(false)}>
            Classic
          </button>
        </div>
        <span>Sandbox</span>
      </div>
      {pi ? <PiChatPane /> : children}
    </div>
  )
}

function SignIn() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="pi-sign"
      onSubmit={async (e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        setBusy(true)
        try {
          const { userId } = await apiClient.login(String(data.get('user')), String(data.get('password')))
          setCurrentUserId(userId)
          sessionStorage.removeItem(tabKey)
          sessionStorage.removeItem('cl.pi.login')
          location.reload()
        } catch {
          setError('Sign-in failed. Check your lab username and password.')
          setBusy(false)
        }
      }}
    >
      <h2>Connect to Pi-Lab</h2>
      <p>Sign in with your lab account. This preview uses a separate copy of your lab records.</p>
      <label>
        Username
        <input
          required
          defaultValue={sessionStorage.getItem('cl.pi.login') || ''}
          onChange={(e) => sessionStorage.setItem('cl.pi.login', e.target.value)}
          autoComplete="username"
          name="user"
        />
      </label>
      <label>
        Password
        <input type="password" autoComplete="current-password" required name="password" />
      </label>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} className="pi-primary">
        {busy ? 'Connecting…' : 'Sign in'}
      </button>
    </form>
  )
}

function LabNote({ text }: { text: string }) {
  if (!text.startsWith('{')) return <>{text}</>
  try {
    const data = JSON.parse(text)
    if (!Array.isArray(data.writes) || typeof data.operation !== 'string' || typeof data.actor !== 'string')
      return <>{text}</>
    return (
      <div className="pi-writes">
        <div>
          Proposed {data.operation.toLowerCase()} · {data.actor}
        </div>
        {data.writes.map((write: Record<string, unknown>, i: number) => {
          const fields = (write.payload ?? write) as Record<string, unknown>
          const label = fields.name ?? fields.title ?? fields.kind ?? write.recordId
          return (
            <div key={i}>
              <strong>{String(label)}</strong>
              <div>{String(write.recordId ?? '')}</div>
              {Object.entries(fields).map(([k, v]) => (
                <div className="pi-field" key={k}>
                  <b>{k}</b>
                  <span>{typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v)}</span>
                </div>
              ))}
            </div>
          )
        })}
        {data.duplicates?.length > 0 && (
          <strong>{data.duplicates.length} potential duplicate(s). Check before saving.</strong>
        )}
        <details>
          <summary>Full review and dependencies</summary>
          <pre>{text}</pre>
        </details>
      </div>
    )
  } catch {
    return <>{text}</>
  }
}

function PiChatPane() {
  const token = getSessionToken()
  const [id] = useState(() => {
    const key = sessionStorage.getItem(tabKey) || uuidv4()
    sessionStorage.setItem(tabKey, key)
    return key
  })
  const [state, setState] = useState<Chat>(blank)
  const [text, setText] = useState(() => sessionStorage.getItem(id) || '')
  const [error, setError] = useState('')
  const [login, setLogin] = useState(!token)
  const [waiting, setWaiting] = useState(false)
  const [ready, setReady] = useState(false)
  const latest = useRef(0)
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  function draft(value: string) {
    setText(value)
    sessionStorage.setItem(id, value)
  }
  async function call(action: string, extra: Record<string, unknown> = {}) {
    const seq = ++latest.current
    if (action !== 'state') setWaiting(true)
    try {
      const res = await fetch(API_BASE + '/pi/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-pi-web': '1', 'x-cl-session': token ?? '' },
        body: JSON.stringify({
          id,
          action,
          deltaOnly: action === 'state' && state.busy,
          version: state.version,
          ...extra,
        }),
        signal: AbortSignal.timeout(15000),
      })
      if (seq !== latest.current) return
      if (res.status === 401) {
        setLogin(true)
        return
      }
      const data = await res.json()
      if (!res.ok) throw Error(data.message || 'Pi is unavailable.')
      if (seq !== latest.current) return
      if (action === 'ask' && extra.text === text) draft('')
      if (action === 'reset') draft('')
      setState(data.unchanged ? { ...state } : data)
      setReady(true)
      setError('')
    } catch (e) {
      if (seq === latest.current) setError(e instanceof Error ? e.message : 'Connection interrupted.')
    } finally {
      if (seq === latest.current) setWaiting(false)
    }
  }
  useEffect(() => {
    if (!login) void call('state')
    return () => {
      latest.current++
    }
  }, [login, id])
  useEffect(() => {
    if (!state.busy || waiting || login || state.dialog || error) return
    const timer = setTimeout(() => void call('state'), 420)
    return () => clearTimeout(timer)
  }, [state, waiting, login, error])
  useEffect(() => {
    if (log.current && (follow.current || state.dialog)) {
      const last = log.current.lastElementChild
      if (state.dialog && last?.querySelector('.pi-writes')) last.scrollIntoView({ block: 'start' })
      else log.current.scrollTop = log.current.scrollHeight
    }
  }, [state])
  if (login) return <SignIn />
  const locked = waiting || !ready || state.busy || state.failed || !!error
  function ask(value: string) {
    if (!locked && value.trim()) {
      follow.current = true
      void call('ask', { text: value })
    }
  }
  const dialog = state.dialog
  return (
    <section className="pi-chat" aria-label="Pi-Lab conversation">
      <div className="pi-info">
        <span>Qwen4 · {state.busy ? (dialog ? 'Review' : 'Working…') : ready ? 'Ready' : 'Connecting…'}</span>
        <button
          disabled={state.busy || waiting}
          onClick={() => {
            if (
              confirm('Clear this sandbox conversation and its pending proposals? Saved records will remain.')
            )
              void call('reset')
          }}
        >
          New chat
        </button>
      </div>
      <div
        className="pi-log"
        ref={log}
        role="log"
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70
        }}
      >
        {state.messages.length === 0 && (
          <div className="pi-welcome">
            <h2>Ask Pi-Lab</h2>
            <p>
              Explore records, preview calculations or prepare a change. Open Review to inspect and save
              proposals.
            </p>
            {suggestions.map((s) => (
              <button key={s} disabled={locked} onClick={() => ask(s)}>
                {s}
              </button>
            ))}
            <p>
              This tab has its own Pi session. Pending proposals expire after 45 minutes idle or a server
              restart. Public searches can send terms to external providers.
            </p>
          </div>
        )}
        {state.messages.map((m, i) => (
          <div className={'pi-msg pi-' + m.role} key={i}>
            {m.role === 'assistant' ? (
              <ScientificMarkdown text={m.text} streaming={state.busy && i === state.messages.length - 1} />
            ) : m.role === 'tool' ? (
              <details>
                <summary>
                  {m.error ? 'Failed' : m.output === undefined ? 'Calling' : 'Result'} · {m.text}
                </summary>
                <pre>{m.input}</pre>
                <pre>{m.output}</pre>
              </details>
            ) : m.role === 'note' ? (
              <LabNote text={m.text} />
            ) : (
              m.text
            )}
          </div>
        ))}
        {state.busy && !dialog && (
          <div className="pi-progress" role="status">
            {state.review ? 'Checking proposal…' : 'Pi is working…'}
          </div>
        )}
      </div>
      {error && (
        <div role="alert" className="pi-error">
          {error}{' '}
          <button disabled={waiting} onClick={() => void call('state')}>
            Refresh
          </button>
        </div>
      )}
      {dialog ? (
        <div className="pi-review">
          <strong>{dialog.title}</strong>
          {dialog.body && <pre>{dialog.body}</pre>}
          {dialog.options.map((o, i) => (
            <button
              key={i}
              disabled={waiting}
              onClick={() => void call('decide', { dialog: dialog.id, index: i })}
            >
              {o}
            </button>
          ))}
        </div>
      ) : (
        <form
          className="pi-input"
          onSubmit={(e) => {
            e.preventDefault()
            ask(text)
          }}
        >
          <textarea
            aria-label="Message Pi-Lab"
            rows={3}
            value={text}
            maxLength={12000}
            placeholder="Ask about your lab…"
            disabled={waiting}
            onChange={(e) => draft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                ask(text)
              }
            }}
          />
          <div>
            <button type="button" disabled={locked} onClick={() => ask('/lab-review')}>
              Review
            </button>
            {state.busy ? (
              <button type="button" disabled={waiting || state.review} onClick={() => void call('stop')}>
                Stop
              </button>
            ) : (
              <button className="pi-primary" disabled={locked || !text.trim()}>
                Send ↑
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  )
}
