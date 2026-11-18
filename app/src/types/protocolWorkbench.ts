export interface ProtocolBranchDraft extends Record<string, unknown> {
  title?: string
  steps: Array<Record<string, unknown> & { stepId: string; label?: string }>
}
export interface ProtocolSourceResource {
  id: string
  label: string
  sourceText: string
  provenance: { pageStart: number; pageEnd?: number }
}
export interface ProtocolBranchQuestion {
  axisId: string
  question: string
  evidence?: Array<{ quote: string; page?: number }>
  conditions: Array<{ id: string; label?: string; then_stepIds?: string[] }>
}
export interface ProtocolAuthoringState {
  sourceId: string
  sourceToken: string
  phase: 'extracting' | 'choosing' | 'drafting' | 'review' | 'failed'
  choices: Record<string, string>
  candidateId?: string
  familyDraftId?: string
  error?: string
  edited?: boolean
}
export interface ProtocolAuthoringView {
  token: string
  sourceToken: string
  source: { id: string; title: string }
  authoring?: ProtocolAuthoringState
  questions: ProtocolBranchQuestion[]
  sourceContext?: Array<{ page: number; text: string }>
  choices: Record<string, string>
  family: ProtocolBranchDraft | null
  candidate: { steps: unknown[] } | null
  complete: boolean
  stale: boolean
  preview: {
    draft: ProtocolBranchDraft
    sourceSteps: Array<{ id: string; sourceText: string; provenance: { pageStart: number } }>
    materials: ProtocolSourceResource[]
    equipment: ProtocolSourceResource[]
    labware: ProtocolSourceResource[]
  } | null
}
export interface ProtocolAuthoringRequest {
  operation: 'extract' | 'choose' | 'draft' | 'edit'
  sourceId: string
  sourceToken: string
  expectedToken: string
  choices?: Record<string, string>
  draft?: ProtocolBranchDraft
}
