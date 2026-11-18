import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { getCurrentUserId } from '../shared/api/base'

/** A form draft contains unaccepted input. Scope it to the logged-in user
 * and the creation attempt so reopening a door restores that same edit. */
export function useCreationField<T>(attempt: string | undefined, field: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const key = attempt ? `cl.creation.${getCurrentUserId() ?? 'default'}.${attempt}.${field}` : undefined
  const [value, setValue] = useState<T>(() => {
    const fallback = typeof initial === 'function' ? (initial as () => T)() : initial
    if (!key) return fallback
    try {
      const stored = localStorage.getItem(key)
      if (stored === null) return fallback
      const parsed: unknown = JSON.parse(stored)
      if (fallback !== null && typeof parsed !== typeof fallback) return fallback
      if (Array.isArray(fallback) !== Array.isArray(parsed) && fallback !== null) return fallback
      return parsed as T
    } catch {
      return fallback
    }
  })
  useEffect(() => {
    if (!key) return
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // Browser storage can be unavailable. Server writes still use the
      // durable attempt identity and are checked again when the door reopens.
    }
  }, [key, value])
  return [value, setValue]
}
