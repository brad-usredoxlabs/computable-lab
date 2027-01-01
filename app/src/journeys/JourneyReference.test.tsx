import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { AgentTaskView } from '../types/agentTask'
import { journeyReference } from './JourneyReference'

afterEach(cleanup)
const params = new URLSearchParams('agentConversation=c&agentTask=t&agentAction=a')
function snapshot(prompt = 'implement step 4', focusedProtocolStepId?: string) {
  const attachedProtocol = {recordId:'PRT-1', sourceContext:{text:'# Example protocol\nSaved passage'}, steps:[
    {stepId:'one',ordinal:1,label:'First'},
    {stepId:'four',ordinal:4,label:'Fourth'},
  ]}
  const task = {taskId:'t',currentActionId:'a',status:'waiting',prompt,
    context:{editorContext:{attachedProtocol,focusedProtocolStepId}}}
  return {projection:{taskId:'t'},state:{conversationId:'c',activeTaskId:'t',tasks:[task]}} as unknown as AgentTaskView
}

it('restores the saved protocol and explicit ordinal independently of the destination', () => {
  const reference = journeyReference(snapshot('implement step 4\n', 'one'), params)!
  expect(reference.summary).toBe('Step 4 · Fourth')
  const {container} = render(<MemoryRouter>{reference.pane}</MemoryRouter>)
  expect(container.querySelector('[aria-current=step]')?.textContent).toContain('Fourth')
  expect(screen.getByText('First')).toBeDefined()
  fireEvent.click(screen.getByText('View source'))
  expect(screen.getByText(/Saved passage/)).toBeDefined()
  expect(screen.queryByText('Change protocol')).toBeNull()
})

it('uses saved focus when present and leaves ambiguous requests unhighlighted without it', () => {
  expect(journeyReference(snapshot('continue','one'),params)?.summary).toBe('Step 1 · First')
  expect(journeyReference(snapshot('steps 1 and 4'),params)?.summary).toBeUndefined()
  expect(journeyReference(snapshot('step 9','one'),params)?.summary).toBeUndefined()
})

it('does not leak references to other conversations, tasks, actions or inspections', () => {
  for (const field of ['agentConversation','agentTask','agentAction','agentInspect']) {
    const other = new URLSearchParams(params)
    other.set(field,'other')
    expect(journeyReference(snapshot(),other)).toBeUndefined()
  }
  const view = snapshot()
  view.state.tasks[0]!.status = 'completed'
  expect(journeyReference(view,params)).toBeUndefined()
  view.state.tasks[0]!.status = 'waiting'
  view.state.tasks[0]!.context = {}
  expect(journeyReference(view,params)).toBeUndefined()
})
