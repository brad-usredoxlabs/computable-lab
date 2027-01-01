import { createHash } from 'node:crypto';
import { extractHtmlText } from '../extract/HtmlTextAdapter.js';
import { chunkTextIterator } from '../extract/TextChunker.js';
import { pathValue, type PassagePolicy } from './policy.js';
import type { Anchor, Diagnostic } from './types.js';
export const textHash = (value: string) => createHash('sha256').update(value).digest('hex');
export interface Passage {
    text: string;
    fieldPath: string;
    start: number;
    end: number;
    textHash: string;
    anchor: Anchor;
}
/** Produce reopenable citations for exactly the anchor selected in a saved finding. */
export function selectedPaperCitations(passages:Passage[],path:string,version:import('./types.js').SourceVersion,policy:PassagePolicy,payloadHash:string):import('./types.js').Citation[]{
  return passages.filter(p=>p.fieldPath===path).map(p=>{
    const locator={...version,...(version.kind==='record-commit'?{contentHash:payloadHash}:{}),fieldPath:path,adapter:{id:'paper-evidence',version:policy.version},anchor:p.anchor,textHash:p.textHash};
    return {id:textHash(JSON.stringify(locator)),sourceClass:'record',sourceState:'unknown',meaning:'document',excerpt:p.text,locator};
  });
}
export interface Projection {
    state: 'ready' | 'failed';
    passages: Passage[];
    diagnostic?: Diagnostic;
}
export interface ProjectionOutcome {
    state: 'ready' | 'failed';
    diagnostic?: Diagnostic;
}
/** A scalar field selector. Wildcards visit only the declared array, never arbitrary subtrees. */
function select(payload: unknown, path: string): Array<{
    value: unknown;
    fieldPath: string;
    parent: unknown;
}> {
    const parts = path.replace(/^\$\.?/, '').replace(/\[\*\]/g, '.*').split('.');
    let nodes = [{ value: payload, fieldPath: '$', parent: payload }];
    for (const part of parts)
        nodes = nodes.flatMap(node => {
            if (part === '*')
                return Array.isArray(node.value) ? node.value.map((value, i) => ({ value, fieldPath: node.fieldPath + '[' + i + ']', parent: node.value })) : [];
            return node.value && typeof node.value === 'object' ? [{ value: (node.value as Record<string, unknown>)[part], fieldPath: node.fieldPath + '.' + part, parent: node.value }] : [];
        });
    return nodes;
}
function redact(text: string, policy: PassagePolicy): string {
    const spans: Array<{
        start: number;
        end: number;
        replacement: string;
    }> = [];
    for (const rule of policy.redaction.rules)
        if (rule.pattern) {
            const regex = new RegExp(rule.pattern, rule.flags);
            let match: RegExpExecArray | null;
            while ((match = regex.exec(text))) {
                const secret = match[rule.sensitiveCaptureGroup ?? 0];
                if (secret && !secret.startsWith('[REDACTED:')) {
                    const start = match.index + match[0].lastIndexOf(secret);
                    spans.push({ start, end: start + secret.length, replacement: rule.replacement });
                }
                if (!regex.global)
                    break;
            }
        }
    let value = '', cursor = 0;
    for (const span of spans.sort((a, b) => a.start - b.start)) {
        if (span.start < cursor)
            continue;
        value += text.slice(cursor, span.start) + span.replacement;
        cursor = span.end;
    }
    return value + text.slice(cursor);
}
/** Streaming projection: emits each passage chunk through `emit` in source order so
 * indexing can stage bounded batches instead of collecting the whole projection.
 * Locator, redaction, sanitization, UTF-16 span and page-anchor semantics are
 * identical to `projectPassages`; only the accumulation strategy differs. The
 * canonical payload is still fully loaded before projection (disclosed eager cost). */
export async function forEachPassage(payload: Record<string, unknown>, adapterId: string, policy: PassagePolicy, emit: (passage: Passage) => void): Promise<ProjectionOutcome> {
    const adapter = policy.sourceAdapters[adapterId], metadata = policy.adapters[adapterId];
    if (!adapter?.enabled || !metadata)
        return { state: 'failed', diagnostic: { code: 'version-unavailable', message: 'Source adapter unavailable.' } };
    let count = 0;
    const emitChunk = (text: string, fieldPath: string, anchor: Anchor, representation: 'source-text' | 'extracted-text', base = 0, full = text) => {
        // Lazy chunk iteration: a single long field never materializes all of its
        // chunks at once, so indexing memory stays bounded by the write batch.
        for (const chunk of chunkTextIterator(text, { maxCharsPerChunk: policy.chunkChars, overlapChars: policy.overlapChars })) {
            const start = base + chunk.byte_start, end = base + chunk.byte_end;
            emit({ text: chunk.text, fieldPath, start, end, textHash: textHash(full), anchor: { ...anchor, span: { start, end, offsetUnit: 'utf16-code-units', representation } } });
            count += 1;
        }
    };
    if (adapter.format === 'pdf-pages') {
        const diagnostics = pathValue(payload, metadata.diagnosticsPath ?? '');
        if (Array.isArray(diagnostics) && diagnostics.some(d => d?.severity === 'error'))
            return { state: 'failed', diagnostic: { code: 'extraction-unavailable', message: 'Source text extraction is unavailable.' } };
    }
    for (const field of adapter.fields)
        for (const { value, fieldPath, parent } of select(payload, field)) {
            if (typeof value !== 'string' || !value.trim())
                continue;
            let text = redact(value, policy);
            let anchor: Anchor = { kind: 'text-range', quality: 'observed' };
            for (const path of metadata.sectionIdPaths ?? []) {
                const id = pathValue(parent, path);
                if (typeof id === 'string' && id) {
                    anchor = { kind: 'section', quality: 'observed', sectionId: id };
                    break;
                }
            }
            if (adapter.format === 'request-text') {
                const message = metadata.messagePath && pathValue(payload, metadata.messagePath);
                if (typeof message === 'string' && message)
                    anchor = { kind: 'message', quality: 'observed', messageId: message };
            }
            if (adapter.format === 'pdf-pages') {
                const page = pathValue(parent, metadata.pagePath ?? '');
                if (typeof page === 'number' && Number.isInteger(page) && page > 0)
                    anchor = { kind: 'page', quality: 'observed', pageNumber: page };
            }
            if (adapter.format === 'rich-text-html') {
                // Remove scripts, including JSON scripts, before converting readable text. Never execute or fetch content.
                const safe = text.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
                const headings = [...safe.matchAll(/<h[1-6]\b[^>]*\bid\s*=\s*(["'])(.*?)\1[^>]*>/gi)];
                const segments: Array<{
                    raw: string;
                    id?: string;
                }> = [];
                let cursor = 0, section: string | undefined;
                for (const h of headings) {
                    segments.push({ raw: safe.slice(cursor, h.index), ...(section ? { id: section } : {}) });
                    cursor = h.index!;
                    section = h[2];
                }
                segments.push({ raw: safe.slice(cursor), ...(section ? { id: section } : {}) });
                // Bounded extraction: convert at most a few segments concurrently so a
                // document with many headings cannot fan out an unbounded Promise.all.
                const readable: Array<{ raw: string; id?: string; text: string }> = [];
                for (let segmentStart = 0; segmentStart < segments.length; segmentStart += 8)
                    readable.push(...await Promise.all(segments.slice(segmentStart, segmentStart + 8).map(async (segment) => ({ ...segment, text: redact((await extractHtmlText(segment.raw)).text, policy) }))));
                text = readable.map(segment => segment.text).join('\n');
                let offset = 0;
                for (const segment of readable) {
                    if (segment.text)
                        emitChunk(segment.text, fieldPath, segment.id ? { kind: 'section', quality: 'observed', sectionId: segment.id } : anchor, 'extracted-text', offset, text);
                    offset += segment.text.length + 1;
                }
            }
            else
                emitChunk(text, fieldPath, anchor, adapter.format === 'pdf-pages' ? 'extracted-text' : 'source-text');
        }
    if (!count && adapter.format === 'pdf-pages')
        return { state: 'failed', diagnostic: { code: 'extraction-unavailable', message: 'Source text extraction is unavailable.' } };
    return { state: 'ready' };
}
/** Collecting wrapper preserved for read-path and paper-evidence callers. */
export async function projectPassages(payload: Record<string, unknown>, adapterId: string, policy: PassagePolicy): Promise<Projection> {
    const passages: Passage[] = [];
    const outcome = await forEachPassage(payload, adapterId, policy, passage => passages.push(passage));
    return { state: outcome.state, passages: outcome.state === 'ready' ? passages : [], ...(outcome.diagnostic ? { diagnostic: outcome.diagnostic } : {}) };
}