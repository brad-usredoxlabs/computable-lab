import { labwareDefinitionRecordToEditorLabware, type LabwareProductBinding, type LabwareDefinitionRecordPayload } from '../types/labware'
import { recordRevision } from '../types/kernel'
import { useEffect, useState } from 'react'
import type { AiClarificationAnswer, AiClarificationRequest } from '../types/ai'
import { appliedLabwareGraph, labwareCreationRequest, readLabwareCreation } from './labwareCreation'

/** The matching original clarification owns both the return and recovery of
 * an interrupted placement. Read saved records before previewing or declaring completion. */
export function LabwareResumeButton({ request, turnId, onPick, recover = false, refreshToken = 0 }: {
  request: AiClarificationRequest
  turnId: string
  onPick: (answer: AiClarificationAnswer, binding: LabwareProductBinding) => void
  recover?: boolean
  refreshToken?: number
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [appliedGraph, setAppliedGraph] = useState<string | null>(null)
  const params = new URLSearchParams(window.location.search)
  const attempt = request.absence && labwareCreationRequest(request.absence.mention, turnId, request.id)
  const matchesReturn = Boolean(attempt && params.get('labwareReturn') === attempt)
  useEffect(() => {
    if (!matchesReturn || !attempt || !recover) return
    let active = true
    appliedLabwareGraph(attempt, request.pendingCheckpoint).then(graph => { if (active) setAppliedGraph(graph) })
      .catch(() => { /* A failed read never declares the placement applied. Preview rechecks its dependencies. */ })
    return () => { active = false }
  }, [attempt, matchesReturn, recover, refreshToken, request.pendingCheckpoint])
  if (!matchesReturn || !attempt) return null
  if (appliedGraph) return <a href={`/record/${encodeURIComponent(appliedGraph)}`}>Placement already applied</a>

  const preview = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const graph = recover && await appliedLabwareGraph(attempt, request.pendingCheckpoint)
      if (graph) { setAppliedGraph(graph); return }
      const { definition, product } = await readLabwareCreation(attempt)
      const definitionRevision = definition && recordRevision(definition)
      const productRevision = product && recordRevision(product)
      if (!definition || !product || !productRevision || !definitionRevision ||
          definitionRevision !== params.get('definitionRevision') || productRevision !== params.get('productRevision')) {
        throw new Error('The product or definition changed. Reopen the creation request and review the saved records.')
      }
      if (!labwareDefinitionRecordToEditorLabware(definition.payload as unknown as LabwareDefinitionRecordPayload, definition.recordId)) {
        throw new Error('The saved definition needs a complete well layout before placement. Complete its topology and reopen this creation request.')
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
    <button type="button" disabled={busy} onClick={() => void preview()}>{recover ? 'Recover placement preview' : 'Preview original instruction'}</button>
    {error && <p role="alert">{error}</p>}
  </div>
}
