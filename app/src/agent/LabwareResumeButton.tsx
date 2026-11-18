import { labwareDefinitionRecordToEditorLabware, type LabwareProductBinding, type LabwareDefinitionRecordPayload } from '../types/labware'
import { recordRevision } from '../types/kernel'
import { useState } from 'react'
import type { AiClarificationAnswer, AiClarificationRequest } from '../types/ai'
import { labwareCreationRequest, readLabwareCreation } from './labwareCreation'

/** The matching, still-unanswered clarification owns the return. Recheck the
 * actual saved records before using the host's normal preview-only answer path. */
export function LabwareResumeButton({ request, turnId, onPick }: {
  request: AiClarificationRequest
  turnId: string
  onPick: (answer: AiClarificationAnswer, binding: LabwareProductBinding) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const params = new URLSearchParams(window.location.search)
  if (!request.absence) return null
  const attempt = labwareCreationRequest(request.absence.mention, turnId, request.id)
  if (params.get('labwareReturn') !== attempt) return null

  const preview = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { definition, product } = await readLabwareCreation(attempt)
      const definitionRevision = definition && recordRevision(definition)
      const productRevision = product && recordRevision(product)
      if (!definition || !product || !productRevision || !definitionRevision ||
          definitionRevision !== params.get('definitionRevision') || productRevision !== params.get('productRevision')) {
        throw new Error('The product or definition changed. Reopen the creation request and review the saved records.')
      }
      if (!labwareDefinitionRecordToEditorLabware(definition.payload as unknown as LabwareDefinitionRecordPayload, definition.recordId)) {
        throw new Error('The saved definition needs placement geometry, including topology and maximum well volume. Complete the definition and reopen this creation request.')
      }
      onPick({ requestId: request.id, label: String(product.payload.name), ref: { kind: 'record', type: 'vendor-product', id: product.recordId } },
        { productId: product.recordId, productRevision, definitionId: definition.recordId, definitionRevision, creationRequest: attempt,
          ...(request.pendingCheckpoint ? { checkpoint: request.pendingCheckpoint } : {}) })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setBusy(false)
    }
  }
  return <div>
    <button type="button" disabled={busy} onClick={() => void preview()}>Preview original instruction</button>
    {error && <p role="alert">{error}</p>}
  </div>
}
