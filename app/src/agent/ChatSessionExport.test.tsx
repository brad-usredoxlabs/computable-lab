import {afterEach, expect, it, vi} from 'vitest'
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {ChatSessionExport} from './ChatSessionExport'
import type {UseAiChatReturn} from '../shared/hooks/useAiChat'
import type {AgentTaskView} from '../types/agentTask'

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const messages = [
  {id: 'u1', role: 'user', content: 'Add 20 µL\nwith cells', timestamp: 1},
  {id: 'a1', role: 'assistant', content: 'Choose the mixture interpretation.', timestamp: 2,
    shorthand: 'intentId: mixture', clarificationRequests: [{id: 'fraction', prompt: 'Which interpretation?'}],
    streamEvents: [{type: 'error', message: 'planner failed'}]},
  {id: 'u2', role: 'user', content: 'Use the preceding medium recipe.', timestamp: 3},
  {id: 'a2', role: 'assistant', content: 'Review this draft.', timestamp: 4},
] as UseAiChatReturn['messages']

function chat(overrides: Partial<UseAiChatReturn> = {}) {
  return {messages, threadId: 'thread-1', isStreaming: false, previewEvents: [], previewLabwareAdditions: [],
    previewEventStates: new Map([['event-1', 'excluded']]), executingApplianceJobIds: new Set(['job-1']), ...overrides} as UseAiChatReturn
}

it('copies every original turn and structured response together with the matching controller diagnostics', async () => {
  const writeText = vi.fn(async (_text: string) => {})
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  const controller = {state: {binding: {threadId: 'thread-1', endpoint: 'event-editor', scope: 'run-1'},
    conversationId: 'conversation-1', tasks: [{composition: {compilation: {diagnostics: [{code: 'PLANNER_FAILED'}]}}}]} } as unknown as AgentTaskView
  render(<ChatSessionExport chat={chat()} controller={controller} controllerError="Review pending" />)
  fireEvent.click(screen.getByRole('button', {name: 'Copy JSON'}))
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
  const data = JSON.parse(writeText.mock.calls[0]![0] as string)
  expect(data.messages).toEqual(messages)
  expect(data.controller).toEqual(controller)
  expect(data.review.controllerError).toBe('Review pending')
  expect(data.review.previewEventStates).toEqual({'event-1': 'excluded'})
  expect(data.review.executingApplianceJobIds).toEqual(['job-1'])
  expect(data.threadId).toBe('thread-1')
  expect(screen.getByRole('status')).toHaveTextContent('Copied chat JSON.')
})

it('supports copying on an HTTP lab host without the secure Clipboard API and restores composer focus', async () => {
  vi.stubGlobal('navigator', {})
  const execCommand = vi.fn(() => true)
  Object.defineProperty(document, 'execCommand', {value: execCommand, configurable: true})
  render(<><textarea aria-label="Draft" defaultValue="Unsent text" /><ChatSessionExport chat={chat()} /></>)
  const draft = screen.getByRole('textbox', {name: 'Draft'}) as HTMLTextAreaElement
  draft.focus(); draft.setSelectionRange(2, 5)
  fireEvent.click(screen.getByRole('button', {name: 'Copy JSON'}))
  await waitFor(() => expect(execCommand).toHaveBeenCalledWith('copy'))
  expect(document.activeElement).toBe(draft)
  expect(draft.selectionStart).toBe(2); expect(draft.selectionEnd).toBe(5)
})

it('offers selectable JSON if clipboard access fails and excludes an unrelated controller', async () => {
  vi.stubGlobal('navigator', {clipboard: {writeText: vi.fn(async () => {throw new Error('denied')})}})
  Object.defineProperty(document, 'execCommand', {value: vi.fn(() => false), configurable: true})
  const controller = {state: {binding: {threadId: 'another-thread'}}} as AgentTaskView
  render(<ChatSessionExport chat={chat({isStreaming: true})} controller={controller} />)
  fireEvent.click(screen.getByRole('button', {name: 'Copy JSON'}))
  const field = await screen.findByRole('textbox', {name: 'Conversation JSON'})
  const data = JSON.parse((field as HTMLTextAreaElement).value)
  expect(data.messages).toHaveLength(4)
  expect(data.controller).toBeNull()
  expect(data.review.isStreaming).toBe(true)
  expect(screen.getByRole('alert')).toHaveTextContent('Select the JSON below to copy it')
})

it('downloads the current conversation as an application/json file', () => {
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:chat-export'), revokeObjectURL = vi.fn()
  Object.defineProperties(URL, {createObjectURL: {value: createObjectURL, configurable: true}, revokeObjectURL: {value: revokeObjectURL, configurable: true}})
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  render(<ChatSessionExport chat={chat()} />)
  fireEvent.click(screen.getByRole('button', {name: 'Download JSON'}))
  expect(createObjectURL.mock.calls[0]![0]).toBeInstanceOf(Blob)
  expect(createObjectURL.mock.calls[0]![0].type).toBe('application/json')
  expect(click.mock.instances[0]).toHaveAttribute('download', 'computable-lab-chat-thread-1.json')
})

it('copies one prompt and its responses, including system results, without exporting other objectives', async () => {
  const writeText = vi.fn(async (_text: string) => {})
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  const system = {id:'s1',role:'system',content:'Accepted 1 event',timestamp:2.5} as UseAiChatReturn['messages'][number]
  const history = [messages[0], messages[1], system, messages[2], messages[3]]
  const controller = {state:{conversationId:'conversation-1',revision:9,activeTaskId:'task-2',binding:{threadId:'thread-1'},tasks:[
    {taskId:'task-1',chatTurn:{messageId:'u1'},composition:{status:'completed'}},
    {taskId:'task-2',chatTurn:{messageId:'u2'},composition:{status:'blocked'}},
  ]},projection:{taskId:'task-2'}} as unknown as AgentTaskView
  render(<ChatSessionExport chat={chat({messages:history})} controller={controller} promptMessageId="u1" />)
  fireEvent.click(screen.getByRole('button', {name:'Copy prompt JSON'}))
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
  const data = JSON.parse(writeText.mock.calls[0]![0])
  expect(data.scope).toBe('prompt')
  expect(data.promptMessageId).toBe('u1')
  expect(data.messages).toEqual(history.slice(0,3))
  expect(data.controller.task.taskId).toBe('task-1')
  expect(data.controller.task.composition.status).toBe('completed')
  expect(JSON.stringify(data.controller)).not.toContain('task-2')
  expect(data.review).toBeNull()
})

it('finds the owning task for a follow-up prompt and includes the current diagnostic snapshot', async () => {
  const writeText = vi.fn(async (_text: string) => {})
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  const controller = {state:{conversationId:'conversation-1',revision:9,activeTaskId:'task-1',binding:{threadId:'thread-1'},tasks:[
    {taskId:'task-1',chatTurn:{messageId:'u1'},turns:[{messageId:'u2'}],composition:{status:'blocked'}},
  ]}} as unknown as AgentTaskView
  render(<ChatSessionExport chat={chat()} controller={controller} promptMessageId="u2" />)
  fireEvent.click(screen.getByRole('button', {name:'Copy prompt JSON'}))
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
  const data = JSON.parse(writeText.mock.calls[0]![0])
  expect(data.messages).toEqual(messages.slice(2))
  expect(data.controller.task.taskId).toBe('task-1')
  expect(data.review.isStreaming).toBe(false)
})
