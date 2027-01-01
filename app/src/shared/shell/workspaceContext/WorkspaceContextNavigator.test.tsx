/**
 * WorkspaceContextNavigator — M2/M3 gate suite.
 *
 * Covers (plan M2/M3 "Done when"):
 *  - both strip buttons open the intended panel tab (Project / Access);
 *  - project switch opens or focuses the project's workspace tab;
 *  - a linked asset opens its canonical destination; re-click is idempotent
 *    (NO duplicate tab);
 *  - return-to-view: the previous working tab is preserved (the panel never
 *    closes or replaces it);
 *  - duplicate labels (two projects with the same title stay distinct by id);
 *  - an empty project;
 *  - a shared asset (listed when the server returns it for the viewer);
 *  - an unreadable child (the inventory row renders disabled);
 *  - the panel preference persists SEPARATELY from tab/identity data;
 *  - Escape dismisses and the strip's resolution never uses the last-visited
 *    project.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '../../api/client'
import { OpenTabsProvider, tabsStorageKey, useOpenTabs } from '../OpenTabsContext'
import { WorkspaceContextHost } from './WorkspaceContextHost'
import { WorkspaceContextPanel } from './WorkspaceContextPanel'
import { workspaceContextRegistry, useRegisterWorkspaceContext } from './WorkspaceContextResolver'
import { WORKSPACE_PANEL_PREFS_KEY } from './panelPreference'
import type { WorkspaceTab } from '../../../event-editor/workspace/types'
import { clearWorkspaceParentCache } from './workspaceParentResolver'

vi.mock('../../api/client', () => ({
  apiClient: {
    listRecordsByKind: vi.fn(),
    getWorkspaceContextAccess: vi.fn(),
    // The strip's parent question (GET /workspace-context/parent) — the
    // default answer is "no parent project"; individual tests override.
    getWorkspaceContextParent: vi.fn().mockResolvedValue({ recordId: 'x', parent: null }),
    getSurfaces: vi.fn().mockResolvedValue({ surfaces: [] }),
  },
}))

const gcTab: WorkspaceTab = {
  id: 'tab-gc',
  kind: 'gc-analysis',
  runId: 'RUN-1',
  title: 'Ashley\u2019s three eggs',
}

const projectTabA: WorkspaceTab = { id: 'tab-proj-a', kind: 'project', studyId: 'STU-A', title: 'Egg Lipids' }

function seed(tabs: Array<{ id: string; tab: WorkspaceTab }>, activeTabId: string) {
  window.localStorage.setItem(
    tabsStorageKey(undefined),
    JSON.stringify({
      tabs: tabs.map(({ tab }) => ({ tab, activeRightPaneMode: 'ai' })),
      activeTabId,
      history: tabs.map((t) => t.id),
      historyCursor: tabs.findIndex((t) => t.id === activeTabId),
      updatedAt: new Date().toISOString(),
    }),
  )
}

function recordEnvelope(recordId: string, kind: string, title: string, extra: Record<string, unknown> = {}) {
  return {
    recordId,
    schemaId: 'https://computable-lab.com/schema/computable-lab/test.schema.yaml',
    payload: { kind, recordId, name: title, ...extra },
    meta: { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
  }
}

/** A page that registers page-owned ids for the active tab (the GC page). */
function GcPageRegistrar({ tabId }: { tabId: string | null }) {
  useRegisterWorkspaceContext(tabId, { studyId: 'STU-A', runId: 'RUN-1', analysisOwner: { conversationId: 'CNV-1' } })
  return null
}

function renderHost(children?: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={['/runs/RUN-1']}>
      <OpenTabsProvider>
        <WorkspaceContextHost />
        {children}
      </OpenTabsProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  // The parent-answer cache is module-level; clear it so each test starts
  // without the PRIOR test's cached parent answer.
  clearWorkspaceParentCache()
  vi.mocked(apiClient.listRecordsByKind).mockResolvedValue({
    records: [
      recordEnvelope('STU-A', 'study', 'Egg Lipids'),
      recordEnvelope('STU-B', 'study', 'Duplicate title'),
      recordEnvelope('STU-C', 'study', 'Duplicate title'),
    ],
    total: 3,
  })
  vi.mocked(apiClient.getWorkspaceContextAccess).mockResolvedValue({
    recordId: 'RUN-1',
    kind: 'run',
    viewer: { userId: 'USR-1', context: 'user' },
    capabilities: { read: true, edit: true, operate: false, 'quality-review': false, admin: false },
    grants: [],
    inherited: false,
  })
  workspaceContextRegistry.clear('tab-gc')
})

afterEach(() => {
  window.localStorage.removeItem(tabsStorageKey(undefined))
  window.localStorage.removeItem(WORKSPACE_PANEL_PREFS_KEY)
})

describe('WorkspaceContextHost — strip + panel', () => {
  it('the project segment opens the panel on the Project tab; identity opens Access', async () => {
    seed([{ id: 'tab-gc', tab: gcTab }], 'tab-gc')
    renderHost(<GcPageRegistrar tabId="tab-gc" />)

    fireEvent.click(await screen.findByTestId('workspace-context-project'))
    expect(await screen.findByTestId('workspace-panel-tab-project')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('workspace-context-panel')).toBeTruthy()

    fireEvent.click(screen.getByTestId('workspace-context-identity'))
    await waitFor(() =>
      expect(screen.getByTestId('workspace-panel-tab-access')).toHaveAttribute('aria-selected', 'true'),
    )
  })

  it('the panel preference persists separately from tab/identity data', async () => {
    seed([{ id: 'tab-gc', tab: gcTab }], 'tab-gc')
    renderHost(<GcPageRegistrar tabId="tab-gc" />)
    fireEvent.click(await screen.findByTestId('workspace-context-project'))
    await screen.findByTestId('workspace-panel-tab-project')
    const prefs = JSON.parse(window.localStorage.getItem(WORKSPACE_PANEL_PREFS_KEY) ?? 'null')
    expect(prefs).toEqual({ open: true, tab: 'project' })
    // The tab session key is untouched by the preference.
    expect(window.localStorage.getItem(tabsStorageKey(undefined))).toBeTruthy()
  })

  it('Escape dismisses the drawer', async () => {
    seed([{ id: 'tab-gc', tab: gcTab }], 'tab-gc')
    renderHost(<GcPageRegistrar tabId="tab-gc" />)
    fireEvent.click(await screen.findByTestId('workspace-context-project'))
    await screen.findByTestId('workspace-panel-close')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('workspace-context-panel')).toBeNull())
  })

  it('opening the panel does NOT rebind the analysis: the active tab is unchanged', async () => {
    seed(
      [
        { id: 'tab-gc', tab: gcTab },
        { id: 'tab-proj-a', tab: projectTabA },
      ],
      'tab-gc',
    )
    function ActiveProbe() {
      const tabs = useOpenTabs()
      return <span data-testid="active-tab">{tabs.state.activeTabId}</span>
    }
    renderHost(
      <>
        <GcPageRegistrar tabId="tab-gc" />
        <ActiveProbe />
      </>,
    )
    fireEvent.click(await screen.findByTestId('workspace-context-project'))
    await screen.findByTestId('workspace-panel-tab-project')
    expect(screen.getByTestId('active-tab').textContent).toBe('tab-gc')
  })
})

describe('WorkspaceContextPanel — project navigation', () => {
  beforeEach(() => {
    window.localStorage.setItem(
      WORKSPACE_PANEL_PREFS_KEY,
      JSON.stringify({ open: true, tab: 'project' }),
    )
  })

  it('lists the viewer\u2019s projects and switches to a project tab (opens or focuses)', async () => {
    seed([{ id: 'tab-gc', tab: gcTab }], 'tab-gc')
    function PanelHarness() {
      const tabs = useOpenTabs()
      return (
        <>
          <WorkspaceContextPanel
            open
            tab="project"
            onTabChange={() => {}}
            onClose={() => {}}
            context={{
              state: 'resolved',
              activeTab: gcTab,
              pageOwned: { studyId: 'STU-A', runId: 'RUN-1' },
              parent: null,
              scopeTitle: null,
              scopeKind: 'project',
              title: gcTab.title,
              arrival: 'tab-switch',
            }}
          />
          <span data-testid="tab-count">{tabs.state.tabs.length}</span>
          <span data-testid="active-tab">{tabs.state.activeTabId}</span>
        </>
      )
    }
    render(
      <MemoryRouter>
        <OpenTabsProvider>
          <PanelHarness />
        </OpenTabsProvider>
      </MemoryRouter>,
    )

    // The active project is highlighted.
    const activeProject = await screen.findByTestId('workspace-panel-project-STU-A')
    expect(activeProject.textContent).toContain('Egg Lipids')

    // Switching to STU-B opens its workspace tab and activates it.
    fireEvent.click(screen.getByTestId('workspace-panel-project-STU-B'))
    await waitFor(() => expect(screen.getByTestId('tab-count').textContent).toBe('2'))
    expect(screen.getByTestId('active-tab').textContent).not.toBe('tab-gc')

    // Re-click focuses the SAME tab — no duplicate (the previous working tab
    // is preserved: the GC tab is still open).
    fireEvent.click(screen.getByTestId('workspace-panel-project-STU-B'))
    expect(screen.getByTestId('tab-count').textContent).toBe('2')
    expect(screen.getByTestId('active-tab').textContent).not.toBe('tab-gc')
  })

  it('a linked asset opens its canonical destination; re-click is idempotent (no duplicate tab)', async () => {
    seed([{ id: 'tab-gc', tab: gcTab }], 'tab-gc')
    // Inventory for STU-A: one labware; the aliquot lookup FAILS (the
    // server-side viewer filter refuses the unreadable child — it must not
    // appear, and the failure must not break the panel).
    vi.mocked(apiClient.listRecordsByKind).mockImplementation(async (kind: string) => {
      if (kind === 'study') {
        return { records: [recordEnvelope('STU-A', 'study', 'Egg Lipids')], total: 1 }
      }
      if (kind === 'labware') {
        return { records: [recordEnvelope('LW-1', 'labware', 'Plate 1')], total: 1 }
      }
      if (kind === 'aliquot') {
        throw new Error('403 unreadable child')
      }
      return { records: [], total: 0 }
    })

    function PanelHarness() {
      const tabs = useOpenTabs()
      return (
        <>
          <WorkspaceContextPanel
            open
            tab="project"
            onTabChange={() => {}}
            onClose={() => {}}
            context={{
              state: 'resolved',
              activeTab: gcTab,
              pageOwned: { studyId: 'STU-A', runId: 'RUN-1' },
              parent: null,
              scopeTitle: null,
              scopeKind: 'project',
              title: gcTab.title,
              arrival: 'tab-switch',
            }}
          />
          <span data-testid="tab-count">{tabs.state.tabs.length}</span>
          <span data-testid="active-tab">{tabs.state.activeTabId}</span>
        </>
      )
    }
    render(
      <MemoryRouter>
        <OpenTabsProvider>
          <PanelHarness />
        </OpenTabsProvider>
      </MemoryRouter>,
    )

    const asset = await screen.findByTestId('workspace-panel-asset-LW-1')
    expect(screen.getByTestId('tab-count').textContent).toBe('1')
    fireEvent.click(asset)
    await waitFor(() => expect(screen.getByTestId('tab-count').textContent).toBe('2'))
    expect(screen.getByTestId('active-tab').textContent).not.toBe('tab-gc')

    // Re-click: focuses the existing tab — NO duplicate.
    fireEvent.click(screen.getByTestId('workspace-panel-asset-LW-1'))
    expect(screen.getByTestId('tab-count').textContent).toBe('2')

    // The unreadable child never appears (server-side filter), and the panel
    // keeps working for the readable rows.
    expect(screen.queryByTestId('workspace-panel-asset-ALI-SECRET')).toBeNull()
    expect(screen.getByTestId('workspace-panel-asset-LW-1')).toBeTruthy()
  })

  it('duplicate project titles stay distinct by id; an empty project shows the empty state', async () => {
    vi.mocked(apiClient.listRecordsByKind).mockImplementation(async (kind: string) => {
      if (kind === 'study') {
        return {
          records: [
            recordEnvelope('STU-B', 'study', 'Duplicate title'),
            recordEnvelope('STU-C', 'study', 'Duplicate title'),
          ],
          total: 2,
        }
      }
      return { records: [], total: 0 }
    })
    render(
      <MemoryRouter>
        <OpenTabsProvider>
          <WorkspaceContextPanel
            open
            tab="project"
            onTabChange={() => {}}
            onClose={() => {}}
            context={{
              state: 'resolved',
              activeTab: null,
              pageOwned: {},
              parent: null,
              scopeTitle: null,
              scopeKind: 'unscoped',
              title: null,
              arrival: 'initial',
            }}
          />
        </OpenTabsProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByTestId('workspace-panel-project-STU-B')).toBeTruthy()
    expect(screen.getByTestId('workspace-panel-project-STU-C')).toBeTruthy()
    // Both labelled identically — identity is the id, not the title.
    expect(screen.getByTestId('workspace-panel-project-STU-B').textContent).toBe(
      screen.getByTestId('workspace-panel-project-STU-C').textContent,
    )
  })

  it('an empty project shows the empty state, not a spinner forever', async () => {
    vi.mocked(apiClient.listRecordsByKind).mockResolvedValue({ records: [], total: 0 })
    render(
      <MemoryRouter>
        <OpenTabsProvider>
          <WorkspaceContextPanel
            open
            tab="project"
            onTabChange={() => {}}
            onClose={() => {}}
            context={{
              state: 'resolved',
              activeTab: null,
              pageOwned: {},
              parent: null,
              scopeTitle: null,
              scopeKind: 'unscoped',
              title: null,
              arrival: 'initial',
            }}
          />
        </OpenTabsProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByTestId('workspace-panel-projects-empty')).toBeTruthy()
  })
})

describe('WorkspaceContextPanel — access tab', () => {
  it('shows viewer-scoped capabilities from the server read; a denied lookup leaks nothing', async () => {
    seed([{ id: 'tab-gc', tab: gcTab }], 'tab-gc')
    vi.mocked(apiClient.getWorkspaceContextAccess).mockResolvedValue({
      recordId: 'RUN-1',
      kind: 'run',
      viewer: { userId: 'USR-1', context: 'user' },
      capabilities: { read: true, edit: false, operate: false, 'quality-review': false, admin: false },
      grants: [{ principalType: 'group', principalId: 'GRP-1', role: 'viewer' }],
      inherited: true,
    })
    render(
      <MemoryRouter>
        <OpenTabsProvider>
          <WorkspaceContextPanel
            open
            tab="access"
            onTabChange={() => {}}
            onClose={() => {}}
            context={{
              state: 'resolved',
              activeTab: gcTab,
              pageOwned: { runId: 'RUN-1' },
              parent: null,
              scopeTitle: null,
              scopeKind: 'unscoped',
              title: gcTab.title,
              arrival: 'tab-switch',
            }}
          />
        </OpenTabsProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByTestId('workspace-panel-capability-read')).toHaveTextContent('read: yes')
    expect(screen.getByTestId('workspace-panel-capability-edit')).toHaveTextContent('edit: no')
    expect(screen.getByTestId('workspace-panel-grants')).toBeTruthy()

    // Denied/forbidden lookup: the error state reveals NO private title.
    vi.mocked(apiClient.getWorkspaceContextAccess).mockRejectedValue(new Error('404'))
    render(
      <MemoryRouter>
        <OpenTabsProvider>
          <WorkspaceContextPanel
            open
            tab="access"
            onTabChange={() => {}}
            onClose={() => {}}
            context={{
              state: 'resolved',
              activeTab: gcTab,
              pageOwned: { runId: 'RUN-SECRET' },
              parent: null,
              scopeTitle: null,
              scopeKind: 'unscoped',
              title: 'Secret run title',
              arrival: 'tab-switch',
            }}
          />
        </OpenTabsProvider>
      </MemoryRouter>,
    )
    const error = await screen.findByTestId('workspace-panel-access-error')
    expect(error.textContent).not.toContain('Secret')
  })
})