import { object } from '../../revisions/RecordRevisionService.js'

// Generic tools have no use or model-processing grant. These records must go
// through the purpose-aware passage reader, even for a user who can open them.
const restricted = new Set([
  'controlled-document',
  'paper-source-review',
  'paper-source',
  'vendor-pdf',
  'library-document',
  'library-collection',
  'signature',
  'audit-event',
])
export function genericCandidate(record: {
  recordId: string
  kind?: string
  payload?: unknown
  schemaId?: string
}) {
  const p = object(record.payload)
  const kind = String(p.kind ?? record.kind)
  if (kind === 'record-revision') {
    if (!p.snapshot) return false
    return genericCandidate({ recordId: String(p.sourceRecordId), payload: p.snapshot })
  }
  return (
    !restricted.has(kind) &&
    !record.recordId.startsWith('DOC-') &&
    !record.recordId.startsWith('LIB-') &&
    !record.recordId.startsWith('ATT-')
  )
}
