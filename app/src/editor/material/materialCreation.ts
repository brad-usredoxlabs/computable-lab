import { apiClient } from '../../shared/api/client'
import { ApiError } from '../../shared/api/errors'
import type { OntologyRef, RecordRef } from '../../shared/ref'
import { MATERIAL_SCHEMA_ID, inferDomainFromNamespace } from '../../types/material'

/** Keep the existing ontology-backed builder's identity across entry points. */
export function ontologyMaterialId(ref: OntologyRef): string {
  const seed = `${ref.namespace}-${ref.id}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28)
  if (!seed) throw new Error('Choose an ontology term before accepting the material.')
  return `MAT-${seed}`
}

/** Reuse one verified local concept. A search hit alone, a partial name or
 * competing identities must never silently choose a scientific ingredient. */
export async function findSavedMaterial(query: string, ontology?: OntologyRef): Promise<RecordRef | null> {
  if (!query.trim() && !ontology?.id) return null
  const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')
  const result = await apiClient.searchMaterials({ q: ontology?.id ?? query.trim(), category: 'concept-only', limit: 100 })
  const records = await Promise.all(result.items.filter(item => item.kind === 'material').map(item => apiClient.getRecord(item.recordId)))
  const matches = records.filter(record => {
    if (record.payload.kind !== 'material') return false
    if (ontology) return Array.isArray(record.payload.class) && record.payload.class.some(ref =>
      ref?.kind === 'ontology' && ref.id === ontology.id && typeof ref.namespace === 'string' && normalize(ref.namespace) === normalize(ontology.namespace))
    const synonyms = Array.isArray(record.payload.synonyms) ? record.payload.synonyms : []
    return [record.payload.name, ...synonyms].some(name => typeof name === 'string' && normalize(name) === normalize(query))
  })
  if (matches.length !== 1) return null
  const saved = matches[0]!
  return { kind: 'record', type: 'material', id: saved.recordId, label: String(saved.payload.name ?? saved.recordId) }
}

export async function ensureOntologyMaterial(ref: OntologyRef): Promise<RecordRef> {
  const id = ontologyMaterialId(ref)
  const existing = await apiClient.getRecord(id).catch(error => {
    if (ApiError.isApiError(error) && error.status === 404) return null
    throw error
  })
  if (existing) {
    const classes = existing.payload.class
    if (existing.payload.kind !== 'material' || !Array.isArray(classes) ||
        !classes.some(item => item.kind === 'ontology' && item.namespace === ref.namespace && item.id === ref.id))
      throw new Error('The saved material has a different ontology identity. Review that record before continuing.')
  } else {
    await apiClient.createRecord(MATERIAL_SCHEMA_ID, {
      kind: 'material', id, name: ref.label, domain: inferDomainFromNamespace(ref.namespace), class: [ref],
    })
  }
  return { kind: 'record', id, type: 'material', label: ref.label }
}

/** Explicit identity acceptance teaches the lab's own spelling, through the
 * ordinary authorized record writer. Never use the edited search query here. */
export async function rememberMaterialSpelling(recordId: string, spelling: string): Promise<void> {
  const alias = spelling.trim()
  if (!alias) return
  const saved = await apiClient.getRecord(recordId)
  const synonyms = Array.isArray(saved.payload.synonyms) ? saved.payload.synonyms : []
  const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')
  if ([saved.payload.name, ...synonyms].some(value => typeof value === 'string' && normalize(value) === normalize(alias))) return
  const revision = saved.meta?.contentSha ?? saved.meta?.commitSha
  if (!revision) throw new Error('The material has no saved revision. Review its record before remembering this name.')
  await apiClient.updateRecord(recordId, { ...saved.payload, synonyms: [...synonyms, alias] }, {
    expectedSha: revision, message: `Remember accepted material name "${alias}"`,
  })
}
