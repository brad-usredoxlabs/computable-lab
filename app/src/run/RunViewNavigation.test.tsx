import { MemoryRouter } from 'react-router-dom'
import { render, cleanup, screen } from '@testing-library/react'
import { vi, expect, it, afterEach } from 'vitest'
import { RunViewNavigation } from './RunViewNavigation'

const editor = vi.hoisted(() => ({ state: {} as Record<string, unknown>, actions: { setFocus: vi.fn() } }))
vi.mock('../event-editor/EventEditorContext', () => ({ useEventEditor: () => editor }))
afterEach(() => {
  cleanup()
  editor.actions.setFocus.mockClear()
})
function open(view: string, count: number, selected?: string) {
  const plates = Array.from({ length: count }, (_, i) => ({
    placementId: 'p' + i,
    labwareId: 'item' + i,
    location: { kind: 'slot', slotId: 'S' + i },
  }))
  editor.state = {
    loadState: 'ready',
    events: [],
    selection: { labwareId: selected },
    labwares: Object.fromEntries(plates.map((p) => [p.labwareId, { renderProfile: 'plate' }])),
    placements: [...plates, { placementId: 'eq', entityKind: 'equipment', labwareId: 'device' }],
  }
  render(
    <MemoryRouter initialEntries={['/runs/RUN-1?runView=' + view]}>
      <RunViewNavigation />
    </MemoryRouter>,
  )
}
it('focuses the only plate', () => {
  open('plate', 1)
  expect(editor.actions.setFocus).toHaveBeenCalledWith('p0')
})
it('keeps a selected plate among multiple placements', () => {
  open('plate', 2, 'item1')
  expect(editor.actions.setFocus).toHaveBeenCalledWith('p1')
})
it.each([0, 2])('shows an overview when no plate is uniquely determined (%i)', (count) => {
  open('plate', count)
  expect(editor.actions.setFocus).toHaveBeenCalledWith(null)
  expect(screen.getByRole('status').textContent).toMatch(/plate/)
})
it.each(['bench', 'deck', 'timeline'])('leaves the plate for %s', (view) => {
  open(view, 1, 'item0')
  expect(editor.actions.setFocus).toHaveBeenCalledWith(null)
})
