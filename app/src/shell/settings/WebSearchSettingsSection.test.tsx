import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { WebSearchSettingsSection } from './WebSearchSettingsSection'

const testExa = vi.hoisted(() => vi.fn())
vi.mock("../../shared/api/client", () => ({ apiClient: { testExaConfig: testExa } }))
afterEach(cleanup)

it('rejects URLs before saving and accepts a replacement key', async () => {
  const onSave = vi.fn().mockResolvedValue({})
  render(<WebSearchSettingsSection integrations={null} editingSection="web-search"
    onEditChange={vi.fn()} saving={false} onSave={onSave} />)
  const input = screen.getByPlaceholderText('Leave blank to keep existing')
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.change(input, { target: { value: ' https://example.org/private' } })
  fireEvent.click(screen.getByText('Save'))
  expect(await screen.findByText(/looks like a URL/)).toBeTruthy()
  expect(onSave).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: 'example-key' } })
  fireEvent.click(screen.getByText('Save'))
  await screen.findByText(/Settings saved successfully/)
  expect(onSave).toHaveBeenCalledWith({ integrations: { exa: expect.objectContaining({ enabled: true, apiKey: 'example-key' }) } })
})

it('tests the saved key without saving or enabling search', async () => {
  testExa.mockResolvedValue({ ok: true, message: 'Connected.' })
  const onSave = vi.fn()
  render(<WebSearchSettingsSection integrations={{ exa: { enabled: false, apiKey: '***' } }} editingSection={null}
    onEditChange={vi.fn()} saving={false} onSave={onSave} />)
  fireEvent.click(screen.getByText('Test Exa connection'))
  expect((await screen.findByRole('status')).textContent).toContain('Web search is disabled')
  expect(testExa).toHaveBeenCalledWith({ baseUrl: 'https://api.exa.ai' })
  expect(onSave).not.toHaveBeenCalled()
})

it('tests unsaved input and clears a rejection after typing', async () => {
  testExa.mockResolvedValue({ ok: false, message: 'Rejected.' })
  render(<WebSearchSettingsSection integrations={null} editingSection="web-search"
    onEditChange={vi.fn()} saving={false} onSave={vi.fn()} />)
  const input = screen.getByPlaceholderText('Leave blank to keep existing')
  fireEvent.change(input, { target: { value: 'new-key' } })
  fireEvent.click(screen.getByText('Test Exa connection'))
  expect((await screen.findByRole('alert')).textContent).toContain('Rejected')
  expect(testExa).toHaveBeenCalledWith({ baseUrl: 'https://api.exa.ai', apiKey: 'new-key' })
  fireEvent.change(input, { target: { value: 'replacement' } })
  expect(screen.queryByRole('alert')).toBeNull()
})
