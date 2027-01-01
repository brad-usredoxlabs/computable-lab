import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Link, MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { AppShell } from './AppShell'
import { ThemeProvider } from './useTheme'
import { OpenTabsProvider } from './OpenTabsContext'
const viewport = vi.hoisted(() => ({ mobile: false }))
const task = vi.hoisted(() => ({ view: null as any }))
vi.mock('./useViewport', () => ({ useViewport: () => ({ isMobile: viewport.mobile, isTouch: viewport.mobile }) }))
vi.mock('../../agent/AgentTaskProvider', () => ({ useAgentTask: () => task }))
vi.mock('../../agent/SurfaceChatSessionContext', () => ({ useSurfaceChatSession: () => ({}) }))
vi.mock('../../agent/HarnessChatPane', () => ({ HarnessChatPane: () => <aside data-testid="conversation">Conversation</aside> }))
vi.mock('../api/client', () => ({ apiClient: { getSurfaces: async () => ({ surfaces: [] }) } }))
afterEach(() => { cleanup(); viewport.mobile = false; task.view = null })
function mount(props: Parameters<typeof AppShell>[0]) { return render(<MemoryRouter><ThemeProvider><OpenTabsProvider><AppShell {...props} /></OpenTabsProvider></ThemeProvider></MemoryRouter>) }
it.each(['stacked', 'workspace'] as const)('keeps chat on a %s page with no page-local chat', layout => {
  mount({ brand: 'Settings', layout, children: <h1>Settings</h1> })
  expect(screen.getByRole('heading', { name: 'Settings' })).toBeDefined()
  expect(screen.getAllByTestId('conversation')).toHaveLength(1)
})
it('shows surface tools alongside chat', () => {
  mount({ brand: 'Find', layout: 'workspace', leftPane: <p>Results</p>, rightPane: <p>Inspector</p> })
  expect(screen.getByText('Inspector')).toBeDefined()
  expect(screen.getAllByTestId('conversation')).toHaveLength(1)
})
it('does not duplicate a host-provided conversation', () => {
  mount({ brand: 'Run', layout: 'workspace', leftPane: <p>Plate</p>, rightPaneHasChat: true, rightPane: <aside data-testid="conversation">Host chat</aside> })
  expect(screen.getAllByTestId('conversation')).toHaveLength(1)
})
it('keeps global navigation in a focused clarifier task while keeping chat', () => {
  mount({ brand: 'Choose a material', focusMode: true, layout: 'workspace', leftPane: <input aria-label="Search materials" />, topbarRight: <button>Back to conversation</button> })
  expect(screen.getByTestId('conversation')).toBeDefined()
  expect(screen.getByTestId('settings-menu-trigger')).toBeDefined()
  const settings = screen.getByRole('link', { name: 'Settings (new tab)' })
  expect(settings.getAttribute('target')).toBe('_blank')
  expect(settings.getAttribute('href')).toBe('/settings')
  expect(screen.getByRole('button', { name: 'Back to conversation' })).toBeDefined()
})


it('reveals the conversation after a material return on a phone without reopening it after the user closes it', async () => {
  viewport.mobile = true
  mount({ brand: 'Run', layout: 'workspace', leftPane: <Link to="/runs/R?materialReturn=receipt">Return material</Link> })
  expect(screen.getByRole('button', { name: 'Show panel' })).toBeDefined()
  fireEvent.click(screen.getByRole('link', { name: 'Return material' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Hide panel' })).toHaveAttribute('aria-expanded', 'true'))
  fireEvent.click(screen.getByRole('button', { name: 'Hide panel' }))
  expect(screen.getByRole('button', { name: 'Show panel' })).toHaveAttribute('aria-expanded', 'false')
})

it('reveals a delivered task reply on a phone and after reload, without undoing a manual close', async () => {
  viewport.mobile = true
  task.view = { projection: { taskId: 'task-1', originRoute: '/' }, state: { tasks: [{ taskId: 'task-1', actions: [{ continuation: { deliveryId: 'reply-1' } }] }] } }
  mount({ brand: 'Run', layout: 'workspace', leftPane: <p>Plate</p> })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Hide panel' })).toHaveAttribute('aria-expanded', 'true'))
  fireEvent.click(screen.getByRole('button', { name: 'Hide panel' }))
  expect(screen.getByRole('button', { name: 'Show panel' })).toHaveAttribute('aria-expanded', 'false')
})

it('keeps a pending native form reachable when its route is also the original conversation route', () => {
  viewport.mobile = true
  task.view = {projection:{taskId:'dna-task',originRoute:'/'},state:{tasks:[{taskId:'dna-task',currentActionId:'dna-action',actions:[{actionId:'dna-action',status:'pending'}],chatTurn:{delivery:{deliveryId:'old-workspace-reply'}}}]}}
  mount({brand:'DNA ingestion',layout:'workspace',leftPane:<button>Review import</button>})
  expect(screen.getByRole('button',{name:'Show panel'})).toHaveAttribute('aria-expanded','false')
  expect(screen.queryByRole('button',{name:'Hide panel'})).toBeNull()
})
vi.mock('../../journeys/TaskJourneyMap',()=>({TaskJourneyMap:()=>null}))

it('shows a reopened GC action ahead of its historical dialogue and reveals a newly delivered reply', async () => {
  viewport.mobile = true
  const props = {brand:'GC Analysis',layout:'workspace' as const,leftPane:<button>Analyze 3 samples</button>}
  const route = '/runs/R/analysis?agentAction=gc-eggs'
  const renderEntry = () => <MemoryRouter initialEntries={[route]}><ThemeProvider><OpenTabsProvider><AppShell {...props}/></OpenTabsProvider></ThemeProvider></MemoryRouter>
  task.view = {projection:{taskId:'task',originRoute:'/',delivery:{mode:'dialogue',payload:{deliveryId:'previous'}}},state:{tasks:[{taskId:'task',currentActionId:'gc-eggs',actions:[]}]}}
  const view = render(renderEntry())
  expect(screen.getByRole('button',{name:'Show panel'})).toHaveAttribute('aria-expanded','false')
  task.view.projection.delivery.payload.deliveryId='new-reply'
  view.rerender(renderEntry())
  await waitFor(()=>expect(screen.getByRole('button',{name:'Hide panel'})).toHaveAttribute('aria-expanded','true'))
})
