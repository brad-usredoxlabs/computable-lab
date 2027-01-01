import { expect, it } from 'vitest'
import { linkStep, planOrigin, proposalOrigin, relatedProcedures, sourceSections } from './stepPlan'
import { buildAcceptedEventGraphPayload } from '../eventGraphPersistence'
import type { PlateEvent } from '../../types/events'
import type { AgentTaskView } from '../../types/agentTask'

const protocol = { recordId: 'method', revisionRef: { id: 'version' }, runId: 'run' }
function instruction(n: number, ...sections: string[]) {
  return {
    ordinal: n,
    stepId: 's' + n,
    label: 'Instruction ' + n,
    ...sourceSections({ intent: { provenance: sections.map((sectionId) => ({ id: 'doc', sectionId })) } }),
  }
}
const step = instruction(2, 'main', 'secondary')
const steps = [
  instruction(1, 'main'),
  step,
  instruction(3, 'main'),
  instruction(4, 'secondary'),
  instruction(5, 'secondary'),
]
const event = { eventId: 'read1', event_type: 'read', details: { readout: 'signal' } } as PlateEvent
const origin = planOrigin(protocol, step, 'task')

it('suggests only the shared secondary section in the same document', () => {
  expect(relatedProcedures(step, steps)).toEqual([steps.slice(3)])
  expect(relatedProcedures(step, steps.slice(0, 4))).toEqual([])
  expect(relatedProcedures(instruction(2, 'main'), steps)).toEqual([])
  expect(
    relatedProcedures(
      {
        ...step,
        ...sourceSections({
          intent: {
            provenance: [
              { id: 'doc', sectionId: 'main' },
              { id: 'other', sectionId: 'secondary' },
            ],
          },
        }),
      },
      steps,
    ),
  ).toEqual([])
})

it('links a delivered continuation by explicit request and pinned revision, never by cursor or order', () => {
  const task = {
    taskId: 'task',
    prompt: 'implement step 2.',
    context: { editorContext: { focusedProtocolStepId: 's1', runId: 'run', attachedProtocol: protocol } },
    actions: [{ continuation: { result: { events: [event] } } }],
  }
  const view = { state: { activeTaskId: 'task', tasks: [task] } } as unknown as AgentTaskView
  const resolve = () => proposalOrigin(view, 'run', protocol, steps, [event])
  expect(resolve()).toEqual(origin)
  expect(
    proposalOrigin(view, 'run', { ...protocol, revisionRef: { id: 'other' } }, steps, [event]),
  ).toBeUndefined()
  expect(proposalOrigin(view, 'run', protocol, steps, [{ ...event, eventId: 'other' }])).toBeUndefined()
  expect(proposalOrigin(view, 'other', protocol, steps, [event])).toBeUndefined()
  task.prompt = 'read signal'
  expect(resolve()).toBeUndefined()
})

it('keeps a pending measurement, downstream dependency and reviewed children on one saved event', () => {
  const initial = linkStep(event, origin)
  expect(initial.planOrigin?.output).toEqual({ kind: 'measurement', name: 'signal', consumerStepIds: [] })
  const plan = {
    ...origin,
    childStepIds: ['s4', 's5'],
    output: {
      ...initial.planOrigin!.output!,
      sample: { labwareId: 'source', wellId: '1' },
      instrumentRoleId: 'reader',
      consumerStepIds: ['s3'],
    },
  }
  const linked = linkStep(initial, plan)
  const payload = buildAcceptedEventGraphPayload({
    runId: 'run',
    events: [linked],
    labwares: {},
    placements: [],
  })
  expect(JSON.parse(JSON.stringify(payload)).events).toMatchObject([
    { stepId: 's2', planOrigin: plan, details: event.details },
  ])
  expect(event.planOrigin).toBeUndefined()
  expect(() => linkStep(linked, { ...origin, occurrenceId: 'other' })).toThrow()
  expect(() => linkStep(linked, { ...origin, stepId: 's1' })).toThrow()
})
