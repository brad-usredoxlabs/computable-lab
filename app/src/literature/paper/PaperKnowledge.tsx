import { useEffect, useRef, useState } from 'react'
import { apiClient, request } from '../../shared/api/client'
import { API_BASE, getCurrentUserId, getSessionToken } from '../../shared/api/base'
import { useOptionalCurrentUser } from '../../shared/identity/CurrentUserProvider'
import type { QuerySourceVersion } from '../../../../server/src/graph-query/composableTypes'
import { HistoryAndSources } from '../../shared/provenance/HistoryAndSources'
import type { Citation } from '../../../../server/src/retrieval/types'
import type { PaperSelection } from '../../../../server/src/knowledge/paper/PaperSelectionTypes'

const base = '/paper-intake/reviews'
const post = (body: unknown, signal?: AbortSignal): RequestInit => ({
  method: 'POST',
  body: JSON.stringify(body),
  cache: 'no-store',
  signal,
})
type ShareTarget = { publication: string; candidate: string; claim: string }
type Choice = ShareTarget & { principalType: 'user' | 'group'; principalId: string; mode: string }
type Preview = {
  choice: Choice
  reviewHash: string
  records: { id: string; type: string; include: boolean; originalPdf: boolean }[]
}
type Entry = {
  citations?: Citation[]
  id: string
  paper: string
  text: PaperSelection
  quote: string
  figure?: { label: string }
  originalPdf: boolean
}
type Contributions = {
  contributions: { statement: string; assertion: string; evidence: QuerySourceVersion }[]
  shares: ShareTarget[]
}

export function PaperShare({ target, label = 'Share this claim' }: { target: ShareTarget; label?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{label}</summary>
      {open && <ShareForm key={JSON.stringify(target)} target={target} />}
    </details>
  )
}
function ShareForm({ target }: { target: ShareTarget }) {
  const [type, setType] = useState<'user' | 'group'>('group'),
    [id, setId] = useState(''),
    [mode, setMode] = useState('claim')
  const [people, setPeople] = useState<{ recordId: string; displayName?: string }[]>([]),
    [preview, setPreview] = useState<Preview>(),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false)
  const actor = useOptionalCurrentUser()?.currentUserId ?? getCurrentUserId()
  useEffect(() => {
    let active = true
    setPeople([])
    setId('')
    setPreview(undefined)
    ;(type === 'user' ? apiClient.listUsers() : apiClient.listGroups())
      .then((items) => {
        if (active) setPeople(items.filter((item) => item.recordId !== actor))
      })
      .catch(() => {
        if (active) setMessage('Could not load recipients.')
      })
    return () => {
      active = false
    }
  }, [type, actor])
  const choice = { ...target, principalType: type, principalId: id, mode }
  async function save(apply: boolean) {
    setBusy(true)
    setMessage('')
    try {
      if (apply && preview) {
        await request(
          base + '/sharing/apply',
          post({ choice: preview.choice, reviewHash: preview.reviewHash }),
        )
        setMessage('Sharing updated.')
        setPreview(undefined)
      } else {
        setPreview(await request<Preview>(base + '/sharing/preview', post(choice)))
      }
    } catch (e) {
      setPreview(undefined)
      setMessage(e instanceof Error ? e.message : 'Sharing unavailable.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <fieldset disabled={busy}>
      <legend>Claim access</legend>
      <label>
        Recipient type
        <select value={type} onChange={(e) => setType(e.target.value as 'user' | 'group')}>
          <option value="group">Group</option>
          <option value="user">User</option>
        </select>
      </label>
      <label>
        Recipient
        <select
          value={id}
          onChange={(e) => {
            setId(e.target.value)
            setPreview(undefined)
            setMessage('')
          }}
        >
          <option value="">Choose a recipient</option>
          {people.map((p) => (
            <option value={p.recordId} key={p.recordId}>
              {p.displayName ?? p.recordId}
            </option>
          ))}
        </select>
      </label>
      <label>
        Access
        <select
          value={mode}
          onChange={(e) => {
            setMode(e.target.value)
            setPreview(undefined)
            setMessage('')
          }}
        >
          <option value="claim">Claim statement</option>
          <option value="evidence">Claim, selected evidence and extracted paper text</option>
          <option value="pdf">Include the original PDF as well</option>
          <option value="revoke">Revoke this grant</option>
        </select>
      </label>
      <button type="button" disabled={!id} onClick={() => void save(false)}>
        Preview sharing
      </button>
      {preview && (
        <>
          <ul>
            {preview.records.map((row) => (
              <li key={row.id}>
                {row.include ? 'Allow' : 'Remove'} {row.type} · {row.id}
                {row.type === 'paper-source' &&
                  row.include &&
                  (row.originalPdf ? ' · extracted text and original PDF' : ' · extracted text only')}
              </li>
            ))}
          </ul>
          {!preview.records.length && <p>No matching grants.</p>}
          <button type="button" onClick={() => void save(true)}>
            Apply sharing
          </button>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </fieldset>
  )
}

type ProofProps = { claimId: string; source?: never } | { claimId?: never; source: QuerySourceVersion }
export function PaperFindingProof(props: ProofProps) {
  const actor = useOptionalCurrentUser()?.currentUserId ?? getCurrentUserId()
  return <Proof key={JSON.stringify([actor, props])} {...props} />
}
function Proof({ claimId, source }: ProofProps) {
  const [details, setDetails] = useState<Contributions>(),
    [entries, setEntries] = useState<Entry[]>(),
    [error, setError] = useState(''),
    [cycle, setCycle] = useState(0)
  const [panel, setPanel] = useState<{ id: string; url: string }>()
  const asset = useRef<AbortController>(),
    pending = useRef<AbortController>()
  useEffect(() => {
    const clear = () => {
      pending.current?.abort()
      asset.current?.abort()
      setPanel(undefined)
      setDetails(undefined)
      setEntries(undefined)
    }
    const focus = () => setCycle((i) => i + 1)
    window.addEventListener('blur', clear)
    window.addEventListener('focus', focus)
    return () => {
      window.removeEventListener('blur', clear)
      window.removeEventListener('focus', focus)
      asset.current?.abort()
    }
  }, [])
  useEffect(
    () => () => {
      if (panel) URL.revokeObjectURL(panel.url)
    },
    [panel],
  )
  useEffect(() => {
    const controller = new AbortController()
    pending.current = controller
    const options = { signal: controller.signal, cache: 'no-store' as const }
    setError('')
    setPanel(undefined)
    const run = source
      ? request<{ entries: Entry[] }>(base + '/evidence/open', post({ source }, controller.signal)).then(
          (r) => {
            if (!controller.signal.aborted) setEntries(r.entries)
          },
        )
      : request<Contributions>(
          base + '/claims/' + encodeURIComponent(claimId!) + '/contributions',
          options,
        ).then((r) => {
          if (!controller.signal.aborted) setDetails(r)
        })
    run.catch(() => {
      if (!controller.signal.aborted)
        setError('Source inspection needs additional access or the cited version is unavailable.')
    })
    return () => controller.abort()
  }, [claimId, source, cycle])
  async function openAsset(id: string, kind: 'panel' | 'pdf') {
    asset.current?.abort()
    const ctl = new AbortController()
    asset.current = ctl
    setPanel(undefined)
    setError('')
    const user = getCurrentUserId(),
      token = getSessionToken()
    try {
      const response = await fetch(API_BASE + base + '/evidence/open', {
        ...post({ source, anchor: id, asset: kind }, ctl.signal),
        headers: {
          'Content-Type': 'application/json',
          ...(user ? { 'x-user-id': user } : {}),
          ...(token ? { 'x-cl-session': token } : {}),
        },
      })
      if (!response.ok) throw Error()
      const bytes = await response.blob()
      if (ctl.signal.aborted) return
      const url = URL.createObjectURL(bytes)
      if (kind === 'panel') setPanel({ id, url })
      else {
        const a = document.createElement('a')
        a.href = url
        a.download = 'paper.pdf'
        a.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch {
      if (!ctl.signal.aborted) setError('The cited asset is unavailable.')
    }
  }
  return (
    <section aria-label="Paper evidence">
      {details?.contributions.map((c) => (
        <article key={c.assertion}>
          <strong>{c.statement}</strong>
          <p>Contribution {c.assertion}</p>
          <PaperFindingProof source={c.evidence} />
        </article>
      ))}
      {details && !details.contributions.length && (
        <p>Source inspection needs additional access or a recorded contribution.</p>
      )}
      {details?.shares?.map((s) => (
        <PaperShare key={s.publication + s.candidate} target={s} />
      ))}
      {entries?.map((e) => (
        <article key={e.id}>
          <strong>{e.paper}</strong>
          <p>
            {e.text.label} · page {e.text.page}, lines {e.text.firstLine}–{e.text.lastLine}
          </p>
          <blockquote>{e.quote}</blockquote>
          {e.citations?.map((c) => (
            <HistoryAndSources
              key={c.id}
              target={{
                kind: 'record',
                id:
                  c.locator.kind === 'record'
                    ? c.locator.ref.id
                    : c.locator.kind === 'historical-capture'
                      ? c.locator.sourceId
                      : c.locator.recordId,
              }}
              focusLocator={c.locator}
              label="Open retained citation"
            />
          ))}
          <details>
            <summary>Excerpt hash</summary>
            <code>{e.text.excerptHash}</code>
          </details>
          {e.figure && (
            <button type="button" onClick={() => void openAsset(e.id, 'panel')}>
              Open panel {e.figure.label}
            </button>
          )}
          {panel?.id === e.id && <img src={panel.url} alt={e.figure?.label ?? 'Cited panel'} />}
          {e.originalPdf && (
            <button type="button" onClick={() => void openAsset(e.id, 'pdf')}>
              Download original PDF
            </button>
          )}
        </article>
      ))}
      {error && <p role="status">{error}</p>}
    </section>
  )
}
