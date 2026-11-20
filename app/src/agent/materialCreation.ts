import { apiClient } from '../shared/api/client'
import type { JourneyCheckpointRef, MaterialJourneyReturn } from '../types/ai'
import { recordRevision } from '../types/kernel'
import { labwareOriginRoute } from './labwareCreation'

/** Read both committed layers; a label or the create response is not a receipt. */
export async function materialReturnBinding(checkpoint: JourneyCheckpointRef, materialId: string, productId?: string, preparation?: {specId:string; recipeId:string; instanceId:string; derivationId:string},formulation?:{specId:string;recipeId:string}): Promise<MaterialJourneyReturn> {
  const material = await apiClient.getRecord(materialId)
  const product = productId ? await apiClient.getRecord(productId) : null
  const materialRevision = recordRevision(material)
  const productRevision = product && recordRevision(product)
  const productMaterial = product?.payload.material_ref as { kind?: string; id?: string } | undefined
  if (material.payload.kind !== 'material' || !materialRevision ||
      (productId && (!product || product.payload.kind !== 'vendor-product' || !productRevision || productMaterial?.kind !== 'record' || productMaterial.id !== materialId)))
    throw new Error('The saved material and product do not match. Review their records before returning.')
  let savedPreparation: MaterialJourneyReturn['preparation']
  let savedFormulation:MaterialJourneyReturn['formulation']
  if(formulation){const [spec,recipe]=await Promise.all([formulation.specId,formulation.recipeId].map(id=>apiClient.getRecord(id))),specRevision=recordRevision(spec),recipeRevision=recordRevision(recipe);if(spec.payload.kind!=='material-spec'||recipe.payload.kind!=='recipe'||(spec.payload.material_ref as {id?:string})?.id!==materialId||(recipe.payload.output_material_spec_ref as {id?:string})?.id!==spec.recordId||!specRevision||!recipeRevision)throw new Error('The formulation and recipe do not match.');savedFormulation={...formulation,specRevision,recipeRevision}}
  if (preparation) {
    const [spec, recipe, instance, derivation] = await Promise.all([preparation.specId,preparation.recipeId,preparation.instanceId,preparation.derivationId].map(id=>apiClient.getRecord(id)))
    const specRevision=recordRevision(spec),recipeRevision=recordRevision(recipe),instanceRevision=recordRevision(instance),derivationRevision=recordRevision(derivation)
    if(spec.payload.kind!=='material-spec'||recipe.payload.kind!=='recipe'||instance.payload.kind!=='material-instance'||derivation.payload.kind!=='material-derivation'||
      (spec.payload.material_ref as {id?:string})?.id!==materialId||
      (recipe.payload.output_material_spec_ref as {id?:string})?.id!==spec.recordId||
      (instance.payload.material_spec_ref as {id?:string})?.id!==spec.recordId||
      (instance.payload.derivation_ref as {id?:string})?.id!==derivation.recordId||
      !specRevision||!recipeRevision||!instanceRevision||!derivationRevision)throw new Error('The saved stock and formulation do not match. Review their records.')
    savedPreparation={...preparation,specRevision,recipeRevision,instanceRevision,derivationRevision}
  }
  return { checkpoint, materialId, materialRevision, ...(product && productRevision ? { productId: product.recordId, productRevision } : {}), ...(savedPreparation?{preparation:savedPreparation}:{}),...(savedFormulation?{formulation:savedFormulation}:{}) }
}

export function materialReturnHref(origin: string, binding: MaterialJourneyReturn, sourceRequestId?: string): string {
  const route = labwareOriginRoute(origin)
  if (!route) throw new Error('The original editor route is unavailable. The saved material is still in the library.')
  const url = new URL(route, window.location.origin)
  url.searchParams.set('materialReturn', JSON.stringify(binding))
  if (sourceRequestId) url.searchParams.set('materialReturnRequest', sourceRequestId)
  else url.searchParams.delete('materialReturnRequest')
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

/** Read the accepted identity for the dialogue; presentation never substitutes
 * for the checkpoint's committed revisions or the server's restoration checks. */
export async function readMaterialReturnReceipt(returned: MaterialJourneyReturn) {
  const binding = await materialReturnBinding(returned.checkpoint, returned.materialId, returned.productId, returned.preparation,returned.formulation)
  if (binding.materialRevision !== returned.materialRevision || binding.productRevision !== returned.productRevision || JSON.stringify(binding.preparation) !== JSON.stringify(returned.preparation)||JSON.stringify(binding.formulation)!==JSON.stringify(returned.formulation))
    throw new Error('The material or product changed. Reopen the creation request to review the saved records.')
  const id = binding.preparation?.instanceId ?? binding.formulation?.specId ?? binding.productId ?? binding.materialId
  const record = await apiClient.getRecord(id)
  const material = id === binding.materialId ? record : await apiClient.getRecord(binding.materialId)
  const revision = binding.preparation?.instanceRevision ?? binding.formulation?.specRevision ?? binding.productRevision ?? binding.materialRevision
  if (recordRevision(record) !== revision || recordRevision(material) !== binding.materialRevision)
    throw new Error('The selected material changed while returning. Review its saved record again.')
  const name = [record.payload.name, record.payload.label, record.payload.title].find(value => typeof value === 'string' && value.trim()) ?? id
  const terms = Array.isArray(material.payload.class) ? material.payload.class.filter(ref => ref?.kind === 'ontology' && typeof ref.id === 'string').map(ref => ref.id as string) : []
  const label = `${name}${terms.length ? ` (${[...new Set(terms)].join(', ')})` : ''}`
  const answerRef = { kind: 'record' as const, type: binding.preparation ? 'material-instance' : binding.formulation?'material-spec':binding.productId ? 'vendor-product' : 'material', id }
  return { binding, label, ref: answerRef }
}
