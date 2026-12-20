import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import type { Validator } from '../validation/types.js';
import { AjvValidator } from '../validation/AjvValidator.js';
export interface PassagePolicy {
    relationPriority: string[];
    version: string;
    extractorVersion: string;
    chunkChars: number;
    overlapChars: number;
    maxSourceBytes: number;
    /** D1 finite per-source ceilings on the projected index: rows count projected
     * passages, bytes count UTF-8 bytes of projected passage excerpts. Distinct from
     * the per-batch/search knobs in `budgets`, which never reject a whole source. */
    maxIndexSourceRows: number;
    maxIndexSourceBytes: number;
    workerIntervalMs: number;
    graphSeedLimit: number;
    tokenizer: string;
    ranking: {
        phrase: number;
        token: number;
        identity: number;
        graph: number;
    };
    lifecycle: {
        path: string;
        values: Record<string, string>;
    };
    action: {
        kind: string;
        subjectPath: string;
        pinsPaths: string[];
    };
    adapters: Record<string, {
        sourceClass: string;
        meaning: string;
        messagePath?: string;
        sectionIdPaths?: string[];
        maxSourceBytes?: number;
        maxIndexSourceBytes?: number;
        diagnosticsPath?: string;
        pagePath?: string;
        attachments?: Array<{
            path: string;
            kind: 'repository-file' | 'record';
        }>;
    }>;
    sourceAdapters: Record<string, {
        enabled: boolean;
        sourceKind: string;
        schemaIds: string[];
        fields: string[];
        format: string;
    }>;
    redaction: {
        rules: Array<{
            pattern?: string;
            flags?: string;
            sensitiveCaptureGroup?: number;
            replacement: string;
        }>;
    };
    budgets: {
        maxHits: number;
        maxExcerptChars: number;
        maxSourceChars: number;
        maxGraphDepth: number;
        maxGraphNodes: number;
        maxQueryMs: number;
        maxSourceReadMs: number;
        maxIndexBatchRows: number;
        maxIndexBatchBytes: number;
        maxIndexMemoryMb: number;
    };
}
export function loadPassagePolicy(validator?: Validator): PassagePolicy {
    const base = parse(readFileSync(new URL('../../../config/agent/provenance-retrieval.yaml', import.meta.url), 'utf8'));
    if (validator && !validator.validate(base, 'https://computable-lab.com/schema/computable-lab/workflow/provenance-retrieval-policy.schema.yaml').valid)
        throw new Error('Invalid source admission policy.');
    const raw = parse(readFileSync(new URL('../../../config/agent/passage-index.yaml', import.meta.url), 'utf8'));
    const schema = parse(readFileSync(new URL('../../../schema/query/passage-index-policy.schema.yaml', import.meta.url), 'utf8'));
    if (!new AjvValidator().validateWithSchema(raw, schema).valid)
        throw new Error('Invalid passage indexing policy.');
    if (raw.chunkChars + raw.overlapChars > base.budgets.maxExcerptChars)
        throw new Error('Passages exceed the configured excerpt budget.');
    // D1 ceiling validation: finite positive integers, each at least large enough for
    // one bounded write batch / one maximal passage, so per-source ceilings can never
    // be smaller than the units they are written in.
    for (const key of ['maxIndexSourceRows', 'maxIndexSourceBytes'] as const) {
        const value = raw[key];
        if (!Number.isSafeInteger(value) || value < 1)
            throw new Error('The passage index per-source ceiling ' + key + ' must be a positive integer.');
    }
    if (raw.maxIndexSourceRows < base.budgets.maxIndexBatchRows)
        throw new Error('maxIndexSourceRows must be at least one indexing batch.');
    // The byte ceiling must fit at least one maximal passage excerpt including
    // overlap: a chunk can span maxCharsPerChunk + overlapChars UTF-16 units and
    // each unit costs at most four UTF-8 bytes.
    if (raw.maxIndexSourceBytes < 4 * (raw.chunkChars + raw.overlapChars))
        throw new Error('maxIndexSourceBytes must fit at least one maximal passage excerpt including overlap.');
    for (const [id, adapter] of Object.entries(base.sourceAdapters) as Array<[string, {enabled:boolean;sourceKind:string}]>)
        if (adapter.enabled && (adapter.sourceKind !== 'record' || !raw.adapters[id])) throw new Error('An enabled source adapter lacks a qualified projection.');
    return { ...raw, sourceAdapters: base.sourceAdapters, redaction: base.redaction, budgets: base.budgets };
}
export const pathValue = (value: unknown, path: string): unknown => path.replace(/^\$\.?/, '').split('.').reduce<unknown>((v, k) => v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined, value);
