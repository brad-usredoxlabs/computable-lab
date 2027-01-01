import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PaperFindingProof, PaperShare } from './PaperKnowledge'
import { request } from '../../shared/api/client'
vi.mock('../../shared/api/client', () => ({
  request: vi.fn(),
  apiClient: {
    listGroups: async () => [{ recordId: 'GRP-1', displayName: 'Collin group' }],
    listUsers: async () => [],
  },
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
it('previews the selected claim and recipient and invalidates the preview after an access change', async () => {
  const target = { publication: 'P', candidate: 'F', claim: 'C' }
  vi.mocked(request).mockImplementation(async (path, options) => {
    const body = JSON.parse(String(options?.body))
    return path.endsWith('preview')
      ? { choice: body, reviewHash: 'abc', records: [{ id: 'C', type: 'claim', include: true }] }
      : { saved: true }
  })
  render(<PaperShare target={target} />)
  const disclosure = screen.getByText('Share this claim').closest('details')!
  disclosure.open = true
  fireEvent(disclosure, new Event('toggle'))
  await screen.findByText('Collin group')
  fireEvent.change(screen.getByLabelText('Recipient', { exact: true }), { target: { value: 'GRP-1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview sharing' }))
  await screen.findByText('Allow claim · C')
  fireEvent.change(screen.getByLabelText('Access', { exact: true }), { target: { value: 'evidence' } })
  expect(screen.queryByText('Apply sharing')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Preview sharing' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Apply sharing' }))
  await screen.findByText('Sharing updated.')
  const [, options] = vi.mocked(request).mock.calls.slice(-1)[0]!
  expect(JSON.parse(String(options?.body))).toEqual({
    choice: { ...target, principalId: 'GRP-1', principalType: 'group', mode: 'evidence' },
    reviewHash: 'abc',
  })
})
it('rechecks a visible passage on focus and clears the quote after revocation', async () => {
  const entry = {
    id: 'A',
    paper: 'Wheelock',
    quote: 'Selected row',
    text: { label: 'Table 1', page: 5, firstLine: 31, lastLine: 31, excerptHash: 'hash' },
  }
  vi.mocked(request)
    .mockResolvedValueOnce({ entries: [entry] })
    .mockRejectedValueOnce(new Error('Unavailable'))
  render(
    <PaperFindingProof
      source={{
        kind: 'record-commit',
        recordId: 'E',
        repositoryId: 'R',
        schemaId: 'S',
        path: 'p',
        blobHash: 'h',
        commit: 'v',
      }}
    />,
  )
  await screen.findByText('Selected row')
  expect(screen.queryByText('Download original PDF')).toBeNull()
  fireEvent(window, new Event('blur'))
  fireEvent(window, new Event('focus'))
  await screen.findByText(/additional access/)
  await waitFor(() => expect(screen.queryByText('Selected row')).toBeNull())
})
