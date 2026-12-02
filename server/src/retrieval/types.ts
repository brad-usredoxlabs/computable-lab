import type { SourcePin } from '../provenance/ActionContext.js';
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
export type Locator = SourceVersion & {
    contentHash?: string;
    fieldPath: string;
    adapter: {
        id: string;
        version: string;
    };
    anchor: Anchor;
    textHash: string;
};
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
