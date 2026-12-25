import { useEffect, useState } from 'react'
import { request } from '../api/client'

export function useMoveReview(graph?: object) {
  const body = graph && JSON.stringify(graph)
  const [review, setReview] = useState<{ body: string; conflict: string | null }>()
  useEffect(() => {
    if (!body) {
      setReview(undefined)
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    request<{ conflict: string | null }>('/workspace/validate-moves', { method: 'POST', body, signal })
      .then(({ conflict }) => {
        if (!signal.aborted) setReview({ body, conflict })
      })
      .catch(error => {
        if (!signal.aborted) setReview({ body, conflict: 'Could not check workspace moves. ' + String(error) })
      })
    return () => controller.abort()
  }, [body])
  if (!body) return undefined
  return review?.body === body ? review.conflict ?? undefined : 'Checking workspace moves…'
}
