import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { request } from '../api/client'
import { useMoveReview } from './useMoveReview'

vi.mock('../api/client', () => ({request: vi.fn()}))

it('blocks until validated, ignores superseded checks and shows the server conflict', async () => {
  let finish!: (value: unknown) => void
  vi.mocked(request).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    .mockResolvedValueOnce({ conflict: 'Missing rule' }).mockResolvedValueOnce({ conflict: null })
  const { result, rerender } = renderHook((id: number) => useMoveReview(id ? { id } : undefined), {initialProps: 1})
  expect(result.current).toMatch(/Checking/)
  rerender(2)
  await waitFor(() => expect(result.current).toBe('Missing rule'))
  await act(async () => finish({ conflict: null }))
  expect(result.current).toBe('Missing rule')
  rerender(3)
  expect(result.current).toMatch(/Checking/)
  await waitFor(() => expect(result.current).toBeUndefined())
  rerender(0)
  expect(request).toHaveBeenCalledTimes(3)
})
