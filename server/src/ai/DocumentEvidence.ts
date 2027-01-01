// Server-only key. Browser-provided context cannot impersonate a library read.
export const documentEvidence = Symbol('documentEvidence')
export interface DocumentEvidence {
  status: 'available' | 'partial' | 'unavailable'
  total?: number
  inventoryAnswer?: string
  documents: {
    recordId: string
    title: string
    passages: { citationId: string; page?: number; excerpt: string }[]
  }[]
}
