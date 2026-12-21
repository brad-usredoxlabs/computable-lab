import { MemoryRouter } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import { ConversationDraftHost, DraftLayout, DraftStage } from './DraftLayout'

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})
function show(study = 'study') {
  const stage = document.createElement('div')
  stage.dataset.study = 'study'
  document.body.append(stage)
  const onRevise = vi.fn()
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
      mentions: [
        { ...mentions[0]!, role: 'target' as const, contents: 'Blue', positions: [], unresolved: [] },
      ],
    },
  ]
  render(
    <MemoryRouter>
      <ConversationDraftHost>
        <DraftStage.Provider value={stage}>
          <DraftLayout identity="draft" containers={containers} study={study} onRevise={onRevise} />
        </DraftStage.Provider>
      </ConversationDraftHost>
    </MemoryRouter>,
  )
  return { stage, onRevise }
}
it('draws a known grid beside an unresolved source without assigning blank positions', () => {
  const { stage, onRevise } = show()
  const source = screen.getByRole('article', { name: 'Shelf rack' })
  expect(stage.querySelectorAll('[data-well-id]')).toHaveLength(96)
  expect(stage.querySelectorAll('[data-preview=true]')).toHaveLength(0)
  expect(within(source).getByText(/Which grid/)).toBeTruthy()
  fireEvent.change(within(source).getByLabelText('Layout'), { target: { value: '4x6' } })
  expect(source.querySelectorAll('[data-well-id]')).toHaveLength(24)
  expect(source.querySelectorAll('[data-preview=true]')).toHaveLength(1)
  expect(within(source).getByRole('alert').textContent).toContain('H12')
  expect(within(source).getByText(/Needs clarification/)).toBeTruthy()
  fireEvent.change(within(source).getByLabelText('Contents'), { target: { value: 'Library' } })
  fireEvent.click(screen.getByText('Back to project'))
  expect(stage.childElementCount).toBe(0)
  fireEvent.click(screen.getByText('Show draft layout'))
  expect(screen.getByDisplayValue('Library')).toBeTruthy()
  expect(screen.getByDisplayValue('Blue')).toBeTruthy()
  expect(onRevise).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Add corrections to chat'))
  expect(onRevise).toHaveBeenCalledWith(expect.stringContaining('step 1 source contents "Library"'))
  expect(onRevise.mock.calls[0]![0]).not.toContain('Blue')
})
it('never shows a different project’s draft', () => {
  expect(show('other').stage.childElementCount).toBe(0)
})

it('releases detached controls and isolates a replacement review even with identical containers', () => {
  const stage = document.createElement('div')
  stage.dataset.study = 'study'
  document.body.append(stage)
  const containers = [{ id: 'one', label: 'Shelf rack', mentions: [] }]
  const revise = vi.fn()
  const view = (identity?: string) => (
    <MemoryRouter>
      <ConversationDraftHost>
        <DraftStage.Provider value={stage}>
          {identity && <DraftLayout identity={identity} containers={containers} study="study" onRevise={revise} />}
        </DraftStage.Provider>
      </ConversationDraftHost>
    </MemoryRouter>
  )
  const { rerender } = render(view('first'))
  fireEvent.change(screen.getByDisplayValue('Shelf rack'), { target: { value: 'Private correction' } })
  rerender(view())
  expect(stage.childElementCount).toBe(0)
  rerender(view('first'))
  expect(screen.getByDisplayValue('Private correction')).toBeTruthy()
  rerender(view('next'))
  expect(screen.queryByDisplayValue('Private correction')).toBeNull()
  expect(screen.getByDisplayValue('Shelf rack')).toBeTruthy()
  expect(revise).not.toHaveBeenCalled()
})
