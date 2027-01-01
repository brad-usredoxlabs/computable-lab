import { useEffect, useMemo, useRef, useState } from 'react'
import type { AiClarificationAnswer, AiClarificationRequest, MaterialJourneyReturn } from '../types/ai'
import { useSurfaceChatSession } from './SurfaceChatSessionContext'
import { readMaterialReturnReceipt } from './materialCreation'

const fallbackDeliveries = new Set<string>()
function wasDelivered(key: string): boolean {
  try { return sessionStorage.getItem(key) === 'delivered' } catch { return fallbackDeliveries.has(key) }
}
function markDelivered(key: string, delivered: boolean) {
  try { if (delivered) sessionStorage.setItem(key, 'delivered'); else sessionStorage.removeItem(key) }
  catch { if (delivered) fallbackDeliveries.add(key); else fallbackDeliveries.delete(key) }
}

/** The return is an accepted answer. The original, ready conversation receives
 * it once; explicit recovery remains available after an interrupted preview. */
export function MaterialResumeButton({ request, onPick, disabled = false, autoResume = false }: {
  request: AiClarificationRequest
  disabled?: boolean
  autoResume?: boolean
  onPick: (answer: AiClarificationAnswer, binding: MaterialJourneyReturn) => void
}) {
  const session = useSurfaceChatSession()
  const raw = new URLSearchParams(window.location.search).get('materialReturn')
  const returned = useMemo<MaterialJourneyReturn | undefined>(() => {
    try { return JSON.parse(raw ?? 'null') ?? undefined } catch { return undefined }
  }, [raw])
  const sourceRequestId = new URLSearchParams(window.location.search).get('materialReturnRequest')
  const matches = Boolean((!sourceRequestId || sourceRequestId === request.id) && returned && request.pendingCheckpoint && returned.checkpoint?.checkpointId === request.pendingCheckpoint.checkpointId &&
    returned.checkpoint.endpoint === request.pendingCheckpoint.endpoint && returned.checkpoint.threadId === request.pendingCheckpoint.threadId && returned.checkpoint.scope === request.pendingCheckpoint.scope)
  const ready = !session || Boolean(session.hasSurface && session.binding.scopeStatus !== 'provisional' && session.binding.endpoint === returned?.checkpoint?.endpoint && session.binding.scope === returned?.checkpoint?.scope && session.session.chat.threadId === returned?.checkpoint?.threadId)
  const key = `cl.material-return:${request.id}:${raw}`
  const [receipt, setReceipt] = useState<Awaited<ReturnType<typeof readMaterialReturnReceipt>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const latestPick = useRef(onPick)
  latestPick.current = onPick
  useEffect(() => {
    setReceipt(null); setError('')
    if (!matches || !returned) return
    let active = true
    readMaterialReturnReceipt(returned).then(value => { if (active) setReceipt(value) })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : String(cause)) })
    return () => { active = false }
  }, [matches, returned])
  useEffect(() => {
    if (!matches || !receipt || !autoResume || disabled || !ready || wasDelivered(key)) return
    const timer = window.setTimeout(() => {
      if (wasDelivered(key)) return
      markDelivered(key, true)
      try { latestPick.current({ requestId: request.id, label: receipt.label, ref: receipt.ref }, receipt.binding) }
      catch (cause) { markDelivered(key, false); setError(cause instanceof Error ? cause.message : String(cause)) }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [matches, receipt, autoResume, disabled, ready, key, request.id])
  if (!matches || !returned) return null
  async function preview() {
    if (busy || disabled || !ready) return
    setBusy(true); setError('')
    try {
      const current = await readMaterialReturnReceipt(returned!)
      setReceipt(current)
      markDelivered(key, true)
      latestPick.current({ requestId: request.id, label: current.label, ref: current.ref }, current.binding)
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  return <section className="material-return-receipt" aria-label="Material returned to conversation">
    {receipt ? <p role="status">Selected material: <strong>{receipt.label}</strong>. <a href={`/record/${encodeURIComponent(receipt.ref.id)}`}>Saved record</a></p>
      : !error && <p role="status">Checking the selected material…</p>}
    <button type="button" disabled={busy || disabled || !ready} onClick={() => void preview()}>Preview original instruction</button>
    {error && <p role="alert">{error}</p>}
  </section>
}
