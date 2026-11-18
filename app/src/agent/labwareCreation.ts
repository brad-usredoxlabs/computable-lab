import { v5 as uuidv5 } from 'uuid'
import { recordRevision, type RecordEnvelope } from '../types/kernel'
import { apiClient } from '../shared/api/client'
import { ApiError } from '../shared/api/errors'

export function labwareCreationRequest(mention: string, turn: string, slot: string): string {
  return uuidv5(JSON.stringify(['computable-lab/labware', turn, slot, mention]), uuidv5.URL)
}

export function labwareCreationIds(attempt: string) {
  const suffix = attempt.replace(/-/g, '').toUpperCase()
  return { definitionId: `LW-${suffix}`, productId: `VPR-${suffix}` }
}

/** Only return to a local run or editor route. Link targets can also be reopened from history. */
export function labwareOriginRoute(input: string | null): string | null {
  if (!input) return null
  try {
    const url = new URL(input, window.location.origin)
    if (url.origin === window.location.origin && /^\/(runs|event-editor|labware-editor)(?:\/|$)/.test(url.pathname))
      return url.pathname + url.search + url.hash
  } catch { /* An incomplete origin leaves the saved records accessible. */ }
  return null
}

/** The saved turn and slot identify one creation attempt across tabs and reloads. */
export function labwareCreateHref(mention: string, turn: string, slot: string): string {
  const attempt = labwareCreationRequest(mention, turn, slot)
  const origin = labwareOriginRoute(window.location.href)
  const path = `/lab/labware/new?prefillName=${encodeURIComponent(mention)}&creationRequest=${attempt}`
  return origin ? `${path}&returnTo=${encodeURIComponent(origin)}` : path
}

async function findCreatedRecord(id: string): Promise<RecordEnvelope | null> {
  try {
    return await apiClient.getRecord(id)
  } catch (error) {
    if (ApiError.isApiError(error) && error.status === 404) return null
    throw error
  }
}

export async function readLabwareCreation(attempt: string) {
  const { definitionId, productId } = labwareCreationIds(attempt)
  const [definition, product] = await Promise.all([findCreatedRecord(definitionId), findCreatedRecord(productId)])
  if (definition && (definition.recordId !== definitionId || definition.payload.kind !== 'labware-definition'))
    throw new Error('The saved record has a different definition identity.')
  if (product) {
    const ref = product.payload.labware_definition_ref as { kind?: string; id?: string } | undefined
    if (!definition || product.recordId !== productId || product.payload.kind !== 'vendor-product' || ref?.kind !== 'record' || ref.id !== definitionId)
      throw new Error('The saved product and definition no longer match. Review the saved records before continuing.')
  }
  return { definition, product }
}

export function labwareReturnHref(origin: string, attempt: string, definition: RecordEnvelope, product: RecordEnvelope | null) {
  const url = new URL(origin, window.location.origin)
  const definitionRevision = recordRevision(definition)
  const productRevision = product && recordRevision(product)
  if (definitionRevision && productRevision) {
    url.searchParams.set('labwareReturn', attempt)
    url.searchParams.set('definitionRevision', definitionRevision)
    url.searchParams.set('productRevision', productRevision)
  }
  return url.pathname + url.search + url.hash
}
