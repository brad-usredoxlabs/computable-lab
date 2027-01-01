import { useEffect, useState, useRef, type Dispatch, type SetStateAction } from 'react'
import { getCurrentUserId } from '../shared/api/base'
import {useCreationFields} from './CreationFieldsContext'

/** A form draft contains unaccepted input. Scope it to the logged-in user
 * and the creation attempt so reopening a door restores that same edit. */
export function useCreationField<T>(attempt: string | undefined, field: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const durable=useCreationFields(),fieldKey=attempt+'.'+field,pending=useRef(0),fallbackValue=useRef<T>(undefined as T)
  const key = attempt ? `cl.creation.${getCurrentUserId() ?? 'default'}.${attempt}.${field}` : undefined
  const [value, setValue] = useState<T>(() => {
    const fallback = typeof initial === 'function' ? (initial as () => T)() : initial
    fallbackValue.current=fallback
    if(durable)return Object.prototype.hasOwnProperty.call(durable.values,fieldKey)?durable.values[fieldKey] as T:fallback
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
  const [settled,setSettled]=useState(0)
  const current=useRef(value);current.current=value
  const remote=durable?.values[fieldKey],remoteKey=JSON.stringify(remote)
  useEffect(()=>{const next=remote===undefined?fallbackValue.current:remote as T;if(durable&&!pending.current&&JSON.stringify(current.current)!==JSON.stringify(next)){current.current=next;setValue(next)}},[durable,remoteKey,settled])
  useEffect(() => {
    if (!key||durable) return
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // Browser storage can be unavailable. Server writes still use the
      // durable attempt identity and are checked again when the door reopens.
    }
  }, [key, value,durable])
  const change:Dispatch<SetStateAction<T>>=update=>{
    const next=typeof update==='function'?(update as (previous:T)=>T)(current.current):update;if(Object.is(next,current.current)||durable&&JSON.stringify(next)===JSON.stringify(current.current))return;current.current=next;setValue(next)
    if(durable){pending.current++;void durable.change(fieldKey,next).catch(()=>{}).finally(()=>{pending.current--;setSettled(value=>value+1)})}
  }
  return [value, durable?change:setValue]
}
