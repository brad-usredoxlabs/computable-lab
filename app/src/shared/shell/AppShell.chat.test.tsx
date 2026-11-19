import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { AppShell } from './AppShell'
import { ThemeProvider } from './useTheme'
import { OpenTabsProvider } from './OpenTabsContext'
vi.mock('../../agent/SurfaceChatSessionContext', () => ({ useSurfaceChatSession: () => ({}) }))
vi.mock('../../agent/HarnessChatPane', () => ({ HarnessChatPane: () => <aside data-testid="conversation">Conversation</aside> }))
vi.mock('../api/client', () => ({ apiClient: { getSurfaces: async () => ({ surfaces: [] }) } }))
afterEach(cleanup)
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
it('removes global navigation in a focused clarifier task while keeping chat', () => {
  mount({ brand: 'Choose a material', focusMode: true, layout: 'workspace', leftPane: <input aria-label="Search materials" />, topbarRight: <button>Back to conversation</button> })
  expect(screen.getByTestId('conversation')).toBeDefined()
  expect(screen.queryByRole('navigation')).toBeNull()
  expect(screen.getByRole('button', { name: 'Back to conversation' })).toBeDefined()
})
