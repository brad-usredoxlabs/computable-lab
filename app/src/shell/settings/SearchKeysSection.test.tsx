import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SearchKeysSection } from './SearchKeysSection'

afterEach(cleanup)
function edit() {
  const onSave = vi.fn().mockResolvedValue({})
  render(
    <SearchKeysSection
      integrations={{ openalex: { apiKey: '***' } }}
      editingSection="search-keys"
      onEditChange={vi.fn()}
      saving={false}
      onSave={onSave}
    />,
  )
  return onSave
}
it('masks typed keys and sends only changed credentials', async () => {
  const save = edit()
  const input = screen.getByLabelText('Google Scholar (SerpApi)')
  expect(input.getAttribute('type')).toBe('password')
  fireEvent.change(input, { target: { value: '  new-key  ' } })
  fireEvent.click(screen.getByText('Save'))
  await screen.findByText(/Settings saved successfully/)
  expect(save).toHaveBeenCalledWith({ integrations: { serpapi: { apiKey: 'new-key' } } })
  expect((input as HTMLInputElement).value).toBe('')
})
it('requires explicit removal and rejects URLs before saving', async () => {
  const save = edit()
  const input = screen.getByLabelText('Semantic Scholar')
  fireEvent.change(input, { target: { value: 'https://example.com' } })
  fireEvent.click(screen.getByText('Save'))
  await screen.findByText(/without spaces or URLs/)
  expect(save).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '' } })
  fireEvent.click(screen.getByText('Remove saved key'))
  fireEvent.click(screen.getByText('Save'))
  await screen.findByText(/Settings saved successfully/)
  expect(save).toHaveBeenCalledWith({ integrations: { openalex: { apiKey: '' } } })
})
