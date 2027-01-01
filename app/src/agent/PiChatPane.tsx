import { piTab, tabKey } from './analysisApi'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { API_BASE, getSessionToken, setCurrentUserId } from '../shared/api/base'
import { apiClient } from '../shared/api/client'
import { ScientificMarkdown } from '../shared/ai/ScientificMarkdown'
import { useNavigate, useParams } from 'react-router-dom'
import { recordRoute } from '../shared/lib/kindMeta'
import { useProtocolSelection } from '../event-editor/protocol/ProtocolSelectionContext'
import { piDestination, type PiNavigation } from './piNavigation'
import { useSurfaceChatSession } from './SurfaceChatSessionContext'
import { reviewPending } from './useNavigationContinuation'
import './PiChatPane.css'

type Selection = {
  kind: string
  projectId?: string
  recordId?: string
  revision: string
  label: string
  stepId?: string
  boundary?: string
}
type Receipt = {
  requestKey: string
  status: 'committed' | 'reused' | 'discarded'
  kind?: string
  recordId?: string
  revision?: string
}

export const PiWorkspaceSelection = createContext<{ materialId?: string; runId?: string }>({})

function useSelectionHint() {
  const { studyId, category, entityId, runId: routeRun } = useParams()
  const workspace = useContext(PiWorkspaceSelection)
  const protocol = useProtocolSelection()
  const runId = routeRun ?? workspace.runId
  if (studyId && workspace.materialId)
    return { kind: 'material', recordId: workspace.materialId, projectId: studyId }
  const packet = protocol?.inspection
  if (packet && packet.runId === runId && protocol?.focusStepId) {
    return {
      kind: 'protocol-step',
      runId,
      protocolId: packet.protocolId,
      stepId: protocol.focusStepId,
      revision: packet.revision,
      scopeKey: packet.scopeKey,
      boundary: protocol.boundary,
    }
  }
  if (runId) return { kind: 'run', recordId: runId }
  if (category === 'materials' && entityId) return { kind: 'material', recordId: entityId }
  if (studyId) return { kind: 'study', recordId: studyId }
  return null
}

function SelectionLabel({ selection }: { selection: Selection }) {
  return (
    <small className="pi-selection" title={selection.revision}>
      {selection.kind === 'study'
        ? 'Project'
        : selection.kind === 'material'
          ? 'Material'
          : selection.kind === 'run'
            ? 'Run'
            : 'Protocol step'}{' '}
      · {selection.label} · {selection.recordId ?? selection.stepId} {selection.boundary}{' '}
      {selection.projectId && ' · ' + selection.projectId}
    </small>
  )
}

async function checkReceipt(requestKey: string): Promise<Receipt | null> {
  const res = await fetch(API_BASE + '/cll/review/status', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-cl-session': getSessionToken() ?? '',
    },
    body: JSON.stringify({ requestKey }),
  })
  if (!res.ok) throw Error()
  const data = await res.json()
  if (data.status === 'pending') return null
  if (!['committed', 'reused', 'discarded'].includes(data.status)) throw Error()
  return { ...data, requestKey }
}

function ReceiptLookup() {
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [notice, setNotice] = useState('')
  const [checking, setChecking] = useState(false)
  return (
    <details className="pi-lookup">
      <summary>Find a receipt</summary>
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          const key = String(new FormData(event.currentTarget).get('key')).trim()
          setChecking(true)
          setReceipt(null)
          setNotice('')
          try {
            const result = await checkReceipt(key)
            setReceipt(result)
            if (!result) setNotice('This review is still pending.')
          } catch {
            setNotice('No accessible review found for that key.')
          } finally {
            setChecking(false)
          }
        }}
      >
        <input
          name="key"
          aria-label="Request key"
          placeholder="Request key"
          required
          maxLength={36}
          disabled={checking}
        />
        <button disabled={checking}>Check</button>
      </form>
      {notice && <div role="status">{notice}</div>}
      {receipt && (
        <div className="pi-receipt">
          <ReceiptCard receipt={receipt} />
        </div>
      )}
    </details>
  )
}

function ReceiptCard({ receipt }: { receipt: Receipt }) {
  const [notice, setNotice] = useState('')
  const { kind, recordId, revision, status, requestKey } = receipt
  const target =
    kind === 'run' ? 'event editor' : kind === 'study' ? 'project' : kind === 'material' ? 'material' : null
  async function openRecord() {
    if (!recordId || !kind || !target || !revision || !/^[a-zA-Z0-9_-]+$/.test(recordId)) return
    const tab = window.open('about:blank', '_blank')
    if (!tab) return setNotice('Allow a new tab to open the native viewer.')
    tab.opener = null
    try {
      const current = await checkReceipt(requestKey)
      if (
        !current ||
        current.status !== status ||
        current.kind !== kind ||
        current.recordId !== recordId ||
        current.revision !== revision
      )
        throw Error()
      tab.location.replace(
        recordRoute(recordId, kind) +
          (kind === 'run'
            ? '?mode=plan'
            : kind === 'material'
              ? '?savedRevision=' + encodeURIComponent(revision)
              : ''),
      )
      setNotice('')
    } catch {
      tab.close()
      setNotice(
        'The saved revision changed or access is unavailable. Check record history before continuing.',
      )
    }
  }
  return (
    <>
      <strong>
        {status === 'committed'
          ? 'Saved in Computable Lab'
          : status === 'reused'
            ? 'Using existing record'
            : 'Draft discarded'}
      </strong>
      {recordId ? (
        <>
          <div>{recordId}</div>
          <div>Revision {revision}</div>
          {target ? (
            <button onClick={openRecord}>Open {target}</button>
          ) : (
            <small>Use the native workspace for this record type.</small>
          )}
        </>
      ) : (
        status !== 'discarded' && <div>Record readback unavailable.</div>
      )}
      {notice && <div role="alert">{notice}</div>}
      <details>
        <summary>Request key</summary>
        {requestKey}
      </details>
    </>
  )
}

type Message = {
  analysisId?: string
  role: 'analysis' | 'user' | 'assistant' | 'error' | 'tool' | 'note' | 'summary' | 'receipt'
  receipt?: Receipt
  context?: Selection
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
  'Plot a synthetic example with two lines and show the data table.',
  'SHOW OPERATIONS;',
  'Show my material inventory and check the links to vendor products.',
  'Find clofibrate in the local materials library.',
]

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
  const navigate = useNavigate()
  const owner = useSurfaceChatSession()
  const [navigationNotice, setNavigationNotice] = useState('')
  const origin = useRef<string>()
  const pendingReview = useRef(false)
  pendingReview.current = !!owner && reviewPending(owner.session)
  const token = getSessionToken()
  const [id] = useState(piTab)
  const { analysisId } = useParams()
  const hint = JSON.stringify(useSelectionHint())
  const [resolved, setResolved] = useState<{ hint: string; context: Selection | null }>()
  const selection = resolved?.hint === hint ? resolved.context : null
  const [state, setState] = useState<Chat>(blank)
  const [text, setText] = useState(() => sessionStorage.getItem(id) || '')
  const [error, setError] = useState('')
  const [login, setLogin] = useState(!token)
  useEffect(() => {
    function sessionChanged(event: StorageEvent) {
      if (event.key === 'cl.sessionToken' || event.key === null) {
        sessionStorage.removeItem(id)
        sessionStorage.removeItem(tabKey)
        location.reload()
      }
    }
    window.addEventListener('storage', sessionChanged)
    return () => window.removeEventListener('storage', sessionChanged)
  }, [id])
  const [waiting, setWaiting] = useState(false)
  const [ready, setReady] = useState(false)
  const latest = useRef(0)
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  function draft(value: string) {
    setText(value)
    sessionStorage.setItem(id, value)
  }
  async function drive(action: PiNavigation, seq: number) {
    const context =
      selection?.kind === 'study'
        ? { studyId: selection.recordId }
        : selection?.kind === 'run'
          ? { runId: selection.recordId }
          : {}
    try {
      if (
        action.destination === 'analysis' &&
        action.recordId &&
        /^[a-f0-9-]{36}$/.test(action.recordId) &&
        /^[1-8]$/.test(action.view ?? '1') &&
        !action.requestKey
      ) {
        if (pendingReview.current || origin.current !== location.href) {
          setNavigationNotice('Analysis ready. Use the result button to open it.')
          return
        }
        origin.current = undefined
        navigate('/pi-analysis/' + action.recordId + '?figure=' + (action.view ?? 1))
        return
      }
      const path = await piDestination(
        action,
        location.pathname,
        { ...context, protocolId: new URLSearchParams(location.search).get('protocol') },
        async (kind, recordId) => {
          if (action.requestKey) {
            const receipt = await checkReceipt(action.requestKey)
            return receipt?.recordId === recordId && receipt.kind === kind && !!receipt.revision
          }
          const result = await fetch(API_BASE + '/pi/chat', {
            method: 'POST',
            headers: { 'x-pi-web': '1', 'x-cl-session': token ?? '', 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'context', id, selection: { kind, recordId } }),
          })
          return result.ok && (await result.json()).context?.recordId === recordId
        },
      )
      if (seq !== latest.current) return
      if (!path) throw Error()
      if (pendingReview.current || origin.current !== location.href) {
        setNavigationNotice('Stayed here because the workspace changed or has a pending review.')
        return
      }
      origin.current = undefined
      navigate(path, { state: { openChatDeck: Date.now().toString(36), viewRequest: Date.now() } })
    } catch {
      if (seq === latest.current)
        setNavigationNotice('Could not verify the destination. Check access and try again.')
    }
  }
  async function call(action: string, extra: Record<string, unknown> = {}) {
    if (action === 'ask' || action === 'decide') {
      origin.current = location.href
      setNavigationNotice('')
    }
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
      if (res.status === 403) setState(blank)
      if (!res.ok) throw Error(data.message || 'Pi is unavailable.')
      if (seq !== latest.current) return
      if (action === 'ask' && extra.text === text) draft('')
      if (action === 'reset') {
        draft('')
        if (analysisId) navigate('/pi-analysis')
      }
      setState(data.unchanged ? { ...state } : data)
      setReady(true)
      setError('')
      // Follow only the completion of a live turn from this pane. History and
      // initial state hydration must never reopen a destination.
      if (origin.current && state.busy && !data.busy && data.navigation) await drive(data.navigation, seq)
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
  useEffect(() => {
    if (!token || hint === 'null') {
      setResolved(undefined)
      return
    }
    const controller = new AbortController()
    fetch(API_BASE + '/pi/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-pi-web': '1', 'x-cl-session': token },
      body: JSON.stringify({ id, action: 'context', selection: JSON.parse(hint) }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
    })
      .then(async (res) => {
        if (!res.ok) throw Error()
        const { context } = await res.json()
        if (!controller.signal.aborted) setResolved({ hint, context })
      })
      .catch(() => {
        if (!controller.signal.aborted) setResolved({ hint, context: null })
      })
    return () => controller.abort()
  }, [hint, id, token, error])
  if (login) return <SignIn />
  const locked =
    (hint !== 'null' && resolved?.hint !== hint) || waiting || !ready || state.busy || state.failed || !!error
  function ask(value: string) {
    if (!locked && value.trim()) {
      follow.current = true
      void call('ask', {
        text: value,
        analysisId,
        selection: selection ? { ...JSON.parse(hint), revision: selection.revision } : null,
      })
    }
  }
  const dialog = state.dialog
  return (
    <section className="pi-chat" aria-label="Pi-Lab conversation">
      <div className="pi-info">
        <button disabled={state.busy || waiting} onClick={() => navigate('/pi-analysis')}>
          Analysis
        </button>
        <span>Qwen4 · {state.busy ? (dialog ? 'Review' : 'Working…') : ready ? 'Ready' : 'Connecting…'}</span>
        <button
          disabled={state.busy || waiting}
          onClick={() => {
            if (
              confirm(
                'Clear this conversation, its analysis drafts and pending proposals? Saved records will remain.',
              )
            )
              void call('reset')
          }}
        >
          New chat
        </button>
      </div>
      {navigationNotice && <div role="status">{navigationNotice}</div>}
      {!state.busy && <ReceiptLookup />}
      {selection && <SelectionLabel selection={selection} />}
      {hint !== 'null' && resolved?.hint === hint && !selection && (
        <small>Selection unavailable · No context attached</small>
      )}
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
              This tab has its own Pi session. Conversation text and record proposals are retained for up to
              24 hours after the last turn. Review dialogs expire after 45 minutes idle or a restart. Public
              searches can send terms to external providers.
            </p>
          </div>
        )}
        {state.messages.map((m, i) => (
          <div className={'pi-msg pi-' + m.role} key={i}>
            {m.context && <SelectionLabel selection={m.context} />}
            {m.role === 'analysis' && m.analysisId ? (
              <button type="button" onClick={() => navigate('/pi-analysis/' + m.analysisId)}>
                Open analysis · {m.text}
              </button>
            ) : m.role === 'receipt' && m.receipt ? (
              <ReceiptCard receipt={m.receipt} />
            ) : m.role === 'assistant' ? (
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
              disabled={waiting || !!error}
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
