import { MemoryRouter, useLocation, Link } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import { ConversationDraftHost, DraftLayout, designTabId, useConversationDeck } from './DraftLayout'
import { WorkspaceProvider, useWorkspace } from '../workspace/WorkspaceContext'
import { defaultWorkspaceState } from '../workspace/types'

afterEach(cleanup)
const study = 'STU-demo'
const mentions = [
  {
    actionIndex: 0,
    action: 'transfer',
    role: 'source' as const,
    positions: ['A1', 'H12'],
    unresolved: ['unknown'],
  },
]
const containers = [
  { id: 'source', label: 'Shelf rack', mentions },
  {
    id: 'target',
    label: '96-well plate',
    mentions: [{ ...mentions[0]!, role: 'target' as const, contents: 'Blue', positions: [], unresolved: [] }],
  },
]
function Viewer() {
  const ws = useWorkspace()
  const location = useLocation()
  const design = useConversationDeck(study)
  return (
    <>
      <output data-testid="location">{location.pathname + location.search}</output>
      <output data-testid="tab">{ws.state.activeTabId}</output>
      <output data-testid="preview">{JSON.stringify(design?.preview.previewLabwares)}</output>
      <output data-testid="positions">
        {[...(design?.preview.designReferences?.['design-0']?.wells ?? [])].join(',')}
      </output>
      <button onClick={() => ws.activateTab('details:' + study)}>Home</button>
      <Link to="/settings">Settings</Link>
    </>
  )
}
function fixture() {
  const revise = vi.fn(),
    save = vi.fn(async () => ({ state: defaultWorkspaceState(study) }))
  const load = async () => ({ state: defaultWorkspaceState(study) })
  const view = (identity?: string, scope = study) => (
    <MemoryRouter
      initialEntries={['/lab/labware/new?prefillName=old&agentTask=stale&agentConversation=stale']}
    >
      <ConversationDraftHost>
        <WorkspaceProvider studyId={study} loadFn={load} saveFn={save} saveDebounceMs={0}>
          <Viewer />
          {identity && (
            <DraftLayout
              identity={identity}
              conversationId="chat"
              taskId="task"
              containers={containers}
              study={scope}
              onRevise={revise}
            />
          )}
        </WorkspaceProvider>
      </ConversationDraftHost>
    </MemoryRouter>
  )
  return { view, save, revise }
}
it('opens an unsaved project deck and never guesses geometry or adopts corrections', async () => {
  const { view, save, revise } = fixture()
  render(view('first'))
  await waitFor(() => expect(screen.getByTestId('tab').textContent).toBe(designTabId))
  expect(screen.getByTestId('location').textContent).toBe(
    '/project/STU-demo?agentConversation=chat&agentTask=task',
  )
  const labwares = () => JSON.parse(screen.getByTestId('preview').textContent!)
  expect(Object.keys(labwares())).toEqual(['design-1'])
  expect(labwares()['design-1'].addressing).toMatchObject({ rows: 8, columns: 12 })
  const rack = within(screen.getByRole('article', { name: 'Shelf rack' }))
  fireEvent.change(rack.getByLabelText('Layout'), { target: { value: '4x6' } })
  expect(screen.getByTestId('positions').textContent).toBe('A1')
  expect(rack.getByRole('alert').textContent).toContain('H12')
  fireEvent.change(rack.getByLabelText('Contents'), { target: { value: 'Library' } })
  expect(revise).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Add corrections to chat'))
  expect(revise).toHaveBeenCalledWith(expect.stringContaining('step 1 source contents "Library"'))
})
it('respects manual navigation and clears detached or replaced reviews', async () => {
  const { view } = fixture()
  const { rerender } = render(view('one'))
  await waitFor(() => expect(screen.getByTestId('tab').textContent).toBe(designTabId))
  fireEvent.change(screen.getByLabelText('Destination'), { target: { value: 'Changed' } })
  fireEvent.click(screen.getByText('Home'))
  expect(screen.getByTestId('tab').textContent).toBe('details:' + study)
  fireEvent.click(screen.getByText('Show draft layout'))
  fireEvent.click(screen.getByText('Settings'))
  expect(screen.getByTestId('location').textContent).toBe('/settings')
  fireEvent.click(screen.getByText('Show draft layout'))
  expect(screen.getByTestId('preview').textContent).toContain('Changed')
  rerender(view())
  expect(screen.getByTestId('preview').textContent).toBe('')
  rerender(view('two'))
  expect(screen.getByTestId('preview').textContent).not.toContain('Changed')
  rerender(view('other', 'STU-other'))
  expect(screen.getByTestId('preview').textContent).toBe('')
})
