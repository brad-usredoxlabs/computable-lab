import { API_BASE, getCurrentUserId, getSessionToken } from '../shared/api/base'
export function headers() {
  const token = getSessionToken(),
    actor = getCurrentUserId()
  return { ...(token ? { 'x-cl-session': token } : {}), ...(actor ? { 'x-user-id': actor } : {}) }
}
export type Entry = {
  id: string
  recordId: string
  kind: string
  title: string
  documentType: string
  family: string
  tags: string[]
  identifier: string
  author: string
  version: string
  revision: string
  status: string
  collections: string[]
  attachmentId?: string
}
export type Collection = { id: string; title: string; members: string[]; purpose: string }
export async function query<T>(source: string, signal: AbortSignal) {
  const response = await fetch(API_BASE + '/cll/query', {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: source + ';', limit: 100 }),
    signal,
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.message || 'Library unavailable')
  return result as { rows: T[]; partial?: boolean; hint?: { nextOffset?: number } }
}
export async function all<T>(source: string, signal: AbortSignal) {
  const rows: T[] = []
  let offset = 0
  for (;;) {
    const result = await query<T>(source + ' OFFSET ' + offset, signal)
    rows.push(...result.rows)
    const next = result.hint?.nextOffset
    if (!next || next <= offset) return rows
    offset = next
  }
}
