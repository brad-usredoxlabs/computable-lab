import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SavedEventReview } from './SavedEventReview'
import { acceptedBatch, savedEventPlan } from './savedEventPlan'

const { updateRecord, savedEdit, events } = vi.hoisted(() => ({
  updateRecord: vi.fn().mockResolvedValue({validation:{valid:true}}),
  savedEdit: vi.fn(),
  events: ['evt-a', 'evt-b', 'evt-c'].map((eventId) => ({
    eventId,
    event_type: 'incubate' as const,
    details: { instrument: 'saved' },
    provenance: { actor: 'ai-agent', actionGroupId: 'compiler-draft' },
  })),
}))
vi.mock('../shared/api/client', () => ({
  apiClient: {
    updateRecord,
    getRecord: async (id: string) => ({
      meta: { contentSha: 'rev' },
      payload:
        id === 'run'
          ? { methodEventGraphId: 'g', status: 'planned' }
          : { events, kind: 'event-graph', runId: 'run', name: 'kept' },
    }),
  },
}))
vi.mock('../event-editor/EventEditorContext', () => ({
  useOptionalEventEditor: () => ({
    state: { runId: 'run', eventGraphId: 'g', loadState: 'ready', events },
    actions: { savedEdit },
  }),
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
const edit = { operation: 'delete' as const, graphId: 'g', target: 'event #2' }
it('writes only after approval and preserves graph metadata', async () => {
  render(<SavedEventReview tasks={[]} edit={edit} revision="rev" />)
  const button = await screen.findByText('Apply change')
  expect(updateRecord).not.toHaveBeenCalled()
  fireEvent.click(button)
  await waitFor(() => expect(savedEdit).toHaveBeenCalledWith('g', events, [events[0], events[2]]))
  expect(updateRecord).toHaveBeenCalledWith(
    'g',
    expect.objectContaining({ name: 'kept', events: [events[0], events[2]] }),
    expect.objectContaining({ expectedSha: 'rev' }),
  )
})
it('discards without writing', async () => {
  render(<SavedEventReview tasks={[]} edit={edit} revision="rev" />)
  fireEvent.click(await screen.findByText('Discard'))
  expect(updateRecord).not.toHaveBeenCalled()
  expect(screen.queryByText('Apply change')).toBeNull()
})
it('blocks stale reviews', async () => {
  render(<SavedEventReview tasks={[]} edit={edit} revision="old" />)
  await screen.findByText(/saved plan changed/)
  expect(screen.queryByText('Apply change')).toBeNull()
})
it('patches in place by type and requires units', () => {
  const update = {
    ...edit,
    operation: 'update' as const,
    target: 'last incubation',
    field: 'duration' as const,
    value: '2 minutes',
  }
  expect(savedEventPlan({ events }, update).next).toEqual([
    events[0],
    events[1],
    { ...events[2], details: { instrument: 'saved', duration: '2 minutes' } },
  ])
  expect(() => savedEventPlan({ events }, { ...update, value: '2' })).toThrow()
})
it('refuses referenced events, unknown ids and executed events', () => {
  expect(() =>
    savedEventPlan({ events, methodInstances: [{ steps: [{ eventIds: ['evt-b'] }] }] }, edit),
  ).toThrow()
  expect(() => savedEventPlan({ events }, { ...edit, target: 'evt-none' })).toThrow()
  expect(() => savedEventPlan({ events: events.map((e) => ({ ...e, at: 'today' })) }, edit)).toThrow()
})
it('requires proof and a complete suffix for batch undo', () => {
  const undo = { graphId: 'g', operation: 'undo_batch' as const }
  expect(() => savedEventPlan({ events }, undo)).toThrow()
  expect(savedEventPlan({ events }, undo, ['evt-c']).next).toEqual(events.slice(0, 2))
  const batch = acceptedBatch(events.slice(1))
  expect(savedEventPlan({ events: [events[0], ...batch] }, undo).next).toEqual([events[0]])
  expect(() => savedEventPlan({ events: batch.slice(0, 1) }, undo)).toThrow()
})
