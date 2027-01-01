import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AiPanelProvider, useRegisterAiChat } from '../shared/context/AiPanelContext'
import { agentTaskApi } from '../shared/api/agentTaskClient'
import type { AgentTaskView } from '../types/agentTask'
import type { UseAiChatReturn } from '../shared/hooks/useAiChat'
import { AgentTaskProvider, useAgentTask } from './AgentTaskProvider'
import { HarnessChatPane } from './HarnessChatPane'

vi.mock('../shared/api/agentTaskClient', () => ({ agentTaskApi: { get: vi.fn(), composition: vi.fn() } }))
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, TextLayer: class {} }))
afterEach(() => { cleanup(); vi.resetAllMocks() })

const message = 'CHAT_TASK: A component contract changed. Explicitly revise and review this journey.'
const view = {
  state: {
    conversationId: 'CNV-notices', revision: 2, activeTaskId: 'TASK-notices',
    binding: { endpoint: 'event-editor', threadId: 'thread-notices', scope: 'RUN-notices' },
    tasks: [{ taskId: 'TASK-notices', status: 'active', context: {}, actions: [], composition: {
      id: 'CMP-notices', revision: 1, status: 'proposed', reviewHash: 'review',
      steps: [{ id: 'one', title: 'Material review', query: 'Clofibrate', status: 'pending' }],
      compilation: { diagnostics: [] },
    } }],
  },
  projection: { route: '/runs/RUN-notices?agentConversation=CNV-notices', originRoute: '/runs/RUN-notices', taskId: 'TASK-notices' },
} as unknown as AgentTaskView

function Host() {
  const task = useAgentTask()
  const chat = {
    messages: [], isStreaming: false, hasPreview: false, previewEvents: [], previewLabwareAdditions: [], unresolvedRefs: [],
    previewEventStates: new Map(), executingApplianceJobIds: new Set(), aiAvailable: true,
    sendPrompt: vi.fn(), cancelStream: vi.fn(), setThinkingMode: vi.fn(),
  } as unknown as UseAiChatReturn
  useRegisterAiChat(chat)
  return <>
    <HarnessChatPane />
    <output data-testid="retained-error">{task?.error}</output>
    <button onClick={() => task?.reportError(message)}>Repeat same failure</button>
    <button onClick={() => task?.reportError('Another failure')}>Report different failure</button>
  </>
}

it('keeps the controller notice in the transcript and lets Dismiss reveal working journey controls', async () => {
  vi.mocked(agentTaskApi.get).mockResolvedValue(view)
  vi.mocked(agentTaskApi.composition).mockRejectedValueOnce(new Error(message)).mockResolvedValue(view)
  render(<MemoryRouter initialEntries={[view.projection.route]}><AgentTaskProvider><AiPanelProvider><Host /></AiPanelProvider></AgentTaskProvider></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: 'Continue journey' }))
  const notice = await screen.findByTestId('agent-task-notice')
  expect(screen.getByRole('log', { name: 'Conversation' })).toContainElement(notice)
  expect(notice.closest('.agent-task-notice-fallback')).toBeNull()
  fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss notification' }))
  expect(screen.queryByTestId('agent-task-notice')).toBeNull()
  expect(screen.getByTestId('retained-error')).toHaveTextContent(message)
  fireEvent.click(screen.getByRole('button', { name: 'Repeat same failure' }))
  expect(screen.queryByTestId('agent-task-notice')).toBeNull()
  fireEvent.change(screen.getByRole('textbox', { name: 'Revise journey' }), { target: { value: 'Review this journey again' } })
  fireEvent.click(screen.getByRole('button', { name: 'Revise journey' }))
  await waitFor(() => expect(agentTaskApi.composition).toHaveBeenLastCalledWith('CNV-notices', 'compile', expect.objectContaining({ instruction: 'Review this journey again' })))
  await waitFor(() => expect(screen.getByTestId('retained-error')).toBeEmptyDOMElement())
  fireEvent.click(screen.getByRole('button', { name: 'Report different failure' }))
  expect(screen.getByTestId('agent-task-notice')).toHaveTextContent('Another failure')
})

it('also lets a controller notice be dismissed when the chat panel is closed', async () => {
  function Report() {
    const task = useAgentTask()
    return <button onClick={() => task?.reportError(message)}>Report failure</button>
  }
  render(<MemoryRouter><AgentTaskProvider><Report /></AgentTaskProvider></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'Report failure' }))
  const notice = screen.getByTestId('agent-task-notice')
  expect(notice.closest('.agent-task-notice-fallback')).not.toBeNull()
  fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss notification' }))
  expect(screen.queryByRole('alert')).toBeNull()
})
