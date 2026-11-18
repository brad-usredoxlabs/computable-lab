import { apiClient } from '../shared/api/client'
import type { JourneyCheckpointRef, MaterialJourneyReturn } from '../types/ai'
import { recordRevision } from '../types/kernel'
import { labwareOriginRoute } from './labwareCreation'

/** Read both committed layers; a label or the create response is not a receipt. */
export async function materialReturnBinding(checkpoint: JourneyCheckpointRef, materialId: string, productId?: string): Promise<MaterialJourneyReturn> {
  const material = await apiClient.getRecord(materialId)
  const product = productId ? await apiClient.getRecord(productId) : null
  const materialRevision = recordRevision(material)
  const productRevision = product && recordRevision(product)
  const productMaterial = product?.payload.material_ref as { kind?: string; id?: string } | undefined
  if (material.payload.kind !== 'material' || !materialRevision ||
      (productId && (!product || product.payload.kind !== 'vendor-product' || !productRevision || productMaterial?.kind !== 'record' || productMaterial.id !== materialId)))
    throw new Error('The saved material and product do not match. Review their records before returning.')
  return { checkpoint, materialId, materialRevision, ...(product && productRevision ? { productId: product.recordId, productRevision } : {}) }
}

export function materialReturnHref(origin: string, binding: MaterialJourneyReturn): string {
  const route = labwareOriginRoute(origin)
  if (!route) throw new Error('The original editor route is unavailable. The saved material is still in the library.')
  const url = new URL(route, window.location.origin)
  url.searchParams.set('materialReturn', JSON.stringify(binding))
  return url.pathname + url.search + url.hash
}

export function materialJourneyCheckpoint(params: URLSearchParams): JourneyCheckpointRef | undefined {
  try {
    const ref = JSON.parse(params.get('pendingCheckpoint') ?? 'null') as JourneyCheckpointRef | null
    if (ref && typeof ref.checkpointId === 'string' && typeof ref.endpoint === 'string' && typeof ref.threadId === 'string' &&
        (ref.scope === undefined || typeof ref.scope === 'string')) return ref
  } catch { /* An ordinary library create has no interrupted instruction. */ }
  return undefined
}
