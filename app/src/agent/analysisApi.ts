import { v4 as uuidv4 } from 'uuid'
import { API_BASE, getCurrentUserId, getSessionToken } from '../shared/api/base'

export const tabKey = 'cl.pi.tab.' + (getCurrentUserId() ?? 'anonymous')
export function piTab() {
  const key = sessionStorage.getItem(tabKey) || uuidv4()
  sessionStorage.setItem(tabKey, key)
  return key
}
export async function analysisApi<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(API_BASE + '/pi/chat', {
    method: 'POST',
    headers: {
      'x-cl-session': getSessionToken() ?? '',
      'x-pi-web': '1',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ action: 'analysis', id: piTab(), analysis: { op, ...args } }),
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.message || 'Analysis unavailable.')
  return result
}
export type Cell = string | number | boolean | null
export type Table = { name: string; columns: string[]; data: Cell[][] }
export type Figure =
  | { type: 'image'; png: string; svg: string }
  | {
      type: 'plotly'
      title: string
      x: string
      y: string
      xlog: boolean
      ylog: boolean
      traces: { type: 'scatter' | 'bar'; name: string; mode?: string; x: Cell[]; y: Cell[] }[]
    }
export interface Summary {
  id: string
  title: string
  created: number
  saved: boolean
}
export interface Analysis extends Summary {
  digest: string
  elapsed: number
  runId?: string
  parent?: string
  figures: Figure[]
  tables: Table[]
  log: string
  code: string
  inputs: { origin?: 'upload'; id: string; revision: string; rows: Record<string, Cell>[] }[]
  environment: { python: string; packages: string[]; lock: string; runner: string }
}
