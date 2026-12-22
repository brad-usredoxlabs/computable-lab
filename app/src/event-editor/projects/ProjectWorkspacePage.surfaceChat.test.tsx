/**
 * L2-CHAT-UI-1 LEG C4 (RED pin) — /project/:studyId gains the UNIVERSAL chat.
 *
 * At base ProjectWorkspacePage mounts <RightPane /> with NO registrar
 * (ProjectWorkspacePage.tsx:208) → legacy AiTabPanel arm. Pin: with an
 * AiPanelProvider present, the AI tab renders HarnessChatPane with the
 * composer ENABLED — not the empty state, not the legacy ai-tab DOM.
 *
 * The workspace provider is REAL (default state lands on the project-details
 * tab with rightPaneMode 'ai' — types.ts:302); the left-pane homepage
 * (FindTabPanel) is stubbed — the find tree is not under test here.
 * Universal-chat seams: RunWorkspacePage.surface.test.tsx idiom; legacy
 * AiTabPanel chain: RegistryHostPage.test.tsx idiom.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { parse } from 'yaml'
import registryYaml from '../../../../schema/registry/surfaces/surfaces.yaml?raw'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { ThemeProvider } from '../../shared/shell/useTheme'
import { useEffect } from 'react'
import { OpenTabsProvider, useOpenTabs } from '../../shared/shell/OpenTabsContext'
import { AiPanelProvider } from '../../shared/context/AiPanelContext'
import { defaultWorkspaceState } from '../workspace/types'

vi.mock('../../shared/api/client', () => ({
  apiClient: {
    getPlatforms: vi.fn().mockResolvedValue([]),
    inquiryExperiments: vi.fn().mockResolvedValue([]),
    discussInquiry: vi.fn(), proposeInquiry: vi.fn(), updateRecord: vi.fn(),
    getRecord: vi.fn().mockResolvedValue({
      recordId: 'STU-1', payload: { title: 'Test Study', kind: 'study' },
    }),
    loadWorkspace: vi.fn().mockResolvedValue({ state: defaultWorkspaceState('STU-1') }),
    saveWorkspace: vi.fn().mockResolvedValue({ state: defaultWorkspaceState('STU-1') }),
    getSurfaces: vi.fn(async () => parse(registryYaml)),
  },
}))

vi.mock('../right-pane/find/FindTabPanel', () => ({
  FindTabPanel: () => <div data-testid="find-tab-panel" />,
}))

vi.mock('pdfjs-dist', () => ({
  getDocument: vi.fn(() => ({
    promise: Promise.resolve({
      numPages: 0, fingerprints: [''], getPage: () => Promise.resolve(null), destroy: () => undefined,
    }),
    destroy: () => undefined,
  })),
  GlobalWorkerOptions: { workerSrc: '' },
  TextLayer: class { render() { return Promise.resolve() } },
}))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'worker.mjs' }))
vi.mock('../right-pane/ai/useChatThread', () => ({
  useChatThread: () => ({
    state: { messages: [], pending: null, status: null, error: null },
    isStreaming: false,
    send: vi.fn(), stop: vi.fn(), reset: vi.fn(), clearProtocolCandidate: vi.fn(),
  }),
}))

vi.mock('../../shared/api/aiThreadClient', () => ({
  listThreads: vi.fn(async () => ({threads:[]})),
  createThread: vi.fn(async () => ({ id: 't1' })),
  getThread: vi.fn().mockRejectedValue(new Error('no thread')),
  appendThreadMessage: vi.fn(async () => {}),
}))
vi.mock('../../shared/api/aiClient', () => ({
  streamAssist: vi.fn(async function* () {}),
  getAiHealth: vi.fn(async () => ({ available: false })),
}))
vi.mock('../../shared/ai/useWorkstateProposalFlow', () => ({
  useWorkstateProposalFlow: () => ({
    card: null,
    proposeWorkstate: vi.fn(), acceptWorkstate: vi.fn(), rejectWorkstate: vi.fn(),
    handleAgentAction: vi.fn(),
  }),
}))

// LEG D rider D2: assert the registrar's scope/endpoint (a silently dropped
// scope = cross-record thread bleed would otherwise stay green). Wrap the REAL
// useSurfaceChat (keep its registration side-effect) and capture the
// (endpoint, scope) it forwards.
const surfaceChatCalls = vi.hoisted(
  () => [] as Array<{ endpoint?: string; scope?: string }>,
)
vi.mock('../../agent/useSurfaceChat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../agent/useSurfaceChat')>()
  return {
    ...actual,
    useSurfaceChat: (opts: Parameters<typeof actual.useSurfaceChat>[0]) => {
      surfaceChatCalls.push(opts as { endpoint?: string; scope?: string })
      return actual.useSurfaceChat(opts)
    },
  }
})

import { apiClient } from '../../shared/api/client'
import { twoSites } from '../../knowledge/inquiry/example'
import { appendThreadMessage } from '../../shared/api/aiThreadClient'
import { useSurfaceChat } from '../../agent/useSurfaceChat'
import { HarnessChatPane } from '../../agent/HarnessChatPane'
import { SurfaceChatSessionProvider } from '../../agent/SurfaceChatSession'
import { streamAssist } from '../../shared/api/aiClient'
import { loadSurfaceRegistry } from '../../shared/surfaces/registry'
import { ProjectWorkspacePage } from './ProjectWorkspacePage'

function LibraryDestination() {
  const {openTab} = useOpenTabs()
  useEffect(() => openTab({kind:'sequence-library',id:'library',studyId:'STU-1',title:'Library'},true),[openTab])
  useSurfaceChat({endpoint:'sequences', scope:'library', aiContext:{
    surface:'sequences', summary:'Sequence library', surfaceContext:{libraryCollectionId:'collection-1'},
  }})
  return <h1>Library destination{useLocation().search}</h1>
}

function renderHost(shared=false, initial='/project/STU-1') {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <ThemeProvider>
        <OpenTabsProvider>
          <AiPanelProvider>
            {shared ? <SurfaceChatSessionProvider>
              <Routes>
                <Route path="/sequences/library" element={<LibraryDestination />} />
                <Route path="/ingestion" element={<HarnessChatPane />} />
                <Route path="/project/:studyId" element={<ProjectWorkspacePage />} />
              </Routes>
            </SurfaceChatSessionProvider> : <Routes>
              <Route path="/project/:studyId" element={<ProjectWorkspacePage />} />
            </Routes>}
          </AiPanelProvider>
        </OpenTabsProvider>
      </ThemeProvider>
    </MemoryRouter>,
  )
}

describe('ProjectWorkspacePage — universal chat bridge (L2-CHAT-UI-1 LEG C4)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    surfaceChatCalls.length = 0
  })
  afterEach(() => {
    cleanup()
    window.sessionStorage.removeItem('cl.ai-active-conversation')
    window.localStorage.clear()
  })

  it('discusses citations in the shared composer, resets on cutoff and restores the project draft', { timeout: 30000 }, async () => {
    vi.mocked(apiClient.getRecord).mockResolvedValue({
      recordId: 'STU-1', schemaId: 'study', meta: { contentSha: 'v1' },
      payload: { title: 'Test Study', kind: 'study', inquiry: twoSites },
    })
    const ask = vi.mocked(apiClient.discussInquiry)
    const answer = { citations: ['narrow'], cautions: ['b-result'],
      points: [{ text: 'The site-only view changed.', citations: ['narrow'] }] }
    let finish!: (value: typeof answer) => void
    ask.mockResolvedValueOnce(answer).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce({ citations: [], cautions: [] })
    renderHost()
    const pane = within(await screen.findByTestId('harness-chat-pane'))
    const type = (value: string) => fireEvent.change(pane.getByLabelText('Message'), { target: { value } })
    const send = (text: string) => { type(text); fireEvent.click(pane.getByText('Send')) }
    const attach = await pane.findByText('Use project history')
    type('Keep this draft')
    fireEvent.click(attach)
    send('Why did we change our minds?')
    await pane.findByText(/The site-only view changed/)
    fireEvent.click(pane.getByRole('button', { name: '[11]' }))
    expect(within(screen.getByLabelText('Reasoning detail')).getByText(/^The reporting effect/)).toBeTruthy()
    send('What challenged it?')
    expect(ask).toHaveBeenLastCalledWith('STU-1', 'v1', 'sites', '', 'What challenged it?',
      [{ prompt: 'Why did we change our minds?', citations: ['narrow'] }], expect.anything())
    const signal = ask.mock.calls[1]![6]
    fireEvent.change(screen.getByLabelText('As understood'), { target: { value: 'a-result' } })
    expect(signal.aborted).toBe(true)
    finish(answer)
    send('What did we know?')
    await pane.findByText(/couldn’t find support/)
    expect(ask).toHaveBeenLastCalledWith('STU-1', 'v1', 'sites', 'a-result', 'What did we know?', [], expect.anything())
    expect(pane.queryByText(/The site-only view changed/)).toBeNull()
    fireEvent.click(pane.getByText('Return to project thread'))
    expect((pane.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Keep this draft')
    fireEvent.click(screen.getByText('Discuss in project chat'))
    expect(pane.getByText(/Through .*pooled result/)).toBeTruthy()
    expect(appendThreadMessage).not.toHaveBeenCalled()
  })

  it('opens a review from chat, rejects without a write and accepts the scientist’s edits once', { timeout: 30000 }, async () => {
    const study = { recordId: 'STU-1', schemaId: 'study', meta: { contentSha: 'v1' },
      payload: { title: 'Test Study', kind: 'study', inquiry: twoSites } }
    vi.mocked(apiClient.getRecord).mockResolvedValue(study)
    const draft = { id: 'proposal', type: 'hypothesis' as const, questionId: 'sites', revises: 'narrow',
      basis: ['b-result', 'c-result'], text: 'Possible difference', rationale: 'Short period' }
    vi.mocked(apiClient.proposeInquiry).mockResolvedValue({ draft, model: 'test', sha: 'v1' })
    const update = vi.mocked(apiClient.updateRecord).mockImplementation(async (_, payload) => ({
      record: { ...study, payload, meta: { contentSha: 'v2' } },
    } as Awaited<ReturnType<typeof apiClient.updateRecord>>))
    renderHost()
    const pane = within(await screen.findByTestId('harness-chat-pane'))
    fireEvent.click(await pane.findByText('Use project history'))
    fireEvent.change(pane.getByLabelText('Draft target'), { target: { value: 'narrow' } })
    fireEvent.change(pane.getByLabelText('Message'), { target: { value: 'Limit to verified records' } })
    fireEvent.click(pane.getByText('Draft reasoning entry'))
    fireEvent.click(await screen.findByText('Reject suggestion'))
    expect(update).not.toHaveBeenCalled()
    expect((pane.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Limit to verified records')
    fireEvent.click(pane.getByText('Draft reasoning entry'))
    await screen.findByText('Review suggested hypothesis')
    expect(apiClient.proposeInquiry).toHaveBeenLastCalledWith('STU-1', 'v1', 'sites', { reviseId: 'narrow' }, 'Limit to verified records', [], expect.anything())
    fireEvent.change(screen.getByLabelText('Hypothesis'), { target: { value: 'Only verified records' } })
    fireEvent.click(screen.getByText('Accept and save entry'))
    await screen.findByText('Only verified records')
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]![1].inquiry).toEqual([...twoSites, { ...draft, text: 'Only verified records' }])
    expect(update.mock.calls[0]![2]).toMatchObject({ expectedSha: 'v1', inquiryProposalId: 'proposal' })
    fireEvent.change(screen.getByLabelText('As understood'), { target: { value: 'b' } })
    expect(pane.queryByText('Draft reasoning entry')).toBeNull()
  })

  it('requests a gap-specific investigation in chat, then offers a separate experiment review', { timeout: 30000 }, async () => {
    const study = { recordId: 'STU-1', schemaId: 'study', meta: { contentSha: 'v1' },
      payload: { title: 'Test Study', kind: 'study', inquiry: twoSites } }
    vi.mocked(apiClient.getRecord).mockResolvedValue(study)
    const draft = { id: 'new-purpose', type: 'intent' as const, questionId: 'sites',
      basis: ['gap'], text: 'Clarify the source of the difference.' }
    vi.mocked(apiClient.proposeInquiry).mockResolvedValue({ draft, model: 'test', sha: 'v1' })
    vi.mocked(apiClient.updateRecord).mockImplementation(async (_, payload) => ({
      record: { ...study, payload, meta: { contentSha: 'v2' } },
    } as Awaited<ReturnType<typeof apiClient.updateRecord>>))
    renderHost()
    const pane = within(await screen.findByTestId('harness-chat-pane'))
    fireEvent.click(await pane.findByText('Use project history'))
    fireEvent.change(pane.getByLabelText('Draft target'), { target: { value: 'gap' } })
    fireEvent.click(pane.getByText('Draft reasoning entry'))
    fireEvent.click(await screen.findByText('Accept and save entry'))
    expect(apiClient.proposeInquiry).toHaveBeenLastCalledWith('STU-1', 'v1', 'sites', { gapId: 'gap' },
      expect.any(String), [], expect.anything())
    fireEvent.click(await screen.findByText('Propose experiment'))
    expect(screen.getByLabelText('Experiment title')).toBeTruthy()
    expect((screen.getByText('Create draft experiment') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByText('Cancel'))
    expect(screen.queryByLabelText('Experiment title')).toBeNull()
    fireEvent.change(screen.getByLabelText('As understood'), { target: { value: 'new-purpose' } })
    fireEvent.click(screen.getByText(draft.text))
    expect(screen.queryByText('Propose experiment')).toBeNull()
  })

  it.each([
    ['/ingestion', ''],
    ['/project/STU-1', '?project=STU-1'],
  ])('switches panes from %s with only the active project and no inference', async (initial, search) => {
    await loadSurfaceRegistry()
    vi.mocked(streamAssist).mockClear()
    window.sessionStorage.setItem('cl.ai-active-conversation', JSON.stringify({endpoint:'browser',scope:'STU-1'}))
    renderHost(true, initial)
    const input = await screen.findByLabelText('Message')
    await waitFor(() => expect(input).toBeEnabled())
    fireEvent.change(input,{target:{value:'Take me to the sequence library'}})
    fireEvent.click(screen.getByRole('button',{name:'Send'}))
    expect(await screen.findByText('Library destination' + search)).toBeTruthy()
    expect(streamAssist).not.toHaveBeenCalled()
  })

  it.each([
    ['Open the sequence library and summarize my collection.', 'summarize my collection.'],
    ['Summarize my sequence library.', 'Summarize my sequence library.'],
  ])('continues once in the destination runtime after changing endpoints for %s', async (request, expected) => {
    await loadSurfaceRegistry()
    vi.mocked(streamAssist).mockClear()
    window.sessionStorage.setItem('cl.ai-active-conversation', JSON.stringify({endpoint:'browser',scope:'STU-1'}))
    renderHost(true)
    const input = await screen.findByLabelText('Message')
    await waitFor(() => expect(input).toBeEnabled())
    fireEvent.change(input,{target:{value:request}})
    fireEvent.click(screen.getByRole('button',{name:'Send'}))
    await waitFor(() => expect(streamAssist).toHaveBeenCalledTimes(1), {timeout:3000})
    const [prompt, surface, payload] = vi.mocked(streamAssist).mock.calls[0]!
    expect(prompt).toBe(expected)
    expect(surface).toBe('sequences')
    expect(payload).toMatchObject({libraryCollectionId:'collection-1',journeyThread:{endpoint:'sequences',scope:'library'}})
  })

  it.each(['/ingestion','/project/STU-1'])('opens the editor from %s before sending the project turn', {timeout:30000},async(initial)=>{
    vi.mocked(streamAssist).mockClear().mockImplementationOnce(async function*(){
      yield {type:'done',result:{success:true,events:[
        {eventId:'pending',event_type:'create_container',details:{slot:'target',labwareType:'96-well-plate'}}
      ]}} as never
    })
    window.sessionStorage.setItem('cl.ai-active-conversation', JSON.stringify({endpoint:'browser',scope:'STU-1'}))
    if(initial==='/ingestion') {
      // A saved canvas is open before the project's default landing effect.
      const state=defaultWorkspaceState('STU-1')
      state.activeTabId='tab-deck-chat-previous'
      state.tabs.push({id:state.activeTabId,kind:'deck',title:'Plate layout',eventGraphId:''})
      vi.mocked(apiClient.loadWorkspace).mockResolvedValueOnce({state:{...state,version:2,rightPaneMode:'ai'}})
    }
    renderHost(true, initial)
    const input=await screen.findByLabelText('Message')
    await waitFor(()=>expect(input).toBeEnabled())
    const prompt='Can you navigate to the plate layout view and do a review?'
    fireEvent.change(input,{target:{value:prompt}})
    const send=screen.getByRole('button',{name:'Send'})
    await waitFor(()=>expect(send).toBeEnabled())
    fireEvent.click(send)
    await waitFor(()=>expect(streamAssist).toHaveBeenCalled(),{timeout:5000})
    const call=vi.mocked(streamAssist).mock.calls.at(-1)!
    expect(call[0]).toBe('do a review?')
    expect(call[2].journeyThread).toMatchObject({scope:'STU-1'})
    expect(call[1]).toBe('event-editor')
    expect(call[2]).toMatchObject({activeTabKind:'deck'})
    expect(await screen.findByTestId('chat-preview-apply')).toBeEnabled()
    expect(screen.queryByText(/Return to the event editor/)).toBeNull()
    expect(streamAssist).toHaveBeenCalledTimes(1)
  })

  it('AI tab renders HarnessChatPane with a WORKING chat (composer enabled, no empty state)', { timeout: 30_000 }, async () => {
    renderHost()
    const pane = await screen.findByTestId('harness-chat-pane', {}, { timeout: 20_000 })
    expect(screen.queryByText(/No surface has registered a chat/)).toBeNull()
    expect(screen.queryByTestId('ai-tab')).toBeNull()
    const textarea = screen.getByLabelText('Message')
    expect((textarea as HTMLTextAreaElement).disabled).toBe(false)
    fireEvent.change(textarea, { target: { value: 'what should we run next?' } })
    const send = Array.from(pane.querySelectorAll('button')).find((b) => b.textContent === 'Send')
    expect(send).toBeTruthy()
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false))
    // LEG D rider D2: the registrar's scope/endpoint ARE asserted — the
    // project page forwards the studyId as the thread scope
    // (ProjectWorkspacePage.tsx:119 scope={studyId}). endpoint 'browser'.
    expect(surfaceChatCalls.length).toBeGreaterThan(0)
    expect(surfaceChatCalls[0]!.endpoint).toBe('browser')
    expect(surfaceChatCalls[0]!.scope).toBe('STU-1')
  })
})
