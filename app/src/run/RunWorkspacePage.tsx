import { RunAttachmentDialog } from './RunAttachmentDialog'
import {ExperimentalNotesPanel} from '../shared/records/ExperimentalNotes'
import {ProtocolInspectionSession} from './ProtocolInspectionSession'
/**
 * RunWorkspacePage - Main page for run workspace with Plan/Execute mode toggle.
 * Route: /project/:studyId/run/:runId?mode=plan|execute
 * 
 * - Plan Mode: Shows the Event Editor (LabwareEventEditor)
 * - Execute Mode: Shows the ExecutionView with step-by-step navigation
 * - Both modes read from the same EventGraph document
 * - Right rail adapts: Plan → AI tab; Execute → Chat tab with run conversation
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { EventEditorProvider } from '../event-editor/EventEditorContext'
import { WorkspaceProvider } from '../event-editor/workspace/WorkspaceContext'
import { HarnessChatPane } from '../agent/HarnessChatPane'
import { DeckChatSlice } from '../event-editor/deck/DeckChatSlice'
import { SurfaceChatBridge } from '../shared/shell/SurfaceChatBridge'
import type { AiContext } from '../types/aiContext'
import { RunWorkspaceShell } from './RunWorkspaceShell'
import { RunDeckPersistence } from './RunDeckPersistence'
import { useModeToggle, ModeToggle, type RunMode } from './lib/mode-toggle'
import { RunExecutionSurface } from './RunExecutionSurface'
import { RunViewNavigation } from './RunViewNavigation'
import { DeckViewer } from '../event-editor/viewer/deck/DeckViewer'
import { DeckToolbar } from '../event-editor/viewer/deck/DeckToolbar'
import { FocusModalsProvider } from '../event-editor/focus/FocusModalsProvider'
import { ProtocolSelectionProvider } from '../event-editor/protocol/ProtocolSelectionContext'
import { ChatFocusProvider } from '../agent/ChatFocusContext'
import { ProtocolPreviewBridge } from '../event-editor/protocol/ProtocolPreviewBridge'
import { AuditorPacketExport } from '../qms/DeviationAndAuditorPacket'
import { RunNavPane } from './RunNavPane'
import { RunProtocolStepsLoader } from './RunProtocolStepsLoader'
import { RoleBindingProposalsPanel } from './RoleBindingProposalsPanel'
import { RunProtocolList } from './RunProtocolList'
import { RunPlanGraphBuild } from './RunPlanGraphBuild'
import { GcRunSheetSection } from './gc/GcRunSheetSection'
import { RunAcquisitionSection } from './acquisition/RunAcquisitionSection'
import { apiClient } from '../shared/api/client'
import { useOptionalOpenTabs } from '../shared/shell/OpenTabsContext'
import { deckTabId, runTabId, type WorkspaceTab } from '../event-editor/workspace/types'
import { openContent } from '../shared/lib/openContent'
import { SCRATCH_STUDY_ID } from '../event-editor/legacyRouteResolution'
import './RunWorkspacePage.css'
import '../event-editor/viewer/viewer.css'
import '../event-editor/styles/eventEditor.css'

export function RunWorkspacePage() {
  const { studyId: urlStudyId, runId } = useParams<{ studyId?: string; runId: string }>()
  const { mode, setMode } = useModeToggle()
  // u1resultsroute: carried across into the editor results route so ?id=<eventGraphId>
  // (and any other query) survives the navigation from the run surface.
  const [workspaceSearchParams, setWorkspaceSearchParams] = useSearchParams()
  // The run's data door is collapsed by default (it used to mount always and
  // consume the deck stage). ?section=acquisition is its single open control.
  const attachment = workspaceSearchParams.get('attachProtocol')
  const acquisitionOpen = workspaceSearchParams.get('section') === 'acquisition'
  const bindingsOpen = workspaceSearchParams.get('section') === 'bindings'
  const notesOpen = workspaceSearchParams.get('section') === 'notes'
  const [notesMounted,setNotesMounted]=useState(notesOpen)
  useEffect(()=>{if(notesOpen)setNotesMounted(true)},[notesOpen])
  const bindingsControl = useRef<HTMLButtonElement>(null)
  const [resolvedStudyId, setResolvedStudyId] = useState<string | null>(urlStudyId ?? null)
  const [resolvedEventGraphId, setResolvedEventGraphId] = useState<string | undefined>(undefined)
  const [runTitle, setRunTitle] = useState<string | null>(null)
  // GC-12 (D1): the run record's `kind`, resolved by the existing mount
  // getRecord below. The GC run-sheet section mounts ONLY when the record is
  // a `run` (the /runs/:runId surface is a RUN-record id — GC-D1). A non-run
  // record (or an unresolved record) never mounts the section — the DNA case
  // stays byte-identical (bait #2). No SECOND getRecord is fired here; this
  // reuses the page's single mount fetch.
  const [runKind, setRunKind] = useState<string | null>(null)
  const [plannedRunId, setPlannedRunId] = useState<string | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const loadKey = `${runId ?? ''}:${urlStudyId ?? ''}`
  const [runLoad, setRunLoad] = useState<{ key: string; ready?: boolean; error?: string }>({ key: '' })
  const openTabs = useOptionalOpenTabs()
  const savedRunTab = openTabs?.state.tabs.find(entry => entry.tab.kind === 'run' && entry.tab.runId === runId)?.tab
  const activeProtocolId = workspaceSearchParams.get('protocol') ?? (savedRunTab?.kind === 'run' ? savedRunTab.activeProtocolId : undefined)

  // When studyId is not in the URL (route /runs/:runId), fetch it from
  // the run record's payload. Also fetch the methodEventGraphId so the
  // EventEditorProvider can load the run's method deck. A loaded run without
  // a parent uses scratch; a failed load must never mount an empty editable run.
  useEffect(() => {
    if (!runId) return
    let cancelled = false
    setRunLoad({ key: loadKey })
    setPlannedRunId(null)
    Promise.resolve().then(() => apiClient.getRecordWithUI(runId))
      .then((env) => {
        if (cancelled) return
        if (!env.record?.payload) throw new Error('The server did not return the run record.')
        const payload = env.record.payload as Record<string, unknown>
        const sid = typeof payload.studyId === 'string' ? payload.studyId : null
        if (!cancelled) setResolvedStudyId(urlStudyId ?? sid ?? SCRATCH_STUDY_ID)
        const egId = typeof payload.methodEventGraphId === 'string' ? payload.methodEventGraphId : undefined
        if (!cancelled) setResolvedEventGraphId(egId)
        const t = typeof payload.title === 'string' && payload.title.trim() ? payload.title : null
        if (!cancelled) setRunTitle(t)
        const k = typeof payload.kind === 'string' ? payload.kind : null
        if (!cancelled) setRunKind(k)
        const prr = payload.plannedRunRef as { id?: string } | undefined
        setPlannedRunId(payload.kind === 'planned-run' ? runId : typeof prr?.id === 'string' && prr.id ? prr.id : null)
        setRunLoad({ key: loadKey, ready: true })
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setRunLoad({ key: loadKey, error: error instanceof Error ? error.message : 'The server could not load the run.' })
        }
      })
    return () => { cancelled = true }
  }, [urlStudyId, runId, loadKey, loadAttempt])

  useEffect(() => {
    if (bindingsOpen && plannedRunId) document.getElementById('run-role-bindings')?.focus({ preventScroll: true })
  }, [bindingsOpen, plannedRunId])

  // Open a run tab on mount (deep-links, direct navigation, refresh) — but
  // IN THE CURRENT TAB (browser model), not a separate/duplicate top-level tab.
  // Deps: the stable `navigateActiveTab` callback (memoized inside
  // OpenTabsProvider), NOT the context object itself — that object gets a
  // fresh identity on every provider render, and depending on it here made
  // this effect re-fire on every dispatch it caused (infinite update loop).
  const navigateActiveTab = openTabs?.navigateActiveTab
  useEffect(() => {
    if (!runId || !navigateActiveTab) return
    const title = runTitle ?? `Run ${runId}`
    navigateActiveTab({ id: runTabId(runId), kind: 'run', runId, title, ...(activeProtocolId ? { activeProtocolId } : {}) })
  }, [runId, runTitle, navigateActiveTab, activeProtocolId])

  // Reflect an instant run rename (dispatched by DeckToolbar on commit) in the
  // displayed title and the top-level run tab without waiting for a refetch.
  useEffect(() => {
    if (!runId) return
    const onRenamed = (event: Event) => {
      const detail = (event as CustomEvent<{ runId?: string; title?: string }>).detail
      if (detail?.runId === runId && typeof detail.title === 'string') {
        setRunTitle(detail.title)
      }
    }
    window.addEventListener('cl:run-renamed', onRenamed)
    return () => window.removeEventListener('cl:run-renamed', onRenamed)
  }, [runId])

  const aiContext = useMemo((): AiContext => ({
    surface: 'run-workspace',
    summary: `Run workspace: ${runId}${runTitle ? ` — ${runTitle}` : ''}`,
    surfaceContext: {
      runId,
      recordDraftTarget: {recordId:runId},
      studyId: resolvedStudyId,
      runTitle: runTitle ?? null,
      mode,
      ...(resolvedEventGraphId ? { eventGraphId: resolvedEventGraphId } : {}),
    },
    editorMode: mode,
  }), [runId, resolvedStudyId, runTitle, mode, resolvedEventGraphId])

  // CHATHOST-CONSOLIDATE-1: the universal chat is registered by the ONE
  // registrar (host="run-workspace") INSIDE the EventEditorProvider below
  // (the page's top-level call used to sit above the provider and therefore
  // could never wire onAcceptEvent or the ghost seam — the spec §1 defect).
  // The pane consumes the chat through the app-level AiPanelContext, so the
  // call's position in the tree does not
  // change what the pane sees.

  if (!runId) {
    return (
      <div className="run-workspace-page__error">
        <h1>Missing run</h1>
        <p>Run ID is missing from the URL.</p>
      </div>
    )
  }

  if (runLoad.key === loadKey && runLoad.error) {
    return (
      <div className="run-workspace-page__error" role="alert">
        <h1>Could not load this run</h1>
        <p>Run {runId} is unavailable from this app. Check the app address or retry loading it.</p>
        <p>{runLoad.error}</p>
        <button type="button" onClick={() => { setRunLoad({ key: loadKey }); setLoadAttempt(value => value + 1) }}>Retry loading run</button>
      </div>
    )
  }

  if (runLoad.key !== loadKey || !runLoad.ready || !resolvedStudyId) {
    return (
      <div className="run-workspace-page__error">
        <p>Loading run…</p>
      </div>
    )
  }

  const title = runTitle ?? `Run ${runId}`

  const deckTab: WorkspaceTab = {
    id: runTabId(runId),
    kind: 'deck',
    eventGraphId: resolvedEventGraphId ?? '',
    ...(runId ? { runId } : {}),
    title,
  }

  const runBreadcrumb = openTabs?.state.tabs.find((t) => t.tab.id === runTabId(runId))?.breadcrumb ?? []

  return (
    <ProtocolSelectionProvider>
      <ProtocolInspectionSession runId={runId} />
      <RunProtocolStepsLoader runId={runId} {...(activeProtocolId ? { activeProtocolId } : {})} />
      <WorkspaceProvider studyId={resolvedStudyId}>
        <EventEditorProvider
          runId={runId}
          {...(resolvedEventGraphId ? { eventGraphId: resolvedEventGraphId } : {})}
        >
          <ProtocolPreviewBridge />
          <FocusModalsProvider>
            {/* LEG E / E-α: the pane's working-focus carrier. The bridge
                (below) PUBLISHES the run's resolved working focus — the
                focused step from ProtocolSelectionContext — and the
                HarnessChatPane's SurfaceFocusHeader (the rightPane slot)
                RENDERS it; both live inside this provider so the run chat
                keeps its "what are we looking at" header after LEG D deleted
                the legacy ChatContextHeader. Deck precedent:
                DeckHostPage.tsx:138 wraps the deck subtree the same way. */}
            <ChatFocusProvider>
              {/* CHATHOST-CONSOLIDATE-1: the ONE registrar (host
                  "run-workspace" — the YAML door registry id). The deck slice is
                  PUBLISHED by DeckChatSlice (inside EventEditorProvider, INSIDE
                  the provider where it reads the real editor state) and the
                  registrar collects it through the store. The run door passes its
                  own base context (surface 'run-workspace', the run title, the
                  plan/execute mode) — the collector keeps the run surface/summary/
                  editorMode and merges the deck slice's endpoint/scope/handlers +
                  the well-selection context (the J1 selectedWells channel, which
                  the old top-level page call could never see). The deck slice is
                  REQUIRED for this host (config/chat/chat-hosts.yaml
                  required_providers: [deck]); a missing publisher is a loud
                  error, never a silent empty pane. */}
              <DeckChatSlice />
              {/* d2persist: a hand-placed labware on THIS deck commits through
                  the existing governed save (the graph's editorLayout is the
                  one placement authority); a failed save is visible. */}
              <RunDeckPersistence />
              {attachment && /^[A-Za-z0-9_-]{1,160}$/.test(attachment) &&
                <RunAttachmentDialog key={runId + ':' + attachment} runId={runId} title={title} protocolId={attachment}
                  close={attached => {
                    const next = new URLSearchParams(workspaceSearchParams)
                    next.delete('attachProtocol')
                    if (attached) next.set('protocol', attached)
                    setWorkspaceSearchParams(next, { replace: true })
                  }} />}
              <SurfaceChatBridge host="run-workspace" base={{ context: aiContext, scope: runId }} />
              <RunWorkspaceShell
                plateWorkspaceId={openTabs?.state.activeTabId ?? runTabId(runId)}
                navPane={<RunNavPane title={title} runId={runId} studyId={resolvedStudyId} />}
                rightPaneHasChat rightPane={<HarnessChatPane />}
                primaryControls={
                  <>
                    <ModeToggle mode={mode} onChange={setMode} />
                    {/* Deck editor door: the step-binding surface (Protocol tab
                        step chips → StepInvestigationPanel) lives on the deck
                        editor route. Without this button the ONLY way in is a
                        URL the biologist would have to know — Principle 14
                        hides required controls. The deck is already the run's
                        stage; this opens it in the full editor. As a PRIMARY
                        action it stays visible by default (Principle 14) —
                        never inside the contextual "Run controls" menu. */}
                    {resolvedEventGraphId ? (
                      <DeckEditDoor runId={runId} eventGraphId={resolvedEventGraphId} />
                    ) : null}
                  </>
                }
                controls={
                  <div className="run-workspace-toolbar">
                    {runKind === 'run' && <details className="run-auditor-tools">
                      <summary>Export audit evidence</summary>
                      <AuditorPacketExport runId={runId} />
                    </details>}
                    {runKind==='run'&&<button type="button" aria-pressed={notesOpen} onClick={()=>{const next=new URLSearchParams(workspaceSearchParams);if(notesOpen)next.delete('section');else next.set('section','notes');setWorkspaceSearchParams(next,{replace:true})}}>Experimental notes</button>}
                    {/* u1acqdoor: the ONE toolbar entry into the run's data.
                        It REPLACES the legacy Results link (which LEFT the run
                        into /runs/<id>/editor/results — the legacy editor page
                        being retired by L2-LEGACY-EDITOR-RETIREMENT-1). This is
                        a SAME-ROUTE affordance: a button that scrolls + focuses
                        the run-owned acquisition section below. It carries the
                        current search string into ?section=acquisition so the
                        state survives a refresh, and it NEVER navigates away
                        from /runs/<id> (the URL stays on the run surface).
                        u2fix (defect 2): rendered ONLY when the resolved record
                        is kind 'run' — mirrors the section's OWN gate below. */}
                    {runKind === 'run' ? (
                    <button
                      type="button"
                      className="run-workspace-toolbar__data"
                      data-testid="run-toolbar-data"
                      aria-pressed={acquisitionOpen}
                      onClick={() => {
                        const next = new URLSearchParams(workspaceSearchParams.toString())
                        // Toggle: the data door is COLLAPSED by default so the
                        // deck keeps the whole stage; the toolbar button is the
                        // one control that opens (and closes) it.
                        if (acquisitionOpen) {
                          next.delete('section')
                          setWorkspaceSearchParams(next, { replace: true })
                          return
                        }
                        next.set('section', 'acquisition')
                        setWorkspaceSearchParams(next, { replace: true })
                        // The door is MOUNTED by this state change, so the
                        // element may not exist for a frame or two: retry a
                        // few frames instead of silently dropping the focus.
                        const focusDoor = (attempt = 0) => {
                          const el = document.getElementById('run-acquisition')
                          if (!el) {
                            if (attempt < 10) requestAnimationFrame(() => focusDoor(attempt + 1))
                            return
                          }
                          // Same-route "lands in the section": focus (works in
                          // jsdom + real browsers). scrollIntoView is guarded —
                          // jsdom does not implement it.
                          el.focus({ preventScroll: true })
                          if (typeof el.scrollIntoView === 'function') {
                            el.scrollIntoView({ behavior: 'smooth', block: 'start' })
                          }
                        }
                        requestAnimationFrame(() => focusDoor())
                      }}
                    >
                      Data
                    </button>
                    ) : null}
                    <RunProtocolList runId={runId} {...(activeProtocolId ? { activeProtocolId } : {})} onSelect={id => {
                      const next = new URLSearchParams(workspaceSearchParams)
                      next.set('protocol', id)
                      setWorkspaceSearchParams(next)
                    }} />
                    <RunPlanGraphBuild runId={runId} />
                    <DeckToolbar tab={deckTab} breadcrumb={runBreadcrumb} />
                    {plannedRunId ? <button ref={bindingsControl} type="button" data-menu-dismiss="true" aria-expanded={bindingsOpen} aria-controls="run-role-bindings" onClick={() => {
                      const next = new URLSearchParams(workspaceSearchParams)
                      if (bindingsOpen) next.delete('section')
                      else next.set('section', 'bindings')
                      setWorkspaceSearchParams(next, { replace: true })
                      const menu = bindingsControl.current?.closest('details')
                      if (menu) menu.open = false
                    }}>Role bindings</button> : null}
                  </div>
                }
              >
                {/* GC-12 (D1/D2): the additive GC run-sheet section — mounts
                    ONLY when the record resolved as kind 'run' (the /runs/:runId
                    surface is a RUN-record id). The section renders NOTHING
                    when no instrument-sequence links the run (the DNA case is
                    byte-identical — bait #2) and owns its own single probe. */}
                {runKind === 'run' ? <GcRunSheetSection runId={runId} /> : null}
                {runKind==='run'&&notesMounted&&<div hidden={!notesOpen}><ExperimentalNotesPanel key={runId} recordId={runId}/></div>}
                {/* u1acqdoor: the RUN-OWNED acquisition section — the always-present
                    data door. Mounts on EVERY kind-'run' page, even when nothing links
                    an instrument-sequence (it does NOT share GcRunSheetSection's
                    null-gate — that gate is the defect this unit ends). It lists the
                    acquisition packages whose sourceRunRef names this run and offers
                    the attach affordance. It reuses the page's resolved methodEventGraphId
                    (no second probe) for the door's run-scoped attach binding. */}
                {runKind === 'run' && acquisitionOpen ? (
                  <RunAcquisitionSection
                    runId={runId}
                    eventGraphId={resolvedEventGraphId}
                    onClose={() => {
                      const next = new URLSearchParams(workspaceSearchParams.toString())
                      next.delete('section')
                      setWorkspaceSearchParams(next, { replace: true })
                    }}
                  />
                ) : null}
                {/* u1acqdoor: a non-'run' record resolved at /runs/:id NAMES its kind
                    (one line) and renders NO acquisition section — no guessed kind for
                    an unresolvable id (runKind stays null, the not-found behaviour is
                    preserved). */}
                {runKind !== null && runKind !== 'run' ? (
                  <p className="run-workspace-kind-label" data-testid="run-kind-label">
                    This record is a {runKind}, not a run.
                  </p>
                ) : null}
                {plannedRunId && bindingsOpen ? (
                  <section id="run-role-bindings" className="run-role-bindings" aria-label="Role bindings" tabIndex={-1}>
                    <div className="run-role-bindings__controls">
                      <button type="button" onClick={() => {
                        const next = new URLSearchParams(workspaceSearchParams)
                        next.delete('section')
                        setWorkspaceSearchParams(next, { replace: true })
                        bindingsControl.current?.closest('details')?.querySelector('summary')?.focus()
                      }}>Close role bindings</button>
                    </div>
                    <div className="run-role-bindings__body"><RoleBindingProposalsPanel runId={plannedRunId} /></div>
                  </section>
                ) : null}
                <RunWorkspaceContent runId={runId} mode={mode} />
              </RunWorkspaceShell>
            </ChatFocusProvider>

          </FocusModalsProvider>
        </EventEditorProvider>
      </WorkspaceProvider>
    </ProtocolSelectionProvider>
  )
}

/**
 * RunWorkspaceContent - renders the action pane by mode: Execute = ExecutionView,
 * Plan = DeckViewer.
 */
interface RunWorkspaceContentProps {
  runId: string
  mode: RunMode
}

function RunWorkspaceContent({ runId, mode }: RunWorkspaceContentProps) {
  return <RunExecutionSurface runId={runId} active={mode==='execute'}>{mode === 'plan' && <RunViewNavigation />}<DeckViewer /></RunExecutionSurface>
}

/**
 * DeckEditDoor — the run workspace's visible door into the deck editor.
 *
 * The step-binding surface (Protocol tab step chips → StepInvestigationPanel)
 * lives on the /deck/<graph>/<run> editor route. Before this door the only way
 * a biologist could reach it was a URL they would have to know — the deck is
 * the run's stage here, but the editor with the protocol rail is a different
 * surface. This button opens it through the workspace tab model (openContent)
 * so the tab strip and breadcrumb carry the biologist back.
 */
function DeckEditDoor({ runId, eventGraphId }: { runId: string; eventGraphId: string }) {
  const navigate = useNavigate()
  const openTabs = useOptionalOpenTabs()
  return (
    <button
      type="button"
      data-testid="run-edit-deck"
      title="Open this run's deck in the step-binding editor"
      onClick={() => {
        const tab: WorkspaceTab = {
          id: deckTabId(eventGraphId),
          kind: 'deck',
          eventGraphId,
          ...(runId ? { runId } : {}),
          title: 'Deck editor',
        }
        if (openTabs) openContent(openTabs, navigate, tab, `/deck/${encodeURIComponent(eventGraphId)}/${encodeURIComponent(runId)}`)
        else navigate(`/deck/${encodeURIComponent(eventGraphId)}/${encodeURIComponent(runId)}`)
      }}
    >
      Edit deck
    </button>
  )
}
