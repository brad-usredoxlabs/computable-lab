import {knowledgeDependencyIds} from '../security/knowledgeDependencies.js';
import {paperEvidenceSources} from '../security/paperEvidenceSources.js';
import {readActionHistory} from './ActionHistory.js';
import {retrievalAdmission} from './SourceRollout.js';
import type {HistoryRequest} from './types.js';
import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { contentHash } from '../revisions/RecordRevisionService.js';
import { checkReadBudget, withReadBudget } from '../security/ReadBudget.js';
import { SourceReadService, retrievalPolicy, type ReadView } from '../security/SourceReadService.js';
import { createResolveSpineFromContext } from '../resolve/index.js';
import type { AppContext } from '../server.js';
import type { IndexEntry } from '../index/types.js';
import type { RecordWriteBatch } from '../store/transactionTypes.js';
import type { SourcePin } from '../provenance/ActionContext.js';
import { forEachPassage, projectPassages, type ProjectionOutcome } from './PassageAdapters.js';
import { PassageIndex, SupersededAttempt, TransientIndexFailure, type Manifest, type IndexedPassage } from './PassageIndex.js';
import { loadPassagePolicy, pathValue, type PassagePolicy } from './policy.js';
import { SourceVersions } from './SourceVersions.js';
import { SourceUnavailable, type Locator, type SourceVersion, type Citation, type Diagnostic, type Connection, type Gap, type SearchRequest, type SearchResult } from './types.js';
const SCHEMA = 'https://computable-lab.com/schema/computable-lab/query/source-retrieval.schema.yaml';
type Context = Pick<AppContext, 'store' | 'repoAdapter' | 'validator' | 'indexManager'> & Partial<Pick<AppContext, 'sourceReads' | 'appConfig' | 'graphQueryService'>>;
const gap = (code: Diagnostic['code'], scope: Gap['scope'] = 'source'): Gap => ({ availability: 'unavailable', scope, diagnostic: { code, message: 'Some authorized source material is unavailable; absence is not established.' } });
export class SourceRetrievalService {
    configuration=()=>this.ctx.appConfig;
    private admission(){return retrievalAdmission({appConfig:this.configuration()});}
    historical?:import('../provenance/HistoricalRecovery.js').HistoricalRecovery;
    readonly policy: PassagePolicy;
    readonly index: PassageIndex;
    readonly versions: SourceVersions;
    readonly reads: SourceReadService;
    private timer: ReturnType<typeof setInterval> | undefined;
    private work: Promise<void> | undefined;
    private closed = false;
    private failure = false;
    constructor(readonly ctx: Context, path: string) {
        this.policy = loadPassagePolicy(ctx.validator);
        this.index = new PassageIndex(path, this.policy);
        this.versions = new SourceVersions(ctx.repoAdapter, this.policy, ctx.validator);
        this.reads = ctx.sourceReads ?? new SourceReadService(ctx.store, ctx.indexManager);
    }
    private validate(value: unknown, definition: string) { const result = this.ctx.validator.validate(value, SCHEMA + '#/$defs/' + definition); if (!result.valid)
        throw Object.assign(new Error('Invalid source retrieval ' + definition + '.'), { status: 400 }); }
    private state(payload: unknown): string { return this.policy.lifecycle.values[String(pathValue(payload, this.policy.lifecycle.path))] ?? 'current'; }
    /** The immutable manifest key for one source version under the active policy.
     * Success and failure publications of the same version share this ONE canonical
     * identity, so reconciliation always finds the diagnosis for a source version
     * under the key the projection itself used. */
    private keyFor(version: SourceVersion, adapterId: string): string {
        return contentHash({ version, adapter: adapterId, policy: this.index.state('policy') });
    }

    private async project(version: SourceVersion, payload: Record<string, unknown>, adapterId: string, headerHash = '', current = false): Promise<Manifest> {
        const recordId = version.kind === 'record' ? version.ref.id : version.recordId, sourceHash = contentHash(payload), key = this.keyFor(version, adapterId);
        const existing = this.index.manifest(key);
        if (existing && !current)
            return existing;
        const metadata = this.policy.adapters[adapterId]!;
        // D1 bounded indexing: passages are emitted one at a time and staged in batches
        // bounded by maxIndexBatchRows AND maxIndexBatchBytes. The per-source ceilings
        // are safety limits, not write-budget rejections: a source within them is always
        // indexed completely. Exceeding a ceiling fails the manifest with budget-exceeded
        // (partial coverage, never an absence claim) and abandons the staged work.
        // Staging and publication are attempt-owned: a superseded projection can never
        // append to, publish over, or re-point the generation of newer work.
        const base: Manifest = { key, recordId, adapterId, adapterVersion: this.policy.version, extractorVersion: this.policy.extractorVersion, sourceHash, headerHash, version, state: 'ready', sourceState: this.state(payload) };
        let attempt: string;
        try {
            attempt = this.index.beginAttempt(key, recordId);
        } catch (error) {
            throw new TransientIndexFailure(key, error);
        }
        let rows = 0, bytes = 0, batch: Citation[] = [], batchBytes = 0, written = 0, failed: Manifest | undefined, largest = 0, largestBytes = 0, superseded = false;
        // Throwing from the emitter aborts projection at the ceiling instead of walking
        // the remainder of an oversized source; the catch below keeps the failed manifest.
        const ceiling = new Error('per-source indexing ceiling');
        let outcome: ProjectionOutcome | undefined;
        try {
            outcome = await forEachPassage(payload, adapterId, this.policy, passage => {
                rows += 1;
                bytes += Buffer.byteLength(passage.text, 'utf8');
                if (rows > this.policy.maxIndexSourceRows || bytes > (metadata.maxIndexSourceBytes ?? this.policy.maxIndexSourceBytes)) {
                    failed = { ...base, state: 'failed', diagnostic: { code: 'budget-exceeded', message: 'Source text exceeds the bounded per-source indexing ceiling.' }, permanent: { headerHash, policy: this.index.state('policy')! } };
                    throw ceiling;
                }
                const citation: Citation = { id: contentHash({ key, path: passage.fieldPath, anchor: passage.anchor }), sourceClass: metadata.sourceClass, meaning: metadata.meaning, sourceState: base.sourceState, excerpt: passage.text, locator: { ...version, ...(version.kind === 'record-commit' ? { contentHash: sourceHash } : {}), fieldPath: passage.fieldPath, adapter: { id: adapterId, version: this.policy.version }, anchor: passage.anchor, textHash: passage.textHash } };
                const citationBytes = Buffer.byteLength(JSON.stringify(citation), 'utf8');
                // A single citation larger than the write byte bound can never fit
                // any batch: fail the manifest with an honest partial budget-exceeded
                // diagnosis instead of writing an oversized batch. This is a
                // deterministic property of the source version under the policy.
                if (citationBytes > this.policy.budgets.maxIndexBatchBytes) {
                    failed = { ...base, state: 'failed', diagnostic: { code: 'budget-exceeded', message: 'A projected passage exceeds the bounded write batch.' }, permanent: { headerHash, policy: this.index.state('policy')! } };
                    throw ceiling;
                }
                // Flush BEFORE appending a citation that would push the batch past the
                // configured write-byte bound (or the row bound), so no staged batch
                // ever exceeds either bound.
                if (batch.length && (batch.length >= this.policy.budgets.maxIndexBatchRows || batchBytes + citationBytes > this.policy.budgets.maxIndexBatchBytes)) {
                    largest = Math.max(largest, batch.length);
                    largestBytes = Math.max(largestBytes, batchBytes);
                    this.index.stage(key, attempt, recordId, batch);
                    written += batchBytes;
                    batch = [];
                    batchBytes = 0;
                }
                batch.push(citation);
                batchBytes += citationBytes;
            });
        }
        catch (error) {
            if (error === ceiling) {
                // Deterministic ceiling/oversized failure handled below.
            }
            else if (error instanceof SupersededAttempt) {
                superseded = true;
            }
            else {
                // Transient staging/write failure: clean only the owned attempt,
                // preserve the prior visible generation (nothing is published), and
                // surface a NON-terminal error. The job stays queued so the worker
                // and an explicit rebuild retry it without manual enqueue.
                this.index.discard(key, attempt);
                throw error instanceof TransientIndexFailure ? error : new TransientIndexFailure(key, error);
            }
        }
        // A superseded attempt writes nothing further: no publication, no pointer change,
        // no generation bump. Return whatever the owning attempt left for this key.
        if (superseded)
            return this.index.manifest(key) ?? { ...base, state: 'failed', diagnostic: { code: 'version-unavailable', message: 'Projection superseded by a newer attempt.' } };
        if (outcome?.state === 'failed' || failed) {
            // The failed-projection cleanup write uses the SAME transient-error
            // protection as staging and publication: an unexpected abandon error
            // discards only the owned attempt (rows AND registration), preserves
            // the prior visible generation and pointer, and rethrows as a
            // TransientIndexFailure so drain() leaves the job queued for the
            // next automatic worker retry instead of falling through to a
            // terminal diagnostic and acknowledging the work.
            try {
                this.index.abandon(key, attempt);
            }
            catch (error) {
                this.index.discard(key, attempt);
                throw error instanceof TransientIndexFailure ? error : new TransientIndexFailure(key, error);
            }
            const manifest = failed ?? { ...base, state: 'failed' as const, ...(outcome?.diagnostic ? { diagnostic: outcome.diagnostic } : {}) };
            // The failed-manifest publication uses the SAME transient-error
            // protection as every other write: an unexpected publication error
            // discards only the owned attempt (rows AND registration), preserves
            // the prior visible generation and pointer, and rethrows as a
            // TransientIndexFailure so drain() leaves the job queued for the
            // next automatic worker retry instead of falling through to a
            // terminal diagnostic and acknowledging the work.
            try {
                this.index.publish(manifest, attempt, { rows: 0, bytes: 0 }, current);
            }
            catch (error) {
                this.index.discard(key, attempt);
                throw error instanceof TransientIndexFailure ? error : new TransientIndexFailure(key, error);
            }
            return manifest;
        }
        if (batch.length) {
            largest = Math.max(largest, batch.length);
            largestBytes = Math.max(largestBytes, batchBytes);
            // The FINAL flush uses the SAME transient-error protection as the
            // intermediate flushes above: an unexpected staging/write error
            // discards only the owned attempt (staged rows AND registration),
            // preserves the prior visible generation, and rethrows as a
            // TransientIndexFailure so drain() leaves the job queued for the
            // next automatic worker retry instead of publishing a terminal
            // failed manifest and acknowledging the work.
            try {
                this.index.stage(key, attempt, recordId, batch);
            }
            catch (error) {
                // A newer attempt may have superseded this one across the header
                // recheck await above: same contract as the superseded path —
                // write nothing further, never publish or re-point.
                if (error instanceof SupersededAttempt)
                    return this.index.manifest(key) ?? { ...base, state: 'failed', diagnostic: { code: 'version-unavailable', message: 'Projection superseded by a newer attempt.' } };
                this.index.discard(key, attempt);
                throw error instanceof TransientIndexFailure ? error : new TransientIndexFailure(key, error);
            }
            written += batchBytes;
        }
        // Recheck the committed header immediately before publication so a projection
        // staged while an edit was in flight can never point current_sources at stale text.
        if (current) {
            const now = (await this.ctx.indexManager.query({})).find(h => h.recordId === recordId);
            current = Boolean(now && headerHash && now.hash === headerHash);
        }
        // Publication verifies staged row/byte completeness and attempt ownership; a
        // superseded or incomplete attempt writes nothing and returns false. An
        // unexpected publication error is transient: clean the owned attempt and
        // rethrow so the queued work retries.
        let published: boolean;
        try {
            published = this.index.publish(base, attempt, { rows, bytes: written }, current);
        }
        catch (error) {
            this.index.discard(key, attempt);
            throw error instanceof TransientIndexFailure ? error : new TransientIndexFailure(key, error);
        }
        if (published)
            this.lastIndexBatch = { key, recordId, rows, bytes, largestBatch: largest, largestBatchBytes: largestBytes };
        return published ? base : this.index.manifest(key) ?? base;
    }
    /** Diagnostics for the evidence packet: the most recent successful projection. */
    lastIndexBatch?: { key: string; recordId: string; rows: number; bytes: number; largestBatch: number; largestBatchBytes: number };
    /** Called after the canonical commit. Only tiny durable queue writes happen on Save. */
    enqueueBatch(batch: RecordWriteBatch) { this.enqueue([...batch.upserts.map(r => r.recordId), ...batch.deletes]); }
    enqueue(ids: string[]) { if (!this.closed&&this.admission().indexEnabled)
        this.index.enqueue(ids); }
    /** Reconcile the current pointers with the committed headers. Automatic
     * reconciliation (the worker timer) never requeues failed manifests: an unchanged
     * failed source keeps its honest diagnosis instead of looping forever. Only an
     * explicit `rebuild` passes `retryFailed`, and even then deterministic budget
     * failures are retried solely when the source header or the indexing policy has
     * changed since the failure. */
    private async reconcile(retryFailed = false) {
        const headers = await this.ctx.indexManager.query({}), eligible = new Map(headers.filter(h => this.versions.adapter(h.schemaId)).map(h => [h.recordId, h]));
        const current = new Map(this.index.current().map(c => [c.record_id, c]));
        const policyFingerprint = this.index.state('policy') ?? '';
        const ids: string[] = [];
        for (const [id, h] of eligible) {
            const row = current.get(id);
            if (!row || row.header_hash !== h.hash) {
                ids.push(id);
                continue;
            }
            if (!retryFailed)
                continue;
            const manifest = row && this.index.manifest(row.manifest_key);
            // Explicit one-shot recovery: legacy unmarked budget failures (e.g. from
            // before bounded indexing) are retried once through the normal job queue
            // without deleting or resetting the store. Marked deterministic failures
            // and other failed diagnostics are only retried when the source or policy
            // has changed; the header comparison above already covers source changes.
            if (manifest?.state === 'failed' && manifest.diagnostic?.code === 'budget-exceeded' && (manifest.permanent === undefined || manifest.permanent.policy !== policyFingerprint))
                ids.push(id);
        }
        for (const id of current.keys())
            if (!eligible.has(id))
                this.index.removeCurrent(id);
        if (ids.length)
            this.enqueue(ids);
    }
    private async drain() {
        const entries = new Map((await this.ctx.indexManager.query({})).map(h => [h.recordId, h]));
        let bytes = 0;
        for (const job of this.index.jobs(this.policy.budgets.maxIndexBatchRows)) {
            if (this.closed || !this.admission().indexEnabled)
                break;
            const entry = entries.get(job.record_id), adapterId = entry && this.versions.adapter(entry.schemaId);
            if (!entry || !adapterId) {
                this.index.removeCurrent(job.record_id);
                this.index.acknowledge(job.record_id, job.sequence);
                continue;
            }
            try {
                const version = await this.versions.header(entry);
                const header = await this.ctx.repoAdapter.getFileHeader!(entry.path, { repositoryId: version.repositoryId, commit: version.commit });
                if (bytes && bytes + (header?.size ?? 0) > this.policy.budgets.maxIndexBatchBytes)
                    break;
                bytes += header?.size ?? 0;
                const payload = await this.versions.committed(version);
                // An edit queued during extraction must not publish this obsolete body as current.
                const now = (await this.ctx.indexManager.query({})).find(h => h.recordId === entry.recordId);
                await this.project(version, payload, adapterId, entry.hash ?? '', now?.hash === entry.hash);
            }
            catch (error) {
                // Transient staging/write failures are NOT terminal: the owned attempt
                // was already cleaned inside project(), the prior visible generation
                // is preserved, and the job stays queued so the worker (and an
                // explicit rebuild) retries it without any manual enqueue.
                if (error instanceof TransientIndexFailure)
                    throw error;
                const code = error instanceof SourceUnavailable ? error.code : 'version-unavailable';
                // Deterministic source failure: ONE canonical identity for the failure,
                // the same keyFor() identity project() would use once a version exists.
                // Failed sources have no citation or invented version identity. A
                // canonical maxSourceBytes rejection is a deterministic failure for
                // this exact source version: mark it so rebuild does not retry it.
                const manifest: Manifest = { key: contentHash({ id: entry.recordId, hash: entry.hash, policy: this.index.state('policy') }), recordId: entry.recordId, adapterId, adapterVersion: this.policy.version, extractorVersion: this.policy.extractorVersion, sourceHash: '', headerHash: entry.hash ?? '', state: 'failed', sourceState: 'unknown', diagnostic: { code, message: 'Source version unavailable.' }, ...(code === 'budget-exceeded' ? { permanent: { headerHash: entry.hash ?? '', policy: this.index.state('policy')! } } : {}) };
                this.index.put(manifest, [], true);
            }
            this.index.acknowledge(job.record_id, job.sequence);
            await setImmediate();
        }
    }
    async rebuild() { if(!this.admission().indexEnabled)throw new SourceUnavailable('index-not-current');await this.reconcile(true); while (this.index.jobs(1).length) {
        if(!this.admission().indexEnabled)throw new SourceUnavailable('index-not-current');
        await this.run(false);
        if (this.failure)
            throw new Error('Passage indexing unavailable.');
    } }
    private run(reconcile = true): Promise<void> { if(!this.admission().indexEnabled)return Promise.resolve();if (this.work)
        return this.work; this.work = (async () => { try {
        if (reconcile)
            await this.reconcile();
        await this.drain();
        this.failure = false;
    }
    catch {
        this.failure = true;
    } })().finally(() => { this.work = undefined; }); return this.work; }
    start() { if (this.timer || this.closed||!this.admission().indexEnabled)
        return; void this.run(); this.timer = setInterval(() => void this.run(), this.policy.workerIntervalMs); this.timer.unref(); }
    async close() { this.closed = true; if (this.timer)
        clearInterval(this.timer); await this.work; this.index.close(); }
    private async verifyView(view: ReadView) { const fresh = await this.reads.view(); if (fresh.commit !== view.commit || contentHash([...fresh.ids].sort()) !== contentHash([...view.ids].sort()))
        throw new SourceUnavailable(); }
    private allowed(entry: IndexEntry, view: ReadView, request: SearchRequest): boolean {
        const adapterId = this.versions.adapter(entry.schemaId), scope = request.scope;
        return view.ids.has(entry.recordId) && Boolean(adapterId) && (!scope?.recordIds || scope.recordIds.includes(entry.recordId)) && (!scope?.adapterIds || scope.adapterIds.includes(adapterId!)) && (!scope?.projectIds || scope.projectIds.some(p => entry.projectIds?.includes(p) || entry.links?.studyId === p));
    }
    private async selected(request: SearchRequest, view: ReadView, gaps: Gap[], recorded: Map<string, Connection[]>): Promise<Manifest[]> {
        const version = request.version ?? { mode: 'current' };
        if (version.mode === 'current') {
            const current = new Map(this.index.current().map(c => [c.record_id, c]));
            const selected: Manifest[] = [];
            for (const entry of view.entries.values())
                if (this.allowed(entry, view, request)) {
                    const row = current.get(entry.recordId), manifest = row && this.index.manifest(row.manifest_key);
                    if (!row || row.header_hash !== entry.hash || !manifest) {
                        gaps.push(gap('index-not-current'));
                        continue;
                    }
                    if (manifest.state === 'failed') {
                        gaps.push(gap(manifest.diagnostic?.code ?? 'version-unavailable'));
                        continue;
                    }
                    selected.push(manifest);
                }
            return selected;
        }
        let pins: SourcePin[] = [];
        if (version.mode === 'explicit')
            pins = version.sourcePins;
        else {
            // Current authorized audit owners supply actual native pins; text similarity never supplies inputs.
            const audits = [...view.entries.values()].filter(e => view.ids.has(e.recordId) && e.kind === this.policy.action.kind);
            if (audits.length > this.policy.budgets.maxIndexBatchRows)
                gaps.push(gap('index-not-current', 'causal-link'));
            for (const entry of audits.slice(0, this.policy.budgets.maxIndexBatchRows)) {
                try {
                    const proof = await this.versions.header(entry, view.commit), payload = await this.versions.committed(proof);
                    if (pathValue(payload, this.policy.action.subjectPath) !== version.actionId || pathValue(payload, retrievalPolicy.provenance.subjectTypePath) !== retrievalPolicy.provenance.actionSubjectType)
                        continue;
                    for (const path of this.policy.action.pinsPaths) {
                        const values = pathValue(payload, path);
                        if (Array.isArray(values))
                            for (const value of values) {
                                if (this.ctx.validator.validate(value, 'https://computable-lab.com/schema/computable-lab/workflow/action-provenance.schema.yaml#/$defs/pin').valid) {
                                    const pin = value as SourcePin;
                                    pins.push(pin);
                                    const relation = retrievalPolicy.provenance.actionEdges.find(edge => edge.path === path + '.*.id')?.verb;
                                    if (relation)
                                        recorded.set(pin.id, [...(recorded.get(pin.id) ?? []), { relation, source: entry.recordId, target: pin.id, proof }]);
                                }
                            }
                    }
                }
                catch {
                    gaps.push(gap('version-unavailable', 'causal-link'));
                }
            }
            if (!pins.length)
                gaps.push(gap('missing-link', 'causal-link'));
        }
        if (pins.length > this.policy.budgets.maxIndexBatchRows)
            gaps.push(gap('index-not-current'));
        const selected: Manifest[] = [];
        for (const pin of [...new Map(pins.map(p => [contentHash(p), p])).values()].slice(0, this.policy.budgets.maxIndexBatchRows)) {
            checkReadBudget();
            const entry = view.entries.get(pin.id);
            // Explicit missing/revoked sources get the same diagnostic; excluded numeric sources aren't loaded.
            if (!entry || !view.ids.has(pin.id)) {
                gaps.push(gap('unavailable-source'));
                continue;
            }
            if (!this.allowed(entry, view, request))
                continue;
            try {
                const source = await this.versions.pinned(pin, view);
                const manifest = await this.project(source.version, source.payload, source.adapterId);
                if (manifest.state === 'failed')
                    gaps.push(gap(manifest.diagnostic?.code ?? 'version-unavailable'));
                else
                    selected.push(manifest);
            }
            catch {
                gaps.push(gap('version-unavailable'));
            }
        }
        return selected;
    }
    async connections(seeds: string[], view: ReadView, gaps: Gap[]): Promise<Map<string, Connection[]>> {
        const result = new Map<string, Connection[]>(), engine = this.ctx.graphQueryService?.engine;
        if (!engine) {
            if (seeds.length)
                gaps.push(gap('index-not-current', 'causal-link'));
            return result;
        }
        let frontier = seeds.slice(0, this.policy.graphSeedLimit).map(id => ({ id, path: [] as Connection[] }));
        const seen = new Set<string>();
        for (let depth = 0; depth < this.policy.budgets.maxGraphDepth && frontier.length; depth++) {
            const next: typeof frontier = [];
            for (const { id, path } of frontier) {
                checkReadBudget();
                if (seen.has(id))
                    continue;
                if (seen.size >= this.policy.budgets.maxGraphNodes) {
                    gaps.push(gap('budget-exceeded', 'causal-link'));
                    return result;
                }
                seen.add(id);
                try {
                    const graph = await engine.execute({ op: 'get', objectId: id, includeProvenance: true });
                    if (graph.freshness && !graph.freshness.complete) {
                        gaps.push(gap('index-not-current', 'causal-link'));
                        continue;
                    }
                    const priority = (verb: string) => { const index = this.policy.relationPriority.indexOf(verb); return index < 0 ? this.policy.relationPriority.length : index; };
                    for (const edge of graph.relationships.sort((a, b) => priority(a.verb) - priority(b.verb))) {
                        const owner = edge.provenance?.recordId, entry = owner && view.entries.get(owner);
                        if (!entry || !view.ids.has(entry.recordId))
                            continue;
                        const target = edge.source === id ? edge.target : edge.source;
                        const proof = await this.versions.header(entry, view.commit), connection = { relation: edge.verb, source: edge.source, target: edge.target, proof };
                        const connected = [...path, connection];
                        if (!result.has(target))
                            result.set(target, connected);
                        next.push({ id: target, path: connected });
                    }
                }
                catch {
                    gaps.push(gap('index-not-current', 'causal-link'));
                }
            }
            frontier = next;
        }
        return result;
    }
    private async resolve(query: string, view: ReadView, gaps: Gap[]): Promise<string[]> {
        // Existing controlled identity/alias resolver, with remote providers disabled and bounded local sources.
        const eligible = [...view.entries.values()].filter(e => view.ids.has(e.recordId) && this.versions.adapter(e.schemaId));
        let truncated = false;
        const maxRows = this.policy.budgets.maxIndexBatchRows;
        const store = new Proxy(view.store, { get: (target, key) => {
                if (key === 'list')
                    return async (q: {
                        kind?: string;
                        schemaId?: string;
                        limit?: number;
                    } = {}) => {
                        const permitted = [...view.entries.values()].filter(e => view.ids.has(e.recordId) && (!q.kind || e.kind === q.kind) && (!q.schemaId || e.schemaId === q.schemaId));
                        const bound = Math.min(q.limit ?? maxRows, maxRows);
                        if (permitted.length > bound) truncated = true;
                        const selected = permitted.slice(0, bound);
                        if (selected.every(e => this.versions.adapter(e.schemaId)))
                            return selected.map(e => ({ recordId: e.recordId, schemaId: e.schemaId, payload: { kind: e.kind, title: e.title } }));
                        return target.list({ ...q, limit: bound });
                    };
                const value = Reflect.get(target, key);
                return typeof value === 'function' ? value.bind(target) : value;
            } });
        const resolved = await createResolveSpineFromContext({ store, extraRecordKinds: [...new Set(eligible.flatMap(e => e.kind ? [e.kind] : []))] }).resolve(query, { localOnly: true, limit: this.policy.graphSeedLimit });
        if (truncated) gaps.push(gap('budget-exceeded'));
        return resolved.map(r => r.curie.replace(/^local:/, '')).filter(id => view.ids.has(id));
    }
    actionHistory(request:HistoryRequest){if(!this.admission().allowed)throw new SourceUnavailable();return readActionHistory(this,request);}
    /** Lexical graph seeds share the admitted corpus, tokenizer, versions and
     * exact citations. Related graph passages never substitute for a text hit. */
    async lexicalSeeds(request:SearchRequest,sources?:SourceVersion[]):Promise<SearchResult>{
        if(!this.admission().indexEnabled)throw new SourceUnavailable('index-not-current');
        this.validate(request,'searchRequest');
        return withReadBudget(this.policy.budgets.maxQueryMs,async()=>{
            const view=await this.reads.view(),gaps:Gap[]=[],manifests:Manifest[]=[];
            if(sources){
                if(sources.length>this.policy.budgets.maxIndexBatchRows)throw new SourceUnavailable('budget-exceeded');
                for(const source of sources){
                    if(!this.ctx.validator.validate(source,'https://computable-lab.com/schema/computable-lab/query/composable-graph-query.schema.yaml#/$defs/canonicalSource').valid)throw new SourceUnavailable();
                    const id=source.kind==='record'?source.ref.id:source.recordId,entry=view.entries.get(id);
                    if(!entry||!this.allowed(entry,view,request))continue;
                    try{const adapterId=this.versions.adapter(entry.schemaId)!;
                        const payload=source.kind==='record'?(await this.versions.pinned(source.ref,view)).payload:await this.versions.committed(source);
                        manifests.push(await this.project(source,payload,adapterId));
                    }catch{gaps.push(gap('version-unavailable'));}
                }
            }else manifests.push(...await this.selected(request,view,gaps,new Map()));
            const rows=this.index.search(manifests.map(m=>m.key),request.query,this.policy.budgets.maxIndexBatchRows);
            if(this.index.lastSearchTruncated)gaps.push(gap('budget-exceeded'));
            const hits=[];
            for(const row of rows.slice(0,Math.min(request.limit??this.policy.budgets.maxHits,this.policy.budgets.maxHits))){
                try{hits.push({citation:await this.readSource({locator:row.citation.locator}),connections:[]});}catch{gaps.push(gap('version-unavailable'));}
            }
            await this.verifyView(view);
            return {schemaVersion:1,queryId:randomUUID(),version:request.version??{mode:'current'},freshness:{state:gaps.length?'catching-up':'current'},completeness:gaps.length?'partial':'complete',hits,gaps};
        });
    }
    async search(request: SearchRequest): Promise<SearchResult> {
        if(!this.admission().indexEnabled)throw new SourceUnavailable('index-not-current');
        this.validate(request, 'searchRequest');
        return withReadBudget(this.policy.budgets.maxQueryMs, async () => {
            const view = await this.reads.view(), gaps: Gap[] = [];
            if (this.failure)
                gaps.push(gap('index-not-current'));
            const recorded = new Map<string, Connection[]>();
            const manifests = await this.selected(request, view, gaps, recorded), keys = manifests.map(m => m.key), version = request.version ?? { mode: 'current' };
            const lexical = this.index.search(keys, request.query, this.policy.budgets.maxIndexBatchRows);
            if (this.index.lastSearchTruncated)
                gaps.push(gap('budget-exceeded'));
            const exact = [...view.entries.values()].filter(e => view.ids.has(e.recordId) && (e.recordId === request.query || e.title?.toLowerCase() === request.query.toLowerCase())).map(e => e.recordId);
            const seeds = [...new Set([...(request.scope?.relatedTo ?? []).filter(id => view.ids.has(id)), ...exact, ...lexical.slice(0, this.policy.graphSeedLimit).map(h => this.index.manifest(h.manifestKey)!.recordId)])];
            if (!seeds.length && version.mode === 'current')
                seeds.push(...await this.resolve(request.query, view, gaps));
            const connections = version.mode === 'current' ? await this.connections(seeds, view, gaps) : recorded;
            const selectedByRecord = new Map(manifests.map(m => [m.recordId, m]));
            const graphKeys = [...new Set(version.mode === 'current' ? [...seeds, ...connections.keys()] : seeds)].flatMap(id => selectedByRecord.has(id) ? [selectedByRecord.get(id)!.key] : []);
            const candidates = new Map<string, IndexedPassage & {
                score: number;
            }>();
            for (const row of this.index.passages(graphKeys, this.policy.budgets.maxIndexBatchRows))
                candidates.set(row.citation.id, { ...row, score: exact.includes(this.index.manifest(row.manifestKey)!.recordId) ? this.policy.ranking.identity : this.policy.ranking.graph });
            for (const row of lexical)
                candidates.set(row.citation.id, row);
            const ranked = [...candidates.values()].sort((a, b) => b.score - a.score || a.citation.id.localeCompare(b.citation.id));
            const context = contentHash({ query: request.query, scope: request.scope, version, actor: view.actor, ids: [...view.ids].sort(), commit: view.commit, keys: keys.sort(), generation: this.index.state('generation') });
            let offset = 0;
            if (request.cursor) {
                try {
                    const cursor = JSON.parse(Buffer.from(request.cursor, 'base64url').toString());
                    if (cursor.context !== context || !Number.isSafeInteger(cursor.offset) || cursor.offset < 0)
                        throw new Error();
                    offset = cursor.offset;
                }
                catch {
                    throw Object.assign(new Error('The source search cursor is invalid or stale.'), { status: 400 });
                }
            }
            const limit = Math.min(request.limit ?? this.policy.budgets.maxHits, this.policy.budgets.maxHits);
            const pointers = new Map(this.index.current().map(row => [row.record_id, row]));
            const hits = ranked.slice(offset, offset + limit).map(row => { const manifest = this.index.manifest(row.manifestKey)!; const current = pointers.get(manifest.recordId); const currentManifest = current && this.index.manifest(current.manifest_key); const reliable = current && current.header_hash === view.entries.get(manifest.recordId)?.hash && currentManifest; const uncertain = version.mode !== 'current' && !reliable; const historical = version.mode !== 'current' && Boolean(reliable) && currentManifest?.sourceHash !== manifest.sourceHash; if (version.mode !== 'current' && !reliable)
                gaps.push(gap('index-not-current')); return { citation: { ...row.citation, ...(historical || uncertain ? { sourceState: uncertain ? 'unknown' : 'historical', capturedState: row.citation.sourceState } : {}) }, connections: connections.get(manifest.recordId) ?? [] }; });
            const uniqueGaps = [...new Map(gaps.map(g => [g.scope + g.diagnostic.code, g])).values()];
            const result: SearchResult = { schemaVersion: 1, queryId: randomUUID(), version, freshness: { state: uniqueGaps.some(g => g.diagnostic.code === 'index-not-current') ? 'catching-up' : 'current', ...(view.commit ? { watermark: view.commit } : {}) }, completeness: uniqueGaps.length ? 'partial' : 'complete', hits, gaps: uniqueGaps, ...(offset + limit < ranked.length ? { nextCursor: Buffer.from(JSON.stringify({ context, offset: offset + limit })).toString('base64url') } : {}) };
            await this.verifyView(view);
            checkReadBudget();
            this.validate(result, 'searchResult');
            return result;
        });
    }
    /** Resolve an immutable history pin through the same bounded source adapters. No index or record writes. */
    async readPin(request:{pin:SourcePin}):Promise<Citation>{
        if(!this.admission().allowed)throw new SourceUnavailable();
        this.validate(request,'pinRequest');
        return withReadBudget(this.policy.budgets.maxSourceReadMs,async()=>{
            const view=await this.reads.view(),entry=view.entries.get(request.pin.id);
            if(!entry||!view.ids.has(request.pin.id))throw new SourceUnavailable();
            const adapterId=this.versions.adapter(entry.schemaId);
            if(!adapterId)throw new SourceUnavailable('extraction-unavailable');
            const source=await this.versions.pinned(request.pin,view),projection=await projectPassages(source.payload,adapterId,this.policy),passage=projection.passages[0];
            if(!passage)throw new SourceUnavailable(projection.diagnostic?.code??'extraction-unavailable');
            return this.readSource({locator:{kind:'record',ref:request.pin,fieldPath:passage.fieldPath,adapter:{id:adapterId,version:this.policy.version},anchor:passage.anchor,textHash:passage.textHash}});
        });
    }
    async readSource(request: {
        locator: Locator;
        offset?: number;
        length?: number;
    }): Promise<Citation> {
        if(!this.admission().allowed)throw new SourceUnavailable();
        this.validate(request, 'locatorRequest');
        if(request.locator.kind==='historical-capture'){
            if(!this.historical)throw new SourceUnavailable();
            const locator=request.locator;
            return withReadBudget(this.policy.budgets.maxSourceReadMs,()=>this.historical!.readCitation({...request,locator}));
        }
        const locator=request.locator;
        return withReadBudget(this.policy.budgets.maxSourceReadMs, async () => {
            const view = await this.reads.view(), id = locator.kind === 'record' ? locator.ref.id : locator.recordId;
            const entry = view.entries.get(id);
            if (!entry || !view.ids.has(id))
                throw new SourceUnavailable();
            const adapterId = this.versions.adapter(entry.schemaId);
            if (adapterId !== locator.adapter.id || locator.adapter.version !== this.policy.version)
                throw new SourceUnavailable('version-unavailable');
            try {
                const source = locator.kind === 'record' ? await this.versions.pinned(locator.ref, view) : { payload: await this.versions.committed(locator) };
                if([...knowledgeDependencyIds(source.payload),...(entry.kind==='evidence'?paperEvidenceSources(source.payload):[])].some(id=>!view.ids.has(id)))throw new SourceUnavailable();
                if (locator.kind === 'record-commit' && contentHash(source.payload) !== locator.contentHash)
                    throw new SourceUnavailable('version-unavailable');
                const projected = await projectPassages(source.payload, adapterId, this.policy);
                if (projected.state === 'failed')
                    throw new SourceUnavailable('extraction-unavailable');
                const identity = (anchor: Locator['anchor']) => { const { span, ...rest } = anchor; return rest; };
                const span = locator.anchor.span;
                const passage = projected.passages.find(p => p.fieldPath === locator.fieldPath && p.textHash === locator.textHash && contentHash(identity(p.anchor)) === contentHash(identity(locator.anchor)) && Boolean(span && p.start <= span.start && p.end >= span.end && span.end > span.start));
                if (!passage || !span)
                    throw new SourceUnavailable('version-unavailable');
                const offset = request.offset ?? 0, length = Math.min(request.length ?? (span.end - span.start), this.policy.budgets.maxSourceChars), excerpt = passage.text.slice(span.start - passage.start + offset, Math.min(span.end - passage.start, span.start - passage.start + offset + length));
                if (!excerpt)
                    throw new SourceUnavailable('version-unavailable');
                const anchor = { ...locator.anchor, span: { ...span, start: span.start + offset, end: span.start + offset + excerpt.length } };
                const diagnostics: Diagnostic[] = [];
                for (const attachment of this.policy.adapters[adapterId]!.attachments ?? []) {
                    const target = pathValue(source.payload, attachment.path);
                    if (typeof target !== 'string' || !target)
                        continue;
                    let available = false;
                    try {
                        available = attachment.kind === 'record' ? view.ids.has(target) : Boolean(await this.ctx.repoAdapter.getFileHeader?.(target));
                    }
                    catch { /* Never expose an attachment path or credential in a diagnostic. */ }
                    if (!available)
                        diagnostics.push({ code: 'unavailable-source', message: 'The original attachment is unavailable; this passage is retained extracted text.' });
                }
                const current = await this.versions.header(entry, view.commit), historical = locator.kind === 'record-commit' ? current.blobHash !== locator.blobHash : contentHash(await this.versions.committed(current)) !== contentHash(source.payload);
                const metadata = this.policy.adapters[adapterId]!;
                const result: Citation = { id: contentHash({ locator, offset, length }), sourceClass: metadata.sourceClass, meaning: metadata.meaning, sourceState: historical ? 'historical' : this.state(source.payload), ...(historical ? { capturedState: this.state(source.payload) } : {}), locator: { ...locator, anchor }, excerpt, ...(diagnostics.length ? { diagnostics } : {}) };
                this.validate(result, 'citation');
                await this.verifyView(view);
                checkReadBudget();
                return result;
            }
            catch (error) {
                if (error instanceof SourceUnavailable)
                    throw error;
                throw new SourceUnavailable('version-unavailable');
            }
        });
    }
}
export const createSourceRetrievalService = (ctx: Context, path: string) => new SourceRetrievalService(ctx, path);
