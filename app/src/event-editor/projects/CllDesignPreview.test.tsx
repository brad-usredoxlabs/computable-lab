import { MemoryRouter } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import { parseCll } from '../../../../server/src/cll/index'
import type { CllDesign } from '../../types/ai'
import { ConversationDraftHost, DraftLayout, designTabId, useConversationDeck } from './DraftLayout'
import { EventEditorProvider, useEventEditor } from '../EventEditorContext'
import { FocusModalsProvider } from '../focus/FocusModalsProvider'
import { DeckViewer } from '../viewer/deck/DeckViewer'
import { apiClient } from '../../shared/api/client'
import { DesignToolbar, DesignView, DesignDetails, ObserveDesign, type Observation } from './DesignTools'
import { WorkspaceProvider, useWorkspace } from '../workspace/WorkspaceContext'
import { defaultWorkspaceState } from '../workspace/types'
import { savedSourceMap } from './DraftMixture'
import type { TaskChatTurn } from '../../types/agentTask'
import { CllDesignPreview } from './CllDesignPreview'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const study = 'STU-demo'
const source = `DESIGN draft USING serial_dilution FROM column_of(library("Collection"), ?source_column)
 ON ?target WITH direction = left_to_right, points = ?size, instrument = pipette(channels = 8)
 REQUIRE EACH well IN wells(?target) SATISFIES cell_count(well, "Example") = 30000 AT ?milestone;`
function snapshot(text: string): CllDesign {
  const [statement, ...rest] = parseCll(text).statements
  if (statement?.kind !== 'design') throw Error('Expected a design')
  return {
    version: 1,
    applied: false,
    source: text,
    sourceDigest: text,
    statement,
    bindings: rest.flatMap((b) => (b.kind === 'bind' ? [b] : [])),
    decisions: [{ objective: 'draft', field: 'milestone', reason: 'Explicit unknown.' }],
    diagnostics: [
      { code: 'CLL_DECISION', slot: 'milestone', reason: 'Explicit unknown.' },
      { code: 'CLL_UNSUPPORTED_FIELD', slot: 'direction', reason: 'Direction unavailable.' },
    ],
  }
}
function Viewer() {
  const plan = useConversationDeck(study)
  const ws = useWorkspace()
  return (
    <>
      <output>{ws.state.activeTabId}</output>
      {plan && (
        <>
          <output>{JSON.stringify(plan.preview.previewPlacements)}</output>
          <DesignView plan={plan}>Unexpected deck</DesignView>
        </>
      )}
    </>
  )
}
it('opens a temporary project layout and progressively displays compiler answers without adopting placements', async () => {
  const save = vi.fn(async () => ({ state: defaultWorkspaceState(study) }))
  const load = async () => ({ state: defaultWorkspaceState(study) })
  const view = (text: string) => (
    <MemoryRouter initialEntries={['/project/' + study]}>
      <ConversationDraftHost>
        <WorkspaceProvider studyId={study} loadFn={load} saveFn={save} saveDebounceMs={0}>
          <Viewer />
          <DraftLayout
            identity={text}
            study={study}
            conversationId="chat"
            taskId="task"
            cllDesign={snapshot(text)}
          />
        </WorkspaceProvider>
      </ConversationDraftHost>
    </MemoryRouter>
  )
  const { rerender } = render(view(source))
  await waitFor(() => expect(screen.getByText(designTabId)).toBeTruthy())
  expect(screen.getByText('Point count pending')).toBeTruthy()
  expect(screen.getByText('Target geometry unknown')).toBeTruthy()
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.getByText(/Direction unavailable/)).toBeTruthy()
  expect(screen.queryByText(/Explicit unknown/)).toBeNull()
  const partial = source + ' BIND draft.size = 4; BIND draft.replicates = 2;'
  rerender(view(partial))
  expect(screen.getByRole('img', { name: '4 relative points' }).textContent).toBe('1234')
  expect(screen.getByText('replicates').nextSibling?.textContent).toBe('2')
  expect(screen.getByText('Target geometry unknown')).toBeTruthy()
  rerender(view(partial + ' BIND draft.target = labware("96-well plate"); BIND draft.source_column = 3;'))
  expect(screen.getByText(/8 × 12 suggested/)).toBeTruthy()
  expect(screen.getByText('column_of(library("Collection"), 3)')).toBeTruthy()
  expect(screen.getByText(/30000 at \?milestone/).textContent).toContain('wells(labware("96-well plate"))')
  expect(screen.getByText('[]')).toBeTruthy()
  expect(screen.queryByText(/Review containers/)).toBeNull()
  fireEvent.click(screen.getByText('Back to project'))
  expect(screen.queryByText(designTabId)).toBeNull()
  fireEvent.click(screen.getByText('Show draft layout'))
  expect(screen.getByText(designTabId)).toBeTruthy()
  expect(save).not.toHaveBeenCalled()
})
it('bounds very large diagrams and leaves conflicting or oversized grids unknown', () => {
  for (const target of ['96-well or 384-well', '10000x10000']) {
    const { unmount } = render(
      <CllDesignPreview
        design={snapshot(
          source + ' BIND draft.size = 999999; BIND draft.target = labware("' + target + '");',
        )}
      />,
    )
    expect(screen.getByRole('img').childElementCount).toBe(24)
    expect(screen.getByText('Target geometry unknown')).toBeTruthy()
    unmount()
  }
})
it('does not add a series for other operations', () => {
  render(<CllDesignPreview design={snapshot('DESIGN draft USING read ON @plate;')} />)
  expect(screen.getByText('@plate')).toBeTruthy()
  expect(screen.queryByText(/Requested series/)).toBeNull()
})

it('shows a proposed grid from a format binding while plate identity stays open', () => {
  render(
    <CllDesignPreview
      design={snapshot(
        source + ' BIND draft.targetFormat = "96-well"; BIND draft.finalWellVolumeUl = 35[uL];',
      )}
    />,
  )
  expect(screen.getByText(/8 × 12 suggested/)).toBeTruthy()
  expect(screen.getByText('Final well volume (µL)')).toBeTruthy()
  expect(screen.getByText('35 uL')).toBeTruthy()
})

it('shows calculated transfer and retained-volume convention in place of the open slot', () => {
  const design = snapshot('DESIGN d USING serial_dilution WITH volumeUl=?transfer;')
  design.review = {
    derivations: [
      {
        field: 'volumeUl',
        formula: '100 µL ÷ (10 − 1)',
        unit: 'uL',
        result: { display: '100/9 (≈ 11.111)' },
      },
    ],
  }
  const { container } = render(<CllDesignPreview design={design} />)
  expect(container.textContent).toContain('100 µL ÷ (10 − 1) = 100/9 (≈ 11.111) µL')
  expect(container.textContent).toContain('remaining after the onward transfer')
  expect(container.textContent).not.toContain('?transfer')
})

it('shows projected point positions while simulation and execution stay blocked', () => {
  const design = snapshot(source)
  design.review = {
    readiness: { planning: true, layout: true, simulation: false, execution: false },
    layout: {
      rows: 8,
      columns: 12,
      points: 8,
      lanes: 8,
      direction: 'left_to_right',
      replicates: null,
      sourceColumn: '1',
      pointColumns: [1, 2, 3, 4, 5, 6, 7, 8],
    },
    stageBlockers: { layout: [], simulation: ['Unverified source'], execution: ['biologist-approval'] },
  }
  const { rerender } = render(<CllDesignPreview design={design} />)
  expect(screen.getByText('Layout ready')).toBeTruthy()
  expect(screen.getByText('Simulation blocked (1)')).toBeTruthy()
  expect(screen.getByText('Execution blocked (1)')).toBeTruthy()
  expect(screen.getByText(/Replicates undecided/)).toBeTruthy()
  design.review.readiness!.layout = false
  design.review.layout = null
  design.review.stageBlockers!.layout = ['Too many points.']
  rerender(<CllDesignPreview design={design} />)
  expect(screen.getByText('Too many points.')).toBeTruthy()
  expect(screen.queryByText(/Replicates undecided/)).toBeNull()
})

it('renders a plate projection with no invented dilution series', () => {
  const design = snapshot('DESIGN d USING transfer ON ?dest WITH targetFormat="96-well";')
  design.review = {
    layoutProjection: 'plate',
    layout: { kind: 'plate', rows: 8, columns: 12 },
    readiness: { planning: true, layout: true, simulation: false, execution: false },
  }
  render(<CllDesignPreview design={design} />)
  expect(screen.getByText('Layout ready')).toBeTruthy()
  expect(screen.getByText(/No wells assigned/)).toBeTruthy()
  expect(screen.queryByText(/Requested series/)).toBeNull()
})

it('recovers a source choice from the issuing card only for the associated draft', () => {
  const turn = (messageId: string): TaskChatTurn => ({
    messageId, phase: 'responded',
    delivery: { deliveryId: messageId, prompt: '', result: { success: true, events: [], notes: [] } },
  })
  const draft = turn('draft')
  const card = turn('question')
  const options = [{ id: 'doc#1', label: 'First' }, { id: 'doc#2', label: 'Second' }]
  card.delivery!.result.clarificationRequests = [{
    id: 'map', kind: 'parameter', prompt: 'Select a source', menuProvider: 'choice', inspectionChoice: 'sourceMap', options,
  }]
  const pick = turn('picked')
  pick.answers = [{ requestId: 'map', question: 'Select a source', value: 'Second' }]
  const later = turn('later')
  const turns = [draft, card, pick, later]
  expect(savedSourceMap(turns, draft)).toBe('doc#2')
  expect(savedSourceMap(turns, pick)).toBe('doc#2')
  expect(savedSourceMap(turns, later)).toBeUndefined()
  expect(savedSourceMap([draft, pick], draft)).toBeUndefined()
  options.push({ id: 'doc#3', label: 'Second' })
  expect(savedSourceMap(turns, draft)).toBeUndefined()
})

function Editor() {
  const plan = useConversationDeck(study)
  const { state } = useEventEditor()
  return (
    plan && (
      <>
        <output data-testid="underlying">
          {JSON.stringify([state.events, state.placements, state.preview])}
        </output>
        <DesignToolbar plan={plan} />
        {plan.mixture && <DesignDetails plan={plan} />}
        <DesignView plan={plan}>
          <DeckViewer />
        </DesignView>
      </>
    )
  )
}
it('opens restored designs in the editor with inspectable draft wells and no accepted state', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(apiClient, 'getPlatforms').mockResolvedValue([
    {
      id: 'manual',
      label: 'Manual',
      allowedVocabIds: ['liquid-handling/v1'],
      defaultVariant: 'manual_freeform',
      toolTypeIds: [],
      modules: [],
      variants: [
        {
          id: 'manual_freeform',
          title: 'Bench',
          slots: [],
          surface: { kind: 'lawn', widthMm: 1200, heightMm: 800 },
        },
      ],
    },
  ] as Awaited<ReturnType<typeof apiClient.getPlatforms>>)
  vi.spyOn(apiClient, 'searchRecordsByKind').mockImplementation(async (_, kind) =>
    kind === 'vendor-pdf'
      ? { records: [{ kind, title: 'Cayman map', recordId: 'doc' }], total: 1 }
      : { records: [], total: 0 },
  )
  vi.spyOn(apiClient, 'getRecord').mockResolvedValue({
    recordId: 'doc',
    schemaId: 'pdf',
    payload: {
      extractedText: [
        {
          pageNumber: 1,
          text:
            'Natural Products Screening Library\nPlate Well Contents Item Number\n' +
            ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
              .map((row) => '1 ' + row + '1 Unused\n1 ' + row + '2 Example ' + row + ' 10072\n2 ' + row + '1 Unused\n2 ' + row + '2 Other ' + row + ' 10073')
              .join('\n'),
        },
      ],
    },
  })
  const design = snapshot(
    source
      .replace('Collection', 'Cayman Natural Compounds Library')
      .replace('points = ?size', 'points = ?size, medium = material("RPMI"), factor = ?factor') +
      ' BIND draft.factor=10; BIND draft.finalWellVolumeUl=100[uL]; BIND draft.source_column=1; BIND draft.size=8; BIND draft.milestone=milestone("Initial");',
  )
  design.review = {
    readiness: { planning: true, layout: true, simulation: false, execution: false },
    layout: {
      rows: 8,
      columns: 12,
      points: 8,
      lanes: 8,
      replicates: null,
      sourceColumn: '1',
      direction: 'left_to_right',
      pointColumns: [1, 2, 3, 4, 5, 6, 7, 8],
    },
  }
  const save = vi.fn(async () => ({ state: defaultWorkspaceState(study) }))
  const load = async () => ({ state: defaultWorkspaceState(study) })
  const publish = vi.fn((_value?: Observation) => {})
  const view = (d: CllDesign) => (
    <MemoryRouter initialEntries={['/project/' + study]}>
      <ConversationDraftHost>
        <WorkspaceProvider studyId={study} loadFn={load} saveFn={save} saveDebounceMs={0}>
          <EventEditorProvider>
            <FocusModalsProvider>
              <ObserveDesign.Provider value={publish}><Editor /></ObserveDesign.Provider>
            </FocusModalsProvider>
          </EventEditorProvider>
          <DraftLayout savedMapId="doc#1" messageId="turn" identity={d.source} study={study} conversationId="chat" taskId="task" cllDesign={d} />
        </WorkspaceProvider>
      </ConversationDraftHost>
    </MemoryRouter>
  )
  const { rerender } = render(view(design))
  const grid = await screen.findByLabelText('Labware focus')
  expect(grid.querySelectorAll('[data-well-id]')).toHaveLength(96)
  expect(grid.querySelectorAll('[data-preview="true"]')).toHaveLength(64)
  await screen.findAllByText(/Column 1 is unused/)
  const picker = screen.getByLabelText('Preview source plate')
  expect(picker).toHaveValue('doc#1')
  fireEvent.change(screen.getByLabelText('Source column'), { target: { value: '2' } })
  fireEvent.change(picker, { target: { value: '' } })
  fireEvent.mouseEnter(screen.getByLabelText('Inspect A1'))
  expect(screen.getByRole('tooltip')).toHaveTextContent('RPMI')
  expect(screen.getByRole('tooltip')).toHaveTextContent('Stock A2 (plate pending)')
  expect(screen.getByRole('tooltip')).not.toHaveTextContent('Example A')
  fireEvent.change(picker, { target: { value: 'doc#2' } })
  expect(screen.getByRole('tooltip')).toHaveTextContent('Other A')
  fireEvent.change(picker, { target: { value: 'doc#1' } })
  expect(screen.getByRole('tooltip')).toHaveTextContent('Example A')
  const observed = publish.mock.calls.at(-1)?.[0]?.draftDeck
  expect(observed?.messageId).toBe('turn')
  const c3 = observed?.inspection?.plates[0]?.wells.find(w => w.well === 'C3')
  expect(observed?.inspection?.plates[0]?.assignments).toContainEqual({well:'C3',point:3,sourceWell:'C2'})
  expect(observed?.inspection?.library).toMatchObject({selectedId:'doc#1',column:'2'})
  expect(observed?.inspection?.library?.maps[0]?.entries).toContainEqual(expect.objectContaining({well:'C2',name:'Example C'}))
  expect(c3?.volume_uL).toBeCloseTo(100)
  const compound = c3?.materials.find(m => m.name === 'Example C')
  expect(compound?.concentration).toBeNull()
  expect(compound?.volume_uL).toBeUndefined()
  fireEvent.click(screen.getByText(/DMEM with 10% FBS/))
  const h8 = screen.getByLabelText('Inspect H8')
  fireEvent.mouseEnter(h8)
  expect(screen.getByRole('tooltip')).toHaveTextContent('100.0 µL')
  expect(screen.getByRole('tooltip')).toHaveTextContent('Example H')
  expect(screen.getByRole('tooltip')).toHaveTextContent('1.026316e-9 mM')
  expect(screen.getByRole('tooltip')).not.toHaveTextContent('30000')
  fireEvent.mouseEnter(screen.getByLabelText('Inspect A1'))
  const table = screen.getByRole('table')
  for (const label of ['Example A', 'FBS', 'DMEM', 'DMSO']) expect(table).toHaveTextContent(label)
  expect(table).not.toHaveTextContent('Lane')
  expect(table).toHaveTextContent('0.02 mM')
  fireEvent.click(h8)
  expect(h8).toHaveAttribute('data-selected', 'true')
  fireEvent.focus(screen.getByLabelText('Inspect H12'))
  expect(screen.getByRole('tooltip')).toHaveTextContent('Empty')
  expect(screen.queryByTestId('focus-actions')).toBeNull()
  fireEvent.click(screen.getByText('Show deck'))
  expect(screen.getByLabelText('Deck stage')).toBeTruthy()
  fireEvent.click(screen.getByText('Inspect plate'))
  expect(screen.getByLabelText('Labware focus')).toBeTruthy()
  expect(screen.getByTestId('underlying').textContent).toBe('[[],[],null]')
  rerender(view(snapshot(source)))
  expect(screen.queryByLabelText('Labware focus')).toBeNull()
  expect(screen.getByText('Point count pending')).toBeTruthy()
  expect(save).not.toHaveBeenCalled()
})
