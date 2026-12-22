import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { appendLiveOutput, clearLiveOutput, LiveModelOutput } from './liveOutput'
afterEach(() => {
  cleanup()
  clearLiveOutput('one')
  clearLiveOutput('two')
  vi.useRealTimers()
})
it('renders only the active stream as plain text and clears it on completion', () => {
  vi.useFakeTimers()
  render(<LiveModelOutput id="one" />)
  act(() => {
    appendLiveOutput('two', 'other')
    appendLiveOutput('one', 'Example ')
    appendLiveOutput('one', '<b>fragment</b>')
    vi.advanceTimersByTime(150)
  })
  expect(screen.getByText('Example <b>fragment</b>')).toBeVisible()
  expect(screen.queryByText('other')).toBeNull()
  act(() => clearLiveOutput('one'))
  expect(screen.queryByText(/fragment/)).toBeNull()
})
