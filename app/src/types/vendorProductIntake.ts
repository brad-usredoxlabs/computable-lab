import type { OntologyRef } from '../shared/ref'
export interface ProductFact {
  id: string; field: string; value: string | number; unit?: string
  evidence: { sourceId: string; page: number; quote: string }
}
export interface ProductIntakePolicy {
  fields: Record<string, { label: string; target: string; path: string; type: string; required?: boolean; unit?: string; sourceUnitScales?: Record<string, number> }>
  ontologyRoles: Array<{ id: string; label: string; ontologies: string[]; prefixes: string[]; relationship?: 'identity' | 'origin' | 'classification' | 'association' }>
  source: { documentRoles: Array<{kind: string; pattern: string; label?: string; target?: string}>; maxBytes: number }
  journey?: {selectionAuthorizesIntake: boolean}
}
export interface ProductSource {
  id: string; title: string; url?: string; documentKind: string; mediaType: string; sha256: string | null
  engine?: string; providedBy?: string; retrievalMethod?: string
  dataRefId?: string; pages: Array<{ pageNumber: number; text: string }>
}
export interface ProductExtraction {
  dirty?: boolean
  requiresReview?: boolean
  extractionId: string; candidate: { facts: ProductFact[]; warnings: string[] }
  sources: ProductSource[]; warnings: string[]; policy: ProductIntakePolicy
  suggestedMappings?: ProductReview['mappings']
  ontologyLinks?: ProductReview['ontologyLinks']
  compiled?: ProductCompiled
}
export interface ProductReview {
  operation: 'ingest-vendor-product'; extractionId: string
  mappings: Array<{factId: string; field: string | null; value: string | number}>
  ontologyLinks: Array<{role: string; ref: OntologyRef}>
}
export interface ProductAccepted { materialId: string; productId?: string; label: string; intakeKind?: 'material' | 'product'; missingProductFields?: string[] }
export interface ProductCompiled {
  draftId: string; revision: number; reviewHash: string; canAccept: boolean
  diagnostics: Array<{message: string}>; result: ProductAccepted & { reusedMaterial?: boolean; updatedProduct?: boolean }
}
