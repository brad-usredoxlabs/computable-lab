import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { RunAttachmentDialog } from './RunAttachmentDialog'

const api = vi.hoisted(() => ({
  getRecord: vi.fn(), prepareFamilyReview: vi.fn(), getProtocolAuthoring: vi.fn(),
  attachRunProtocol: vi.fn(), getProtocolAcceptance: vi.fn(),
}))
vi.mock('../shared/api/client', () => ({ apiClient: api }))
beforeEach(() => {
  vi.clearAllMocks()
  HTMLDialogElement.prototype.showModal = vi.fn()
  HTMLDialogElement.prototype.close = vi.fn()
  api.getRecord.mockResolvedValue({ payload: { kind: 'protocol', title: 'Example' } })
})
afterEach(cleanup)
function mount(protocolId: string) {
  const close = vi.fn()
  render(<MemoryRouter><RunAttachmentDialog runId="RUN-A" title="Example run" protocolId={protocolId} close={close} /></MemoryRouter>)
  return close
}
it('waits for confirmation and checks the returned run references', async () => {
  api.attachRunProtocol.mockResolvedValue({ success: true, protocolRefs: ['PRT-A'] })
  const close = mount('PRT-A')
  const button = await screen.findByText('Attach to run')
  expect(api.attachRunProtocol).not.toHaveBeenCalled()
  fireEvent.click(button)
  await waitFor(() => expect(close).toHaveBeenCalledWith('PRT-A'))
  expect(api.attachRunProtocol).toHaveBeenCalledWith('RUN-A', 'PRT-A')
  expect(api.prepareFamilyReview).not.toHaveBeenCalled()
})
it('keeps linked protocols together in the run and leaves saving to explicit review', async () => {
  const authoring = { familyDraftId: 'XDR-1', phase: 'review' }
  api.prepareFamilyReview.mockResolvedValue({ workbench: { authoring, sourceId: 'S' } })
  api.getProtocolAuthoring.mockResolvedValue({
    authoring, source: { id: 'S', title: 'Source' }, token: 'token',
    preview: { draft: { title: 'Main', steps: [] }, related: [{ draft: { title: 'Detail', steps: [] } }] },
  })
  api.getProtocolAcceptance.mockResolvedValue({ status: 'none' })
  mount('PRT-family-abc')
  const button = await screen.findByText('Review linked protocols')
  expect(api.prepareFamilyReview).not.toHaveBeenCalled()
  fireEvent.click(button)
  expect(await screen.findByText(/Sub-protocol · Detail/)).toBeTruthy()
  expect((await screen.findByText('Review save') as HTMLButtonElement).disabled).toBe(true)
  expect(api.attachRunProtocol).not.toHaveBeenCalled()
})
