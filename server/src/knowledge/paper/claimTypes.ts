export interface Term {
  id: string;
  surface: string;
  term: string;
  reference?: { id: string; label: string };
}
export interface Binding extends Term {
  role: string;
  members: Term[];
}
export interface Mention {
  bindingId: string;
  start: number;
  end: number;
  text: string;
}
export interface Candidate {
  id: string;
  statement: string;
  sourceStatement: string;
  qualifiers: string[];
  objectId?: string;
  objectType: string;
  phrase: string;
  mentions?: { statement: Mention[]; phrase: Mention[] };
  extractedBindings?: Binding[];
  bindings: Binding[];
  evidenceIds: string[];
  gaps: string[];
  comparison?: string;
  derivation?: { component: string; total: string; value: number };
  broader?: { id: string; statement: string; range: string; relation: 'generalizes'; assertionId: string };
}
export interface PaperEdit {
  operation: string;
  expectedVersion: number;
  reviewId?: string;
  revision?: string;
  method?: 'doi' | 'url';
  value?: string;
  original?: string;
  candidateId?: string;
  statement?: string;
  range?: string;
  phrase?: string;
  bindingId?: string;
  term?: string;
  surface?: string;
  curie?: string;
  evidenceIds?: string[];
  items?: string[];
  extract?: boolean;
}

export interface PaperDraftView {
  draft: {
    id: string;
    version: number;
    original: string;
    candidates: Candidate[];
    selected?: string;
    gaps: string[];
    source?: { reviewId: string; pin?: { revisionRef: { id: string } } };
    prepared?: { version: number; items: string[] };
  };
  roles: Record<string, Record<string, { label: string; shape: string; prefixes: string[] }>>;
  evidence: {
    id: string;
    quote: string;
    text: { label: string; page: number; firstLine: number; lastLine: number };
    figure?: { label: string; page: number };
  }[];
  sourceMessage?: string | undefined;
  sourceStatus?: string | undefined;
}
