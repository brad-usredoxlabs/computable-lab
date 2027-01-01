import { v4 as uuidv4 } from 'uuid'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { useAgentTask } from '../../agent/AgentTaskProvider'
import { request } from '../../shared/api/client'
import { getCurrentUserId } from '../../shared/api/base'
import { getThreadTabId, newThreadTabId } from '../../shared/api/threadTabIds'
import { useOptionalCurrentUser } from '../../shared/identity/CurrentUserProvider'
import { useOptionalOpenTabs } from '../../shared/shell/OpenTabsContext'
import { useRegisterWorkspaceContext } from '../../shared/shell/workspaceContext/WorkspaceContextResolver'
import { viewRetention } from '../../shared/shell/viewRetention/viewRetention'
import { getRouteGeneration } from '../../shared/session/routeGeneration'
import type { AgentTaskView } from '../../types/agentTask'
import type {
  Candidate,
  Term,
  PaperEdit,
  PaperDraftView,
} from '../../../../server/src/knowledge/paper/claimTypes'
import { PaperShare } from './PaperKnowledge'
import PaperReader from './PaperReader'
import TargetSetReview from './TargetSetReview'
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
  // Workspace tab continuity: Paper Intake is a returnable workspace tab.
  // The review/pinned-revision fields update the tab in place so a tab
  // return lands on the same draft at the same revision.
  const tabs = useOptionalOpenTabs()
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  // The owner params are this surface's only while this surface owns the
  // route. During a tab switch React Router keeps this component mounted
  // (lazy chunk suspension) with the OTHER surface's URL; acting on its
  // agentConversation attached the paper surface to the foreign interaction
  // and navigated back, pulling the scientist out of the tab they clicked
  // (review round 3 pull-back). Mirrors LiteratureBody's own view test —
  // PaperIntake is hosted at /literature/paper-intake and /literature?view=claims.
  const inLibrary = location.pathname === '/library' && params.get('view') === 'claims'
  const onOwnRoute = inLibrary ||
    location.pathname === '/literature/paper-intake' ||
    (location.pathname === '/literature' && params.get('view') === 'claims')
  const conversation = params.get('agentConversation'),
    taskId = params.get('agentTask'),
    actionId = params.get('agentAction'),
    // The URL is the tab's source of truth: tabPath('paper-intake') emits
    // reviewId/pinnedRevision from the tab record, and a tab return navigates
    // to that path. Stamping the tab from the URL params (instead of the
    // in-memory `source` state) keeps the identity across a hard reload —
    // retention is in-memory only, so `source` is empty after reload and the
    // wholesale tab replacement used to drop reviewId/pinnedRevision, after
    // which every tab round trip stripped the paper params and stranded the
    // scientist on the empty "Choose a PDF" surface (review round 3).
    reviewParam = params.get('paper'),
    revisionParam = params.get('paperVersion')
  const [view, setView] = useState<AgentTaskView | null>(null),
    [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [original, setOriginal] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [extractionSummary,setExtractionSummary]=useState('')
  const [extracting, setExtracting] = useState(false)
  const [reload, refresh] = useState(0)
  const [source, setSource] = useState<{ id: string; revision?: string; count: number } | null>(null)
  const [linkProject, setLinkProject] = useState(false)
  const [items, setItems] = useState<string[]>([])
  // The target-set review is local state only: opening it saves nothing.
  const [targetSetFor, setTargetSetFor] = useState<string | null>(null)
  const controllerVersion = controller?.interaction?.workingValues.draftVersion
  const restoredSource = useRef('')
  const adoptedSource = useRef('')
  const lastOwnerConversation = useRef<string | null>(null)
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
    // Foreign-surface params during a tab switch must not re-stamp (or
    // re-activate) this tab — see onOwnRoute above.
    if (!onOwnRoute) return
    tabs?.openTab(
      {
        id: 'paper-intake',
        kind: 'paper-intake',
        // Review identity comes from the URL params, so a cold deep-link mount
        // (e.g. after a hard reload, with the in-memory retention empty) stamps
        // the tab immediately instead of replacing it review-less; the snapshot
        // read's setParams restore path re-runs this effect too.
        ...(reviewParam ? { reviewId: reviewParam } : {}),
        ...(revisionParam ? { pinnedRevision: revisionParam } : {}),
        // Owner params ride on the tab so a tab return (including a re-click
        // of the already-active tab) reattaches to the same conversation;
        // tabPath('paper-intake') emits them just like gc-analysis (B1).
        ...(conversation ? { conversationId: conversation } : {}),
        ...(taskId ? { taskId } : {}),
        ...(actionId ? { actionId } : {}),
        title: inLibrary ? 'Review evidence' : 'Paper Intake',
      },
      true,
    );
    // Dep on the stable openTab callback, not the context value.
  }, [reviewParam, revisionParam, conversation, taskId, actionId, onOwnRoute, tabs?.openTab])
  // M1 — the page publishes the identifiers IT owns for the paper tab: the
  // paper (review) + the pinned revision (the live source may lead the URL
  // param until navigation lands) + the draft's project link when one is
  // set. The strip/chat read these through the resolver — one description.
  const publishedPaperId = reviewParam ?? source?.id
  const publishedRevision = revisionParam ?? source?.revision
  const studyIdParam = params.get('studyId')
  useRegisterWorkspaceContext(onOwnRoute ? 'paper-intake' : null, {
    ...(publishedPaperId ? { paperId: publishedPaperId } : {}),
    ...(publishedRevision ? { pinnedRevision: publishedRevision } : {}),
    ...(studyIdParam ? { studyId: studyIdParam } : {}),
    ...(conversation || taskId || actionId
      ? {
          analysisOwner: {
            ...(conversation ? { conversationId: conversation } : {}),
            ...(taskId ? { taskId: taskId } : {}),
            ...(actionId ? { actionId: actionId } : {}),
          },
        }
      : {}),
  })
  // ── Workspace tab continuity: draft retention ──────────────────────────
  // Key tracks the URL (paper/paperVersion) so a tab return reads the same
  // draft at the same revision; deep links to a different paper produce a
  // different key and beat the stale snapshot. Painted once per mount,
  // before the start/open revalidation lands.
  const intakeKey = useMemo(
    () => ({
      surface: 'paper-intake' as const,
      identity: getCurrentUserId() ?? '',
      draftId: params.get('paper') ?? 'new',
      pinnedRevision: params.get('paperVersion'),
    }),
    [params],
  )
  const paintedIntake = useRef(false)
  const latestIntake = useRef({ original, items, linkProject, source, extractionSummary })
  latestIntake.current = { original, items, linkProject, source, extractionSummary }
  useEffect(() => {
    return () => {
      viewRetention.retain(intakeKey, latestIntake.current)
    }
  }, [intakeKey])
  useEffect(() => {
    // A foreign surface's params (tab switch during lazy suspension) are not
    // this surface's owner: do not attach, do not clear the draft, do not
    // navigate — see onOwnRoute above.
    if (!onOwnRoute) return
    let live = true
    // Snapshot the route generation BEFORE the await: if the user navigates
    // to another surface (tab click) while interactions/start is in flight,
    // the response handler would run before React re-renders this surface
    // with the new location — neither `live` nor the onOwnRoute guard can
    // cancel in time, and the projection navigation below would overwrite
    // the user's navigation (review round 3 pull-back). Re-check after the
    // await: a bumped generation means the user moved on; drop the stale view.
    const gen = getRouteGeneration()
    async function open() {
      const runtime = controllerRef.current?.view
      const current = active(runtime ?? null)
      const pending = current?.actions.find((a) => a.actionId === current.currentActionId)
      const compatible = !pending || pending.adapterId === 'paper-intake'
      const owner =
        conversation && taskId
          ? { conversationId: conversation, taskId }
          : !inLibrary && compatible && runtime?.state.activeTaskId
            ? { conversationId: runtime.state.conversationId, taskId: runtime.state.activeTaskId }
            : undefined
      const scope = 'paper-intake'
      const binding = (!inLibrary && compatible ? runtime?.state.binding : undefined) ?? {
        endpoint: 'literature',
        scope,
        threadId: getThreadTabId(inLibrary ? JSON.stringify([scope, reviewParam, revisionParam]) : scope),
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
      if (getRouteGeneration() !== gen) return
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
    // Clear stale draft state only when re-attaching to a DIFFERENT KNOWN
    // owner. Not on first mount, not when open() below stamps the agent params
    // of the same draft (that re-run used to wipe the retained unsaved text),
    // and NOT when the params are merely absent: a param-stripping
    // re-navigation (conversation === null — e.g. a stale tab path or a
    // hand-edited URL) is not an owner change. open() below either reattaches
    // through the compatible runtime or re-stamps the same owner; clearing
    // there destroyed unsaved text with no prompt (review B1).
    const prevOwner = lastOwnerConversation.current
    lastOwnerConversation.current = conversation ?? null
    if (prevOwner !== null && conversation !== null && prevOwner !== conversation) {
      setSnapshot(null)
      setExtractionSummary('')
      setView(null)
      setError('')
      setOriginal('')
    }
    void open().catch((e) => {
      if (live) setError(e.message)
    })
    return () => {
      live = false
    }
  }, [conversation, taskId, onOwnRoute])
  // Painted AFTER the open() effect above: that effect resets draft fields on
  // mount, so the retained snapshot must land after it or the unsaved text
  // would be wiped before the scientist ever sees it. Once per mount; the
  // open()/read() flow then revalidates and converges the draft.
  useEffect(() => {
    if (paintedIntake.current) return
    paintedIntake.current = true
    const snap = viewRetention.read(intakeKey) as
      | {
          original?: string
          items?: string[]
          linkProject?: boolean
          source?: { id: string; revision?: string; count: number } | null
          extractionSummary?: string
        }
      | undefined
    if (!snap) return
    if (typeof snap.original === 'string') setOriginal(snap.original)
    if (Array.isArray(snap.items)) setItems(snap.items)
    if (typeof snap.linkProject === 'boolean') setLinkProject(snap.linkProject)
    if (!inLibrary && snap.source) setSource(snap.source)
    if (typeof snap.extractionSummary === 'string') setExtractionSummary(snap.extractionSummary)
  }, [intakeKey])
  useEffect(() => {
    if (!view) return
    let live = true
    async function read() {
      const s = await request<Snapshot>(path(view!.state.conversationId) + '/working-analysis')
      if (!live) return
      if (inLibrary && s.draft.source && (s.draft.source.reviewId !== reviewParam ||
          (s.draft.source.pin && s.draft.source.pin.revisionRef.id !== revisionParam))) {
        throw Error('This draft belongs to another paper or edition. Open it from Paper drafts.')
      }
      if (!display(s)) return
      const src = s.draft.source,
        key = [s.draft.id, src?.reviewId, src?.pin?.revisionRef.id].join('/')
      if (!inLibrary && src && restoredSource.current !== key) {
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
    window.addEventListener('pi-draft-updated', load)
    return () => {
      live = false
      window.removeEventListener('focus', load)
      window.removeEventListener('pi-draft-updated', load)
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
        if(id)p.set('evidence', id)
        else p.delete('evidence')
        return p
      },
      { replace: true },
    )
    jumpTo('intake-pdf')
  }
  const write: Write = async (edit, expectedVersion) => {
    if (!view || !snapshot || busy) return false
    const task = active(view)!,
      action = task.currentActionId
    setError('')
    setBusy(true)
    setExtracting(!!edit.extract || edit.operation === 'extract-paper-claims')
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
        if(edit.extract || edit.operation==='extract-paper-claims'){
          const added=result.working.draft.candidates.length-snapshot.draft.candidates.length
          setExtractionSummary(added>0 ? `Added ${added} proposed ${added===1?'finding':'findings'}. Review the wording and cited evidence below.` : 'No new findings were added. You can use your own wording and attach evidence from the PDF.')
        } else setExtractionSummary('')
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
      if (mounted.current) { setBusy(false); setExtracting(false) }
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
      if (inLibrary) {
        for (const key of ['view', 'paper', 'paperVersion', 'page', 'part'])
          if (params.has(key)) next.set(key, params.get(key)!)
      }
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
  const wording = (d?.original || original).trim()
  const readerMatchesDraft = !!source?.revision && source.id === d?.source?.reviewId && source.revision === d.source.pin?.revisionRef.id
  const sourceReady = !!(source?.revision || d?.source?.pin)
  const reviewForSave = () => {
    if (!c) return
    setItems(previous => [...new Set([...previous,c.id])])
    jumpTo('intake-save')
  }
  const addFinding = (statement:string) => write({
    operation: 'add-paper-claim', statement,
    ...(source?.revision ? {reviewId:source.id, revision:source.revision} : {}),
    ...(!d?.original && wording ? {original:wording} : {}),
  })
  const needsEvidence = d?.candidates.some(row =>
    (items.includes(row.id) || (row.broader && items.includes(row.broader.id))) &&
    (!row.evidenceIds.length || !items.includes(row.id)))
  useEffect(()=>{
    if(!source?.revision || !d || d.source?.pin || busy || !view ||
       params.get('paper')!==source.id || params.get('paperVersion')!==source.revision)return
    const key=[d.id,source.id,source.revision].join('/')
    if(adoptedSource.current===key)return
    adoptedSource.current=key
    void write({operation:'select-paper-source',reviewId:source.id,revision:source.revision})
  },[source,d,busy,view,params,write])
  const needsComparison = d?.candidates.some(
    (candidate) => items.includes(candidate.id) && candidate.derivation && !candidate.comparisonReview,
  )
  const savedAt = new Map<string, number>()
  for (const publication of snapshot?.publications ?? []) {
    for (const item of publication.items) savedAt.set(item, publication.draftVersion)
  }
  const reader = (
    <div key="pdf" className="paper-card" id="intake-pdf" tabIndex={-1}>
      <PaperReader onSource={sourceChanged} attach={readerMatchesDraft && c ? {
        finding:c.statement, disabled:busy, reviewForSave,
        link:(id) => write({ operation:'edit-paper-claim', candidateId:c.id, evidenceIds:[...new Set([...c.evidenceIds,id])] })
      } : undefined} />
      {sourceReady && <button onClick={() => jumpTo('intake-findings')}>Return to findings</button>}
    </div>
  )
  const findings = (
    <div key="findings" className="paper-findings">
      {snapshot && d && (
        <>
          <section className="paper-card" id="intake-findings" tabIndex={-1} aria-labelledby="finding-form-title">
            <h3 id="finding-form-title">Draft a finding</h3>
            {sourceReady && <p>Use your wording as a finding, or extract suggestions from the PDF.</p>}
            <label>
              Original claim or question
              <textarea
                value={d.original || original}
                readOnly={!!d.original}
                onChange={(e) => setOriginal(e.target.value)}
              />
            </label>
            <div className="paper-tools">
              {sourceReady && wording && !d.candidates.some(row=>row.statement===wording) && (
                <button className="paper-primary" disabled={busy} onClick={() => void addFinding(wording)}>Use my wording as a finding</button>
              )}
              {!d.original && original.trim() && (
                <button
                  disabled={busy}
                  onClick={() => void write({ operation: 'retain-paper-wording', original })}
                >
                  Keep original wording
                </button>
              )}
              <button
                className={wording ? undefined : 'paper-primary'}
                disabled={busy || !sourceReady}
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
              {source?.revision && !readerMatchesDraft && (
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
            </div>
            {sourceReady && (
              <details>
                <summary>Add a finding manually</summary>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const f = new FormData(e.currentTarget)
                    void addFinding(String(f.get('statement')).trim())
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
            {busy && <p role="status">{extracting ? (wording ? 'Reviewing PDF passages for this claim…' : 'Extracting findings from the PDF…') : 'Updating paper draft…'}</p>}
            {extractionSummary && <p role="status">{extractionSummary}</p>}
            {d.gaps.length > 0 && <>
              {!extractionSummary && !d.candidates.length && <p role="status">Extraction returned no findings. Choose “Use my wording as a finding” or add a finding manually, then attach evidence from the PDF.</p>}
              <details><summary>Extraction details ({d.gaps.length})</summary>{d.gaps.map((g,i)=><p key={i}>{g}</p>)}</details>
            </>}
          </section>
          {!!d.candidates.length && (
            <>
              <section className="paper-card" aria-label="Review finding">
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
                    openReader={() => selectEvidence('')}
                    reviewForSave={reviewForSave}
                  />
                )}
              </section>
              <fieldset className="paper-card" id="intake-save" tabIndex={-1}>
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
                  disabled={busy || !items.length || needsEvidence}
                  onClick={() => void write({ operation: 'prepare-paper-selection', items, linkProject })}
                >
                  Prepare selected findings for Save
                </button>
                {!items.length && <p>Select the findings to save to your knowledge layer.</p>}
                {needsEvidence && <p>Attach evidence to each selected finding. Include the source finding when selecting a broader claim.</p>}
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
                    className="paper-primary"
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
      {snapshot?.publications?.map((p) => {
        const reviewTask = view ? active(view) : null
        return (
        <section className="paper-card" key={p.id} aria-label="Saved paper selection">
          <h3>Saved paper selection</h3>
          <Link to="/find?q=My%20knowledge">My knowledge</Link>
          <p>
            Draft revision {p.draftVersion} · <a href={'/record/' + p.id}>Publication receipt</a>
          </p>
          {snapshot.targetSetTicket && reviewTask?.currentActionId && (
            <button
              disabled={busy}
              onClick={() => setTargetSetFor(targetSetFor === p.id ? null : p.id)}
            >
              {targetSetFor === p.id ? 'Close target set review' : 'Create target set'}
            </button>
          )}
          {targetSetFor === p.id && view && reviewTask?.currentActionId && (
            <TargetSetReview
              snapshot={snapshot}
              publication={p}
              conversationId={view.state.conversationId}
              taskId={reviewTask.taskId}
              actionId={reviewTask.currentActionId}
              onClose={() => setTargetSetFor(null)}
            />
          )}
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
        )
      })}
    </div>
  )
  return (
    <section
      aria-label="Paper Intake"
      className="paper-reader paper-workspace"
      tabIndex={-1}
      data-journey-board="paper-intake"
    >
      <header className="paper-header">
        <h2>{inLibrary ? 'Review evidence' : 'Paper Intake'}</h2>
        <div className="paper-tools">
          <Link to={inLibrary ? '/library?view=drafts' : '/literature?view=drafts'}>My paper drafts</Link>
          {(snapshot || error) && (
            <button disabled={busy} onClick={() => void newDraft()}>New paper draft</button>
          )}
        </div>
      </header>
      <nav className="paper-nav" aria-label="Paper intake sections">
        <button onClick={() => jumpTo('intake-pdf')}>PDF &amp; evidence</button>
        <button disabled={!snapshot} onClick={() => jumpTo('intake-findings')}>Findings</button>
        <button disabled={!d?.candidates.length} onClick={() => jumpTo('intake-save')}>Save claims</button>
      </nav>
      {error && <p role="alert">{error}</p>}
      {inLibrary && !source?.revision ? [reader] : sourceReady ? [findings, reader] : [reader, findings]}
    </section>
  )
}

function jumpTo(id:string) {
  const section=document.getElementById(id)
  section?.focus({preventScroll:true})
  section?.scrollIntoView?.({block:'start'})
}

export function ClaimEditor({
  candidate: c,
  snapshot,
  write,
  busy,
  reopen, openReader, reviewForSave,
}: {
  candidate: Candidate
  snapshot: Snapshot
  write: Write
  busy: boolean
  reviewForSave?: () => void
  openReader?: () => void
  reopen: (id: string) => void
}) {
  const [selected, setSelected] = useState(''),
    [query, setQuery] = useState(''),
    [options, setOptions] = useState<{ id: string; label: string; namespace?: string; description?: string }[]>([]),
    [error, setError] = useState('')
  const [highlight, setHighlight] = useState(0)
  const [wideSearch, setWideSearch] = useState(false)
  const [searchComplete, setSearchComplete] = useState(false)
  const binding = c.bindings.find((b) => b.id === selected || b.members.some((m) => m.id === selected))
  const target = binding?.members.find((m) => m.id === selected) ?? binding
  const role = binding ? snapshot.roles[c.objectType]?.[binding.role] : undefined
  const members = c.bindings.flatMap((b) => [b, ...b.members])
  const [buffer, setBuffer] = useState<{ value: string; version: number } | null>(null)
  const [surface, setSurface] = useState('')
  const scopeLabel = role?.prefixes.includes('*') ? 'All configured ontologies' : role?.prefixes.join(', ')
  const choose = (t: Term) => {
    setWideSearch(false)
    setSurface(t.surface)
    setSelected(t.id)
    setQuery(t.term)
    setError('')
  }
  useEffect(() => {
    let live = true
    setOptions([])
    setSearchComplete(false)
    setHighlight(0)
    if (!binding || query.trim().length < 2) return
    const timer = setTimeout(() => {
      void request<{ results: typeof options }>(
        '/paper-intake/reviews/terms?' +
          new URLSearchParams({ q: query, objectType: c.objectType, role: binding.role, ...(wideSearch ? { scope: 'all' } : {}) }),
      )
        .then((r) => {
          if (live) { setOptions(r.results); setSearchComplete(true); setError('') }
        })
        .catch((e) => {
          if (live) setError(e.message)
        })
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query, binding?.role, c.objectType, scopeLabel, wideSearch])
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
      <p className="paper-annotation">{annotated('statement')}</p>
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
          <p className="paper-annotation">{annotated('phrase')}</p>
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
        <div className="paper-bindings" key={b.id}>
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
            Ontology search scope
            <select value={wideSearch ? 'all' : 'role'} onChange={e => setWideSearch(e.target.value === 'all')}>
              <option value="role">Role default · {scopeLabel}</option>
              <option value="all">All configured ontologies</option>
            </select>
          </label>
          <a href={'/settings?' + new URLSearchParams({ paperObjectType: c.objectType, paperRole: binding.role }) + '#ontology-search'}
            target="_blank" rel="noreferrer">Edit my search defaults (opens in a new tab)</a>
          <label>
            Search ontology or edit term{' '}
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Term, synonym or ontology ID"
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
          {searchComplete && !options.length && <p role="status">
            No matches returned for “{query}” in {wideSearch ? 'the configured ontologies' : scopeLabel}.
          </p>}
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
      <h4>Evidence ({c.evidenceIds.length} attached)</h4>
      <div className="paper-tools">
        {openReader && <button className="paper-primary" onClick={openReader}>Attach evidence from PDF</button>}
        {c.evidenceIds.length > 0 && reviewForSave && <button disabled={busy} onClick={reviewForSave}>Review this finding for Save</button>}
      </div>
      {!c.evidenceIds.length && <p>Select a saved passage below, or open the PDF and select the lines that support this finding. For a graph, select its caption and draw a box around the panel.</p>}
      {snapshot.evidence.map((e) => (
        <div className="paper-evidence" key={e.id}>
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
