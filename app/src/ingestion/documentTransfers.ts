import { useSyncExternalStore } from 'react'
import { getCurrentUserId, getSessionToken } from '../shared/api/base'
import { request } from '../shared/api/client'

type Transfer = {
  id: string
  policy?: string
  file: File
  state: 'Queued' | 'Uploading' | 'Failed'
  issue?: string
  retry?: boolean
}
type Pending = { policy?: string; id: string; file: File; scope: string; created: number }
const listeners = new Set<() => void>()
let rows: Transfer[] = []
let running = false
const identity = () => JSON.stringify([getCurrentUserId(), getSessionToken()])
let owner = identity()
function publish(next: Transfer[]) {
  rows = next
  listeners.forEach((fn) => fn())
}
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function useTransfers() {
  return useSyncExternalStore(subscribe, () => rows)
}
export const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, '0')).join('')

// Pending files survive a reload in this tab when browser storage is available.
// Never persist the session credential alongside a file.
async function pendingStore(action: (store: IDBObjectStore) => void) {
  if (typeof indexedDB === 'undefined') return
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open('cl-document-transfers', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('pending', { keyPath: 'id' })
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('pending', 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      action(tx.objectStore('pending'))
    })
  } finally {
    db.close()
  }
}
function tabScope() {
  const key = 'cl.uploadTab'
  let tab = sessionStorage.getItem(key)
  if (!tab) {
    tab = randomId()
    sessionStorage.setItem(key, tab)
  }
  return JSON.stringify([tab, getCurrentUserId(), !!getSessionToken()])
}
let restored = false
export function resumeTransfers() {
  if (owner !== identity()) {
    owner = identity()
    publish([])
    restored = false
  }
  if (restored) return
  restored = true
  const current = owner
  void pendingStore((store) => {
    const cursor = store.openCursor()
    cursor.onsuccess = () => {
      const c = cursor.result
      if (!c) return
      const item = c.value as Pending
      if (item.created < Date.now() - 86400000) c.delete()
      else if (current === identity() && item.scope === tabScope() && !rows.some((r) => r.id === item.id)) {
        publish([...rows, { id: item.id, file: item.file, policy: item.policy ?? 'automatic', state: 'Queued' }])
        void pump()
      }
      c.continue()
    }
  }).catch(() => {})
}
function remove(id: string) {
  publish(rows.filter((r) => r.id !== id))
  void pendingStore((s) => s.delete(id)).catch(() => {})
}
export function dismiss(id: string) {
  remove(id)
}
export function retry(id: string) {
  publish(rows.map((r) => (r.id === id ? { ...r, state: 'Queued' } : r)))
  void pump()
}
export function enqueue(files: File[], policy = 'automatic', ids?:string[]) {
  resumeTransfers()
  const additions = files.map((file,index): Transfer => {
    const id = ids?.[index]??randomId()
    const issue = !file.size
      ? 'This file is empty.'
      : file.size > 128 * 1024 * 1024
        ? 'Choose a file up to 128 MiB.'
        : ''
    if (issue) return { id, file, policy, state: 'Failed', issue }
    return { id, file, policy, state: 'Queued' }
  })
  publish([...rows, ...additions])
  const current = owner
  void pendingStore((store) => {
    if (current !== identity()) return
    for (const item of additions)
      if (item.state === 'Queued')
        store.put({ policy, id: item.id, file: item.file, scope: tabScope(), created: Date.now() })
  }).catch(() => {})
  void pump()
}
// The transport belongs to the application. Closing the Documents view only
// unsubscribes its UI. One binary request at a time bounds client memory.
async function pump() {
  if (running) return
  running = true
  try {
    while (owner === identity()) {
      const item = rows.find((r) => r.state === 'Queued')
      if (!item) return
      const { id, file } = item
      publish(rows.map((r) => (r === item ? { ...item, state: 'Uploading' } : r)))
      try {
        await request('/documents/uploads', {
          method: 'POST',
          body: file,
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-upload-id': id,
            'x-mining-policy': item.policy ?? 'automatic',
            'x-file-name': encodeURIComponent(file.name),
          },
        })
        remove(id)
      } catch (error) {
        publish(
          rows.map((r) =>
            r.id === id
              ? {
                  ...r,
                  state: 'Failed',
                  retry: true,
                  issue: error instanceof Error ? error.message : 'Transfer failed.',
                }
              : r,
          ),
        )
      }
    }
  } finally {
    running = false
  }
}
