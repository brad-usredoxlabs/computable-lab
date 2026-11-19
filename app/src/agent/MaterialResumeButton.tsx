import { useState } from 'react'
import type { AiClarificationAnswer, AiClarificationRequest, MaterialJourneyReturn } from '../types/ai'
import { materialReturnBinding } from './materialCreation'

export function MaterialResumeButton({ request, onPick, disabled = false }: {
  request: AiClarificationRequest
  disabled?: boolean
  onPick: (answer: AiClarificationAnswer, binding: MaterialJourneyReturn) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  let returned: MaterialJourneyReturn | undefined
  try { returned = JSON.parse(new URLSearchParams(window.location.search).get('materialReturn') ?? 'null') ?? undefined } catch { /* No valid return. */ }
  if (!returned || !request.pendingCheckpoint || returned.checkpoint?.checkpointId !== request.pendingCheckpoint.checkpointId ||
      returned.checkpoint.endpoint !== request.pendingCheckpoint.endpoint || returned.checkpoint.threadId !== request.pendingCheckpoint.threadId || returned.checkpoint.scope !== request.pendingCheckpoint.scope) return null
  const preview = async () => {
    if (busy) return
    setBusy(true); setError('')
    try {
      const binding = await materialReturnBinding(request.pendingCheckpoint!, returned!.materialId, returned!.productId, returned!.preparation)
      if (binding.materialRevision !== returned!.materialRevision || binding.productRevision !== returned!.productRevision || JSON.stringify(binding.preparation)!==JSON.stringify(returned!.preparation))
        throw new Error('The material or product changed. Reopen the creation request to review the saved records.')
      onPick({ requestId: request.id, label: request.absence?.mention ?? request.query ?? binding.materialId,
        ref: { kind: 'record', type: binding.preparation ? 'material-instance' : binding.productId ? 'vendor-product' : 'material', id: binding.preparation?.instanceId ?? binding.productId ?? binding.materialId } }, binding)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause)); setBusy(false)
    }
  }
  return <div>
    <button type="button" disabled={busy || disabled} onClick={() => void preview()}>Preview original instruction</button>
    {error && <p role="alert">{error}</p>}
  </div>
}
