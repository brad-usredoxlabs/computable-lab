import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useEffect } from 'react'
import { ProtocolSelectionProvider, useProtocolSelection } from '../../protocol/ProtocolSelectionContext'
import { ProtocolNavPanel } from './ProtocolNavPanel'

afterEach(() => {
  cleanup()
})

type Step = { stepId: string; label: string; ordinal: number; description?: string }
type Role = { roleId: string; description?: string }
type Resources = { labwares: Role[]; equipment: Role[] }
type Bindings = Record<string, { instanceRef: { id: string; label?: string }; geometryRef?: { id: string; label?: string } }>
type FocusChange = { stepId: string; label: string; ordinal?: number } | null
type Graph = { id: string; events: Record<string, unknown>[]; labwares: Record<string, unknown>[] }

function renderNav(opts: {
  steps?: Step[]
  graphs?: Record<string, Graph>
  resources?: Resources
  bindings?: Bindings
  onFocusChange?: (f: FocusChange) => void
}) {
  const { steps = [], graphs = {}, resources, bindings, onFocusChange } = opts
  const seedDone = { current: false }
  const reportDone = { current: false }
  return render(
    <MemoryRouter>
      <ProtocolSelectionProvider>
        <Harness
          steps={steps}
          graphs={graphs}
          resources={resources}
          bindings={bindings}
          seedDone={seedDone}
          reportDone={reportDone}
          onFocusChange={onFocusChange}
        />
        <ProtocolNavPanel title="CellROX Run" />
      </ProtocolSelectionProvider>
    </MemoryRouter>,
  )
}

/** Seeds the nav state once, then reports every focus change via effect. */
function Harness({
  steps,
  graphs,
  resources,
  bindings,
  seedDone,
  reportDone,
  onFocusChange,
}: {
  steps: Step[]
  graphs: Record<string, Graph>
  resources?: Resources
  bindings?: Bindings
  seedDone: { current: boolean }
  reportDone: { current: boolean }
  onFocusChange?: (f: FocusChange) => void
}) {
  const sel = useProtocolSelection()
  useEffect(() => {
    if (seedDone.current) return
    seedDone.current = true
    sel?.setSteps(steps)
    if (resources) sel?.setResources(resources)
    if (bindings) sel?.setLabwareBindings(bindings)
    for (const [id, g] of Object.entries(graphs)) sel?.setStepGraph(id, g)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!onFocusChange) return
    if (!reportDone.current) {
      reportDone.current = true
      return
    }
    onFocusChange(sel?.focusedStep ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.focusedStep])
  return null
}

describe('ProtocolNavPanel (left navigation rail)', () => {
  it('renders the protocol step concepts with ordinals', () => {
    renderNav({
      steps: [
        { stepId: 's1', label: 'Seed cells', ordinal: 1 },
        { stepId: 's2', label: 'Add Compound B', ordinal: 2 },
      ],
    })
    expect(screen.getByTestId('protocol-nav-list')).not.toBeNull()
    expect(screen.getByTestId('protocol-nav-step-s2').textContent).toContain('Add Compound B')
    expect(screen.getByTestId('protocol-nav-step-s2').textContent).toContain('2')
  })

  it('shows a realize badge for steps with a committed sub-graph', () => {
    renderNav({
      steps: [{ stepId: 's1', label: 'Seed cells', ordinal: 1 }],
      graphs: { s1: { id: 'EVG-1', events: [], labwares: [] } },
    })
    expect(screen.getByTestId('protocol-nav-step-s1').textContent).toContain('✓')
  })

  it('clicking a step focuses it on the deck (writes the shared context)', () => {
    const focusEvents: FocusChange[] = []
    renderNav({
      steps: [{ stepId: 's1', label: 'Seed cells', ordinal: 1 }],
      onFocusChange: (f) => focusEvents.push(f),
    })
    fireEvent.click(screen.getByTestId('protocol-nav-step-s1'))
    expect(focusEvents).toContainEqual({ stepId: 's1', label: 'Seed cells', ordinal: 1 })
    expect(screen.getByTestId('protocol-nav-step-s1').getAttribute('aria-pressed')).toBe('true')
  })

  it('clicking the already-focused step clears focus (restore flat ghosting)', () => {
    const focusEvents: FocusChange[] = []
    renderNav({
      steps: [{ stepId: 's1', label: 'Seed cells', ordinal: 1 }],
      onFocusChange: (f) => focusEvents.push(f),
    })
    const step = screen.getByTestId('protocol-nav-step-s1')
    fireEvent.click(step)
    fireEvent.click(step)
    expect(focusEvents).toContainEqual({ stepId: 's1', label: 'Seed cells', ordinal: 1 })
    expect(focusEvents).toContainEqual(null)
    expect(screen.getByTestId('protocol-nav-step-s1').getAttribute('aria-pressed')).toBe('false')
  })

  it('renders an empty hint before any protocol is attached', () => {
    renderNav({})
    expect(screen.getByTestId('protocol-nav')).not.toBeNull()
    expect(screen.getByText(/Attach a protocol/i)).not.toBeNull()
  })

  it('shows a tooltip with the full step text on hover', () => {
    renderNav({
      steps: [
        {
          stepId: 's1',
          label: 'Seed cells',
          ordinal: 1,
          description: 'Seed 25,000 HepG2 cells per T25 flask in DMEM + 10% FBS and grow to sub-confluency.',
        },
      ],
    })
    const step = screen.getByTestId('protocol-nav-step-s1')
    expect(screen.queryByTestId('protocol-nav-tooltip')).toBeNull()
    fireEvent.mouseEnter(step)
    const tip = screen.getByTestId('protocol-nav-tooltip')
    expect(tip).not.toBeNull()
    expect(tip.textContent).toContain('Seed 25,000 HepG2 cells per T25 flask')
    fireEvent.mouseLeave(step)
    expect(screen.queryByTestId('protocol-nav-tooltip')).toBeNull()
  })

  it('shows no tooltip for a step without a description', () => {
    renderNav({ steps: [{ stepId: 's2', label: 'Add Compound B', ordinal: 2 }] })
    fireEvent.mouseEnter(screen.getByTestId('protocol-nav-step-s2'))
    expect(screen.queryByTestId('protocol-nav-tooltip')).toBeNull()
  })

  it('shows a tooltip on keyboard focus (accessibility)', () => {
    renderNav({
      steps: [
        {
          stepId: 's3',
          label: 'Induce',
          ordinal: 3,
          description: 'Add 1 uM clofibrate to induce PPARa target genes.',
        },
      ],
    })
    const step = screen.getByTestId('protocol-nav-step-s3')
    fireEvent.focus(step)
    expect(screen.getByTestId('protocol-nav-tooltip').textContent).toContain('clofibrate')
  })

  // ---- Declared resources: labware + equipment sections -------------------

  const RESOURCES: Resources = {
    labwares: [
      { roleId: 'deep-well-block', description: 'deep-well block' },
      { roleId: 'bashingbead-lysis-rack', description: 'BashingBead Lysis Rack' },
    ],
    equipment: [{ roleId: 'bead-beater', description: 'bead beater' }],
  }

  it('shows collapsed Labware and Equipment sections above the step list', () => {
    renderNav({ steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }], resources: RESOURCES })

    // Headers + counts are visible immediately; the rows are one click away.
    const labwareToggle = screen.getByTestId('protocol-nav-labware-toggle')
    const equipmentToggle = screen.getByTestId('protocol-nav-equipment-toggle')
    expect(labwareToggle.textContent).toContain('Labware')
    expect(labwareToggle.textContent).toContain('2')
    expect(equipmentToggle.textContent).toContain('Equipment')
    expect(equipmentToggle.textContent).toContain('1')
    expect(labwareToggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('protocol-nav-labware-list')).toBeNull()

    // The rail reads resources-then-steps, so the sections are not buried under
    // a long step list.
    const nav = screen.getByTestId('protocol-nav')
    const order = [...nav.querySelectorAll('[data-testid="protocol-nav-labware"], [data-testid="protocol-nav-list"]')]
      .map((el) => el.getAttribute('data-testid'))
    expect(order).toEqual(['protocol-nav-labware', 'protocol-nav-list'])
  })

  it('expands a section to list the declared roles, and collapses it again', () => {
    renderNav({ steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }], resources: RESOURCES })

    fireEvent.click(screen.getByTestId('protocol-nav-labware-toggle'))
    const labware = screen.getByTestId('protocol-nav-labware-list')
    expect(labware.textContent).toContain('deep-well-block')
    expect(labware.textContent).toContain('deep-well block')
    expect(screen.getByTestId('protocol-nav-labware-toggle').getAttribute('aria-expanded')).toBe('true')
    // The other section is untouched.
    expect(screen.queryByTestId('protocol-nav-equipment-list')).toBeNull()

    fireEvent.click(screen.getByTestId('protocol-nav-labware-toggle'))
    expect(screen.queryByTestId('protocol-nav-labware-list')).toBeNull()
    expect(screen.getByTestId('protocol-nav-labware-toggle').getAttribute('aria-expanded')).toBe('false')
  })

  it('expands equipment independently and names every declared role', () => {
    renderNav({ steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }], resources: RESOURCES })
    fireEvent.click(screen.getByTestId('protocol-nav-equipment-toggle'))
    expect(screen.getByTestId('protocol-nav-equipment-list').textContent).toContain('bead-beater')
  })

  it('renders no resource section when the protocol declares no roles', () => {
    renderNav({
      steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }],
      resources: { labwares: [], equipment: [] },
    })
    expect(screen.queryByTestId('protocol-nav-labware')).toBeNull()
    expect(screen.queryByTestId('protocol-nav-equipment')).toBeNull()
  })

  // ---- Run-bound labware instances beside matched roles (PROTO-AI-10) -------

  const BINDINGS: Bindings = {
    'deep-well-block': {
      instanceRef: { id: 'LABI-96A', label: 'Deep well plate A' },
      geometryRef: { id: 'GEO-96x2' },
    },
  }

  it('shows the bound instance beside its matched roleId when the run binds it', () => {
    renderNav({ steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }], resources: RESOURCES, bindings: BINDINGS })
    fireEvent.click(screen.getByTestId('protocol-nav-labware-toggle'))

    const bound = screen.getByTestId('protocol-nav-labware-bound-deep-well-block')
    expect(bound.textContent).toContain('Deep well plate A')
    // The label rides on the concrete instance's id — identity, not guessing.
    expect(bound.getAttribute('title')).toContain('LABI-96A')

    // The role itself still reads exactly as before.
    expect(screen.getByTestId('protocol-nav-labware-list').textContent).toContain('deep-well-block')
    // Zero guessing: the UNBOUND role shows no instance at all.
    expect(screen.queryByTestId('protocol-nav-labware-bound-lysis-rack')).toBeNull()
  })

  it('falls back to the instance id when the ref carries no label', () => {
    renderNav({
      steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }],
      resources: RESOURCES,
      bindings: { 'deep-well-block': { instanceRef: { id: 'LABI-96A' } } },
    })
    fireEvent.click(screen.getByTestId('protocol-nav-labware-toggle'))
    expect(screen.getByTestId('protocol-nav-labware-bound-deep-well-block').textContent).toBe('LABI-96A')
  })

  it('keeps two roles bound to different instances of the same design distinguishable', () => {
    renderNav({
      steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }],
      resources: RESOURCES,
      bindings: {
        'deep-well-block': { instanceRef: { id: 'LABI-96A', label: 'Deep well plate A' } },
        'bashingbead-lysis-rack': { instanceRef: { id: 'LABI-96B', label: 'Deep well plate B' } },
      },
    })
    fireEvent.click(screen.getByTestId('protocol-nav-labware-toggle'))
    expect(screen.getByTestId('protocol-nav-labware-bound-deep-well-block').textContent).toContain('Deep well plate A')
    expect(screen.getByTestId('protocol-nav-labware-bound-bashingbead-lysis-rack').textContent).toContain('Deep well plate B')
  })

  it('shows no bound-instance labels in protocol-only context (empty binding map)', () => {
    renderNav({ steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }], resources: RESOURCES })
    fireEvent.click(screen.getByTestId('protocol-nav-labware-toggle'))
    expect(screen.queryAllByTestId(/-bound-/)).toHaveLength(0)
  })

  it('never decorates equipment roles — bindings shown are LABWARE bindings only', () => {
    renderNav({
      steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }],
      resources: RESOURCES,
      // A stray binding keyed like the equipment role must not leak there.
      bindings: { 'bead-beater': { instanceRef: { id: 'LABI-XX', label: 'Not an instrument' } } },
    })
    fireEvent.click(screen.getByTestId('protocol-nav-equipment-toggle'))
    expect(screen.queryByTestId('protocol-nav-equipment-bound-bead-beater')).toBeNull()
  })

  it('bound labels ride the binding map: clearing it removes stale labels', () => {
    // The run switch itself is covered by the loader suite (setLabwareBindings
    // resets with the run). Here the rail must simply follow the map.
    const view = renderNav({ steps: [{ stepId: 's1', label: 'Lyse', ordinal: 1 }], resources: RESOURCES, bindings: BINDINGS })
    fireEvent.click(screen.getByTestId('protocol-nav-labware-toggle'))
    expect(screen.getByTestId('protocol-nav-labware-bound-deep-well-block')).not.toBeNull()
    view.rerender(
      <MemoryRouter>
        <ProtocolSelectionProvider>
          <Clearer />
          <ProtocolNavPanel title="CellROX Run" />
        </ProtocolSelectionProvider>
      </MemoryRouter>,
    )
    expect(screen.queryByTestId('protocol-nav-bound-deep-well-block')).toBeNull()
  })
})

/** Publishes the run's (now empty) binding map — what a run switch does. */
function Clearer() {
  const sel = useProtocolSelection()
  useEffect(() => {
    sel?.setLabwareBindings({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

it('shares compact resources and a single active passage with the read-only journey', () => {
  const reference = {recordId:'PRT-a',steps:[
    {stepId:'a',ordinal:1,label:'First'},{stepId:'b',ordinal:2,label:'Second'},
  ], labwareRoles:[{roleId:'dish'}],instrumentRoles:[{roleId:'reader'}]}
  const evidence={a:{quote:'Original A',page:1},b:{quote:'Original B',page:2}}
  render(<MemoryRouter><ProtocolNavPanel reference={reference} workingStepId="b" evidence={evidence}/></MemoryRouter>)
  expect(screen.getByTestId('protocol-nav-labware')).toBeDefined()
  expect(screen.getByTestId('protocol-nav-equipment')).toBeDefined()
  expect(screen.queryByText(/Source ·/)).toBeNull()
  expect(screen.getByText('Original B')).toBeDefined()
  const first=screen.getByTestId('protocol-nav-step-a')
  fireEvent.focus(first)
  expect(screen.getByRole('tooltip').textContent).toContain('Original A')
  fireEvent.click(first)
  expect(screen.queryByRole('tooltip')).toBeNull()
  expect(screen.queryByText('Original B')).toBeNull()
  expect(screen.getByText('Original A')).toBeDefined()
})
