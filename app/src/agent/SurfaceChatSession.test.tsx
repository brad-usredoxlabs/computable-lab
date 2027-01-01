import * as provider from './AgentTaskProvider'
import { parse } from 'yaml'
import surfacesYaml from '../../../schema/registry/surfaces/surfaces.yaml?raw'
import * as registry from '../shared/surfaces/registry'
import { StrictMode, useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Link, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { AiPanelProvider, useOptionalAiPanel } from '../shared/context/AiPanelContext'
import { useSurfaceChat } from './useSurfaceChat'
import { useSurfaceChatSession } from './SurfaceChatSessionContext'
import { SurfaceChatSessionProvider } from './SurfaceChatSession'

const probe = vi.hoisted(() => ({ pending:false, mounts: 0, surfaceMounts: 0, cancel: vi.fn(), options: null as any, accept: vi.fn() }))
vi.mock('../shared/hooks/useAiChat', () => ({ useAiChat: (options: any) => {
  probe.options = options
  const [messages, setMessages] = useState(() => { probe.mounts++; return [] as any[] })
  return { messages, isStreaming: false, previewEvents: probe.pending ? [{}] : [], previewLabwareAdditions: [], unresolvedRefs: [],
    cancelStream: probe.cancel, threadId: 'original-thread', threadIndexScope: { endpoint: options.endpoint, scope: options.scope },
    sendPrompt: (content: string) => setMessages([...messages, { role: 'user', content }]) }
} }))
vi.mock('../shared/ai/useWorkstateProposalFlow', () => ({ useWorkstateProposalFlow: () => ({ card: null }) }))
afterEach(() => { cleanup(); probe.mounts = 0; probe.surfaceMounts = 0; probe.cancel.mockClear(); probe.accept.mockClear(); sessionStorage.clear() })
const context = { surface: 'event-editor' as const, summary: 'Original run', surfaceContext: {} }
function Editor() { useSurfaceChat({ aiContext: context, endpoint: 'event-editor', scope: 'EVG-test', onAcceptEvent: probe.accept }); return <Link to="/ingestion/materials?prefillName=DMEM">Find material</Link> }
function Conversation() { const panel = useOptionalAiPanel(); const session = useSurfaceChatSession(); return <aside><output data-testid="can-apply">{String(session?.canApplyPreview)}</output><textarea aria-label="Draft" value={session?.prompt ?? ''} onChange={event => session?.setPrompt(event.target.value)} /><button onClick={() => panel?.chat?.sendPrompt('add 100 ul of DMEM')}>Send</button>{panel?.chat?.messages.map((m, i) => <p key={i}>{m.content}</p>)}</aside> }
it('retains the conversation through a route without an editor and drops the editor callbacks', async () => {
  render(<AiPanelProvider><MemoryRouter initialEntries={['/runs/RUN-test']}><SurfaceChatSessionProvider><Conversation /><Routes><Route path="/runs/:id" element={<Editor />} /><Route path="/ingestion/materials" element={<h1>Choose a material</h1>} /></Routes></SurfaceChatSessionProvider></MemoryRouter></AiPanelProvider>)
  await waitFor(() => expect(probe.options.scope).toBe('EVG-test'))
  expect(screen.getByTestId('can-apply').textContent).toBe('true')
  const mounts = probe.mounts
  fireEvent.click(screen.getByText('Send'))
  expect(screen.getByText('add 100 ul of DMEM')).toBeDefined()
  fireEvent.change(screen.getByRole('textbox', { name: 'Draft' }), { target: { value: 'Keep this unfinished message' } })
  const oldCallback = probe.options.onAcceptEvent
  fireEvent.click(screen.getByText('Find material'))
  await screen.findByText('Choose a material')
  expect(screen.getByText('add 100 ul of DMEM')).toBeDefined()
  expect(probe.mounts).toBe(mounts)
  expect(screen.getByTestId('can-apply').textContent).toBe('false')
  expect(screen.getByRole('textbox', { name: 'Draft' })).toHaveProperty('value', 'Keep this unfinished message')
  oldCallback?.({})
  expect(probe.options.endpoint).toBe('event-editor')
  expect(probe.options.scope).toBe('EVG-test')
  expect(probe.options.aiContext.surfaceContext.route).toBe('/ingestion/materials')
  probe.options.onAcceptEvent?.({})
  expect(probe.accept).not.toHaveBeenCalled()
})

it('restores the checkpoint thread binding when the focused door is opened cold', async () => {
  const checkpoint = { checkpointId: 'cp1', endpoint: 'event-editor', scope: 'EVG-original', threadId: 'original-thread' }
  const query = new URLSearchParams({ pendingCheckpoint: JSON.stringify(checkpoint) })
  render(<AiPanelProvider><MemoryRouter initialEntries={[`/ingestion/materials?${query}`]}><SurfaceChatSessionProvider><Conversation /></SurfaceChatSessionProvider></MemoryRouter></AiPanelProvider>)
  await waitFor(() => expect(probe.options.scope).toBe('EVG-original'))
  expect(probe.options.endpoint).toBe('event-editor')
  expect(sessionStorage.getItem('cl.ai-thread-tab-ids')).toContain('original-thread')
})


it('switches scoped runtimes without remounting the routed surface under StrictMode', async () => {
  function ScopeSwitcher() {
    const [scope, setScope] = useState(() => { probe.surfaceMounts++; return 'EVG-one' })
    useSurfaceChat({ aiContext: { ...context, surfaceContext: { scope } }, endpoint: 'event-editor', scope, onAcceptEvent: probe.accept })
    return <button onClick={() => setScope('EVG-two')}>{scope}</button>
  }
  render(<StrictMode><AiPanelProvider><MemoryRouter><SurfaceChatSessionProvider><ScopeSwitcher /><Conversation /></SurfaceChatSessionProvider></MemoryRouter></AiPanelProvider></StrictMode>)
  await waitFor(() => expect(probe.options.scope).toBe('EVG-one'))
  const mounts = probe.surfaceMounts
  const oldCallback = probe.options.onAcceptEvent
  fireEvent.click(screen.getByText('EVG-one'))
  await waitFor(() => expect(probe.options.scope).toBe('EVG-two'))
  expect(screen.getByText('EVG-two')).toBeDefined()
  expect(probe.surfaceMounts).toBe(mounts)
  expect(probe.cancel).toHaveBeenCalled()
  oldCallback?.({})
  expect(probe.accept).not.toHaveBeenCalled()
})
it('holds a cold native editor provisional until its real surface publishes context',async()=>{
 function LoadingRun(){const [ready,setReady]=useState(false);return ready?<Editor/>:<button onClick={()=>setReady(true)}>Mount the run editor</button>}
 render(<AiPanelProvider><MemoryRouter initialEntries={['/runs/RUN-loading']}><SurfaceChatSessionProvider><Conversation/><LoadingRun/></SurfaceChatSessionProvider></MemoryRouter></AiPanelProvider>)
 expect(probe.options.scopeStatus).toBe('provisional')
 fireEvent.click(screen.getByText('Mount the run editor'))
 await waitFor(()=>expect(probe.options.scope).toBe('EVG-test'))
 expect(probe.options.scopeStatus).not.toBe('provisional')
})

it('keeps project chat when a settings publisher has no conversation of its own',async()=>{
 function Project(){
   useSurfaceChat({aiContext:{surface:'analysis',summary:'Project',surfaceContext:{activeTabKind:'project-details'}},endpoint:'browser',scope:'STU-view'})
   return <Link to="/settings">Settings</Link>
 }
 function Settings(){
   useSurfaceChat({aiContext:{surface:'analysis',summary:'Settings',surfaceContext:{activeTabKind:'settings'}},endpoint:'browser',onAcceptEvent:probe.accept})
   return <Link to="/">Return</Link>
 }
 render(<AiPanelProvider><MemoryRouter><SurfaceChatSessionProvider>
   <Routes><Route path="/" element={<Project/>}/><Route path="/settings" element={<Settings/>}/></Routes>
   <Conversation/>
 </SurfaceChatSessionProvider></MemoryRouter></AiPanelProvider>)
 await waitFor(()=>expect(probe.options.scope).toBe('STU-view'))
 const mounts=probe.mounts
 fireEvent.click(screen.getByText('Send'))
 fireEvent.change(screen.getByRole('textbox',{name:'Draft'}),{target:{value:'unfinished'}})
 fireEvent.click(screen.getByText('Settings'))
 await screen.findByText('Return')
 expect(probe.options.scope).toBe('STU-view')
 expect(probe.options.aiContext.surfaceContext.route).toBe('/settings')
 expect(probe.options.onAcceptEvent).toBeUndefined()
 expect(screen.getByTestId('can-apply').textContent).toBe('false')
 fireEvent.click(screen.getByText('Return'))
 await screen.findByText('Settings')
 expect(probe.mounts).toBe(mounts)
 expect(screen.getByRole('textbox',{name:'Draft'})).toHaveProperty('value','unfinished')
 expect(screen.getByText('add 100 ul of DMEM')).toBeDefined()
})

it('adds the registered run to fallback chat when route metadata arrives after mount', () => {
  const surfaces = vi.spyOn(registry, 'useSurfaceRegistry').mockReturnValue(null)
  try {
    const tree = () => <AiPanelProvider><MemoryRouter initialEntries={['/runs/RUN-open']}>
      <SurfaceChatSessionProvider><Conversation/><Link to="/splash">Leave run</Link></SurfaceChatSessionProvider>
    </MemoryRouter></AiPanelProvider>
    const {rerender} = render(tree())
    expect(probe.options.aiContext.surfaceContext.runId).toBeUndefined()
    surfaces.mockReturnValue(parse(surfacesYaml).surfaces)
    rerender(tree())
    expect(probe.options.aiContext.surfaceContext.runId).toBe('RUN-open')
    expect(probe.options.onAcceptEvent).toBeUndefined()
    fireEvent.click(screen.getByText('Leave run'))
    expect(probe.options.aiContext.surfaceContext.runId).toBeUndefined()
  } finally {
    surfaces.mockRestore()
  }
})

it('keeps pending work while changing views of the same run and rejects stale model targets', () => {
  const surfaces = vi.spyOn(registry, 'useSurfaceRegistry').mockReturnValue(parse(surfacesYaml).surfaces)
  probe.pending = true
  function Location() {
    const location = useLocation()
    return <output data-testid="path">{location.pathname+location.search}</output>
  }
  try {
    render(<AiPanelProvider><MemoryRouter initialEntries={['/runs/RUN-A/protocol']}>
      <SurfaceChatSessionProvider><Location/><button onClick={()=>probe.options.routeChatCommand('Take us back to the plate view.')}>Back</button>
      <button onClick={()=>probe.options.onAgentAction({action:'open-surface',surface:'run-design',view:'bench',target:{kind:'record',id:'RUN-A'}})}>Bench</button>
      </SurfaceChatSessionProvider>
    </MemoryRouter></AiPanelProvider>)
    fireEvent.click(screen.getByText('Back'))
    expect(screen.getByTestId('path').textContent).toBe('/runs/RUN-A?mode=plan&runView=plate')
    expect(probe.options.onAgentAction({action:'open-surface',surface:'run-design',view:'deck',target:{id:'RUN-B'}})).toContain('changed')
    expect(probe.options.routeChatCommand('Open the bench and add a plate')).toContain('pending review')
    fireEvent.click(screen.getByText('Bench'))
    expect(screen.getByTestId('path').textContent).toBe('/runs/RUN-A?mode=plan&runView=bench')
    expect(probe.accept).not.toHaveBeenCalled()
  } finally {probe.pending=false;surfaces.mockRestore()}
})

it('keeps the same scoped editor connected after a browser proposal completes', async () => {
  const surfaces = vi.spyOn(registry, 'useSurfaceRegistry').mockReturnValue(parse(surfacesYaml).surfaces)
  const binding = {endpoint:'browser', scope:'RUN-one', threadId:'original-thread'}
  const task = vi.spyOn(provider, 'useAgentTask').mockReturnValue({view:{
    state:{conversationId:'CNV-one', binding, tasks:[{taskId:'TASK-one',status:'completed',actions:[]}]},
    projection:{originRoute:'/runs/RUN-one/protocol'}
  }} as never)
  function Publisher() {
    useSurfaceChat({aiContext:{...context,summary:'Live editor',surfaceContext:{runId:binding.scope}},
      scope:binding.scope,endpoint:'event-editor',onProposalDrafted:vi.fn(),onPreviewAccept:probe.accept})
    return null
  }
  try {
    render(<AiPanelProvider><MemoryRouter initialEntries={['/runs/RUN-one?mode=plan&runView=plate&agentConversation=CNV-one&agentTask=TASK-one']}><SurfaceChatSessionProvider><Conversation/><Publisher/></SurfaceChatSessionProvider></MemoryRouter></AiPanelProvider>)
    await waitFor(()=>expect(screen.getByTestId('can-apply').textContent).toBe('true'))
    expect(probe.options.endpoint).toBe('browser')
    expect(probe.options.aiContext.summary).toBe('Live editor')
  } finally {task.mockRestore(); surfaces.mockRestore()}
})

it('keeps native preview state local without a Classic thread in Pi mode',()=>{
  vi.stubEnv('VITE_PI_WEB','1')
  try {
    render(<AiPanelProvider><MemoryRouter><SurfaceChatSessionProvider><Editor/><Conversation/></SurfaceChatSessionProvider></MemoryRouter></AiPanelProvider>)
    expect(screen.getByTestId('can-apply').textContent).toBe('false')
    expect(probe.options.endpoint).toBeUndefined()
    expect(probe.options.routeChatCommand).toBeUndefined()
  } finally {vi.unstubAllEnvs()}
})
