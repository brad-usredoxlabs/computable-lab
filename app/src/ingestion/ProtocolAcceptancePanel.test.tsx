import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
const api = vi.hoisted(() => ({ getProtocolAcceptance: vi.fn(), updateProtocolAcceptance: vi.fn() }))
vi.mock('../shared/api/client', () => ({ apiClient: api }))
import { ProtocolAcceptancePanel } from './ProtocolAcceptancePanel'
const review = { status: 'review', attached: false, runToken: 'run-1', compiled: { draftId: 'DRAFT-SAVE', revision: 1, reviewHash: 'a'.repeat(64), canAccept: true, diagnostics: [], result: { familyId: 'PRT-family', familyTitle: 'Whole family', familyStepCount: 4, familyRevisionRef: { id: 'REV-family' }, procedureId: 'PRT-procedure', procedureTitle: 'Edited procedure', procedureStepCount: 2, procedureRevisionRef: { id: 'REV-procedure' }, runId: 'RUN-ONE', runTitle: 'Origin run' } } }
const props = { runId: 'RUN-ONE', workbenchToken: 'wb-1', blocked: false }
const wrap = (value = props) => <MemoryRouter><ProtocolAcceptancePanel {...value} /></MemoryRouter>
beforeEach(() => { vi.resetAllMocks(); api.getProtocolAcceptance.mockResolvedValue({ status: 'none', runToken: 'run-1', attached: false }); api.updateProtocolAcceptance.mockResolvedValue(review) })
afterEach(cleanup)
async function compile() {
  fireEvent.click(await screen.findByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Review save' }))
  await screen.findByRole('button', { name: 'Accept and save' })
}
it('requires explicit source review and does not save or infer on mount', async () => {
  render(wrap())
  expect((await screen.findByRole('button', { name: 'Review save' }) as HTMLButtonElement).disabled).toBe(true)
  expect(api.updateProtocolAcceptance).not.toHaveBeenCalled()
  await compile()
  expect(api.updateProtocolAcceptance).toHaveBeenCalledTimes(1)
  expect(api.updateProtocolAcceptance).toHaveBeenCalledWith('RUN-ONE', { operation: 'compile', workbenchToken: 'wb-1', reviewedSourceContext: true })
  expect(screen.getByText(/4.*family steps/)).toBeTruthy()
})
it('accepts only the reviewed tuple, then offers a separate pinned attachment', async () => {
  render(wrap()); await compile()
  api.updateProtocolAcceptance.mockResolvedValue({ ...review, status: 'accepted' })
  fireEvent.click(screen.getByRole('button', { name: 'Accept and save' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Attach to Origin run' }))
  await waitFor(() => expect(api.updateProtocolAcceptance).toHaveBeenLastCalledWith('RUN-ONE', { operation: 'attach', draftId: 'DRAFT-SAVE', revision: 1, reviewHash: 'a'.repeat(64), expectedRunToken: 'run-1' }))
  expect(api.updateProtocolAcceptance).toHaveBeenNthCalledWith(2, 'RUN-ONE', { operation: 'accept', draftId: 'DRAFT-SAVE', revision: 1, reviewHash: 'a'.repeat(64) })
  expect(screen.getByRole('link', { name: 'Edited procedure' }).getAttribute('href')).toContain('PRT-procedure')
})
it('rejects a save review while leaving native editing to the workbench', async () => {
  render(wrap()); await compile()
  api.updateProtocolAcceptance.mockResolvedValue({ status: 'rejected', attached: false, runToken: 'run-1' })
  fireEvent.click(screen.getByRole('button', { name: 'Reject save' }))
  await screen.findByRole('button', { name: 'Review save' })
  expect(api.updateProtocolAcceptance).toHaveBeenLastCalledWith('RUN-ONE', expect.objectContaining({ operation: 'reject', draftId: 'DRAFT-SAVE' }))
})
it('resumes an incomplete save and refuses acceptance while native edits are pending', async () => {
  api.getProtocolAcceptance.mockResolvedValue({ ...review, status: 'incomplete' })
  const { rerender } = render(wrap({ ...props, blocked: true }))
  expect((await screen.findByRole('button', { name: 'Retry save' }) as HTMLButtonElement).disabled).toBe(true)
  rerender(wrap())
  await waitFor(() => expect((screen.getByRole('button', { name: 'Retry save' }) as HTMLButtonElement).disabled).toBe(false))
  expect(screen.queryByRole('button', { name: 'Reject save' })).toBeNull()
})
it('drops a superseded compile response after the native draft changes', async () => {
  let release!: (value: unknown) => void
  api.updateProtocolAcceptance.mockImplementation(() => new Promise(resolve => { release = resolve }))
  const { rerender } = render(wrap())
  fireEvent.click(await screen.findByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Review save' }))
  await waitFor(() => expect(api.updateProtocolAcceptance).toHaveBeenCalledTimes(1))
  rerender(wrap({ ...props, workbenchToken: 'wb-2' }))
  release(review)
  await screen.findByRole('button', { name: 'Review save' })
  expect(screen.queryByRole('button', { name: 'Accept and save' })).toBeNull()
})
