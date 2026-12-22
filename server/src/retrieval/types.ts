import type { SourcePin } from '../provenance/types.js';
export interface Span {
    start: number;
    end: number;
    offsetUnit: 'utf16-code-units';
    representation: 'source-text' | 'extracted-text';
}
export interface Anchor {
    kind: 'message' | 'page' | 'section' | 'text-range' | 'document';
    quality: 'observed' | 'document-only';
    messageId?: string;
    pageNumber?: number;
    sectionId?: string;
    span?: Span;
}
export interface CommittedRecord {
    kind: 'record-commit';
    recordId: string;
    schemaId: string;
    repositoryId: string;
    commit: string;
    path: string;
    blobHash: string;
}
export type SourceVersion = CommittedRecord | {
    kind: 'record';
    ref: SourcePin;
};
export type CanonicalLocator = SourceVersion & {
    contentHash?: string;
    fieldPath: string;
    adapter: {
        id: string;
        version: string;
    };
    anchor: Anchor;
    textHash: string;
};
export interface HistoricalLocator {kind:'historical-capture';captureId:string;captureHash:string;requestIndex:number;sourceId:string;fieldPath:string;adapter:{id:'historical-provenance';version:'1'};anchor:Anchor;textHash:string}
export type Locator=CanonicalLocator|HistoricalLocator;
export interface Diagnostic {
    code: 'unavailable-source' | 'missing-link' | 'index-not-current' | 'version-unavailable' | 'extraction-unavailable' | 'budget-exceeded';
    message: string;
}
export interface Citation {
    id: string;
    sourceClass: string;
    locator: Locator;
    excerpt: string;
    meaning: string;
    sourceState: string;
    capturedState?: string;
    diagnostics?: Diagnostic[];
}
export interface Connection {
    relation: string;
    source: string;
    target: string;
    proof: SourcePin | CommittedRecord;
}
export type Version = {
    mode: 'current';
} | {
    mode: 'action-bound';
    actionId: string;
} | {
    mode: 'explicit';
    sourcePins: SourcePin[];
};
export interface SearchRequest {
    query: string;
    version?: Version;
    scope?: {
        recordIds?: string[];
        projectIds?: string[];
        adapterIds?: string[];
        relatedTo?: string[];
    };
    limit?: number;
    cursor?: string;
}
export interface Gap {
    availability: 'unavailable';
    scope: 'source' | 'causal-link' | 'history';
    diagnostic: Diagnostic;
}
export interface SearchResult {
    schemaVersion: 1;
    queryId: string;
    version: Version;
    freshness: {
        state: 'current' | 'catching-up' | 'unavailable';
        watermark?: string;
    };
    completeness: 'complete' | 'partial';
    hits: Array<{
        citation: Citation;
        connections: Connection[];
    }>;
    gaps: Gap[];
    nextCursor?: string;
}
export class SourceUnavailable extends Error {
    readonly status = 404;
    constructor(readonly code: Diagnostic['code'] = 'unavailable-source') { super('Source unavailable.'); }
}

/** Resolved source context observed by a tool; it is not a scientific-use assertion. */
export interface ResolvedCitationReference {
 citationId:string;locator:Locator;excerptHash:string;meaning:string;sourceState:string;usage:'retrieved-context';
}
/** Per-reply display metadata. Source text stays in the access-controlled repository. */
export interface ChatCitation extends ResolvedCitationReference {
  libraryPassage?: { title: string; length: number };
}
export interface HistoryRequest {target:{kind:'record'|'action';id:string};limit?:number;cursor?:string}
export interface HistoryEvent {
 eventRef:import('../provenance/types.js').SourcePin|CommittedRecord;action:string;sourceRefs:import('../provenance/types.js').SourcePin[];
 actionId?:string;occurredAt?:string;meaning?:string;operation?:{component:string;id:string};executionKind?:string;
 requestRefs?:import('../provenance/types.js').SourcePin[];inputs?:import('../provenance/types.js').SourcePin[];outputs?:import('../provenance/types.js').SourcePin[];
 failure?:{code:string;retryable:boolean};retrievals?:ResolvedCitationReference[];
 requestRelations?:Array<{relation:string;source:import('../provenance/types.js').SourcePin;target:import('../provenance/types.js').SourcePin}>;
}
export interface HistoryResult {schemaVersion:1;target:HistoryRequest['target'];completeness:'complete'|'partial';events:HistoryEvent[];gaps:Gap[];nextCursor?:string;observations?:import('../provenance/HistoricalTypes.js').HistoricalHistory}
