import { v4 as uuidv4 } from 'uuid'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAgentTask } from '../../agent/AgentTaskProvider'
import { request } from '../../shared/api/client'
import { getCurrentUserId } from '../../shared/api/base'
import { getThreadTabId, newThreadTabId } from '../../shared/api/threadTabIds'
import { useOptionalCurrentUser } from '../../shared/identity/CurrentUserProvider'
import type { AgentTaskView } from '../../types/agentTask'
import type {
  Candidate,
  Term,
  PaperEdit,
  PaperDraftView,
} from '../../../../server/src/knowledge/paper/claimTypes'
import { PaperShare } from './PaperKnowledge'
import PaperReader from './PaperReader'
import { OntologySearchResults } from '../../editor/material/OntologySearchResults'

type Snapshot = PaperDraftView
type Write = (edit: Omit<PaperEdit, 'expectedVersion'>, version?: number) => Promise<boolean>
const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) })
const path = (id: string) => '/agent/interactions/' + encodeURIComponent(id)
const active = (view: AgentTaskView | null) =>
  view?.state.tasks.find((t) => t.taskId === view.state.activeTaskId)
export default function PaperIntake() {
  const identity = useOptionalCurrentUser()
  return <Intake key={identity?.currentUserId ?? getCurrentUserId()} />
}
function Intake() {
  const controller = useAgentTask(),
    controllerRef = useRef(controller)
  controllerRef.current = controller
  const [params, setParams] = useSearchParams()
  const conversation = params.get('agentConversation'),
    taskId = params.get('agentTask')
  const [view, setView] = useState<AgentTaskView | null>(null),
    [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [original, setOriginal] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [reload, refresh] = useState(0)
  const [source, setSource] = useState<{ id: string; revision?: string; count: number } | null>(null)
  const [linkProject, setLinkProject] = useState(false)
  const [items, setItems] = useState<string[]>([])
  const controllerVersion = controller?.interaction?.workingValues.draftVersion
  const restoredSource = useRef('')
  const restored = useRef(''),
    mounted = useRef(true)
  const last = useRef<{ id: string; version: number } | null>(null)
  const display = useCallback((s: Snapshot) => {
    if (last.current?.id === s.draft.id && last.current.version > s.draft.version) return false
    last.current = { id: s.draft.id, version: s.draft.version }
    const saved = s.draft.id + '/' + (s.draft.prepared?.version ?? '')
    if (restored.current !== saved) {
      restored.current = saved
      setItems(s.draft.prepared?.items ?? [])
      setLinkProject(!!s.draft.prepared?.linkProject)
    }
    setSnapshot(s)
    return true
  }, [])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    let live = true
    async function open() {
      const runtime = controllerRef.current?.view
      const current = active(runtime ?? null)
      const pending = current?.actions.find((a) => a.actionId === current.currentActionId)
      const compatible = !pending || pending.adapterId === 'paper-intake'
      const owner =
        conversation && taskId
          ? { conversationId: conversation, taskId }
          : compatible && runtime?.state.activeTaskId
            ? { conversationId: runtime.state.conversationId, taskId: runtime.state.activeTaskId }
            : undefined
      const scope = 'paper-intake'
      const binding = (compatible ? runtime?.state.binding : undefined) ?? {
        endpoint: 'literature',
        scope,
        threadId: getThreadTabId(scope),
      }
      const input = owner
        ? { taskOwner: owner }
        : {
            binding,
            requestId: 'paper-' + binding.threadId,
            ...(params.get('runId') ? { runId: params.get('runId') } : {}),
            ...(params.get('studyId') ? { projectId: params.get('studyId') } : {}),
          }
      const v = await request<AgentTaskView>(
        '/agent/interactions/start',
        post({ adapterId: 'paper-intake', input }),
      )
      if (!live) return
      setView(v)
      controllerRef.current?.observe(v)
      if (!conversation || !taskId)
        setParams(
          (prev) => {
            const next = new URLSearchParams(prev)
            for (const [key, value] of new URL(v.projection.route, window.location.origin).searchParams)
              if (key.startsWith('agent')) next.set(key, value)
            return next
          },
          { replace: true },
        )
    }
    setSnapshot(null)
    setView(null)
    setError('')
    setOriginal('')
    void open().catch((e) => {
      if (live) setError(e.message)
    })
    return () => {
      live = false
    }
  }, [conversation, taskId])
  useEffect(() => {
    if (!view) return
    let live = true
    async function read() {
      const s = await request<Snapshot>(path(view!.state.conversationId) + '/working-analysis')
      if (!live || !display(s)) return
      const src = s.draft.source,
        key = [s.draft.id, src?.reviewId, src?.pin?.revisionRef.id].join('/')
      if (src && restoredSource.current !== key) {
        restoredSource.current = key
        setParams(
          (prev) => {
            const p = new URLSearchParams(prev)
            if (
              p.get('paper') !== src.reviewId ||
              (src.pin && p.get('paperVersion') !== src.pin.revisionRef.id)
            )
              p.delete('evidence')
            p.set('paper', src.reviewId)
            if (src.pin) p.set('paperVersion', src.pin.revisionRef.id)
            else p.delete('paperVersion')
            return p
          },
          { replace: true },
        )
      }
    }
    const load = () =>
      void read().catch((e) => {
        if (live) {
          setSnapshot(null)
          setError(e.message)
        }
      })
    load()
    window.addEventListener('focus', load)
    return () => {
      live = false
      window.removeEventListener('focus', load)
    }
  }, [view, controllerVersion, reload, source?.count])
  const sourceChanged = useCallback(
    (id: string, revision: string | undefined, count: number) =>
      setSource(id ? { id, revision, count } : null),
    [],
  )
  const selectEvidence = (id: string) => {
    const src = snapshot?.draft.source
    if (!src?.pin) return
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev)
        p.set('paper', src.reviewId)
        p.set('paperVersion', src.pin!.revisionRef.id)
        p.set('evidence', id)
        return p
      },
      { replace: true },
    )
    document.getElementById('intake-pdf')?.scrollIntoView?.()
  }
  const write: Write = async (edit, expectedVersion) => {
    if (!view || !snapshot || busy) return false
    const task = active(view)!,
      action = task.currentActionId
    setError('')
    setBusy(true)
    try {
      const result = await request<{ view: AgentTaskView; working: Snapshot }>(
        path(view.state.conversationId) + '/operations',
        post({
          taskId: task.taskId,
          actionId: action,
          expectedRevision: view.state.revision,
          requestId: uuidv4(),
          intent: { ...edit, expectedVersion: expectedVersion ?? snapshot.draft.version },
        }),
      )
      if (mounted.current) {
        display(result.working)
        setView(result.view)
        controllerRef.current?.observe(result.view)
      }
      return true
    } catch (e) {
      if (mounted.current) {
        setError((e as Error).message)
        refresh((x) => x + 1)
      }
      return false
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  async function publish() {
    if (busy || !view || !snapshot?.ticket) return
    const task = active(view)!
    setBusy(true)
    setError('')
    try {
      const result = await request<{ view: AgentTaskView; working: Snapshot }>(
        path(view.state.conversationId) + '/save',
        post({
          operation: 'save-paper-selection',
          taskId: task.taskId,
          actionId: task.currentActionId,
          ...snapshot.ticket,
        }),
      )
      if (mounted.current) {
        display(result.working)
        setView(result.view)
        controllerRef.current?.observe(result.view)
      }
    } catch (e) {
      if (mounted.current) {
        setError((e as Error).message)
        refresh((n) => n + 1)
      }
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  async function newDraft() {
    setBusy(true)
    setError('')
    try {
      const scope = 'paper-intake',
        binding = { endpoint: 'literature', scope, threadId: newThreadTabId(scope) }
      const v = await request<AgentTaskView>(
        '/agent/interactions/start',
        post({
          adapterId: 'paper-intake',
          input: {
            binding,
            requestId: 'paper-' + binding.threadId,
            ...(params.get('runId') ? { runId: params.get('runId') } : {}),
            ...(params.get('studyId') ? { projectId: params.get('studyId') } : {}),
          },
        }),
      )
      const next = new URL(v.projection.route, window.location.origin).searchParams
      for (const key of ['studyId', 'runId']) if (params.has(key)) next.set(key, params.get(key)!)
      setParams(next)
      controllerRef.current?.observe(v)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const d = snapshot?.draft,
    c = d?.candidates.find((c) => c.id === d.selected)
  const needsComparison = d?.candidates.some(
    (candidate) => items.includes(candidate.id) && candidate.derivation && !candidate.comparisonReview,
  )
  const savedAt = new Map<string, number>()
  for (const publication of snapshot?.publications ?? []) {
    for (const item of publication.items) savedAt.set(item, publication.draftVersion)
  }
  return (
    <section
      aria-label="Paper Intake"
      className="paper-reader paper-claim-review"
      tabIndex={-1}
      data-journey-board="paper-intake"
    >
      <h2>Paper Intake</h2>
      {(snapshot || error) && (
        <button disabled={busy} onClick={() => void newDraft()}>
          New paper draft
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {snapshot && d && (
        <>
          <label>
            Original claim or question
            <textarea
              value={d.original || original}
              readOnly={!!d.original}
              onChange={(e) => setOriginal(e.target.value)}
            />
          </label>
          {!d.original && original.trim() && (
            <button
              disabled={busy}
              onClick={() => void write({ operation: 'retain-paper-wording', original })}
            >
              Keep original wording
            </button>
          )}
          <button
            disabled={busy || !(source?.revision || d.source?.pin)}
            onClick={() =>
              void write(
                source?.revision
                  ? {
                      operation: 'select-paper-source',
                      reviewId: source.id,
                      revision: source.revision,
                      extract: true,
                      ...(!d.original && original ? { original } : {}),
                    }
                  : { operation: 'extract-paper-claims', ...(!d.original && original ? { original } : {}) },
              )
            }
          >
            Extract claims
          </button>
          {source?.revision && !d.source?.pin && (
            <button
              disabled={busy}
              onClick={() =>
                void write({
                  operation: 'select-paper-source',
                  reviewId: source.id,
                  revision: source.revision,
                  ...(original ? { original } : {}),
                })
              }
            >
              Use this PDF
            </button>
          )}
          {d.source?.pin && (
            <details>
              <summary>Add a finding manually</summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const f = new FormData(e.currentTarget)
                  void write({
                    operation: 'add-paper-claim',
                    statement: String(f.get('statement')),
                    ...(!d.original && original ? { original } : {}),
                  })
                }}
              >
                <label>
                  Finding <input name="statement" required />
                </label>
                <button disabled={busy}>Add finding</button>
              </form>
            </details>
          )}
          {snapshot.sourceMessage && <p role="status">{snapshot.sourceMessage}</p>}
          {busy && <p role="status">Updating paper draft…</p>}
          {d.gaps.map((g, i) => (
            <p key={i}>{g}</p>
          ))}
          {!!d.candidates.length && (
            <>
              <label>
                Finding{' '}
                <select
                  value={d.selected}
                  disabled={busy}
                  onChange={(e) => void write({ operation: 'edit-paper-claim', candidateId: e.target.value })}
                >
                  {d.candidates.map((row, i) => (
                    <option key={row.id} value={row.id}>
                      {i + 1}. {row.statement}
                    </option>
                  ))}
                </select>
              </label>
              {c && (
                <ClaimEditor
                  key={c.id}
                  candidate={c}
                  snapshot={snapshot}
                  write={write}
                  busy={busy}
                  reopen={selectEvidence}
                />
              )}
              <fieldset>
                <legend>Findings to prepare for Save</legend>
                {d.candidates
                  .flatMap((row) => [
                    { id: row.id, statement: row.statement },
                    ...(row.broader ? [row.broader] : []),
                  ])
                  .map((row) => (
                    <label key={row.id}>
                      <input
                        type="checkbox"
                        checked={items.includes(row.id)}
                        disabled={busy}
                        onChange={(e) => {
                          const checked = e.currentTarget.checked
                          setItems((current) =>
                            checked
                              ? [...new Set([...current, row.id])]
                              : current.filter((id) => id !== row.id),
                          )
                        }}
                      />
                      {row.statement}
                      {savedAt.has(row.id) && <small> · Saved at revision {savedAt.get(row.id)}</small>}
                    </label>
                  ))}
                {d.scope?.projectId && (
                  <label>
                    <input
                      type="checkbox"
                      checked={linkProject}
                      onChange={(e) => setLinkProject(e.currentTarget.checked)}
                    />
                    Link selected claims to {d.scope.projectId}
                  </label>
                )}
                <button
                  disabled={busy || !items.length}
                  onClick={() => void write({ operation: 'prepare-paper-selection', items, linkProject })}
                >
                  Prepare selected findings for Save
                </button>
                {d.prepared && (
                  <p role="status">
                    Draft revision {d.prepared.version} prepared with {d.prepared.items.length} selected.
                  </p>
                )}
                {snapshot.ticket && needsComparison && (
                  <p>
                    Review the comparison groups and measurement basis on the selected finding before saving.
                  </p>
                )}
                {snapshot.ticket && (
                  <button
                    disabled={
                      busy ||
                      needsComparison ||
                      linkProject !== !!d.prepared?.linkProject ||
                      items.length !== snapshot.ticket.items.length ||
                      items.some((id) => !snapshot.ticket!.items.includes(id))
                    }
                    onClick={() => void publish()}
                  >
                    Save selected claims
                  </button>
                )}
              </fieldset>
            </>
          )}
        </>
      )}
      {snapshot?.publications?.map((p) => (
        <section key={p.id} aria-label="Saved paper selection">
          <h3>Saved paper selection</h3>
          <p>
            Draft revision {p.draftVersion} · <a href={'/record/' + p.id}>Publication receipt</a>
          </p>
          {p.findings.map((f) => (
            <div key={f.candidateId}><p>
              <a href={'/record/' + f.assertion.id}>Scoped assertion</a> ·{' '}
              <a href={'/record/' + f.claim.id}>Claim</a> · <a href={'/record/' + f.evidence.id}>Evidence</a>
              {f.broaderClaim && (
                <>
                  {' '}
                  · <a href={'/record/' + f.broaderClaim.id}>Broader claim</a>
                </>
              )}
              {f.observation && (
                <>
                  {' '}
                  · <a href={'/record/' + f.observation.id}>Observation</a>
                </>
              )}
            </p>
              <PaperShare target={{publication:p.id,candidate:f.candidateId,claim:f.claim.id}} label="Share scoped claim"/>
              {f.broaderClaim && <PaperShare target={{publication:p.id,candidate:f.candidateId,claim:f.broaderClaim.id}} label="Share broader claim"/>}
            </div>
          ))}
        </section>
      ))}
      <div id="intake-pdf">
        <PaperReader onSource={sourceChanged} />
      </div>
    </section>
  )
}

export function ClaimEditor({
  candidate: c,
  snapshot,
  write,
  busy,
  reopen,
}: {
  candidate: Candidate
  snapshot: Snapshot
  write: Write
  busy: boolean
  reopen: (id: string) => void
}) {
  const [selected, setSelected] = useState(''),
    [query, setQuery] = useState(''),
    [options, setOptions] = useState<{ id: string; label: string }[]>([]),
    [error, setError] = useState('')
  const [highlight, setHighlight] = useState(0)
  const binding = c.bindings.find((b) => b.id === selected || b.members.some((m) => m.id === selected))
  const target = binding?.members.find((m) => m.id === selected) ?? binding
  const role = binding ? snapshot.roles[c.objectType]?.[binding.role] : undefined
  const members = c.bindings.flatMap((b) => [b, ...b.members])
  const [buffer, setBuffer] = useState<{ value: string; version: number } | null>(null)
  const [surface, setSurface] = useState('')
  const choose = (t: Term) => {
    setSurface(t.surface)
    setSelected(t.id)
    setQuery(t.term)
    setError('')
  }
  useEffect(() => {
    let live = true
    setOptions([])
    setHighlight(0)
    if (!binding || query.trim().length < 2) return
    const timer = setTimeout(() => {
      void request<{ results: typeof options }>(
        '/paper-intake/reviews/terms?' +
          new URLSearchParams({ q: query, objectType: c.objectType, role: binding.role }),
      )
        .then((r) => {
          if (live) setOptions(r.results)
        })
        .catch((e) => {
          if (live) setError(e.message)
        })
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query, binding?.role, c.objectType])
  function annotated(field: 'statement' | 'phrase') {
    const phrase = c[field],
      parts: React.ReactNode[] = []
    let start = 0
    for (const span of c.mentions?.[field] ?? []) {
      if (span.start < start) continue
      const target = members.find((t) => t.id === span.bindingId)
      if (!target) continue
      parts.push(
        phrase.slice(start, span.start),
        <button type="button" key={span.start} onClick={() => choose(target)}>
          {span.text}
        </button>,
      )
      start = span.end
    }
    parts.push(phrase.slice(start))
    return parts
  }
  const edit = (fields: Partial<PaperEdit>, v?: number) =>
    write({ operation: 'edit-paper-claim', candidateId: c.id, ...fields }, v)
  return (
    <article>
      <h3>Scoped finding</h3>
      <p>{annotated('statement')}</p>
      {c.phrase && (
        <details open>
          <summary>Defined concept</summary>
          <button type="button" onClick={() => setSelected(c.objectId ?? c.id)}>
            {c.phrase}
          </button>
          {selected === (c.objectId ?? c.id) && (
            <p>
              {c.objectType.replace(/_/g, ' ')} · {c.bindings.length} semantic roles
            </p>
          )}
          <p>{annotated('phrase')}</p>
        </details>
      )}
      {!!c.qualifiers.length && <p>{c.qualifiers.join(' · ')}</p>}
      {c.sourceStatement && (
        <details>
          <summary>Extracted wording</summary>
          <p>{c.sourceStatement}</p>
          {c.extractedBindings?.map((b) => (
            <div key={b.id}>
              {snapshot.roles[c.objectType]?.[b.role]?.label ?? b.role} · {b.term}
              {b.reference && ' (' + b.reference.id + ')'}
            </div>
          ))}
        </details>
      )}
      <label>
        Reviewed wording{' '}
        <textarea
          value={buffer?.value ?? c.statement}
          onChange={(e) =>
            setBuffer({ value: e.target.value, version: buffer?.version ?? snapshot.draft.version })
          }
        />
      </label>
      <button
        disabled={busy || !buffer?.value.trim()}
        onClick={() => {
          if (buffer)
            void edit({ statement: buffer.value }, snapshot.draft.version).then((saved) => {
              if (saved) setBuffer(null)
            })
        }}
      >
        {buffer && buffer.version !== snapshot.draft.version
          ? 'Apply my wording to the current revision'
          : 'Update wording'}
      </button>
      {c.bindings.map((b) => (
        <div key={b.id}>
          <button onClick={() => choose(b)}>
            {snapshot.roles[c.objectType]?.[b.role]?.label ?? b.role} · {b.surface}
          </button>{' '}
          {b.members.map((m) => (
            <button key={m.id} onClick={() => choose(m)}>
              {m.surface}
            </button>
          ))}
        </div>
      ))}
      {target && binding && (
        <fieldset>
          <legend>
            {role?.label} · {target.surface}
          </legend>
          <p>
            {target.reference ? target.reference.label + ' (' + target.reference.id + ')' : 'Unresolved term'}{' '}
            · {target.term}
          </p>
          <label>
            Words in the finding <input value={surface} onChange={(e) => setSurface(e.target.value)} />
          </label>
          <button
            disabled={busy || !surface.trim() || surface === target.surface}
            onClick={() => void edit({ bindingId: target.id, surface })}
          >
            Update linked words
          </button>
          <label>
            Search ontology or edit term{' '}
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={role?.prefixes.join(', ')}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' && options.length) {
                  e.preventDefault()
                  setHighlight((i) => Math.min(i + 1, options.length - 1))
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setHighlight((i) => Math.max(0, i - 1))
                } else if (e.key === 'Enter' && options[highlight]) {
                  e.preventDefault()
                  void edit({ bindingId: target.id, term: query, curie: options[highlight]!.id })
                } else if (e.key === 'Escape') setOptions([])
              }}
            />
          </label>
          <button
            disabled={busy || !query.trim()}
            onClick={() => void edit({ bindingId: target.id, term: query })}
          >
            Keep as unresolved term
          </button>
          <OntologySearchResults
            results={options}
            disabled={busy}
            highlight={highlight}
            onHighlight={setHighlight}
            onSelect={(r) => void edit({ bindingId: target.id, term: query, curie: r.id })}
          />
          {error && <p role="alert">{error}</p>}
        </fieldset>
      )}
      <h4>Evidence</h4>
      {snapshot.evidence.map((e) => (
        <div key={e.id}>
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={c.evidenceIds.includes(e.id)}
              onChange={(ev) =>
                void edit({
                  evidenceIds: ev.target.checked
                    ? [...c.evidenceIds, e.id]
                    : c.evidenceIds.filter((id) => id !== e.id),
                })
              }
            />{' '}
            {e.figure?.label ?? e.text.label}
          </label>{' '}
          <button onClick={() => reopen(e.id)}>
            Open page {e.figure?.page ?? e.text.page} · lines {e.text.firstLine}–{e.text.lastLine}
          </button>{' '}
          <q>{e.quote}</q>
        </div>
      ))}
      {c.derivation && (
        <p>
          Derived share change · {c.derivation.value.toPrecision(3)}× (
          {snapshot.evidence.find((e) => e.id === c.derivation!.component)?.quote} /{' '}
          {snapshot.evidence.find((e) => e.id === c.derivation!.total)?.quote}). Ratio of group summaries.
          Uncertainty unknown. {c.comparison}
        </p>
      )}
      {c.derivation && (
        <details open={!c.comparisonReview}>
          <summary>Comparison for publication</summary>
          <form
            key={JSON.stringify(c.comparisonReview)}
            onSubmit={(e) => {
              e.preventDefault()
              const f = new FormData(e.currentTarget)
              void edit({
                comparisonReview: {
                  experimentalUnit: String(f.get('experimentalUnit')),
                  ...(f.get('specimen')?{specimen:String(f.get('specimen'))}:{}),
                  intervention: String(f.get('intervention')),
                  comparator: String(f.get('comparator')),
                  pool: String(f.get('pool')),
                  coverage: String(f.get('coverage')),
                  basis: 'molar-group-mean-abundance',
                },
              })
            }}
          >
            {(
              [
                ['experimentalUnit', 'Experimental unit'],
                ['specimen', 'Specimen for dataset comparison'],
                ['intervention', 'Intervention group'],
                ['comparator', 'Comparator group'],
                ['pool', 'Measured pool'],
                ['coverage', 'Fatty acids included in the denominator'],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {label}
                <input name={key} required={key!=='specimen'} defaultValue={c.comparisonReview?.[key]} />
              </label>
            ))}
            <label>
              <input type="checkbox" required defaultChecked={!!c.comparisonReview} />
              Both cells report treated-to-control ratios of group mean molar abundances in this pool.
            </label>
            <button disabled={busy}>Keep comparison details</button>
          </form>
        </details>
      )}
      <details>
        <summary>Structured proposition</summary>
        <form
          key={JSON.stringify(c.proposition)}
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            void edit({
              proposition: {
                subject: String(f.get('subject')),
                predicate: String(f.get('predicate')),
                ...(f.get('subjectCurie') ? { subjectCurie: String(f.get('subjectCurie')) } : {}),
              },
            })
          }}
        >
          <label>
            Scientific subject
            <input name="subject" required defaultValue={c.proposition?.subject} />
          </label>
          <label>
            Subject ontology ID (optional)
            <input name="subjectCurie" defaultValue={c.proposition?.subjectCurie} />
          </label>
          <label>
            Predicate
            <select name="predicate" required defaultValue={c.proposition?.predicate ?? ''}>
              <option value="">Choose a predicate</option>
              {snapshot.predicates?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <p>Object · {c.phrase || c.statement}</p>
          <button disabled={busy}>Keep proposition</button>
        </form>
      </details>
      {c.gaps.map((g, i) => (
        <p key={i}>{g}</p>
      ))}
      <details open={!!c.broader}>
        <summary>Broader claim</summary>
        <form
          key={c.broader?.statement}
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            void write({
              operation: 'draft-paper-generalization',
              candidateId: c.id,
              statement: String(f.get('broader')),
              range: String(f.get('range')),
            })
          }}
        >
          <label>
            Broader statement <input required name="broader" defaultValue={c.broader?.statement} />
          </label>
          <label>
            Proposed range <input required name="range" defaultValue={c.broader?.range} />
          </label>
          <button disabled={busy}>Draft broader claim</button>
        </form>
        {c.broader && <p>Generalizes this scoped finding · {c.broader.range}</p>}
      </details>
    </article>
  )
}
