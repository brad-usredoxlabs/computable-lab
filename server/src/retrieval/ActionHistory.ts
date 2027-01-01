import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { withReadBudget, checkReadBudget } from '../security/ReadBudget.js';
import { retrievalPolicy } from '../security/SourceReadService.js';
import { pathValue } from './policy.js';
import { sourceToolPolicy } from './SourceTools.js';
import type { SourceRetrievalService } from './SourceRetrievalService.js';
import {retrievalAdmission} from './SourceRollout.js';
import type { SourcePin } from '../provenance/ActionContext.js';
import type { Connection, Gap, HistoryRequest, HistoryResult, HistoryEvent, ResolvedCitationReference } from './types.js';
const SCHEMA = 'https://computable-lab.com/schema/computable-lab/query/source-retrieval.schema.yaml';
const PIN = 'https://computable-lab.com/schema/computable-lab/workflow/action-provenance.schema.yaml#/$defs/pin';
export async function readActionHistory(service: SourceRetrievalService, request: HistoryRequest): Promise<HistoryResult> {
    const { ctx, policy, versions } = service;
    if (!ctx.validator.validate(request, SCHEMA + '#/$defs/historyRequest').valid)
        throw Object.assign(new Error('Invalid action history arguments.'), { status: 400 });
    return withReadBudget(policy.budgets.maxQueryMs, async () => {
        const view = await service.reads.view(), gaps: Gap[] = [];
        const missing = (code: Gap['diagnostic']['code'], scope: Gap['scope'] = 'history') => gaps.push({ availability: 'unavailable', scope, diagnostic: { code, message: 'Some source history is unavailable; missing links cannot be reconstructed.' } });
        if (request.target.kind === 'record' && !view.ids.has(request.target.id)) {
            missing('unavailable-source');
            return { schemaVersion: 1, target: request.target, completeness: 'partial', events: [], gaps };
        }
        const connected = request.target.kind === 'record' ? await service.connections([request.target.id], view, gaps) : new Map<string, Connection[]>();
        const connectedOwners = new Set<string>([...connected.keys(), ...[...connected.values()].flatMap(edges => edges.map(edge => edge.proof.kind === 'record-commit' ? edge.proof.recordId : edge.proof.id))]);
        let headers = [...view.entries.values()].filter(e => e.kind === sourceToolPolicy.history.auditKind && view.ids.has(e.recordId));
        if (request.target.kind === 'record' && ctx.graphQueryService && gaps.length === 0)
            headers = headers.filter(e => connectedOwners.has(e.recordId));
        if (request.target.kind === 'action' && ctx.graphQueryService) {
            try {
                const indexed = await ctx.graphQueryService.engine.execute({ op: 'find', type: sourceToolPolicy.history.auditKind, where: [{ field: 'actionId', operator: '=', value: request.target.id }], limit: policy.budgets.maxGraphNodes });
                if (indexed.freshness?.complete) {
                    const ids = new Set(indexed.objects.map(node => node.source?.recordId ?? node.id));
                    headers = headers.filter(e => ids.has(e.recordId));
                    if (indexed.objects.length >= policy.budgets.maxGraphNodes)
                        missing('budget-exceeded');
                }
                else
                    missing('index-not-current');
            }
            catch {
                missing('index-not-current');
            }
        }
        if (headers.length > policy.budgets.maxIndexBatchRows)
            missing('budget-exceeded');
        const observed: Array<{
            entry: typeof headers[number];
            payload: Record<string, unknown>;
            direct: boolean;
        }> = [];
        const allPins = (payload: unknown, paths: string[]) => paths.flatMap(path => { const value = pathValue(payload, path); return Array.isArray(value) ? value : value ? [value] : []; }).filter((pin): pin is SourcePin => ctx.validator.validate(pin, PIN).valid);
        let readBytes = 0;
        for (const entry of headers.slice(0, policy.budgets.maxIndexBatchRows)) {
            checkReadBudget();
            try {
                const version = await versions.header(entry, view.commit), header = await ctx.repoAdapter.getFileHeader!(entry.path, { repositoryId: version.repositoryId, commit: version.commit });
                if (!header || readBytes + header.size > policy.budgets.maxIndexBatchBytes) {
                    missing('budget-exceeded');
                    break;
                }
                readBytes += header.size;
                const payload = await versions.committed(version);
                if (!sourceToolPolicy.history.meanings[String(payload.action)])
                    continue;
                const pins = allPins(payload, [...sourceToolPolicy.history.requestPaths, ...sourceToolPolicy.history.inputPaths, ...sourceToolPolicy.history.outputPaths]);
                const retrieved=Array.isArray(object(payload.data).retrievals)?object(payload.data).retrievals as ResolvedCitationReference[]:[];
                const retrievedTarget=retrieved.some(ref=>(ref.locator.kind==='record'?ref.locator.ref.id:ref.locator.kind==='historical-capture'?ref.locator.sourceId:ref.locator.recordId)===request.target.id);
                observed.push({ entry, payload, direct: request.target.kind === 'action' ? pathValue(payload, sourceToolPolicy.history.subjectPath) === request.target.id : pins.some(p => p.id === request.target.id) || retrievedTarget });
            }
            catch {
                missing('version-unavailable');
            }
        }
        const actions = new Set(observed.filter(x => x.direct).map(x => pathValue(x.payload, sourceToolPolicy.history.subjectPath)));
        const visible = (pin: SourcePin) => {
            if (!view.ids.has(pin.id) || !view.ids.has(pin.revisionRef.id)) {
                missing('unavailable-source', 'source');
                return false;
            }
            if (view.entries.get(pin.revisionRef.id)?.sourceRecordId !== pin.id) {
                missing('version-unavailable', 'source');
                return false;
            }
            return true;
        };
        const events: HistoryEvent[] = [];
        for (const { entry, payload } of observed.filter(x => actions.has(pathValue(x.payload, sourceToolPolicy.history.subjectPath)))) {
            const data = object(payload.data), requests = allPins(payload, sourceToolPolicy.history.requestPaths).filter(visible), inputs = allPins(payload, sourceToolPolicy.history.inputPaths).filter(visible), outputs = allPins(payload, sourceToolPolicy.history.outputPaths).filter(visible);
            const refs = [...new Map([...requests, ...inputs, ...outputs].map(p => [contentHash(p), p])).values()];
            if (refs.length > sourceToolPolicy.maxCitationsPerAction)
                missing('budget-exceeded');
            const event: HistoryEvent = { eventRef: await versions.header(entry, view.commit), action: String(payload.action), actionId: String(pathValue(payload, sourceToolPolicy.history.subjectPath)), occurredAt: String(payload.occurredAt), meaning: sourceToolPolicy.history.meanings[String(payload.action)]!, sourceRefs: refs.slice(0, sourceToolPolicy.maxCitationsPerAction), requestRefs: requests, inputs, outputs };
            if (data.operation)
                event.operation = data.operation as {
                    component: string;
                    id: string;
                };
            const execution = object(data.execution);
            if (execution.kind)
                event.executionKind = String(execution.kind);
            const failure = object(data.failure);
            if (typeof failure.code === 'string' && typeof failure.retryable === 'boolean')
                event.failure = { code: failure.code, retryable: failure.retryable };
            const retrievals = Array.isArray(data.retrievals) ? data.retrievals as ResolvedCitationReference[] : [];
            const visibleRetrievals:ResolvedCitationReference[]=[];
            for(const ref of retrievals){if(ref.locator.kind==='historical-capture'){if(await service.historical?.canReadLocator(ref.locator,view))visibleRetrievals.push(ref);else missing('unavailable-source','source');continue;}
                const locator = ref.locator, id = locator.kind === 'record' ? locator.ref.id : locator.recordId;
                if (!view.ids.has(id) || locator.kind === 'record' && !view.ids.has(locator.ref.revisionRef.id)) {
                    missing('unavailable-source', 'source');
                    continue;
                }
                visibleRetrievals.push(ref);
            }
            event.retrievals=visibleRetrievals;
            const relations: NonNullable<HistoryEvent['requestRelations']> = [];
            for (const source of requests) {
                try {
                    const pinned = await versions.pinned(source, view), recorded = pathValue(pinned.payload, retrievalPolicy.provenance.requestRelationsPath);
                    for (const raw of Array.isArray(recorded) ? recorded : []) {
                        const r = object(raw), target = pathValue(raw, retrievalPolicy.provenance.requestRelationTargetPath.split('.').slice(0, -1).join('.'));
                        if (ctx.validator.validate(target, PIN).valid && visible(target as SourcePin))
                            relations.push({ relation: String(pathValue(r, retrievalPolicy.provenance.requestRelationNamePath)), source, target: target as SourcePin });
                    }
                }
                catch {
                    missing('version-unavailable', 'source');
                }
            }
            if (relations.length)
                event.requestRelations = relations;
            events.push(event);
        }
        events.sort((a, b) => (a.occurredAt ?? '').localeCompare(b.occurredAt ?? '') || contentHash(a.eventRef).localeCompare(contentHash(b.eventRef)));
        if (!events.length)
            missing('missing-link');
        const context = contentHash({ target: request.target, actor: view.actor, ids: [...view.ids].sort(), commit: view.commit, events: events.map(e => e.eventRef) });
        let offset = 0;
        if (request.cursor) {
            try {
                const cursor = JSON.parse(Buffer.from(request.cursor, 'base64url').toString());
                if (cursor.context !== context || !Number.isSafeInteger(cursor.offset) || cursor.offset < 0)
                    throw new Error();
                offset = cursor.offset;
            }
            catch {
                throw Object.assign(new Error('The action history cursor is invalid or stale.'), { status: 400 });
            }
        }
        const limit = Math.min(request.limit ?? policy.budgets.maxHits, policy.budgets.maxHits), unique = [...new Map(gaps.map(g => [g.scope + g.diagnostic.code, g])).values()];
        const result: HistoryResult = { schemaVersion: 1, target: request.target, completeness: unique.length ? 'partial' : 'complete', events: events.slice(offset, offset + limit), gaps: unique, ...(offset + limit < events.length ? { nextCursor: Buffer.from(JSON.stringify({ context, offset: offset + limit })).toString('base64url') } : {}) };
        if(service.historical&&request.target.kind==='record'&&retrievalAdmission({appConfig:service.configuration()}).historicalReaderEnabled)result.observations=await service.historical.history(request.target);
        const fresh = await service.reads.view();
        if (fresh.commit !== view.commit || contentHash([...fresh.ids].sort()) !== contentHash([...view.ids].sort()))
            throw new Error('Source history changed during this read.');
        checkReadBudget();
        if (!ctx.validator.validate(result, SCHEMA + '#/$defs/historyResult').valid)
            throw new Error('Source history is unavailable.');
        return result;
    });
}
