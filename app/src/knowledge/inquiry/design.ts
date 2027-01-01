export interface DesignScope {
  studyId: string
  expectedSha: string
  experimentId: string
  experimentSha: string
}

export interface DesignDraft {
  title: string
  overview: string
  choices: Array<{ id: string; sha: string; reason: string }>
}

export interface DesignCatalog {
  sources: Array<{ id: string; title: string; kind: string; field: string; excerpt: string; sha: string }>
  designs: Array<{ id: string; title: string; status: string }>
  partial: boolean
  canDraft: boolean
  draft?: DesignDraft
  suggestionId?: string
  model?: string
}

export interface DesignBasis {
  experimentRevisionId: string
  questionId: string
  gapId: string
  intentId: string
  sources: Array<{ id: string; sha: string; revisionId: string; field: string; reason: string }>
  model?: string
  edited?: boolean
}
