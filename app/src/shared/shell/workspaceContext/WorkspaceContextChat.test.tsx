/**
 * WorkspaceContextChat — M5 gate suite (INTEGRATION form).
 *
 * The chat payload mirrors the strip because the REAL SurfaceChatBridge reads
 * the SAME resolved workspace context the strip reads (OpenTabsProvider's
 * settled tabs + the page-owned registry + the server's authorized-parent
 * answer — never a hand-built base): captured/deterministic-stub requests
 * from GC → personal paper → second project each name the strip's asset.
 * No model inference anywhere (streamAssist is a deterministic stub; the
 * thread wire is a header-keyed fetch router, the idiom of
 * SurfaceChatBridge.scopeSettle.test.tsx).
 *
 * Also pinned:
 *  - the payload is identifiers + scope ONLY (no titles, no tree, no
 *    permissions);
 *  - hosts WITHOUT a workspace resolution (no open-tabs provider) keep the
 *    legacy payload shape — the workspace key is ABSENT, never empty;
 *  - a departing/unscoped context carries NO stale asset.
 */
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

// Deterministic stubs — NO model inference.
const assistCalls: Array<{ surface: string; context: Record<string, unknown> }> = []
vi.mock('../../api/aiClient', () => ({
  streamAssist: vi.fn(async function* (
    _prompt: string,
    surface: string,
    context: Record<string, unknown>,
  ) {
    assistCalls.push({ surface, context })
    yield { type: 'done', result: { success: true, notes: [] } }
  }),
  getAiHealth: vi.fn().mockResolvedValue({ available: true }),
}))
vi.mock('../../api/client', () => ({
  apiClient: {
    getRecord: vi.fn(),
    getPromptTemplate: vi.fn().mockResolvedValue({ error: 'nf' }),
    // The parent question answers "no parent project" deterministically —
    // the strip's scope comes from the seeded tabs/registry in these tests.
    getWorkspaceContextParent: vi.fn().mockResolvedValue({ recordId: 'x', parent: null }),
  },
}))
vi.mock('../../ai/useWorkstateProposalFlow', () => ({
  useWorkstateProposalFlow: () => ({ card: null, proposeWorkstate: vi.fn(), acceptWorkstate: vi.fn(), rejectWorkstate: vi.fn(), handleAgentAction: vi.fn() }),
}))

// Header-keyed capture router (the scopeSettle idiom): thread GET/LIST answer
// EMPTY shapes; everything else is a no-op ok.
const cap: Array<{ u: string; m: string; h: Record<string, string> }> = []
vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = String(input)
  const m = (init?.method ?? 'GET').toUpperCase()
  const h = Object.fromEntries(Object.entries(init?.headers ?? {}).map(([k, v]) => [String(k), String(v)]))
  cap.push({ u, m, h })
  const ok = (b: unknown) => ({ ok: true, status: 200, json: async () => b })
  if (u.includes('/api/ai/threads/')) {
    if (u.endsWith('/threads')) return ok({ threads: [] })
    return ok({ endpoint: 'browser', userId: 'USR', messages: [], mentions: [], updatedAt: '1970-01-01T00:00:00.000Z' })
  }
  return ok({})
}))

import { AiPanelProvider, useAiPanel } from '../../context/AiPanelContext'
import { SurfaceChatBridge } from '../SurfaceChatBridge'
import type { UseAiChatReturn } from '../../hooks/useAiChat'
import { OpenTabsProvider, tabsStorageKey } from '../OpenTabsContext'
import {
  resolveWorkspaceContext,
  workspaceContextRegistry,
} from './WorkspaceContextResolver'
import { workspaceChatScope, workspaceChatIdentifiers } from './workspaceChatContext'
import type { WorkspaceTab } from '../../../event-editor/workspace/types'
import type { WorkspacePageIds } from './WorkspaceContextResolver'

async function flush() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
  }
}
async function waitForAssist(count = 1) {
  for (let i = 0; i < 20 && assistCalls.length < count; i++) await flush()
}

/** Seed the provider's stored session (the hydration-reliable idiom). */
function seedStoredSession(tab: WorkspaceTab, extraTabs: WorkspaceTab[] = []) {
  const tabs = [...extraTabs, tab]
  window.localStorage.setItem(
    tabsStorageKey(undefined),
    JSON.stringify({
      tabs: tabs.map((t) => ({ tab: t, activeRightPaneMode: 'ai' })),
      activeTabId: tab.id,
      history: tabs.map((t) => t.id),
      historyCursor: 0,
      updatedAt: new Date().toISOString(),
    }),
  )
}

/** The probe reads the chat the BRIDGE registered (the same seam the
 *  scopeSettle suite uses) — one prompt sender, no second registration. */
const sink: { chat: UseAiChatReturn | null } = { chat: null }
function Probe() {
  sink.chat = useAiPanel()?.chat ?? null
  return null
}

function ChatDoor({ children }: { children?: ReactNode } = {}) {
  return (
    <AiPanelProvider>
      <SurfaceChatBridge host="record-host" />
      {children}
      <Probe />
    </AiPanelProvider>
  )
}

/** The strip's own view of the same seeded tabs — the mirror proof. */
function stripView(tab: WorkspaceTab, pageOwned?: WorkspacePageIds) {
  return resolveWorkspaceContext({
    tabs: {
      tabs: [{ tab, activeRightPaneMode: 'ai', breadcrumb: [], contentHistory: [tab], contentCursor: 0 }],
      activeTabId: tab.id,
      history: [tab.id],
      historyCursor: 0,
    },
    ...(pageOwned ? { pageOwned } : {}),
  })
}

describe('WorkspaceContextChat — the payload mirrors the strip (integration)', () => {
  afterEach(() => {
    cleanup()
    cap.length = 0
    assistCalls.length = 0
    sessionStorage.clear()
    window.localStorage.removeItem(tabsStorageKey(undefined))
    workspaceContextRegistry.clear('tab-gc')
    workspaceContextRegistry.clear('tab-paper')
    workspaceContextRegistry.clear('tab-proj')
    sink.chat = null
  })

  it('GC → personal paper → second project: each captured request names the strip’s asset', async () => {
    // --- GC: page-owned studyId + the tab's own runId/owner ---
    const gcTab: WorkspaceTab = { id: 'tab-gc', kind: 'gc-analysis', runId: 'RUN-1', conversationId: 'CNV-1', taskId: 'TASK-1', title: 'Ashley\u2019s three eggs' }
    seedStoredSession(gcTab)
    workspaceContextRegistry.publish('tab-gc', { studyId: 'STU-A' })
    render(
      <OpenTabsProvider>
        <ChatDoor />
      </OpenTabsProvider>,
    )
    await flush()
    await act(async () => { void sink.chat!.sendPrompt('look at this run') })
    await waitForAssist()
    const gcSend = assistCalls.at(-1)!
    // The captured request names the SAME asset/scope the strip resolves:
    const gcStrip = stripView(gcTab, { studyId: 'STU-A' })
    expect(gcSend.context.workspace).toEqual(workspaceChatIdentifiers(gcStrip))
    expect(gcSend.context.workspace).toMatchObject({
      studyId: 'STU-A',
      runId: 'RUN-1',
      scopeKind: 'project',
      state: 'resolved',
    })
    expect((gcSend.context.workspace as Record<string, unknown>).analysisOwner).toMatchObject({ conversationId: 'CNV-1', taskId: 'TASK-1' })

    // --- personal paper: the tab's own reviewId + pinned revision ---
    cleanup(); assistCalls.length = 0; cap.length = 0; window.localStorage.removeItem(tabsStorageKey(undefined))
    const paperTab: WorkspaceTab = { id: 'tab-paper', kind: 'paper-intake', reviewId: 'PSR-9', pinnedRevision: 'REV-3', title: 'PPAR\u03b1 review' }
    seedStoredSession(paperTab)
    render(
      <OpenTabsProvider>
        <ChatDoor />
      </OpenTabsProvider>,
    )
    await flush()
    await act(async () => { void sink.chat!.sendPrompt('read this paper') })
    await waitForAssist()
    const paperSend = assistCalls.at(-1)!
    const paperStrip = stripView(paperTab)
    expect(paperSend.context.workspace).toEqual(workspaceChatIdentifiers(paperStrip))
    expect(paperSend.context.workspace).toMatchObject({ paperId: 'PSR-9', pinnedRevision: 'REV-3' })
    expect(workspaceChatScope(paperStrip)).toBe('PSR-9')

    // --- second project: the tab's own studyId ---
    cleanup(); assistCalls.length = 0; cap.length = 0; window.localStorage.removeItem(tabsStorageKey(undefined))
    const projTab: WorkspaceTab = { id: 'tab-proj', kind: 'project', studyId: 'STU-2', title: 'Second project' }
    seedStoredSession(projTab)
    render(
      <OpenTabsProvider>
        <ChatDoor />
      </OpenTabsProvider>,
    )
    await flush()
    await act(async () => { void sink.chat!.sendPrompt('plan work here') })
    await waitForAssist()
    const projSend = assistCalls.at(-1)!
    const projStrip = stripView(projTab)
    expect(projSend.context.workspace).toEqual(workspaceChatIdentifiers(projStrip))
    expect(projSend.context.workspace).toMatchObject({ studyId: 'STU-2', scopeKind: 'project' })
    expect(workspaceChatScope(projStrip)).toBe('STU-2')
  })

  it('hosts WITHOUT a workspace resolution keep the legacy payload — the workspace key is ABSENT', async () => {
    // No OpenTabsProvider: the bridge has nothing to mirror, so the chat
    // payload stays exactly the legacy shape (no empty workspace block).
    render(<ChatDoor />)
    await flush()
    await act(async () => { void sink.chat!.sendPrompt('hello') })
    await waitForAssist()
    const send = assistCalls.at(-1)!
    expect(send.context.workspace).toBeUndefined()
  })

  it('the payload is identifiers + scope ONLY — no titles, tree, or permissions', () => {
    const gcTab: WorkspaceTab = { id: 'tab-gc', kind: 'gc-analysis', runId: 'RUN-1', title: 'Ashley\u2019s three eggs' }
    const context = stripView(gcTab)
    const ids = workspaceChatIdentifiers(context)
    const serialized = JSON.stringify(ids)
    expect(serialized).not.toContain('Ashley') // display title never rides
    expect(serialized).not.toContain('capabilities')
    expect(ids).toMatchObject({ state: 'resolved', runId: 'RUN-1' })
  })

  it('a departing/unscoped context carries NO stale asset (the strip clears during load)', () => {
    const unscoped = resolveWorkspaceContext({ tabs: null })
    expect(workspaceChatScope(unscoped)).toBeUndefined()
    expect(workspaceChatIdentifiers(unscoped).runId).toBeUndefined()
    const loading = resolveWorkspaceContext({
      tabs: {
        tabs: [{ tab: { id: 'tab-paper', kind: 'paper-intake', title: 'x' }, activeRightPaneMode: 'ai', breadcrumb: [], contentHistory: [], contentCursor: 0 }],
        activeTabId: 'tab-paper',
        history: ['tab-paper'],
        historyCursor: 0,
      },
      parentLoading: true,
    })
    expect(loading.state).toBe('loading')
    expect(workspaceChatIdentifiers(loading).paperId).toBeUndefined()
    expect(workspaceChatScope(loading)).toBeUndefined()
  })
})
it('only carries a resolved authorized parent when the page supplies no project', () => {
  const tab: WorkspaceTab = {id:'run', kind:'run', runId:'RUN-1', title:'Run'}
  const context = stripView(tab)
  const parent = {studyId:'STU-parent', relationship:'authorized' as const}
  expect(workspaceChatIdentifiers({...context, parent}).studyId).toBe('STU-parent')
  expect(workspaceChatIdentifiers({...context, parent, state:'loading'}).studyId).toBeUndefined()
  expect(workspaceChatIdentifiers({...context, parent:{...parent, relationship:'denied'}}).studyId).toBeUndefined()
  expect(workspaceChatIdentifiers({...stripView(tab, {studyId:'STU-page'}), parent}).studyId).toBe('STU-page')
})
