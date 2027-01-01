/**
 * HARNESS-SEQ-1 Phase 1 — the shared harness chat pane.
 *
 * The pane is a CONSUMER of the registration seam (useAiPanel().chat), never a
 * producer and never a second AiPanelProvider. `chat === null` is a first-class
 * state: an honest empty state, no placeholder messages, disabled composer.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import * as taskProvider from './AgentTaskProvider'
import { apiClient } from '../shared/api/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AiPanelProvider, useRegisterAiChat } from '../shared/context/AiPanelContext'
import type { UseAiChatReturn } from '../shared/hooks/useAiChat'
import type { ChatMessage } from '../types/ai'
import type { WorkstateProposalFlow } from '../shared/ai/useWorkstateProposalFlow'
import { ChatFocusProvider } from './ChatFocusContext'
import { appendLiveOutput, clearLiveOutput } from '../shared/ai/liveOutput'
import { HarnessChatPane } from './HarnessChatPane'

// ChatLog reuses the exported clarificationAnswerPrompt from AiTabPanel, whose
// import graph reaches pdfjs-dist; mock it so jsdom doesn't crash on DOMMatrix
// (same proven pattern as AiTabPanel.test.tsx).
vi.mock('pdfjs-dist', () => ({
  getDocument: vi.fn(() => ({ promise: Promise.resolve({ numPages: 0, fingerprints: [''], getPage: () => Promise.resolve(null), destroy: () => undefined }), destroy: () => undefined })),
  GlobalWorkerOptions: { workerSrc: '' },
  TextLayer: class { render() { return Promise.resolve() } },
}))

afterEach(cleanup)

const message = (id: string, role: ChatMessage['role'], content = id): ChatMessage => ({ id, role, content, timestamp: 0 })

/** A stub of the registered chat: only the fields the pane actually consumes. */
function stubChat(overrides: Partial<UseAiChatReturn> = {}): UseAiChatReturn {
  const base = {
    messages: [] as ChatMessage[],
    isStreaming: false,
    isAccepting: false,
    previewEvents: [],
    previewLabwareAdditions: [],
    previewEventStates: new Map(),
    executingApplianceJobIds: new Set<string>(),
    hasPreview: false,
    unresolvedRefs: [],
    inputText: '',
    sendPrompt: vi.fn(),
    cancelStream: vi.fn(),
    acceptPreview: vi.fn(),
    acceptPreviewWithResolutions: vi.fn(),
    rejectPreview: vi.fn(),
    setPreviewEventState: vi.fn(),
    setPreviewEvents: vi.fn(),
    commitAcceptedPreviewEvents: vi.fn(async () => {}),
    clearHistory: vi.fn(),
    applyToGraph: vi.fn(),
    executeInstrumentApplianceJob: vi.fn(async () => {}),
    aiAvailable: true,
    recheckHealth: vi.fn(),
    thinkingMode: false,
    setThinkingMode: vi.fn(),
  }
  return { ...base, ...overrides } as UseAiChatReturn
}

/** Host that registers a chat into the nearest AiPanelProvider (the seam's producer). */
function Registrant({
  chat,
  flow,
  children,
}: {
  chat: UseAiChatReturn
  flow?: WorkstateProposalFlow
  children: React.ReactNode
}) {
  useRegisterAiChat(chat, flow ?? null)
  return <>{children}</>
}

describe('HarnessChatPane', () => {
  it('mounts project reasoning for review only on the matching project thread', async () => {
    const binding = { scope:'STU-a', threadId:'thread-a' }
    const inquiryProposal = { studyId:'STU-a', sha:'v1', model:'test',
      draft:{id:'d', type:'question', text:'Do these readings agree?'} }
    const task = { taskId:'t', context:{}, chatTurn:{ phase:'responded', delivery:{result:{success:true, inquiryProposal}} } }
    const controller = vi.spyOn(taskProvider,'useAgentTask').mockReturnValue({
      view:{state:{binding, tasks:[task], activeTaskId:'t'}, projection:{}},
    } as unknown as ReturnType<typeof taskProvider.useAgentTask>)
    const read = vi.spyOn(apiClient,'getRecord').mockResolvedValue({
      recordId:'STU-a', payload:{}, meta:{contentSha:'v1'},
    } as Awaited<ReturnType<typeof apiClient.getRecord>>)
    try {
      const chat = stubChat({threadId:'thread-a', messages:[message('answer','assistant')]})
      const pane = () => <AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>
      const {rerender} = render(pane())
      await waitFor(() => expect(screen.getByRole('button',{name:'Accept and save'})).toBeEnabled())
      expect(screen.getByText('Do these readings agree?')).toBeVisible()
      binding.scope = 'STU-b'
      rerender(pane())
      expect(screen.queryByText('Do these readings agree?')).toBeNull()
      binding.scope = 'STU-a'
      binding.threadId = 'thread-b'
      rerender(pane())
      expect(screen.queryByText('Do these readings agree?')).toBeNull()
    } finally {
      controller.mockRestore()
      read.mockRestore()
    }
  })

  it('dismisses chat diagnostics without changing the staged preview or disabling Apply and Discard', () => {
    const chat = stubChat({
      honestWall: 'The draft needs attention.',
      threadUnreadable: { threadId: 'unreadable-thread', scope: 'RUN-test' },
      adoptionError: 'Apply failed because the run changed.',
      hasPreview: true,
      previewEvents: [{ eventId: 'event-one', event_type: 'mix', details: {} }] as never,
    })
    render(<AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>)
    for (const dismiss of screen.getAllByRole('button', { name: 'Dismiss notification' })) fireEvent.click(dismiss)
    expect(screen.queryByTestId('honest-wall')).toBeNull()
    expect(screen.queryByTestId('thread-unreadable')).toBeNull()
    expect(screen.queryByTestId('chat-preview-error')).toBeNull()
    expect(chat.adoptionError).toBe('Apply failed because the run changed.')
    expect(screen.getByTestId('chat-preview-apply')).toBeEnabled()
    fireEvent.click(screen.getByTestId('chat-preview-discard'))
    expect(chat.rejectPreview).toHaveBeenCalledTimes(1)
  })
  it('offers JSON export beside each user prompt while retaining the full conversation export', async () => {
    const writeText=vi.fn(async(_text:string)=>{})
    const original=Object.getOwnPropertyDescriptor(navigator,'clipboard')
    Object.defineProperty(navigator,'clipboard',{value:{writeText},configurable:true})
    try {
      const chat=stubChat({messages:[message('u1','user','First prompt'),message('a1','assistant','First reply'),message('u2','user','Second prompt'),message('a2','assistant','Second reply')]})
      render(<AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>)
      const controls=screen.getAllByRole('button',{name:'Copy prompt JSON'})
      expect(controls).toHaveLength(2)
      fireEvent.click(controls[0])
      await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Copied prompt JSON.'))
      expect(JSON.parse(writeText.mock.calls[0]![0]).messages.map((item:ChatMessage)=>item.id)).toEqual(['u1','a1'])
      fireEvent.click(screen.getByText('More'))
      const full=screen.getByRole('button',{name:'Copy JSON'})
      expect(full).toBeVisible()
      fireEvent.click(full)
      await waitFor(()=>expect(writeText).toHaveBeenCalledTimes(2))
      expect(JSON.parse(writeText.mock.calls[1]![0]).messages).toEqual(chat.messages)
    }finally{
      if(original)Object.defineProperty(navigator,'clipboard',original)
      else Reflect.deleteProperty(navigator,'clipboard')
    }
  })
  it('gives the transcript the review content and keeps thread/resume actions beside Send', async () => {
    const chat = stubChat({
      messages: [message('u1', 'user', 'add 1ul of 1 mM clofibrate in DMSO'), message('a1', 'assistant', 'Choose the source stock.'), message('s1', 'system', 'Accepted 1 event')],
      hasPreview: true, previewEvents: [{ eventId: 'EVT-1', event_type: 'add_material' }] as never,
      threadId: 'thread-1', listThreads: vi.fn(async () => []), switchThread: vi.fn(), newThread: vi.fn(),
    })
    render(<AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>)
    const log = screen.getByRole('log', { name: 'Conversation' })
    expect(log).toContainElement(screen.getByTestId('chat-preview'))
    const actions = screen.getByRole('button', { name: 'Send' }).closest('.sequence-chat-composer__actions')
    expect(actions).not.toBeNull()
    expect(actions).toContainElement(screen.getByRole('button', { name: 'New thread' }))
    expect(actions).toContainElement(screen.getByTestId('resume-instruction'))
    expect(screen.queryByText('AI Chat')).toBeNull()
    expect(screen.queryByText(/Ask for an edit, a draft/)).toBeNull()
    expect(screen.getByLabelText('Message')).toHaveAttribute('rows', '2')
  })
  it('renders the pending compile card from the registered proposal flow', () => {
    const chat = stubChat()
    const accept = vi.fn()
    const reject = vi.fn()
    const flow = {
      card: { adapter: 'workstate', phase: 'review' as const, summary: 'Add 1 mM clofibrate to A1:C3', draftId: 'DRF-1', revision: 2 },
      proposeWorkstate: vi.fn(),
      acceptWorkstate: async () => { accept() },
      rejectWorkstate: reject,
      handleAgentAction: () => undefined,
      restoreNativeDraft:vi.fn(),invalidateWorkstate:vi.fn(),
    } satisfies WorkstateProposalFlow

    render(
      <AiPanelProvider>
        <Registrant chat={chat} flow={flow}>
          <HarnessChatPane />
        </Registrant>
      </AiPanelProvider>,
    )

    expect(screen.getByTestId('harness-chat-proposal')).toBeInTheDocument()
    expect(screen.getByTestId('workstate-card')).toHaveTextContent('Add 1 mM clofibrate to A1:C3')

    fireEvent.click(screen.getByRole('button', { name: /accept/i }))
    expect(accept).toHaveBeenCalledTimes(1)
  })

  it('renders no proposal card when the surface registered no flow', () => {
    render(
      <AiPanelProvider>
        <Registrant chat={stubChat()}>
          <HarnessChatPane />
        </Registrant>
      </AiPanelProvider>,
    )
    expect(screen.queryByTestId('harness-chat-proposal')).toBeNull()
  })

  it('surfaces the staged preview with apply / discard wired to the chat', () => {
    const chat = stubChat({
      hasPreview: true,
      previewEvents: [
        { eventId: 'EVT-1', event_type: 'transfer' },
        { eventId: 'EVT-2', event_type: 'read' },
      ] as never,
      previewLabwareAdditions: [{ labwareId: 'LBW-1' }] as never,
    })
    render(
      <AiPanelProvider>
        <Registrant chat={chat}>
          <HarnessChatPane />
        </Registrant>
      </AiPanelProvider>,
    )

    const card = screen.getByTestId('chat-preview')
    expect(card).toHaveTextContent('2')
    expect(card).toHaveTextContent('1')

    fireEvent.click(screen.getByTestId('chat-preview-apply'))
    expect(chat.acceptPreview).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByTestId('chat-preview-discard'))
    expect(chat.rejectPreview).toHaveBeenCalledTimes(1)
  })

  it('blocks Apply while ontology refs are unresolved, and says why', () => {
    const chat = stubChat({
      hasPreview: true,
      previewEvents: [{ eventId: 'EVT-1', event_type: 'transfer' }] as never,
      unresolvedRefs: [{ ref: { id: 'CHEBI:16236' }, label: 'ethanol' }] as never,
    })
    render(
      <AiPanelProvider>
        <Registrant chat={chat}>
          <HarnessChatPane />
        </Registrant>
      </AiPanelProvider>,
    )

    expect(screen.getByTestId('chat-preview-unresolved')).toBeInTheDocument()
    const apply = screen.getByTestId('chat-preview-apply') as HTMLButtonElement
    expect(apply.disabled).toBe(true)
    fireEvent.click(apply)
    expect(chat.acceptPreview).not.toHaveBeenCalled()
  })

  it('lets the scientist drop one proposed event without discarding the rest', () => {
    const chat = stubChat({
      hasPreview: true,
      previewEvents: [{ eventId: 'EVT-1', event_type: 'transfer' }] as never,
    })
    render(
      <AiPanelProvider>
        <Registrant chat={chat}>
          <HarnessChatPane />
        </Registrant>
      </AiPanelProvider>,
    )

    fireEvent.click(screen.getByTestId('chat-preview-toggle-EVT-1'))
    expect(chat.setPreviewEventState).toHaveBeenCalledWith('EVT-1', 'rejected')
  })

  it('renders no preview card when nothing is staged', () => {
    render(
      <AiPanelProvider>
        <Registrant chat={stubChat()}>
          <HarnessChatPane />
        </Registrant>
      </AiPanelProvider>,
    )
    expect(screen.queryByTestId('chat-preview')).toBeNull()
  })

  it('renders the registered chat under the nearest AiPanelProvider', () => {
    const chat = stubChat({ messages: [message('u1', 'user', 'Add a primer'), message('a1', 'assistant', 'Drafted a proposal')] })
    render(
      <AiPanelProvider>
        <Registrant chat={chat}>
          <HarnessChatPane />
        </Registrant>
      </AiPanelProvider>,
    )
    const pane = screen.getByTestId('harness-chat-pane')
    expect(pane).toBeInTheDocument()
    const log = screen.getByRole('log', { name: 'Conversation' })
    expect(log).toHaveTextContent('Add a primer')
    expect(log).toHaveTextContent('Drafted a proposal')
  })

  it('sends through the registered chat and clears the local composer', () => {
    const chat = stubChat()
    render(
      <AiPanelProvider>
        <Registrant chat={chat}>
          <HarnessChatPane />
        </Registrant>
      </AiPanelProvider>,
    )
    const composer = screen.getByLabelText('Message', { exact: true })
    expect(composer).not.toBeDisabled()
    fireEvent.change(composer, { target: { value: 'Save this sequence' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(chat.sendPrompt).toHaveBeenCalledWith('Save this sequence')
    expect(composer).toHaveValue('')
  })

  it('cancels the registered chat while it is streaming', () => {
    const chat = stubChat({ isStreaming: true })
    render(
      <AiPanelProvider>
        <Registrant chat={chat}>
          <HarnessChatPane />
        </Registrant>
      </AiPanelProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(chat.cancelStream).toHaveBeenCalled()
  })

  it('threads the host review handler with the originating user request', () => {
    const proposal = { operation: 'create_oligo', sequence: { residues: 'ATGCGT' } }
    const onReviewProposal = vi.fn()
    const chat = stubChat({
      messages: [
        message('u1', 'user', 'Add primer ATGCGCGTAGGTCTGATGCTAGT'),
        { ...message('a1', 'assistant'), sequenceProposal: proposal },
        message('u2', 'user', 'An unrelated follow-up'),
      ],
    })
    render(
      <AiPanelProvider>
        <Registrant chat={chat}>
          <HarnessChatPane onReviewProposal={onReviewProposal} />
        </Registrant>
      </AiPanelProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Review action' }))
    expect(onReviewProposal).toHaveBeenCalledWith(
      proposal,
      'Add primer ATGCGCGTAGGTCTGATGCTAGT',
    )
  })

  it('is honestly empty when no surface has registered a chat', () => {
    render(
      <AiPanelProvider>
        <HarnessChatPane />
      </AiPanelProvider>,
    )
    const pane = screen.getByTestId('harness-chat-pane')
    expect(pane).toBeInTheDocument()
    expect(pane).toHaveTextContent('No surface has registered a chat with this panel.')
    // Honest: no fake messages, no conversation log content, composer disabled.
    expect(screen.queryByText('Assistant')).toBeNull()
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  })

  it('does not send while honestly empty', () => {
    render(
      <AiPanelProvider>
        <HarnessChatPane />
      </AiPanelProvider>,
    )
    const composer = screen.getByLabelText('Message', { exact: true })
    expect(composer).toBeDisabled()
    fireEvent.change(composer, { target: { value: 'anything' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(screen.getByTestId('harness-chat-pane')).toHaveTextContent(
      'No surface has registered a chat with this panel.',
    )
  })

  it('drops the honest empty state the moment a chat registers', () => {
    const chat = stubChat({ messages: [message('u1', 'user', 'First real message')] })
    const view = render(
      <AiPanelProvider>
        <HarnessChatPane />
      </AiPanelProvider>,
    )
    expect(screen.getByTestId('harness-chat-pane')).toHaveTextContent(
      'No surface has registered a chat with this panel.',
    )
    view.rerender(
      <AiPanelProvider>
        <Registrant chat={chat}>
          <HarnessChatPane />
        </Registrant>
      </AiPanelProvider>,
    )
    expect(screen.getByTestId('harness-chat-pane')).not.toHaveTextContent(
      'No surface has registered a chat with this panel.',
    )
    expect(screen.getByRole('log', { name: 'Conversation' })).toHaveTextContent('First real message')
    fireEvent.change(screen.getByLabelText('Message', { exact: true }), { target: { value: 'ready' } })
    expect(screen.getByRole('button', { name: 'Send' })).not.toBeDisabled()
  })

  it('publishes the surface focus header slot', () => {
    const chat = stubChat()
    render(
      <AiPanelProvider>
        <Registrant chat={chat}>
          <ChatFocusProvider focus={{ surface: 'sequences', label: 'Sequences — Editor' }}>
            <HarnessChatPane />
          </ChatFocusProvider>
        </Registrant>
      </AiPanelProvider>,
    )
    expect(screen.getByTestId('surface-focus-header')).toHaveTextContent('Sequences — Editor')
  })
})

it('requests a composition only for an explicit command in the active thread',()=>{
  const chat=stubChat({threadId:'thread-a'})
  const task={taskId:'t',prompt:'Original request',context:{},chatTurn:{messageId:'one',phase:'responded'}}
  const compose=vi.fn().mockResolvedValue(undefined)
  const controller=vi.spyOn(taskProvider,'useAgentTask').mockReturnValue({
    compose,view:{state:{binding:{threadId:'thread-a'},tasks:[task],activeTaskId:'t'},projection:{}},
  } as unknown as ReturnType<typeof taskProvider.useAgentTask>)
  try {
    render(<AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>)
    fireEvent.change(screen.getByLabelText('Message',{exact:true}),{target:{value:'/compose Use my correction'}})
    fireEvent.click(screen.getByRole('button',{name:'Send'}))
    expect(compose).toHaveBeenCalledWith('compile','Use my correction')
    expect(chat.sendPrompt).not.toHaveBeenCalled()
  } finally {controller.mockRestore()}
})

it('shows the source of a project goal and submits a correction only with the next message',()=>{
  const sendPrompt=vi.fn()
  const chat=stubChat({threadId:'thread-a',projectConversation:true,sendPrompt})
  const task={taskId:'t',context:{},chatTurn:{messageId:'one',phase:'responded',scientificIntent:{intendedUse:'design',source:'model'}}}
  const controller=vi.spyOn(taskProvider,'useAgentTask').mockReturnValue({
    view:{state:{binding:{threadId:'thread-a'},tasks:[task],activeTaskId:'t'},projection:{}},
  } as unknown as ReturnType<typeof taskProvider.useAgentTask>)
  try {
    render(<AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>)
    fireEvent.click(screen.getByText('More'))
    expect(screen.getByText('AI suggestion · Design an experiment')).toBeVisible()
    fireEvent.change(screen.getByLabelText('Intended use for next message'),{target:{value:'document'}})
    expect(sendPrompt).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Message'),{target:{value:'What happened today'}})
    fireEvent.click(screen.getByRole('button',{name:'Send'}))
    expect(sendPrompt).toHaveBeenCalledWith('What happened today',undefined,{intendedUse:'document'})
  } finally { controller.mockRestore() }
})

it('keeps deferred inventory visible in draft details without a creation step',()=>{
  const chat=stubChat({threadId:'test',projectConversation:true})
  const requirementsReview={graphDraft:{status:'proposal',citationIds:['sample'],graph:{
    id:'draft',labwares:[],events:[{eventId:'e1',event_type:'read',details:{label:'Example'}}]
  }},requirements:[
    {label:'A1,B1',domain:'labware',requiredFor:'event-generation',reason:'unrealized-declared-argument'},
    {label:'Shelf plate',domain:'labware',requiredFor:'inventory-binding',reason:'unknown-noun'},
    {label:'Layout',domain:'other',requiredFor:'current-request',reason:'missing-required-argument'},
  ]}
  const task={taskId:'t',context:{},chatTurn:{messageId:'one',phase:'responded',
    scientificIntent:{intendedUse:'explore',source:'scientist'},delivery:{result:{success:true,requirementsReview}}}}
  const controller=vi.spyOn(taskProvider,'useAgentTask').mockReturnValue({
    view:{state:{binding:{threadId:'test'},tasks:[task],activeTaskId:'t'},projection:{}},
  } as unknown as ReturnType<typeof taskProvider.useAgentTask>)
  try {
    render(<AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>)
    fireEvent.click(screen.getByText('AI graph proposal · 1 event · Review only'))
    expect(screen.getByText('Graph JSON')).toBeVisible()
    expect(screen.queryByTestId('chat-preview-apply')).toBeNull()
    fireEvent.click(screen.getByText('Draft requirements · 1 needed now · 2 deferred'))
    expect(screen.getByText('Source wells shown in draft only · Event generation unavailable')).toBeVisible()
    expect(screen.getByText('Shelf plate')).toBeVisible()
    expect(screen.getByText('Deferred until inventory matching')).toBeVisible()
    expect(screen.getByText('Needed now · missing required argument')).toBeVisible()
  } finally { controller.mockRestore() }
})

it('offers configured thinking levels next to the composer and lets the user choose', () => {
  const select = vi.fn()
  const chat = stubChat({ chatThinking: { levels: { Off: 0, Low: 1024 }, selected: '', select } })
  render(<AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>)
  fireEvent.click(screen.getByText('More'))
  const choice = screen.getByRole('combobox', { name: 'Thinking level' })
  expect(choice).toHaveDisplayValue('Model default')
  fireEvent.change(choice, { target: { value: 'Low' } })
  expect(select).toHaveBeenCalledWith('Low')
})

it('separates the submitted draft from compiler changes and the clarification card', () => {
  const chat = stubChat({ messages: [{
    ...message('response', 'assistant', 'Demoted unstated quantity: example'),
    shorthand: 'compiled draft',
    streamEvents: [{ type: 'tool_call', toolName: 'agent_intent', args: {
      intent: 'event_shorthand', shorthand: 'original model draft',
    } }],
    clarificationRequests: ['first', 'second'].map(id => ({ id, kind: 'parameter' as const, menuProvider: 'choice' as const, prompt: id, options: [] })),
  }] })
  render(<AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>)
  expect(screen.getByText('compiled draft')).not.toBeVisible()
  fireEvent.click(screen.getByText(/^Draft details/))
  expect(screen.getByText('compiled draft')).toBeVisible()
  fireEvent.click(screen.getByText('Model submission before compilation'))
  expect(screen.getByText('original model draft')).toBeVisible()
  expect(screen.getByText('Compiler diagnostics (1)')).toBeVisible()
})

it('shows the entire local Qwen stream in chat across long generations and completion', async () => {
  const pane = (isStreaming: boolean) => {
    const chat = stubChat({ isStreaming, messages: [{
      ...message('local', 'assistant', isStreaming ? 'Receiving response…' : 'Done'), isStreaming,
    }] })
    return <AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>
  }
  const view = render(pane(true))
  try {
    appendLiveOutput('local', 'First attempt')
    const transcript = await screen.findByText('First attempt')
    expect(transcript).toBeVisible()
    const continuation = ' more'.repeat(5000) + ' final attempt'
    appendLiveOutput('local', continuation)
    await waitFor(() => expect(transcript.textContent).toBe('First attempt' + continuation))
    view.rerender(pane(false))
    expect(screen.getByText(/^First attempt.*final attempt$/)).toBeVisible()
  } finally {
    view.unmount()
    clearLiveOutput()
  }
})

it('starts a new project plan and runs a restored phase on its own task',()=>{
  const binding={threadId:'plan-thread',endpoint:'browser',scope:'STU-a'}
  const chat=stubChat({projectConversation:true,threadId:binding.threadId})
  const pane=<AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>
  const first=render(pane)
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'/plan Review project notes'}})
  fireEvent.click(screen.getByRole('button',{name:'Send'}))
  expect(chat.sendPrompt).toHaveBeenCalledWith('/plan Review project notes',undefined,{taskPurpose:'new-task'})
  first.unmount()
  const task={taskId:'p',prompt:'/plan Review project notes',context:{},agentPlan:{status:'active',
    steps:[{title:'Read notes',status:'completed'},{title:'Report differences',status:'pending'}]}}
  const controller=vi.spyOn(taskProvider,'useAgentTask').mockReturnValue({
    view:{state:{binding,tasks:[task],activeTaskId:'p'},projection:{}},
  } as unknown as ReturnType<typeof taskProvider.useAgentTask>)
  try {
    render(pane)
    fireEvent.click(screen.getByRole('button',{name:'Run phase 2'}))
    expect(chat.sendPrompt).toHaveBeenLastCalledWith(expect.stringMatching(/^Run phase 2.*Report differences$/s),undefined,{taskPurpose:'revise'})
  } finally { controller.mockRestore() }
})

it('keeps secondary controls in More across thread changes and sends ordinary goals directly',()=>{
  const chat=stubChat({projectConversation:true,threadId:'first'})
  const pane=(threadId:string)=><AiPanelProvider><Registrant chat={{...chat,threadId}}><HarnessChatPane/></Registrant></AiPanelProvider>
  const view=render(pane('first'))
  for(const id of ['second','third','first'])view.rerender(pane(id))
  expect(screen.queryByText('Plan')).toBeNull()
  expect(screen.getAllByText('Corpus')).toHaveLength(1)
  expect(screen.getByText('Corpus')).not.toBeVisible()
  expect(screen.getByText('Find lab information')).not.toBeVisible()
  fireEvent.click(screen.getByText('More'))
  expect(screen.getByText('Corpus')).toBeVisible()
  fireEvent.pointerDown(screen.getByLabelText('Message'))
  expect(screen.getByText('Corpus')).not.toBeVisible()
  fireEvent.change(screen.getByLabelText('Message'),{target:{value:'Review my notes'}})
  fireEvent.click(screen.getByRole('button',{name:'Send'}))
  expect(chat.sendPrompt).toHaveBeenCalledWith('Review my notes')
})

it('offers corpus capture only for completed replies owned by the current thread',()=>{
  const chat=stubChat({threadId:'examples',messages:[message('first','assistant'),message('not-saved','assistant')]})
  const controller=vi.spyOn(taskProvider,'useAgentTask').mockReturnValue({
    view:{state:{binding:{threadId:'examples'},conversationId:'c',tasks:[{taskId:'t',context:{},chatTurn:{phase:'responded',delivery:{deliveryId:'first',result:{success:true}}}}],activeTaskId:'t'},projection:{}}
  } as unknown as ReturnType<typeof taskProvider.useAgentTask>)
  try{
    render(<AiPanelProvider><Registrant chat={chat}><HarnessChatPane/></Registrant></AiPanelProvider>)
    expect(screen.getAllByRole('button',{name:'Add to corpus'})).toHaveLength(1)
    fireEvent.click(screen.getByText('More'))
    expect(screen.getByRole('button',{name:'Add conversation to corpus'})).toBeEnabled()
  }finally{controller.mockRestore()}
})

it('keeps a repeated request in the conversation until the user explicitly starts another task',()=>{
  const binding={threadId:'repeat',endpoint:'browser',scope:'STU-a'}
  const chat=stubChat({projectConversation:true,threadId:binding.threadId})
  const task={taskId:'p',prompt:'Review the dimensions',actions:[],context:{},turns:[
    {phase:'responded',delivery:{result:{clarificationRequests:[{id:'width'}]}}}]}
  const controller=vi.spyOn(taskProvider,'useAgentTask').mockReturnValue({
    view:{state:{binding,tasks:[task],activeTaskId:'p'},projection:{}},
  } as unknown as ReturnType<typeof taskProvider.useAgentTask>)
  try {
    render(<AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>)
    for(const text of ['Change the width',task.prompt]){
      fireEvent.change(screen.getByRole('textbox'),{target:{value:text}})
      fireEvent.click(screen.getByRole('button',{name:'Send'}))
    }
    expect(chat.sendPrompt).toHaveBeenNthCalledWith(1,'Change the width')
    expect(chat.sendPrompt).toHaveBeenNthCalledWith(2,task.prompt)
  } finally {controller.mockRestore()}
})

it('keeps rejected drafts separate and retries the latest failed turn with its paired answers', async () => {
  const delivery={deliveryId:'reply',prompt:'Use the answers',result:{success:false,
    derivations:[{path:'/actions/0/count',value:32,input:'sample',rule:'explicit-count-per-destination'}],
    shorthandRejections:[{model:'local',draft:'invalid draft',diagnostics:['/actions/0 test detail']}]}}
  const task={taskId:'t',context:{},turns:[{phase:'failed',delivery,answers:[{requestId:'width',value:'32'}]}]}
  const controller=vi.spyOn(taskProvider,'useAgentTask').mockReturnValue({
    view:{state:{binding:{scope:'STU-a',threadId:'thread-a'},tasks:[task],activeTaskId:'t'},projection:{}},
  } as unknown as ReturnType<typeof taskProvider.useAgentTask>)
  try {
    const chat=stubChat({threadId:'thread-a',messages:[message('reply','assistant')]})
    render(<AiPanelProvider><Registrant chat={chat}><HarnessChatPane /></Registrant></AiPanelProvider>)
    fireEvent.click(await screen.findByText(/Restored fields/))
    expect(screen.getByText('/actions/0/count')).toBeTruthy()
    fireEvent.click(await screen.findByText(/Rejected drafts/))
    expect(screen.getByText('invalid draft')).toBeTruthy()
    expect(screen.queryByTestId('chat-log-intent-card-body')).toBeNull()
    fireEvent.click(screen.getByRole('button',{name:'Retry draft'}))
    expect(chat.sendPrompt).toHaveBeenCalledWith('Use the answers',undefined,
      {taskPurpose:'revise',clarificationAnswers:[{requestId:'width',value:'32',label:'32'}]})
  } finally {controller.mockRestore()}
})
