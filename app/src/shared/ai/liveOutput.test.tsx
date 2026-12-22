import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { appendLiveOutput, clearLiveOutput, LiveModelOutput } from './liveOutput'
afterEach(() => {
  cleanup()
  clearLiveOutput()
  vi.useRealTimers()
})
it('renders only the active stream as plain text and retains it after completion until the next request', () => {
  vi.useFakeTimers()
  const view = render(<LiveModelOutput id="one" streaming />)
  act(() => {
    appendLiveOutput('two', 'other')
    appendLiveOutput('one', 'Example ')
    appendLiveOutput('one', '<b>fragment</b>')
    vi.advanceTimersByTime(150)
  })
  expect(screen.getByText('Example <b>fragment</b>')).toBeVisible()
  expect(screen.queryByText('other')).toBeNull()
  view.rerender(<LiveModelOutput id="one" streaming={false} />)
  expect(screen.getByText(/until next message/)).toBeVisible()
  expect(screen.getByText(/fragment/)).toBeVisible()
  act(() => clearLiveOutput())
  expect(screen.queryByText(/fragment/)).toBeNull()
})
