/**
 * WorkspaceTabStrip — browser-tab style strip of open workspace tabs.
 * Generalized from ProjectTabStrip to support any entity type.
 *
 * Tabs are color-coded by entity type:
 *   project = blue (--cl-type-project)
 *   run     = green (--cl-type-run)
 *   claim   = amber (--cl-type-claim)
 *   lab     = purple (--cl-type-lab)
 *
 * Each tab shows a type badge (P/R/C/L) and a close button.
 *
 * Spec reference: specs/computable-lab-ui-specification.md §4.2
 */

import { useNavigate } from 'react-router-dom'
import { bumpRouteGeneration } from '../session/routeGeneration'
import { useOpenTabs, backTargetId, forwardTargetId } from './OpenTabsContext'
import { entityTabType, splashTabId, type WorkspaceTab } from '../../event-editor/workspace/types'
import './WorkspaceTabStrip.css'

const TYPE_LABELS: Record<string, string> = {
  project: 'P',
  run: 'R',
  claim: 'C',
  lab: 'L',
}

export function WorkspaceTabStrip() {
  const { state, closeTab, activateTab, openTab, canGoBack, canGoForward, back, forward, withinBack, withinForward } = useOpenTabs()
  const navigate = useNavigate()
  // Surface-driven navigations bump the route generation when they LEAVE the
  // current pathname, so an in-flight async response on the outgoing surface
  // knows the user moved and must not navigate back over the move
  // (shared/session/routeGeneration.ts — the review round 3 pull-back).
  // Same-pathname navigations (re-clicks, param updates) re-render the
  // surface anyway; its own effect lifecycle (cleanup + re-run with a fresh
  // generation snapshot) cancels stale work there.
  const navigateTab = (path: string) => {
    if (new URL(path, window.location.origin).pathname !== window.location.pathname) {
      bumpRouteGeneration()
    }
    navigate(path)
  }

  const handleAddTab = () => {
    const tab: WorkspaceTab = { id: splashTabId(), kind: 'splash', title: 'New Tab' }
    openTab(tab, true, undefined, 'fresh')
    navigateTab('/splash')
  }

  const handleBack = () => {
    const canWithin = (() => {
      const e = state.tabs.find((t) => t.tab.id === state.activeTabId)
      return e ? e.contentCursor > 0 : false
    })()
    if (canWithin) {
      // Per-tab Back: compute target from current state, then move.
      const e = state.tabs.find((t) => t.tab.id === state.activeTabId)!
      const target = e.contentHistory[e.contentCursor - 1]
      withinBack()
      const path = target ? tabPath(target) : null
      if (path) navigateTab(path)
      return
    }
    const targetId = backTargetId(state)
    if (targetId === null) return
    back()
    const target = state.tabs.find((t) => t.tab.id === targetId)
    const path = target ? tabPath(target.tab) : null
    if (path) navigateTab(path)
  }

  const handleForward = () => {
    const canWithin = (() => {
      const e = state.tabs.find((t) => t.tab.id === state.activeTabId)
      return e ? e.contentCursor < e.contentHistory.length - 1 : false
    })()
    if (canWithin) {
      const e = state.tabs.find((t) => t.tab.id === state.activeTabId)!
      const target = e.contentHistory[e.contentCursor + 1]
      withinForward()
      const path = target ? tabPath(target) : null
      if (path) navigateTab(path)
      return
    }
    const targetId = forwardTargetId(state)
    if (targetId === null) return
    forward()
    const target = state.tabs.find((t) => t.tab.id === targetId)
    const path = target ? tabPath(target.tab) : null
    if (path) navigateTab(path)
  }

  return (
    <div className="workspace-tab-strip" role="tablist" data-testid="workspace-tab-strip">
      <div className="workspace-tab-strip__nav" data-testid="tab-history-nav">
        <button
          type="button"
          className="workspace-tab__nav-btn"
          disabled={!canGoBack}
          aria-label="Back"
          title="Back to previous tab"
          onClick={handleBack}
        >
          ←
        </button>
        <button
          type="button"
          className="workspace-tab__nav-btn"
          disabled={!canGoForward}
          aria-label="Forward"
          title="Forward to next tab"
          onClick={handleForward}
        >
          →
        </button>
      </div>
      {state.tabs
        .filter(({ tab }) => tab.kind !== 'collection')
        .map(({ tab }) => {
        const entityType = entityTabType(tab)
        const typeClass = entityType ? `workspace-tab--${entityType}` : ''
        const isActive = tab.id === state.activeTabId
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={isActive}
            tabIndex={0}
            className={
              isActive
                ? `workspace-tab workspace-tab--active ${typeClass}`
                : `workspace-tab ${typeClass}`
            }
            data-testid={`workspace-tab-${tab.id}`}
            onClick={() => {
              activateTab(tab.id)
              const path = tabPath(tab)
              if (path) navigateTab(path)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                activateTab(tab.id)
                const path = tabPath(tab)
                if (path) navigateTab(path)
              }
            }}
          >
            {entityType ? (
              <span className="workspace-tab__type-badge" aria-hidden>
                {TYPE_LABELS[entityType]}
              </span>
            ) : null}
            <span className="workspace-tab__label">{tab.title}</span>
            <button
              type="button"
              className="workspace-tab__close"
              aria-label={`Close ${tab.title}`}
              onClick={(e) => {
                e.stopPropagation()
                closeTab(tab.id)
              }}
            >
              ×
            </button>
          </div>
        )
      })}
      <div className="workspace-tab__add-wrap">
        <button
          className="workspace-tab__add"
          type="button"
          aria-label="Open new tab"
          data-testid="workspace-tab-add"
          onClick={() => handleAddTab()}
        >
          +
        </button>
      </div>
    </div>
  )
}

/** Resolve the route path for a workspace tab.
 *  Entity-type tabs (project/run/claim/lab-entity) have their own routes.
 *  Viewer tabs (deck/pdf/document/project-details/record-create/record-edit)
 *  are within-project tabs that don't have standalone routes — they're
 *  rendered inside the project workspace, so we don't navigate for them. */
export function tabPath(tab: WorkspaceTab): string | null {
  switch (tab.kind) {
    case 'project':
      return `/project/${tab.studyId}`
    case 'run':
      return `/runs/${tab.runId}${tab.activeProtocolId ? `?protocol=${encodeURIComponent(tab.activeProtocolId)}` : ''}`
    case 'claim':
      return `/claims/${tab.claimId}`
    case 'lab-entity':
      return `/lab/${tab.recordId}`
    case 'execution':
      return `/runs/${tab.runId}`
    // Viewer tabs don't have standalone routes — they live within a
    // project workspace. Return null to skip navigation.
    case 'deck':
      return `/deck/${tab.eventGraphId}${tab.runId ? '/' + tab.runId : ''}`
    case 'pdf':
      return `/artifact/pdf/${tab.artifactId}`
    case 'document':
      return `/artifact/document/${tab.artifactId}`
    case 'protocol-review':
      return `/ingestion/vendor-pdf/${tab.recordId}${tab.runId ? `?runId=${encodeURIComponent(tab.runId)}` : ''}`
    case 'gc-analysis': {
      // Working-analysis owner params ride along so a tab return reattaches
      // to the accepted conversation instead of cold-starting the analyzer.
      const q = new URLSearchParams()
      if (tab.conversationId) q.set('agentConversation', tab.conversationId)
      if (tab.taskId) q.set('agentTask', tab.taskId)
      if (tab.actionId) q.set('agentAction', tab.actionId)
      return `/runs/${encodeURIComponent(tab.runId)}/analysis${q.size ? `?${q}` : ''}`
    }
    case 'paper-intake': {
      // Owner params ride along (mirroring gc-analysis) so a tab return —
      // including a re-click of the already-active tab — reattaches to the
      // same conversation. Without them the re-navigation looks like an
      // owner change to PaperIntake's guard and wipes the unsaved draft.
      const q = new URLSearchParams()
      if (tab.reviewId) q.set('paper', tab.reviewId)
      if (tab.pinnedRevision) q.set('paperVersion', tab.pinnedRevision)
      if (tab.conversationId) q.set('agentConversation', tab.conversationId)
      if (tab.taskId) q.set('agentTask', tab.taskId)
      if (tab.actionId) q.set('agentAction', tab.actionId)
      return `/literature/paper-intake${q.size ? `?${q}` : ''}`
    }
    case 'gc-review':
      return `/runs/${encodeURIComponent(tab.runId)}/gc`
    case 'protocol-workbench':
      return `/runs/${encodeURIComponent(tab.runId)}/protocol`
    case 'sequence-specificity':
      return '/sequences/specificity/'+encodeURIComponent(tab.designId)
    case 'primer-design':
      return '/sequences/design/'+encodeURIComponent(tab.regionSetId)
    case 'sequence-regions':
      return '/sequences/regions/'+encodeURIComponent(tab.alignmentRunId)
    case 'oligo-comparison':
      return `/sequences/oligo-comparison/${encodeURIComponent(tab.alignmentRunId)}`
    case 'sequence-library':
      return '/sequences/library'+(tab.studyId?'?project='+encodeURIComponent(tab.studyId):'')
    case 'sequence-alignment': {
      const query=new URLSearchParams()
      if(tab.alignmentRunId)query.set('alignment',tab.alignmentRunId)
      else if(tab.collectionId)query.set('collection',tab.collectionId)
      else if(tab.stage)query.set('stage',tab.stage)
      if(tab.comparisonRunId)query.set('comparison',tab.comparisonRunId)
      return `/ingestion/dna${tab.studyId?'/'+encodeURIComponent(tab.studyId):''}${query.size?`?${query}`:''}`
    }
    case 'project-details':
      return null
    case 'record-create': {
      const parent = tab.nodeType === 'run' ? (tab.experimentId ?? tab.studyId) : (tab.nodeType === 'experiment' ? tab.studyId : undefined)
      return `/record/new/${tab.nodeType}${parent ? '/' + parent : ''}`
    }
    case 'record-edit':
      return `/record/${tab.recordId}`
    case 'collection':
      return `/${tab.collection}`
    case 'registry':
      return '/registry'
    case 'splash':
      return '/splash'
    default: {
      const _exhaustive: never = tab
      return _exhaustive ?? null
    }
  }
}
