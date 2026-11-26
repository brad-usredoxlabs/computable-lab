import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ExperimentalNotesPanel, ExperimentalNotesSection } from './ExperimentalNotes'

const api = vi.hoisted(() => ({ getRecord: vi.fn(), compileWorkstateDraft: vi.fn(), acceptWorkstateDraft: vi.fn(), listRecordRevisions: vi.fn() }))
vi.mock('../api/client', () => ({ apiClient: api }))
const record = (rev: string, experimentalNotes: Record<string, string> = {}) => ({ recordId: 'RUN-NOTES', schemaId: 'run', payload: { kind: 'run', title: 'Notes run', notes: 'General notes', experimentalNotes }, meta: { contentSha: rev } })
const draft = { draftId: 'DRAFT-NOTES', revision: 1, reviewHash: 'hash', canAccept: true }
const toggle = (element: HTMLElement, open: boolean) => { (element as HTMLDetailsElement).open = open; fireEvent(element, new Event('toggle')) }
let saved = record('v1')
beforeEach(() => {
  vi.resetAllMocks()
  saved = record('v1')
  api.getRecord.mockImplementation(async () => structuredClone(saved))
  api.compileWorkstateDraft.mockResolvedValue(draft)
  api.acceptWorkstateDraft.mockImplementation(async () => {
    const fields = api.compileWorkstateDraft.mock.lastCall?.[0].intent.fields
    saved = record('v2', { ...saved.payload.experimentalNotes, ...fields })
    return { success: true }
  })
  api.listRecordRevisions.mockResolvedValue({ records: [] })
})
afterEach(cleanup)

it('saves only changed note fields using the displayed revision and can clear and reopen all four', async () => {
  const view = render(<ExperimentalNotesPanel recordId="RUN-NOTES" />)
  const fields = { 'Experimental Design': '# Design\n[Evidence](/record/SEQ-1)', 'Experimental Conclusion': 'Needs replication.', Deviations: 'See deviation.', 'Open Questions': 'Which target?' }
  for (const [label, text] of Object.entries(fields)) fireEvent.change(await screen.findByLabelText(label), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Save notes' }))
  await screen.findByText('Saved')
  expect(api.compileWorkstateDraft).toHaveBeenCalledWith({ adapter: 'record-drafting', intent: { operation: 'edit-record-fields', fields: { design: fields['Experimental Design'], conclusion: fields['Experimental Conclusion'], deviations: fields.Deviations, openQuestions: fields['Open Questions'] } }, target: { recordId: 'RUN-NOTES', expectedSha: 'v1' } })
  expect(api.acceptWorkstateDraft).toHaveBeenCalledWith({ draftId: draft.draftId, revision: 1, reviewHash: 'hash' })
  expect(saved.payload.notes).toBe('General notes')
  view.unmount()
  render(<ExperimentalNotesPanel recordId="RUN-NOTES" />)
  for (const [label, text] of Object.entries(fields)) expect(await screen.findByLabelText(label)).toHaveValue(text)
  for (const label of Object.keys(fields)) fireEvent.change(screen.getByLabelText(label), { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save notes' }))
  await screen.findByText('Saved')
  expect(saved.payload.experimentalNotes).toEqual({ design: '', conclusion: '', deviations: '', openQuestions: '' })
})

it('keeps a conflicted draft and rebases only locally changed fields after explicit review', async () => {
  render(<ExperimentalNotesPanel recordId="RUN-NOTES" />)
  fireEvent.change(await screen.findByLabelText('Experimental Design'), { target: { value: 'My design' } })
  saved = record('other-revision', { design: 'Other design', conclusion: 'Other conclusion' })
  api.compileWorkstateDraft.mockRejectedValueOnce(new Error('Source changed. Reload and review.'))
  fireEvent.click(screen.getByRole('button', { name: 'Save notes' }))
  await screen.findByText('Source changed. Reload and review.')
  expect(screen.getByLabelText('Experimental Design')).toHaveValue('My design')
  expect(screen.getByRole('button', { name: 'Save notes' })).toBeDisabled()
  fireEvent.click(await screen.findByRole('button', { name: 'Keep my changes on this version' }))
  expect(screen.getByLabelText('Experimental Design')).toHaveValue('My design')
  expect(screen.getByLabelText('Experimental Conclusion')).toHaveValue('Other conclusion')
  fireEvent.click(screen.getByRole('button', { name: 'Save notes' }))
  await screen.findByText('Saved')
  expect(api.compileWorkstateDraft.mock.lastCall?.[0]).toMatchObject({ target: { expectedSha: 'other-revision' }, intent: { fields: { design: 'My design' } } })
})

it('retries the same accepted request when the response is lost', async () => {
  render(<ExperimentalNotesPanel recordId="RUN-NOTES" />)
  fireEvent.change(await screen.findByLabelText('Experimental Design'), { target: { value: 'Recover me' } })
  api.acceptWorkstateDraft.mockImplementationOnce(async () => { saved = record('v2', { design: 'Recover me' }); throw new Error('Connection lost') })
  fireEvent.click(screen.getByRole('button', { name: 'Save notes' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Retry saved request' }))
  await screen.findByText('Saved')
  expect(api.compileWorkstateDraft).toHaveBeenCalledTimes(1)
  expect(api.acceptWorkstateDraft).toHaveBeenCalledTimes(2)
  expect(api.acceptWorkstateDraft.mock.calls[0]).toEqual(api.acceptWorkstateDraft.mock.calls[1])
})

it('loads history only on demand and attributes snapshot recording accurately', async () => {
  api.listRecordRevisions.mockResolvedValue({ records: [{ recordId: 'REV-1', payload: { purpose: 'edit', createdAt: '2026-11-26T10:00:00Z', createdBy: 'USR-BRAD', snapshot: { experimentalNotes: { conclusion: 'Earlier interpretation' } } } }] })
  render(<ExperimentalNotesPanel recordId="RUN-NOTES" />)
  await screen.findByLabelText('Experimental Design')
  expect(api.listRecordRevisions).not.toHaveBeenCalled()
  const summary = screen.getByText('Note history'), details = summary.parentElement!
  toggle(details, true)
  await screen.findByText('Earlier interpretation')
  expect(within(details).getByText(/Snapshot recorded .* by USR-BRAD/)).toBeInTheDocument()
})

it('keeps unsaved text when the project notes section is collapsed and reopened', async () => {
  render(<ExperimentalNotesSection recordId="RUN-NOTES" />)
  const details = screen.getByText('Experimental notes').parentElement!
  toggle(details, true)
  fireEvent.change(await screen.findByLabelText('Experimental Design'), { target: { value: 'Unsaved' } })
  toggle(details, false)
  toggle(details, true)
  await waitFor(() => expect(screen.getByLabelText('Experimental Design')).toHaveValue('Unsaved'))
  expect(api.acceptWorkstateDraft).not.toHaveBeenCalled()
})
