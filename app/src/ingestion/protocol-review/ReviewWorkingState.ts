import { createContext } from 'react'
import type { SemanticDraftView } from './semanticDraft'
import type { ProtocolEditOp } from '../../event-editor/right-pane/protocol/protocolEditOps'

export interface WorkingReview {
  view: SemanticDraftView
  stage: (ops: ProtocolEditOp[]) => Promise<void>
}

// The open editor owns unsaved values. Chat may stage an edit against the
// observed version, but only the editor's native Save can persist it.
export const ReviewWorkingState = createContext<{
  current: WorkingReview | null
  publish: (review: WorkingReview | null) => void
} | null>(null)
