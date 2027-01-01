import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import type { Candidate, PaperDraftView } from '../../../../server/src/knowledge/paper/claimTypes'
import { ClaimEditor } from './PaperIntake'
import PaperIntake from './PaperIntake'
import { OpenTabsProvider, useOpenTabs } from '../../shared/shell/OpenTabsContext'
import { bumpRouteGeneration } from '../../shared/session/routeGeneration'
import { WorkspaceTabStrip, tabPath } from '../../shared/shell/WorkspaceTabStrip'
import type { WorkspaceTab } from '../../event-editor/workspace/types'
vi.mock('../../agent/AgentTaskProvider', () => ({ useAgentTask: () => null }))
// Path-routed request mock: the intake tests drive the real open()/read()
// flow (start → working-analysis); anything else (ontology search) keeps the
// results payload the ClaimEditor test below relies on.
const api = vi.hoisted(() => ({
  view: null as Record<string, unknown> | null,
  snapshot: null as Record<string, unknown> | null,
  // Recorded start() payloads so tests can assert WHICH owner the surface
  // attached to (the round-3 pull-back defect attached to a foreign owner).
  startCalls: [] as Array<Record<string, unknown> | null>,
  // When set, the start() response waits for it — lets a test bump the route
  // generation WHILE the attach is in flight (the pull-back race).
  deferStart: null as Promise<void> | null,
}))
vi.mock('../../shared/api/client', () => ({
  request: async (path: string, init?: { body?: string }) => {
    if (path === '/agent/interactions/start') {
      try {
        api.startCalls.push(JSON.parse(init?.body ?? 'null'))
      } catch {
        api.startCalls.push(null)
      }
      if (api.deferStart) await api.deferStart
      return api.view
    }
    if (path.endsWith('/working-analysis')) return api.snapshot
    return { results: [{ id: 'CHEBI:25413', label: 'monounsaturated fatty acid' }] }
  },
}))
vi.mock('./PaperReader', () => ({ default: () => null }))
it('edits the selected binding, retains a rejected wording edit and reopens its evidence', async () => {
  const c: Candidate = {
    id: 'c',
    statement: 'MUFA rose.',
    sourceStatement: 'MUFA increased.',
    qualifiers: [],
    phrase: '',
    objectType: 'defined_quantity',
    gaps: [],
    evidenceIds: ['figure'],
    bindings: [{ id: 'b', role: 'numerator', surface: 'MUFA', term: 'unsolved', members: [] }],
    mentions: { statement: [{ bindingId: 'b', start: 0, end: 4, text: 'MUFA' }], phrase: [] },
  }
  const snapshot: PaperDraftView = {
    draft: { id: 'draft', version: 2, original: 'My words', candidates: [c], gaps: [] },
    roles: { defined_quantity: { numerator: { label: 'Numerator', shape: 'term', prefixes: ['CHEBI'] } } },
    evidence: [
      {
        id: 'figure',
        quote: 'Caption',
        text: { label: 'Caption', page: 3, firstLine: 1, lastLine: 2 },
        figure: { page: 3, label: 'Liver MUFA' },
      },
    ],
  }
  const write = vi.fn().mockResolvedValue(false),
    reopen = vi.fn()
  render(<ClaimEditor candidate={c} snapshot={snapshot} write={write} busy={false} reopen={reopen} />)
  fireEvent.click(screen.getByRole('button', { name: /^MUFA$/ }))
  fireEvent.click(await screen.findByRole('button', { name: /monounsaturated fatty acid/ }))
  expect(write).toHaveBeenCalledWith(
    expect.objectContaining({ candidateId: 'c', bindingId: 'b', curie: 'CHEBI:25413' }),
    undefined,
  )
  fireEvent.change(screen.getByLabelText('Reviewed wording'), { target: { value: 'MUFA share increased.' } })
  fireEvent.click(screen.getByText('Update wording'))
  await waitFor(() =>
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ statement: 'MUFA share increased.' }), 2),
  )
  expect((screen.getByLabelText('Reviewed wording') as HTMLTextAreaElement).value).toBe(
    'MUFA share increased.',
  )
  fireEvent.click(screen.getByRole('button', { name: /Open page 3/ }))
  expect(reopen).toHaveBeenCalledWith('figure')
})

// ─────────────────────────────────────────────────────────────────────────────
// Review B1 — re-clicking the already-active Paper Intake tab (or any
// param-stripping re-navigation) must NOT destroy unsaved draft text.
// The tab path used to drop the auto-stamped agentConversation/agentTask/
// agentAction params, so PaperIntake's owner guard read the stripped URL as a
// DIFFERENT owner and cleared the draft (setOriginal('')) with no prompt.
// ─────────────────────────────────────────────────────────────────────────────

function stubIntakeApi(paperId: string, conversationId: string) {
  const taskId = 'task-' + conversationId
  api.view = {
    kind: 'agent-task-view',
    conversationId,
    state: {
      conversationId,
      activeTaskId: taskId,
      tasks: [{ taskId, status: 'accepted', activeActionId: 'action-1', projection: {} }],
    },
    projection: {
      route: `/literature/paper-intake?agentConversation=${conversationId}&agentTask=${taskId}&agentAction=action-1`,
    },
  }
  api.snapshot = {
    draft: { id: 'draft-' + paperId, version: 1, original: '', candidates: [], gaps: [] },
  }
}

function renderIntakeWithStrip(url: string, extra?: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <OpenTabsProvider>
        <WorkspaceTabStrip />
        {extra}
        <PaperIntake />
      </OpenTabsProvider>
    </MemoryRouter>,
  )
}

it('tabPath keeps the owner params for a paper-intake tab so a tab return reattaches (B1)', () => {
  const path = tabPath({
    id: 'paper-intake',
    kind: 'paper-intake',
    reviewId: 'PSR-X',
    pinnedRevision: 'REV-X',
    conversationId: 'CNV-X',
    taskId: 'task-X',
    actionId: 'action-X',
    title: 'Paper Intake',
  })
  expect(path).not.toBeNull()
  const search = new URLSearchParams(path!.split('?')[1] ?? '')
  expect(search.get('paper')).toBe('PSR-X')
  expect(search.get('paperVersion')).toBe('REV-X')
  expect(search.get('agentConversation')).toBe('CNV-X')
  expect(search.get('agentTask')).toBe('task-X')
  expect(search.get('agentAction')).toBe('action-X')
})

it('keeps unsaved draft text when the already-active Paper Intake tab is re-clicked (B1)', async () => {
  stubIntakeApi('PSR-B1', 'CNV-B1')
  renderIntakeWithStrip(
    '/literature/paper-intake?paper=PSR-B1&paperVersion=REV-B1&agentConversation=CNV-B1&agentTask=task-CNV-B1&agentAction=action-1',
  )
  const textarea = (await screen.findByLabelText('Original claim or question')) as HTMLTextAreaElement
  fireEvent.change(textarea, { target: { value: 'unsaved claim text' } })
  expect(textarea.value).toBe('unsaved claim text')

  // The strip registered the intake tab on mount; the scientist re-clicks the
  // tab that is already active — exactly the reviewer's repro.
  const tab = screen.getByTestId('workspace-tab-paper-intake')
  expect(tab.getAttribute('aria-selected')).toBe('true')
  fireEvent.click(tab)

  // No prompt, no undo: the value simply survives the tab-return navigation.
  await waitFor(() => {
    expect(tab.getAttribute('aria-selected')).toBe('true')
  })
  const after = screen.getByLabelText('Original claim or question') as HTMLTextAreaElement
  expect(after.value).toBe('unsaved claim text')
})

it('does not wipe unsaved text when a param-stripping re-navigation lands while mounted (B1 guard)', async () => {
  stubIntakeApi('PSR-B2', 'CNV-B2')
  function StripOwnerParams() {
    const navigate = useNavigate()
    return (
      <button
        data-testid="strip-owner-params"
        onClick={() => navigate('/literature/paper-intake?paper=PSR-B2&paperVersion=REV-B2')}
      >
        strip owner params
      </button>
    )
  }
  renderIntakeWithStrip(
    '/literature/paper-intake?paper=PSR-B2&paperVersion=REV-B2&agentConversation=CNV-B2&agentTask=task-CNV-B2&agentAction=action-1',
    <StripOwnerParams />,
  )
  const textarea = (await screen.findByLabelText('Original claim or question')) as HTMLTextAreaElement
  fireEvent.change(textarea, { target: { value: 'keep me across a stripped URL' } })

  // Simulates a stale tab (registered before owner stamping) or a hand-edited
  // URL: the agent params vanish while the intake stays mounted. The owner
  // guard must treat "params absent" as NOT an owner change; open() re-stamps
  // the same owner afterwards.
  fireEvent.click(screen.getByTestId('strip-owner-params'))
  await waitFor(() => {
    const el = screen.getByLabelText('Original claim or question') as HTMLTextAreaElement
    expect(el.value).toBe('keep me across a stripped URL')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Review round 3 (BLOCKING) — a hard reload of the paper deep link used to
// re-register the paper-intake tab WITHOUT reviewId/pinnedRevision (the stamp
// read the in-memory `source` state, which is empty after reload because
// retention is in-memory only), and OpenTabsContext 'open' replaces the tab
// wholesale. A subsequent tab round trip then navigated to a param-stripping
// paper URL and stranded the scientist on the empty "Choose a PDF" surface.
// The tab identity must come from the URL params.
// ─────────────────────────────────────────────────────────────────────────────

it('stamps the paper tab identity from URL params on a cold deep link so a tab round trip keeps the binding (reload defect)', async () => {
  stubIntakeApi('PSR-B3', 'CNV-B3')
  const captured: WorkspaceTab[] = []
  let search = ''
  function TabProbe() {
    const { state } = useOpenTabs()
    const location = useLocation()
    captured.length = 0
    for (const entry of state.tabs) captured.push(entry.tab)
    search = location.search
    return null
  }
  render(
    <MemoryRouter initialEntries={['/literature/paper-intake?paper=PSR-B3&paperVersion=REV-B3']}>
      <OpenTabsProvider>
        <WorkspaceTabStrip />
        <TabProbe />
        <PaperIntake />
      </OpenTabsProvider>
    </MemoryRouter>,
  )
  // The tab registers on mount — before any async source/snapshot work — and
  // must already carry the review identity from the URL params. (A hard reload
  // empties the in-memory retention, so `source` cannot be the stamp source.)
  await waitFor(() => {
    const tab = captured.find(
      (t): t is Extract<WorkspaceTab, { kind: 'paper-intake' }> => t.kind === 'paper-intake',
    )
    expect(tab?.reviewId).toBe('PSR-B3')
    expect(tab?.pinnedRevision).toBe('REV-B3')
  })
  // The draft surface loads (not the empty "Choose a PDF" state).
  await screen.findByLabelText('Original claim or question')
  // Tab round trip: re-clicking the active tab navigates to tabPath(tab),
  // which must keep emitting paper/paperVersion.
  fireEvent.click(screen.getByTestId('workspace-tab-paper-intake'))
  await waitFor(() => {
    expect(search).toContain('paper=PSR-B3')
    expect(search).toContain('paperVersion=REV-B3')
  })
  expect(screen.getByLabelText('Original claim or question')).toBeTruthy()
})

// ─────────────────────────────────────────────────────────────────────────────
// Review round 3 (pull-back) — a tab switch to the GC surface navigates to the
// GC URL, whose agentConversation belongs to the GC owner. React Router keeps
// PaperIntake mounted (lazy chunk suspension) with that foreign URL; the
// open()/stamp effects used to treat it as this surface's owner, POSTed
// interactions/start for the FOREIGN owner and navigated back to the paper
// route — stranding the scientist away from the tab they clicked (and, in the
// app, zeroing the GC view before it could paint).
// ─────────────────────────────────────────────────────────────────────────────

it('a tab switch to another surface does not re-attach the paper surface to the foreign owner (round-3 pull-back)', async () => {
  stubIntakeApi('PSR-B4', 'CNV-B4')
  api.startCalls.length = 0
  let path = ''
  function PathProbe() {
    const location = useLocation()
    path = location.pathname
    return <div data-testid="path-probe">{location.pathname}</div>
  }
  function ToGcSurface() {
    const navigate = useNavigate()
    return (
      <button
        data-testid="to-gc"
        onClick={() =>
          navigate(
            '/runs/RUN-9/analysis?agentConversation=CNV-FOREIGN&agentTask=TASK-FOREIGN&agentAction=workspace-FOREIGN',
          )
        }
      >
        to GC surface
      </button>
    )
  }
  const captured: WorkspaceTab[] = []
  function TabProbe() {
    const { state } = useOpenTabs()
    captured.length = 0
    for (const entry of state.tabs) captured.push(entry.tab)
    return null
  }
  render(
    <MemoryRouter
      initialEntries={[
        '/literature/paper-intake?paper=PSR-B4&paperVersion=REV-B4&agentConversation=CNV-B4&agentTask=task-CNV-B4&agentAction=action-1',
      ]}
    >
      <OpenTabsProvider>
        <WorkspaceTabStrip />
        <PathProbe />
        <TabProbe />
        <ToGcSurface />
        <PaperIntake />
      </OpenTabsProvider>
    </MemoryRouter>,
  )
  // The surface attaches to ITS owner first.
  await waitFor(() => expect(api.startCalls.length).toBe(1))
  const firstInput = (api.startCalls[0] as { input?: { taskOwner?: { conversationId?: string } } })
    ?.input
  expect(firstInput?.taskOwner?.conversationId).toBe('CNV-B4')

  // The scientist clicks through to the GC surface: the URL now carries the
  // FOREIGN owner while PaperIntake is still mounted (lazy suspension).
  fireEvent.click(screen.getByTestId('to-gc'))
  await waitFor(() => expect(path).toBe('/runs/RUN-9/analysis'))
  // Give any effect re-run a chance to fire the foreign attach.
  await waitFor(() => {
    expect(screen.getByTestId('path-probe').textContent).toBe('/runs/RUN-9/analysis')
  })

  // No foreign attach: start() was called exactly once, for CNV-B4.
  expect(api.startCalls.length, 'a foreign owner param must not trigger interactions/start').toBe(1)
  // And the paper tab keeps its own owner stamp (not re-stamped/re-activated
  // with the foreign conversation mid-switch).
  const paperTab = captured.find(
    (t): t is Extract<WorkspaceTab, { kind: 'paper-intake' }> => t.kind === 'paper-intake',
  )
  expect(paperTab?.conversationId).toBe('CNV-B4')
  expect(paperTab?.reviewId).toBe('PSR-B4')
})

it('drops an interactions/start response when the route generation advanced during the await (round-3 pull-back race)', async () => {
  stubIntakeApi('PSR-B5', 'CNV-B5')
  api.startCalls.length = 0
  let release: () => void = () => {}
  api.deferStart = new Promise<void>((resolve) => {
    release = resolve
  })
  try {
    renderIntakeWithStrip('/literature/paper-intake?paper=PSR-B5&paperVersion=REV-B5')
    // The attach is in flight (the response is deferred).
    await waitFor(() => expect(api.startCalls.length).toBe(1))
    // The user navigates to another surface while the start is in flight —
    // the response handler will run BEFORE React re-renders this surface
    // with the new location, so the generation check is what cancels it.
    bumpRouteGeneration()
    release()
    // Flush: the stale response must be dropped — no view, no snapshot, no
    // draft form. (Without the check the response would adopt and the
    // provider's projection navigation would overwrite the user's move.)
    await waitFor(() => {
      expect(screen.queryByLabelText('Original claim or question')).toBeNull()
    })
    // Give a late adopt a chance to land and prove it stays dropped.
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByLabelText('Original claim or question')).toBeNull()
  } finally {
    api.deferStart = null
  }
})
