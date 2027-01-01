export const labels = {
  question: 'Research question',
  hypothesis: 'Hypothesis',
  prediction: 'Prediction',
  observation: 'Observation',
  interpretation: 'Interpretation',
  gap: 'Open question',
  decision: 'Decision',
  intent: 'Next investigation',
} as const

export const bearings = ['supports', 'challenges', 'qualifies', 'inconclusive'] as const
export type EntryType = keyof typeof labels
export interface Statement {
  id: string
  type: EntryType
  text: string
  questionId?: string
  basis?: string[]
  revises?: string
  rationale?: string
  limitations?: string[]
  uncertainty?: string
  occurredOn?: string
  assessment?: { hypothesisId: string; bearing: typeof bearings[number] }
  outcome?: Array<{ recordId: string; kind: string; sha: string; revisionId?: string }>
  source?: { recordId: string; sha: string }
}
export interface Proposal {
  observationId?: string
  draft: Statement
  model: string
  sha: string
}
export interface Entry extends Statement {
  aiReview?: { model: string; edited: boolean; projectSha: string }
  recordedBy: string
  recordedAt: string
}

// Array order is the server's append order. A retrospective observation never
// changes an earlier view, even if its occurrence date precedes that view.
export function projectHistory(entries: Entry[], selected: string, through = '') {
  const questions = entries.filter(e => e.type === 'question')
  const question = questions.find(e => e.id === selected) ?? questions[questions.length - 1]
  const line = question ? entries.filter(e => e.id === question.id || e.questionId === question.id) : []
  const index = line.findIndex(e => e.id === through)
  const visible = index < 0 ? line : line.slice(0, index + 1)
  const byId = new Map(visible.map(e => [e.id, e]))
  const replaced = new Set(visible.map(e => e.revises))
  const hypotheses = visible.filter(e => e.type === 'hypothesis' && !replaced.has(e.id))
  const latest = (type: EntryType) => visible.filter(e => e.type === type).pop()
  const dependents = new Map<string, Entry[]>()
  for (const e of visible) {
    for (const id of new Set([e.revises, e.assessment?.hypothesisId, ...(e.basis ?? [])])) {
      if (id && byId.has(id)) dependents.set(id, [...(dependents.get(id) ?? []), e])
    }
  }
  return { questions, question, line, visible, byId, dependents, hypotheses,
    decision: latest('decision'), intent: latest('intent'), gap: latest('gap') }
}
export type HistoryView = ReturnType<typeof projectHistory>
