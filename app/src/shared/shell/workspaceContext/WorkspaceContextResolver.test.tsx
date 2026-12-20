/**
 * WorkspaceContextResolver — M1 gate suite.
 *
 * Covers (plan M1 "Done when"):
 *  - a run reached DIRECTLY (link/refresh) — the strip resolves from the
 *    settled active tab, never the last-visited project;
 *  - a nested project asset (inner asset resolved inside a project tab);
 *  - two tabs with the SAME title — identity is the tab id + page-owned ids,
 *    titles are display text only;
 *  - a personal paper (paper + pinned revision preserved; library scope);
 *  - an unscoped surface;
 *  - an inaccessible (denied) parent and an unknown relationship;
 *  - the stale-response race: a DELAYED old tab's answer must never
 *    repopulate title/project (the generation guard).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import {
  resolveWorkspaceContext,
  createResolverSession,
  useWorkspaceContext,
  useRegisterWorkspaceContext,
  workspaceContextRegistry,
  type WorkspaceParent,
} from './WorkspaceContextResolver'
import { OpenTabsProvider, tabsStorageKey, useOpenTabs } from '../OpenTabsContext'
import type { OpenTabsState } from '../OpenTabsContext'
import type { WorkspaceTab } from '../../../event-editor/workspace/types'

function tabsState(tabs: Array<{ id: string; tab: WorkspaceTab }>, activeTabId: string | null): OpenTabsState {
  return {
    tabs: tabs.map(({ tab }) => ({
      tab,
      activeRightPaneMode: 'ai' as const,
      breadcrumb: [],
      contentHistory: [tab],
      contentCursor: 0,
    })),
    activeTabId,
    history: tabs.map((t) => t.id),
    historyCursor: Math.max(0, tabs.findIndex((t) => t.id === activeTabId)),
  }
}

const gcTab: WorkspaceTab = {
  id: 'tab-gc',
  kind: 'gc-analysis',
  runId: 'RUN-1',
  conversationId: 'CNV-1',
  taskId: 'TASK-1',
  actionId: 'ACT-1',
  title: 'Ashley\u2019s three eggs',
}

const paperTab: WorkspaceTab = {
  id: 'tab-paper',
  kind: 'paper-intake',
  reviewId: 'PSR-9',
  pinnedRevision: 'REV-3',
  title: 'PPAR\u03b1 hypothesis review',
}

const projectTab: WorkspaceTab = {
  id: 'tab-proj',
  kind: 'project',
  studyId: 'STU-2',
  title: 'Project two',
}

describe('resolveWorkspaceContext (pure)', () => {
  it('resolves a DIRECTLY linked run tab from the settled tab — not visit history', () => {
    // The run tab is active; a project tab sits later in visit history — the
    // resolver must NOT use it (last-visited is another question with
    // different callers: activeProjectFromTabs steps 2/3).
    const state = tabsState(
      [{ id: 'tab-gc', tab: gcTab }, { id: 'tab-proj', tab: projectTab }],
      'tab-gc',
    )
    const resolved = resolveWorkspaceContext({ tabs: state, pageOwned: { runId: 'RUN-1' } })
    expect(resolved.state).toBe('resolved')
    expect(resolved.activeTab?.id).toBe('tab-gc')
    // GC preserves the run AND the working-analysis owner.
    expect(resolved.pageOwned.runId).toBe('RUN-1')
    expect(resolved.title).toBe('Ashley\u2019s three eggs')
  })

  it('resolves a nested project asset: the inner tab keeps its owner ids', () => {
    const state = tabsState([{ id: 'tab-gc', tab: gcTab }], 'tab-gc')
    const resolved = resolveWorkspaceContext({
      tabs: state,
      pageOwned: {
        studyId: 'STU-1',
        runId: 'RUN-1',
        analysisOwner: { conversationId: 'CNV-1', taskId: 'TASK-1', actionId: 'ACT-1' },
        innerAssetId: 'RUN-1',
      },
    })
    expect(resolved.state).toBe('resolved')
    expect(resolved.scopeKind).toBe('project')
    expect(resolved.pageOwned.analysisOwner?.conversationId).toBe('CNV-1')
    expect(resolved.pageOwned.runId).toBe('RUN-1')
  })

  it('two tabs with the SAME title resolve by id + page-owned ids — titles are display text', () => {
    const twinA: WorkspaceTab = { ...gcTab, id: 'tab-gc-a', runId: 'RUN-A', title: 'Same title' }
    const twinB: WorkspaceTab = { ...gcTab, id: 'tab-gc-b', runId: 'RUN-B', title: 'Same title' }
    const state = tabsState([{ id: 'tab-gc-a', tab: twinA }, { id: 'tab-gc-b', tab: twinB }], 'tab-gc-b')
    const resolved = resolveWorkspaceContext({ tabs: state, pageOwned: { runId: 'RUN-B' } })
    expect(resolved.activeTab?.id).toBe('tab-gc-b')
    expect(resolved.pageOwned.runId).toBe('RUN-B')
  })

  it('a personal paper keeps paper + pinned revision; scope is the library without a project', () => {
    const state = tabsState([{ id: 'tab-paper', tab: paperTab }], 'tab-paper')
    const resolved = resolveWorkspaceContext({
      tabs: state,
      pageOwned: { paperId: 'PSR-9', pinnedRevision: 'REV-3' },
    })
    expect(resolved.state).toBe('resolved')
    expect(resolved.scopeKind).toBe('library')
    expect(resolved.pageOwned.paperId).toBe('PSR-9')
    expect(resolved.pageOwned.pinnedRevision).toBe('REV-3')
  })

  it('a paper opened inside a project scopes to the project', () => {
    const state = tabsState([{ id: 'tab-paper', tab: paperTab }], 'tab-paper')
    const resolved = resolveWorkspaceContext({ tabs: state, pageOwned: { studyId: 'STU-1', paperId: 'PSR-9' } })
    expect(resolved.scopeKind).toBe('project')
  })

  it('an unscoped surface (no active tab, no page-owned ids) is explicit', () => {
    const resolved = resolveWorkspaceContext({ tabs: tabsState([], null) })
    expect(resolved.state).toBe('unscoped')
    expect(resolved.scopeKind).toBe('unscoped')
    expect(resolved.title).toBeNull()
  })

  it('an inaccessible (denied) parent reveals no title; unknown is explicit too', () => {
    const state = tabsState([{ id: 'tab-paper', tab: paperTab }], 'tab-paper')
    const denied: WorkspaceParent = { studyId: 'STU-X', title: 'Secret project', relationship: 'denied' }
    const r1 = resolveWorkspaceContext({ tabs: state, pageOwned: { studyId: 'STU-X' }, parent: denied })
    expect(r1.state).toBe('inaccessible')
    expect(r1.title).toBeNull()
    expect(r1.parent).toBeNull()

    const unknown: WorkspaceParent = { studyId: 'STU-Y', relationship: 'unknown' }
    const r2 = resolveWorkspaceContext({ tabs: state, pageOwned: { studyId: 'STU-Y' }, parent: unknown })
    expect(r2.state).toBe('unknown-relationship')
  })

  it('loading is explicit while the parent question is in flight', () => {
    const state = tabsState([{ id: 'tab-paper', tab: paperTab }], 'tab-paper')
    const resolved = resolveWorkspaceContext({ tabs: state, parentLoading: true })
    expect(resolved.state).toBe('loading')
    expect(resolved.title).toBeNull()
  })

  it('the settled tab\u2019s OWN ids ride the resolution with NO page registration (GC run + owner)', () => {
    // No pageOwned at all: the GC tab's runId + working-analysis owner are
    // settled-tab facts — the Access panel can target the run and the chat
    // can ground on it even before any page publishes anything.
    const resolved = resolveWorkspaceContext({ tabs: tabsState([{ id: 'tab-gc', tab: gcTab }], 'tab-gc') })
    expect(resolved.state).toBe('resolved')
    expect(resolved.pageOwned.runId).toBe('RUN-1')
    expect(resolved.pageOwned.analysisOwner).toEqual({ conversationId: 'CNV-1', taskId: 'TASK-1', actionId: 'ACT-1' })
  })

  it('a paper tab\u2019s reviewId + pinned revision ride the resolution tab-derived', () => {
    const resolved = resolveWorkspaceContext({ tabs: tabsState([{ id: 'tab-paper', tab: paperTab }], 'tab-paper') })
    expect(resolved.pageOwned.paperId).toBe('PSR-9')
    expect(resolved.pageOwned.pinnedRevision).toBe('REV-3')
    expect(resolved.scopeKind).toBe('library')
  })

  it('a record-edit tab\u2019s recordId rides the resolution; page-owned ids WIN over tab-derived', () => {
    const recordTab: WorkspaceTab = { id: 'tab-rec', kind: 'record-edit', recordId: 'PRT-1', recordKind: 'protocol', title: 'Protocol' }
    const resolved = resolveWorkspaceContext({
      tabs: tabsState([{ id: 'tab-rec', tab: recordTab }], 'tab-rec'),
      pageOwned: { recordId: 'PRT-2' },
    })
    expect(resolved.pageOwned.recordId).toBe('PRT-2')
  })

  it('a denied/unknown parent answer names NOTHING (no studyId, no title)', () => {
    const denied: WorkspaceParent = { relationship: 'denied' }
    const unknown: WorkspaceParent = { relationship: 'unknown' }
    const state = tabsState([{ id: 'tab-rec', tab: { id: 'tab-rec', kind: 'record-edit', recordId: 'PRT-1', title: 'Protocol' } }], 'tab-rec')
    const r1 = resolveWorkspaceContext({ tabs: state, parent: denied })
    expect(r1.state).toBe('inaccessible')
    expect(r1.parent).toBeNull()
    expect(r1.title).toBeNull()
    const r2 = resolveWorkspaceContext({ tabs: state, pageOwned: { studyId: 'STU-1' }, parent: unknown })
    expect(r2.state).toBe('unknown-relationship')
    expect(r2.parent).toBeNull()
  })

  it('the registry ignores an UNCHANGED re-publish (render-safe publish cannot loop)', () => {
    const v0 = workspaceContextRegistry.getVersion()
    workspaceContextRegistry.publish('tab-registry-probe', { runId: 'RUN-1', studyId: 'STU-1' })
    const v1 = workspaceContextRegistry.getVersion()
    expect(v1).toBeGreaterThan(v0)
    // Re-publishing the SAME ids (what a render-phase publish does on every
    // render) must NOT bump the version — otherwise the subscriber re-render
    // would loop forever.
    workspaceContextRegistry.publish('tab-registry-probe', { runId: 'RUN-1', studyId: 'STU-1' })
    expect(workspaceContextRegistry.getVersion()).toBe(v1)
    // A CHANGED id does bump.
    workspaceContextRegistry.publish('tab-registry-probe', { runId: 'RUN-2', studyId: 'STU-1' })
    expect(workspaceContextRegistry.getVersion()).toBeGreaterThan(v1)
    workspaceContextRegistry.clear('tab-registry-probe')
  })
})

describe('createResolverSession — the stale-response guard', () => {
  it('a late commit from an OLD generation is dropped', () => {
    const session = createResolverSession<string>()
    const g1 = session.begin()
    session.begin() // a newer tab took over
    expect(session.commit(g1, 'stale-title')).toBe(false)
    const g2 = session.current()
    expect(session.commit(g2, 'current-title')).toBe(true)
  })
})

// --- test harness: the REAL OpenTabsProvider over a seeded session ----------

function seedSession(tabs: Array<{ id: string; tab: WorkspaceTab }>) {
  window.localStorage.setItem(
    tabsStorageKey(undefined),
    JSON.stringify({
      tabs: tabs.map(({ tab }) => ({ tab, activeRightPaneMode: 'ai' })),
      activeTabId: tabs[0]?.id ?? null,
      history: tabs.map((t) => t.id),
      historyCursor: 0,
      updatedAt: new Date().toISOString(),
    }),
  )
}

function ProviderWrapper({ children }: { children: ReactNode }) {
  return <OpenTabsProvider>{children}</OpenTabsProvider>
}

describe('useWorkspaceContext — hook-level races', () => {
  beforeEach(() => {
    window.localStorage.removeItem(tabsStorageKey(undefined))
    workspaceContextRegistry.clear('tab-gc')
    workspaceContextRegistry.clear('tab-proj')
  })

  it('a DELAYED old tab\u2019s parent answer never repopulates the strip after a switch', async () => {
    let resolveOld: ((p: WorkspaceParent | null) => void) | null = null
    const resolveParent = vi.fn(
      (tab: WorkspaceTab | null) =>
        tab?.id === 'tab-gc'
          ? new Promise<WorkspaceParent | null>((res) => { resolveOld = res })
          : Promise.resolve<WorkspaceParent | null>({
              studyId: 'STU-2',
              title: 'Project two',
              relationship: 'authorized',
            }),
    )

    seedSession([
      { id: 'tab-gc', tab: gcTab },
      { id: 'tab-proj', tab: projectTab },
    ])

    const { result } = renderHook(
      () => {
        const ctx = useWorkspaceContext({ resolveParent })
        const tabs = useOpenTabs()
        return { ctx, tabs }
      },
      { wrapper: ProviderWrapper },
    )

    await waitFor(() => expect(resolveParent).toHaveBeenCalled())
    expect(result.current.ctx.context.activeTab?.id).toBe('tab-gc')

    // Switch to the project tab while the GC parent answer is still delayed.
    act(() => {
      result.current.tabs.activateTab('tab-proj')
    })
    await waitFor(() => expect(result.current.ctx.context.activeTab?.id).toBe('tab-proj'))

    // NOW the old tab's late answer lands — it must NOT repopulate the strip.
    await act(async () => {
      resolveOld?.({ studyId: 'STU-1', title: 'Late project', relationship: 'authorized' })
    })
    expect(result.current.ctx.context.parent?.studyId).toBe('STU-2')
    expect(result.current.ctx.context.parent?.title).toBe('Project two')
  })

  it('a SYNCHRONOUS null resolveParent (no target) never opens the loading window', async () => {
    // Splash-ish tab: no target to ask about => the resolver answers
    // synchronously, state 'unscoped', never 'loading'.
    const resolveParent = vi.fn(() => null)
    seedSession([])
    const { result } = renderHook(() => useWorkspaceContext({ resolveParent }), { wrapper: ProviderWrapper })
    await waitFor(() => expect(resolveParent).toHaveBeenCalled())
    expect(result.current.context.state).toBe('unscoped')
  })

  it('useRegisterWorkspaceContext publishes and clears page-owned ids', () => {
    const first = renderHook(({ tabId }) => {
      useRegisterWorkspaceContext(tabId, { runId: 'RUN-1', studyId: 'STU-1' })
      return null
    }, { initialProps: { tabId: 'tab-gc' as string | null } })
    expect(workspaceContextRegistry.get('tab-gc')).toEqual({ runId: 'RUN-1', studyId: 'STU-1' })
    first.unmount()
    expect(workspaceContextRegistry.get('tab-gc')).toBeUndefined()
    renderHook(({ tabId }) => {
      useRegisterWorkspaceContext(tabId, { runId: 'RUN-1', studyId: 'STU-1' })
      return null
    }, { initialProps: { tabId: 'tab-paper' as string | null } })
    expect(workspaceContextRegistry.get('tab-paper')).toEqual({ runId: 'RUN-1', studyId: 'STU-1' })
  })
})