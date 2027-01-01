/**
 * DeckHostPage — standalone route component for /deck/:eventGraphId/:runId?.
 *
 * Renders an event-graph deck (plate viewer) as its OWN top-level tab with a
 * full workspace shell (tab strip, deck toolbar, right pane, per-tab
 * breadcrumb). Mirrors ArtifactHostPage / RecordHostPage.
 *
 * The deck viewer requires the same provider stack that ProjectWorkspacePage
 * sets up for a `kind:'deck'` tab: EventEditorProvider (keyed on tab id so a
 * fresh canvas keeps its identity) wrapping FocusModalsProvider, with
 * ProtocolSelectionProvider around the shell and a ProtocolPreviewBridge
 * mounted inside. The run record is fetched on mount to resolve studyId +
 * title; a run-less (bare) deck falls back to the scratch study.
 */
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { AppShell } from './AppShell'
import { WorkspaceTabStrip } from './WorkspaceTabStrip'
import { WorkspaceControlsMenu } from './WorkspaceControlsMenu'
import { useOptionalOpenTabs } from './OpenTabsContext'
import { RightPane } from '../../event-editor/right-pane/RightPane'
import { WorkspaceProvider } from '../../event-editor/workspace/WorkspaceContext'
import { EventEditorProvider } from '../../event-editor/EventEditorContext'
import { FocusModalsProvider } from '../../event-editor/focus/FocusModalsProvider'
import { ProtocolSelectionProvider } from '../../event-editor/protocol/ProtocolSelectionContext'
import { ProtocolPreviewBridge } from '../../event-editor/protocol/ProtocolPreviewBridge'
import { Viewer } from '../../event-editor/viewer/Viewer'
import { DeckToolbar } from '../../event-editor/viewer/deck/DeckToolbar'
import { DeckChatSlice } from '../../event-editor/deck/DeckChatSlice'
import { SurfaceChatBridge } from './SurfaceChatBridge'
import { ChatFocusProvider } from '../../agent/ChatFocusContext'
import { useDeckAutosave } from '../../event-editor/deck/useDeckAutosave'
import { apiClient } from '../../shared/api/client'
import { SCRATCH_STUDY_ID } from '../../event-editor/legacyRouteResolution'
import { deckTabId, type WorkspaceTab } from '../../event-editor/workspace/types'
import '../../event-editor/viewer/viewer.css'
import '../../event-editor/styles/eventEditor.css'

interface DeckMeta {
  studyId: string
  title: string
}

/** Mounts the debounced deck autosave (a hook with no UI). */
function DeckAutosave() {
  useDeckAutosave()
  return null
}

export function DeckHostPage() {
  const { eventGraphId, runId } = useParams<{ eventGraphId: string; runId?: string }>()
  const openTabs = useOptionalOpenTabs()

  const [meta, setMeta] = useState<DeckMeta | null>(null)

  // Resolve the owning study + a human title. Run-bound decks fetch the run
  // record (studyId can come from payload.studyId or payload.links.studyId);
  // bare decks fall back to the scratch study and the graph id as the title.
  useEffect(() => {
    if (!eventGraphId) return
    let cancelled = false
    const setDefault = () => {
      if (!cancelled) setMeta({ studyId: SCRATCH_STUDY_ID, title: eventGraphId })
    }
    if (!runId) {
      setDefault()
      return
    }
    apiClient
      .getRecord(runId)
      .then((env) => {
        if (cancelled) return
        const p = env?.payload as
          | { studyId?: string; links?: { studyId?: string }; title?: string; projectIds?: string[] }
          | undefined
        const sid =
          p?.studyId ?? p?.links?.studyId ?? (p?.projectIds && p.projectIds[0]) ?? SCRATCH_STUDY_ID
        const t = typeof p?.title === 'string' && p.title.trim() ? p.title : eventGraphId
        setMeta({ studyId: sid, title: t })
      })
      .catch(() => setDefault())
    return () => {
      cancelled = true
    }
  }, [eventGraphId, runId])

  // Register/refresh the top-level tab so the strip shows it. Deps use the
  // stable `navigateActiveTab` callback (not the context object, which has a
  // fresh identity every provider render → infinite update loop).
  const navigateActiveTab = openTabs?.navigateActiveTab
  useEffect(() => {
    if (!eventGraphId || !meta || !navigateActiveTab) return
    const tab: WorkspaceTab = {
      id: deckTabId(eventGraphId),
      kind: 'deck',
      eventGraphId,
      ...(runId ? { runId } : {}),
      title: meta.title,
    }
    navigateActiveTab(tab)
  }, [eventGraphId, runId, meta, navigateActiveTab])

  if (!eventGraphId) {
    return (
      <AppShell brand="Deck">
        <p>Missing deck parameters.</p>
      </AppShell>
    )
  }
  if (!meta) {
    return (
      <AppShell brand="Deck">
        <p>Loading deck…</p>
      </AppShell>
    )
  }

  const deckTab: WorkspaceTab = {
    id: deckTabId(eventGraphId),
    kind: 'deck',
    eventGraphId,
    ...(runId ? { runId } : {}),
    title: meta.title,
  }
  const breadcrumb =
    openTabs?.state.tabs.find((t) => t.tab.id === deckTab.id)?.breadcrumb ?? []

  const leftPane = <Viewer tab={deckTab} />

  return (
    <WorkspaceProvider studyId={meta.studyId}>
      <EventEditorProvider
        key={deckTab.id}
        eventGraphId={eventGraphId}
        {...(runId ? { runId } : {})}
      >
        <FocusModalsProvider>
          {/* The deck route's universal chat: the ONE registrar (host
              "event-editor" — the YAML door registry id). The deck slice is
              PUBLISHED by DeckChatSlice (inside EventEditorProvider) and the
              registrar collects it through the store — position-independent, so
              the bridge and the publisher don't need to be siblings. The deck
              slice is REQUIRED for this host (config/chat/chat-hosts.yaml
              required_providers: [deck]); a missing publisher is a loud error,
              never a silent empty pane. The working-focus carrier its pane
              header renders is published by the registrar. */}
          <ChatFocusProvider>
            <DeckChatSlice />
            <SurfaceChatBridge host="event-editor" />
            <DeckAutosave />
            <ProtocolSelectionProvider>
              <AppShell
                brand={meta.title}
                layout="workspace"
                topbarTabs={<WorkspaceTabStrip />}
                workspaceControls={<WorkspaceControlsMenu label="Deck controls"><DeckToolbar tab={deckTab} breadcrumb={breadcrumb} /></WorkspaceControlsMenu>}
                leftPane={leftPane}
                rightPaneHasChat rightPane={<RightPane />}
              />
            </ProtocolSelectionProvider>
          </ChatFocusProvider>
          <ProtocolPreviewBridge />
        </FocusModalsProvider>
      </EventEditorProvider>
    </WorkspaceProvider>
  )
}
