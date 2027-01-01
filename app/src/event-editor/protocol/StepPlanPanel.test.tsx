import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { createLabware } from '../../types/labware'
import { StepPlanPanel } from './StepPlanPanel'

const protocol = { recordId: 'method', revisionRef: { id: 'revision' } }
const steps = [['main', 'other'], ['main'], ['other'], ['other']].map((sections, i) => ({
  ordinal: i + 1,
  label: 'Step ' + (i + 1),
  stepId: 's' + i,
  sections,
}))
const source = createLabware('reservoir_1', 'Source')
const event = { eventId: 'e', event_type: 'read', details: { readout: 'signal' } }
const actions = { linkPlan: vi.fn(), setPreview: vi.fn() }
const state = {
  runId: 'run',
  eventGraphId: 'graph',
  labwares: { [source.labwareId]: source },
  equipments: {},
  events: [event],
  preview: null as unknown,
}
vi.mock('../EventEditorContext', () => ({ useOptionalEventEditor: () => ({ state, actions, ready: true }) }))
vi.mock('./ProtocolSelectionContext', () => ({
  useProtocolSelection: () => ({ protocol, steps, resources: { equipment: [{ roleId: 'reader' }] } }),
}))
vi.mock('../../agent/AgentTaskProvider', () => ({
  useAgentTask: () => ({
    view: {
      state: {
        activeTaskId: 'task',
        tasks: [
          {
            taskId: 'task',
            prompt: 'implement step 1',
            context: { editorContext: { runId: 'run', attachedProtocol: protocol } },
            chatTurn: { delivery: { result: { events: [event] } } },
          },
        ],
      },
    },
  }),
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  state.preview = null
})
function show() {
  render(
    <MemoryRouter>
      <StepPlanPanel protocol={protocol} step={steps[0]!} steps={steps} runId="run" />
    </MemoryRouter>,
  )
}

it('requires an explicit old event selection and records only planned metadata', () => {
  show()
  expect(actions.linkPlan).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Run event'), { target: { value: 'e' } })
  fireEvent.click(screen.getByLabelText('Include 2 related instructions'))
  fireEvent.change(screen.getByLabelText('Sample source'), { target: { value: source.labwareId } })
  expect(screen.queryByLabelText('Sample location')).toBeNull()
  fireEvent.change(screen.getByLabelText('Expected instrument role'), { target: { value: 'reader' } })
  fireEvent.click(screen.getByLabelText('2. Step 2'))
  fireEvent.click(screen.getByText('Apply to run plan'))
  expect(actions.linkPlan).toHaveBeenCalledWith(event, {
    ...event,
    stepId: 's0',
    planOrigin: {
      protocolId: 'method',
      revisionId: 'revision',
      stepId: 's0',
      occurrenceId: 'e',
      childStepIds: ['s2', 's3'],
      output: {
        kind: 'measurement',
        name: 'signal',
        sample: { labwareId: source.labwareId, wellId: expect.any(String) },
        instrumentRoleId: 'reader',
        consumerStepIds: ['s1'],
      },
    },
  })
})

it('keeps a proposed measurement in preview until acceptance', () => {
  state.preview = { previewEvents: [event] }
  show()
  fireEvent.change(screen.getByLabelText('Expected unit'), { target: { value: 'mm' } })
  fireEvent.click(screen.getByText('Update preview'))
  expect(actions.setPreview).toHaveBeenCalledWith(
    expect.objectContaining({
      stepPlans: {
        e: expect.objectContaining({ occurrenceId: 'task', output: expect.objectContaining({ unit: 'mm' }) }),
      },
    }),
  )
  expect(actions.linkPlan).not.toHaveBeenCalled()
})
