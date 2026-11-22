import { request } from './client'
import { API_BASE, getCurrentUserId, getSessionToken } from './base'
import type { ProductAccepted, ProductCompiled, ProductExtraction, ProductIntakePolicy, ProductReview } from '../../types/vendorProductIntake'
import type {TaskInteraction} from '../../types/agentTask'

export const vendorProductApi = {
  policy: () => request<ProductIntakePolicy>('/vendor-product-intake/policy'),
  extract: (body: { url: string; title: string; snippet?: string; task?:TaskInteraction; documentUrl?: string; documentKind?: string; priorExtractionId?: string; upload?: {fileName: string; contentBase64: string}; pastedSource?: {text: string; url?: string} }, signal?: AbortSignal) => request<ProductExtraction>('/vendor-product-intake', { method: 'POST', body: JSON.stringify(body), ...(signal ? { signal } : {}) }),
  compile: (intent: ProductReview, prior?: ProductCompiled) => request<ProductCompiled>('/drafts/compile', { method: 'POST', body: JSON.stringify({ adapter: 'vendor-product-ingestion', intent, ...(prior ? { draftId: prior.draftId, revision: prior.revision } : {}) }) }),
  accept: (draft: ProductCompiled) => request<ProductAccepted>('/drafts/accept', { method: 'POST', body: JSON.stringify({ draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash }) }),
  ontology: (query: string, ontologies: string[]) => request<{results: Array<{id: string; label: string; namespace: string; uri: string; description?: string}>}>(`/ontology/search?${new URLSearchParams({q: query, ontologies: ontologies.join(','), limit: '12'})}`),
  async download(sourceId: string, fileName?: string) {
    const headers: Record<string, string> = {}, user = getCurrentUserId(), session = getSessionToken()
    if (user) headers['x-user-id'] = user
    if (session) headers['x-cl-session'] = session
    const response = await fetch(`${API_BASE}/vendor-product-intake/sources/${encodeURIComponent(sourceId)}/content`, { headers })
    if (!response.ok) throw new Error('Stored document is unavailable')
    const disposition = response.headers.get('content-disposition') ?? ''
    const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
    const storedName = encodedName ? decodeURIComponent(encodedName) : disposition.match(/filename="([^"]+)"/i)?.[1]
    const url = URL.createObjectURL(await response.blob()), link = document.createElement('a')
    link.href = url; link.download = fileName ?? storedName ?? sourceId; link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  },
}
