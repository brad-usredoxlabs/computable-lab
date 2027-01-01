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
export interface ComparisonReview {
  experimentalUnit: string;
  specimen?: string;
  intervention: string;
  comparator: string;
  pool: string;
  coverage: string;
  basis: 'molar-group-mean-abundance';
}
export interface Proposition {
  subject: string;
  predicate: string;
  subjectCurie?: string;
  subjectReference?: { id: string; label: string };
}
export interface PublicationReview {
  draftId: string;
  revision: number;
  reviewHash: string;
}
export interface PublicationTicket {
  review: PublicationReview;
  operationId: string;
  sourceRevision: string;
  items: string[];
}
export interface PublishedFinding {
  candidateId: string;
  claim: import('../../provenance/types.js').SourcePin;
  assertion: import('../../provenance/types.js').SourcePin;
  evidence: import('../../provenance/types.js').SourcePin;
  broaderClaim?: import('../../provenance/types.js').SourcePin;
  broaderRelation?: import('../../provenance/types.js').SourcePin;
  observation?: import('../../provenance/types.js').SourcePin;
}
export interface PublicationSummary {
  id: string;
  operationId: string;
  draftVersion: number;
  items: string[];
  findings: PublishedFinding[];
}
export interface Candidate {
  comparisonReview?: ComparisonReview;
  proposition?: Proposition;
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
  linkProject?: boolean;
  comparisonReview?: ComparisonReview;
  proposition?: Proposition;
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

/** Server-computed review pin for a target-set Save of this draft revision
 * (mirrors server/src/knowledge/paper/TargetSet.ts TargetSetTicket). Read-only;
 * reads never save. */
export interface TargetSetTicketView {
  review: { draftId: string; revision: number; reviewHash: string };
  sourceRevision: string;
  publicationIds: string[];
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
    scope?: { projectId?: string };
    prepared?: { version: number; items: string[]; linkProject?: boolean };
  };
  roles: Record<string, Record<string, { label: string; shape: string; prefixes: string[] }>>;
  evidence: {
    id: string;
    quote: string;
    text: { label: string; page: number; firstLine: number; lastLine: number };
    figure?: { label: string; page: number };
  }[];
  ticket?: PublicationTicket | undefined;
  targetSetTicket?: TargetSetTicketView | null;
  publications?: PublicationSummary[];
  predicates?: { id: string; label: string }[];
  sourceTitle?: string | undefined;
  sourceMessage?: string | undefined;
  sourceStatus?: string | undefined;
}
