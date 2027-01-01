/**
 * ProtocolSpineSeams — the M2 app seams of the protocol-spine consolidation
 * (Protocols Plan 1). One file, four seams:
 *
 *  1. the legacy Protocols (IDE/Builder) nav entry is hidden, while the
 *     `/protocols` page stays readable through its `?view=` deep-links
 *     (resolveProtocolsView keeps every known facet, defaults to Candidates);
 *  2. the run rail badges each step's realization state — Executable (bound) /
 *     Executable (unbound) / Documentation-only — read straight from the step
 *     record (declared realizationMode + pinned subGraphRef), and the run
 *     steps loader publishes those fields in both of its branches;
 *  3. the rail's one-click "Bind step graph" action routes to the ONE existing
 *     pinning surface: it focuses the step and dispatches
 *     'cl:protocol-step-bind', which the protocol tab listens for and answers
 *     by expanding the step's investigation panel — never a second writer;
 *  4. the protocol library surface's two reviewed single-gesture options are
 *     covered in ProtocolLibrarySurface.test.tsx (they need that file's
 *     context mocks, which are file-wide).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useEffect } from 'react'
import { resolveProtocolsView } from '../protocols/ProtocolsBody'
import { NavLinks } from '../shared/shell/NavLinks'
import { ProtocolNavPanel } from '../event-editor/right-pane/protocol/ProtocolNavPanel'
import {
  ProtocolSelectionProvider,
  useProtocolSelection,
  type ProtocolStepSummary,
} from '../event-editor/protocol/ProtocolSelectionContext'

/** The shared selection state as the hook serves it (the interface itself is
 *  internal to the provider; the hook's return type is its public shape). */
type ProtocolSelectionState = NonNullable<ReturnType<typeof useProtocolSelection>>
import { useProtocolStepBindEvent } from '../event-editor/right-pane/protocol/ProtocolTabPanel'
import { RunProtocolStepsLoader } from './RunProtocolStepsLoader'
import { apiClient } from '../shared/api/client'
import { __resetContentLockedStatesCache } from '../shared/records/contentLockedStatesCache'

const mocks = vi.hoisted(() => ({
  getRecord: vi.fn(),
  updateRecord: vi.fn(),
  getLifecycleContentLockedStates: vi.fn(),
  getRecordWithUI: vi.fn(),
  getRunProtocolView: vi.fn(),
}))

vi.mock('../shared/api/client', () => ({ apiClient: mocks }))
// The rail's identity chip fetches record metadata; the seams under test are
// the badges and the bind action, not the identity hover.
vi.mock('../event-editor/right-pane/protocol/ProtocolIdentity', () => ({ ProtocolIdentity: () => <div>PRT-1</div> }))
vi.mock('../event-editor/right-pane/protocol/ProtocolStepEditModal', () => ({ ProtocolStepEditModal: () => <div role="dialog" /> }))
// NavLinks renders the user dropdown; its session effects are out of scope.
vi.mock('../shared/shell/UserSwitcher', () => ({ UserSwitcher: () => null }))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  __resetContentLockedStatesCache()
})

/* ------------------------------------------------------------------ */
/* Seam 1 — legacy nav hidden, deep-links still readable               */
/* ------------------------------------------------------------------ */

describe('legacy protocol nav entries', () => {
  it('keeps every known ?view= facet readable and defaults to Candidates', () => {
    // Deep-links keep working — the page stays readable, it is no longer the
    // default landing and no longer advertised in the primary nav.
    expect(resolveProtocolsView('ide')).toBe('ide')
    expect(resolveProtocolsView('foundry')).toBe('foundry')
    expect(resolveProtocolsView('jobs')).toBe('jobs')
    expect(resolveProtocolsView('candidates')).toBe('candidates')
    // A bare or unknown view lands on the canonical surface, never the IDE.
    expect(resolveProtocolsView(null)).toBe('candidates')
    expect(resolveProtocolsView('nonsense')).toBe('candidates')
  })

  it('hides the Protocols link from the primary nav', () => {
    render(<MemoryRouter><NavLinks /></MemoryRouter>)
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' })
    expect(nav.querySelectorAll('a')).toHaveLength(3)
    expect(screen.queryByRole('link', { name: 'Protocols' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Browser' })).toHaveAttribute('href', '/browser')
    expect(screen.getByRole('link', { name: 'Event Editor' })).toHaveAttribute('href', '/event-editor')
    expect(screen.getByRole('link', { name: 'Literature' })).toHaveAttribute('href', '/literature')
  })
})

/* ------------------------------------------------------------------ */
/* Seam 2 — rail status badges + loader exposure                        */
/* ------------------------------------------------------------------ */

/** The three realization states the badge must distinguish, straight from
 *  the step record: declared documentation-only, pinned graph, neither. */
const railSteps: ProtocolStepSummary[] = [
  { stepId: 's1', label: 'Read the background', ordinal: 1, realizationMode: 'documentation-only', bound: false },
  { stepId: 's2', label: 'Plate the cells', ordinal: 2, bound: true },
  { stepId: 's3', label: 'Treat with compound', ordinal: 3 },
]

function Seed({ pinned = false, steps = railSteps }: { pinned?: boolean; steps?: ProtocolStepSummary[] }) {
  const sel = useProtocolSelection()
  useEffect(() => {
    sel?.setProtocol({ recordId: 'PRT-1', title: 'Rotenone assay', ...(pinned ? { revisionRef: { id: 'REV-saved' } } : {}) })
    sel?.setSteps(steps)
    sel?.setVisibleSteps(steps.map(step => step.stepId))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

function SelProbe({ onSel }: { onSel: (sel: ProtocolSelectionState) => void }) {
  const sel = useProtocolSelection()
  useEffect(() => { if (sel) onSel(sel) })
  return null
}

describe('run rail step-status badges', () => {
  beforeEach(() => {
    vi.mocked(apiClient.getLifecycleContentLockedStates).mockResolvedValue([])
  })

  it('badges documentation-only, bound and unbound steps distinctly', () => {
    render(
      <MemoryRouter>
        <ProtocolSelectionProvider>
          <Seed />
          <ProtocolNavPanel runId="RUN-1" />
        </ProtocolSelectionProvider>
      </MemoryRouter>,
    )
    expect(screen.getByTestId('protocol-nav-status-s1')).toHaveTextContent('Documentation-only')
    expect(screen.getByTestId('protocol-nav-status-s2')).toHaveTextContent('Executable (bound)')
    expect(screen.getByTestId('protocol-nav-status-s3')).toHaveTextContent('Executable (unbound)')
  })

  it('offers Bind step graph only for executable-unbound steps of an editable protocol', () => {
    render(
      <MemoryRouter>
        <ProtocolSelectionProvider>
          <Seed />
          <ProtocolNavPanel runId="RUN-1" />
        </ProtocolSelectionProvider>
      </MemoryRouter>,
    )
    // The unbound executable step offers the action…
    expect(screen.getByTestId('protocol-nav-bind-s3')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Bind step graph for step 3' })).toBeTruthy()
    // …a documentation-only step never needs a graph, a bound step already has one.
    expect(screen.queryByTestId('protocol-nav-bind-s1')).toBeNull()
    expect(screen.queryByTestId('protocol-nav-bind-s2')).toBeNull()
  })

  it('hides the bind action on a saved (immutable) revision', () => {
    render(
      <MemoryRouter>
        <ProtocolSelectionProvider>
          <Seed pinned />
          <ProtocolNavPanel runId="RUN-1" />
        </ProtocolSelectionProvider>
      </MemoryRouter>,
    )
    expect(screen.queryByTestId('protocol-nav-bind-s3')).toBeNull()
    // The badge still reads — the state is a fact about the step, not a right.
    expect(screen.getByTestId('protocol-nav-status-s3')).toHaveTextContent('Executable (unbound)')
  })
})

describe('Bind step graph action', () => {
  beforeEach(() => {
    vi.mocked(apiClient.getLifecycleContentLockedStates).mockResolvedValue([])
  })

  it('focuses the step and dispatches the bind event instead of writing a second path', () => {
    const events: Array<{ runId?: string; protocolId?: string; stepId?: string }> = []
    const listener = (event: Event) => {
      events.push(((event as CustomEvent).detail ?? {}) as { runId?: string; protocolId?: string; stepId?: string })
    }
    window.addEventListener('cl:protocol-step-bind', listener)
    // A holder object, not a narrowed `let`: the probe's callback runs after
    // the assertion's control-flow analysis, and a plain variable would be
    // narrowed to null (never) at the expect site.
    const latest: { current: ProtocolSelectionState | null } = { current: null }
    render(
      <MemoryRouter>
        <ProtocolSelectionProvider>
          <Seed />
          <SelProbe onSel={sel => { latest.current = sel }} />
          <ProtocolNavPanel runId="RUN-1" />
        </ProtocolSelectionProvider>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByTestId('protocol-nav-bind-s3'))
    expect(events).toEqual([{ runId: 'RUN-1', protocolId: 'PRT-1', stepId: 's3' }])
    expect(latest.current?.focusedStep?.stepId).toBe('s3')
    expect(latest.current?.activeStepId).toBe('s3')
    // No direct write from the rail: pinning happens on the existing surface.
    expect(apiClient.patchStepRef).toBeUndefined()
    expect(apiClient.updateRecord).not.toHaveBeenCalled()
    window.removeEventListener('cl:protocol-step-bind', listener)
  })
})

describe('run steps loader publishes the badge fields', () => {
  it('from the verified pinned view branch', async () => {
    mocks.getRunProtocolView.mockResolvedValue({
      protocolId: 'PRT-1',
      protocol: {
        recordId: 'PRT-1',
        payload: {
          title: 'Rotenone assay',
          steps: [
            { stepId: 's1', label: 'Read the background', ordinal: 1, realizationMode: 'documentation-only' },
            { stepId: 's2', label: 'Plate the cells', ordinal: 2, subGraphRef: { id: 'EVG-1' } },
            { stepId: 's3', label: 'Treat with compound', ordinal: 3 },
          ],
        },
      },
      revisionRef: { id: 'REV-1' },
      readOnly: true,
      bindings: {},
    })
    let steps: ProtocolStepSummary[] = []
    render(
      <ProtocolSelectionProvider>
        <RunProtocolStepsLoader runId="RUN-1" activeProtocolId="PRT-1" />
        <StepsReader onSteps={next => { steps = next }} />
      </ProtocolSelectionProvider>,
    )
    await waitFor(() => expect(steps).toHaveLength(3))
    expect(steps.map(step => [step.stepId, step.realizationMode, step.bound])).toEqual([
      ['s1', 'documentation-only', false],
      ['s2', undefined, true],
      ['s3', undefined, false],
    ])
  })

  it('from the fetched-steps branch', async () => {
    // A run attached to a UNIVERSAL protocol (not pinned, not local) reads its
    // steps from /api/protocols/:id/steps — the loader's second branch.
    mocks.getRecordWithUI.mockImplementation(async (id: string) =>
      id === 'RUN-1'
        ? { record: { recordId: 'RUN-1', payload: { protocolRef: { id: 'PRT-UNI' } } }, uiSpec: null, schema: null }
        : { record: { recordId: 'PRT-UNI', payload: { title: 'Universal assay', steps: [] } }, uiSpec: null, schema: null },
    )
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({
        steps: [
          { stepId: 's1', label: 'Read the background', ordinal: 1, realizationMode: 'documentation-only' },
          { stepId: 's2', label: 'Plate the cells', ordinal: 2, subGraphRef: { id: 'EVG-1' } },
        ],
      }), { status: 200 }),
    )
    let steps: ProtocolStepSummary[] = []
    render(
      <ProtocolSelectionProvider>
        <RunProtocolStepsLoader runId="RUN-1" />
        <StepsReader onSteps={next => { steps = next }} />
      </ProtocolSelectionProvider>,
    )
    await waitFor(() => expect(steps).toHaveLength(2))
    expect(steps.map(step => [step.stepId, step.realizationMode, step.bound])).toEqual([
      ['s1', 'documentation-only', false],
      ['s2', undefined, true],
    ])
    expect(fetchMock.mock.calls.map(call => String(call[0])).some(url => url.includes('/api/protocols/PRT-UNI/steps'))).toBe(true)
  })
})

function StepsReader({ onSteps }: { onSteps: (steps: ProtocolStepSummary[]) => void }) {
  const sel = useProtocolSelection()
  useEffect(() => { onSteps(sel?.steps ?? []) })
  return null
}

/* ------------------------------------------------------------------ */
/* Seam 3 — the protocol tab answers the bind event                     */
/* ------------------------------------------------------------------ */

describe('useProtocolStepBindEvent', () => {
  it('expands the named step and ignores other runs or malformed events', () => {
    const bound: string[] = []
    const { unmount } = renderHook(() => useProtocolStepBindEvent('RUN-1', stepId => bound.push(stepId)))
    const fire = (detail: unknown) => window.dispatchEvent(new CustomEvent('cl:protocol-step-bind', { detail }))
    fire({ runId: 'RUN-1', protocolId: 'PRT-1', stepId: 's3' })
    expect(bound).toEqual(['s3'])
    fire({ runId: 'RUN-2', stepId: 's9' })
    fire({ protocolId: 'PRT-1' })
    fire(null)
    expect(bound).toEqual(['s3'])
    unmount()
    fire({ runId: 'RUN-1', stepId: 's4' })
    expect(bound).toEqual(['s3'])
  })
})