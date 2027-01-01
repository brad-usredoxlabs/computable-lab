import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { RunProcedureDraft, useRunProcedure } from './RunProcedureDraft'

const m = vi.hoisted(() => ({
  open: vi.fn(),
  getProtocolSource: vi.fn(),
  getProtocolAuthoring: vi.fn(),
  updateProtocolAuthoring: vi.fn(),
}))
vi.mock('../shared/api/client', () => ({ apiClient: m }))
vi.mock('../shared/shell/PlateWorkspace', () => ({ usePlateTools: () => ({ open: m.open }) }))
vi.mock('../agent/AgentTaskProvider', () => ({
  useAgentTask: () => ({
    view: {
      state: {
        activeTaskId: 't',
        binding: { scope: 'run' },
        tasks: [
          {
            taskId: 't',
            chatTurn: {
              messageId: 'one',
              phase: 'responded',
              delivery: {
                deliveryId: 'one-reply',
                result: { procedureDraft: { runId: 'run', sourceId: 'doc', sourceToken: 'version' } },
              },
            },
          },
        ],
      },
    },
  }),
}))
vi.mock('../ingestion/ProtocolAcceptancePanel', () => ({
  ProtocolAcceptancePanel: () => <div>Review controls</div>,
}))
function TestPanel() {
  const state = useRunProcedure('run')
  return <RunProcedureDraft runId="run" state={state} />
}
const view = {
  source: { id: 'doc', title: 'Example.md', pages: [{ pageNumber: 1, text: 'Full original text' }] },
  token: 'one',
  sourceToken: 'version',
  choices: {},
  candidate: { steps: [] },
  questions: [{ axisId: 'axis', question: 'Which method?', conditions: [{ id: 'a', label: 'Method A' }] }],
}
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
it('restores a linked document, asks about branches and uses the fresh revision for the draft', async () => {
  m.getProtocolSource.mockResolvedValue({ workbench: { status: 'ready' } })
  m.getProtocolAuthoring.mockResolvedValue(view)
  m.updateProtocolAuthoring
    .mockResolvedValueOnce({ ...view, complete: true, choices: { axis: 'a' }, token: 'two' })
    .mockResolvedValueOnce({
      ...view,
      complete: true,
      choices: { axis: 'a' },
      token: 'three',
      preview: {
        draft: { steps: [{ stepId: '1', label: 'First step' }] },
        sourceSteps: [],
        materials: [],
        labware: [],
        equipment: [],
      },
    })
  render(
    <MemoryRouter>
      <TestPanel />
    </MemoryRouter>,
  )
  expect(await screen.findByText('Which method?')).toBeInTheDocument()
  await waitFor(() => expect(m.open).toHaveBeenCalledWith('protocol'))
  expect(m.updateProtocolAuthoring).not.toHaveBeenCalled()
  expect(screen.getByText('Full original text')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Method A'))
  expect(await screen.findByText('First step')).toBeInTheDocument()
  expect(m.updateProtocolAuthoring).toHaveBeenNthCalledWith(1, 'run', {
    operation: 'choose',
    sourceId: 'doc',
    sourceToken: 'version',
    expectedToken: 'one',
    choices: { axis: 'a' },
  })
  expect(m.updateProtocolAuthoring).toHaveBeenNthCalledWith(2, 'run', {
    operation: 'draft',
    sourceId: 'doc',
    sourceToken: 'version',
    expectedToken: 'two',
  })
  expect(screen.queryByText('Review controls')).toBeNull()
  expect(screen.getByRole('link')).toHaveAttribute('href', '/runs/run/protocol?stage=draft')
})
it('does not offer save or branch selection for stale evidence', async () => {
  m.getProtocolSource.mockResolvedValue({ workbench: { status: 'ready' } })
  m.getProtocolAuthoring.mockResolvedValue({ ...view, stale: true })
  render(
    <MemoryRouter>
      <TestPanel />
    </MemoryRouter>,
  )
  expect(await screen.findByText(/Source changed/)).toBeInTheDocument()
  expect(screen.queryByText('Review controls')).toBeNull()
  expect(screen.queryByText('Method A')).toBeNull()
})

it('shows source steps and separate sections immediately without an authoring request', async () => {
  m.getProtocolSource.mockResolvedValue({ workbench: { status: 'ready' } })
  m.getProtocolAuthoring.mockResolvedValue({
    ...view,
    questions: [],
    candidate: null,
    source: {
      ...view.source,
      pages: [{ pageNumber: 4, text: '## Main\n1. Begin\n2. Finish\n## Appendix\n1. Verify' }],
    },
  })
  render(
    <MemoryRouter>
      <TestPanel />
    </MemoryRouter>,
  )
  expect(await screen.findByText('Begin')).toBeVisible()
  expect(screen.getByText('Verify')).not.toBeVisible()
  fireEvent.click(screen.getByText('Appendix (1)'))
  expect(screen.getByText('Verify')).toBeVisible()
  fireEvent.click(screen.getAllByText('Source · p. 4')[0]!)
  expect(screen.getByText('1. Begin')).toBeVisible()
  expect(m.updateProtocolAuthoring).not.toHaveBeenCalled()
})
