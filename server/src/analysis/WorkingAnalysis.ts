import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import type { AppContext } from '../server.js';
import type { ReadContext } from '../readContext.js';
import type { RecordEnvelope, RecordStore } from '../store/types.js';
import { contentHash, object, token, withRecordLock } from '../revisions/RecordRevisionService.js';
import { retryRecordDecision } from '../transactions/recordOperation.js';
import { AgentRuntimeError } from '../agent-runtime/AgentTaskRuntime.js';
export const WORKING_SCHEMA = 'https://computable-lab.com/schema/computable-lab/workflow/working-analysis.schema.yaml';
export interface WorkingPin {
    recordId: string;
    revision: string;
    fingerprint: string;
}
export interface WorkingTag {
    sessionId: string;
    owner: string;
    state: 'unreleased';
}
export interface WorkingJob {
    id: string;
    sampleId: string;
    fingerprint: string;
    version: number;
    status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
    analysisRunId?: string;
    measurementId?: string;
    packageId?: string;
    methodId?: string;
    reused?: boolean;
    result?: Record<string, unknown>;
    error?: string;
}
export interface WorkingSession {
    schemaVersion?:1;
    kind: 'working-analysis-session';
    id: string;
    owner: string;
    component: string;
    runId: string;
    taskOwner: {
        conversationId: string;
        taskId: string;
        actionId: string;
    };
    version: number;
    checkpoint: number;
    state: 'unreleased';
    dirty: boolean;
    configuration: Record<string, unknown>;
    domainState?:Record<string,unknown>;
    sources: WorkingPin[];
    sourceFingerprints: Record<string, string>;
    jobs: Record<string, WorkingJob>;
    desiredJobs: Record<string, string>;
    selectedResults: Record<string, Record<string, unknown>>;
    previousResults?:Record<string,Record<string,unknown>>;
    requests: Record<string, {
        fingerprint: string;
        version: number;
        jobIds: string[];
        phase?: 'configured' | 'queued' | 'complete';
    }>;
    frozenViews: Array<{
        id: string;
        version: number;
        evidence?:Record<string,unknown>;
        configuration: Record<string, unknown>;
        sources: WorkingPin[];
        selectedResults: Record<string, Record<string, unknown>>;
    }>;
}
export function workingAnalysisPolicy(ctx: Pick<AppContext, 'validator'>) {
    const raw = parse(readFileSync(new URL('../../../config/analysis/working-analysis.yaml', import.meta.url), 'utf8'));
    if (!ctx.validator.validate(raw, WORKING_SCHEMA).valid)
        throw new AgentRuntimeError('Working-analysis configuration is invalid.', 503);
    return raw as {
        version: 1;
        components: Record<string,{minSamples:number;standardOnly:boolean}>;
        concurrency: number;
        prepareAttempts: number;
        untaggedKinds: string[];
        recordSchema: string;
        inputSchema: string;
        operations: {
            update: string;
            analyze: string;
            cancel: string;
            resume: string;
            save:string;
        };
    };
}
export const workingPin = (record: RecordEnvelope): WorkingPin => ({ recordId: record.recordId, revision: token(record)!, fingerprint: contentHash(record.payload) });
/** Shared persistence only. This record never asserts scientific completion. */
/** Read-only view of a working analysis: session retrieval plus source
 * verification. Mutation lives in WorkingAnalysisStore, which delegates here so
 * there is exactly one read implementation. */
export class WorkingAnalysisReader {
    constructor(readonly ctx: Pick<ReadContext, 'store' | 'validator' | 'authorizationService'>, readonly actor: string) { }
    idFor(input: Pick<WorkingSession, 'component' | 'runId' | 'taskOwner'>) { return 'WKA-' + contentHash([this.actor, input]).slice(0, 32).toUpperCase(); }
    async read(id: string) {
        const record = await this.ctx.store.get(id);
        if (!record || object(record.payload).kind !== 'working-analysis-session' || object(record.payload).owner !== this.actor || !await this.ctx.authorizationService.canAccess(this.actor, 'read', record))
            throw new AgentRuntimeError('The working analysis is unavailable.', 403);
        if (!this.ctx.validator.validate(record.payload, workingAnalysisPolicy(this.ctx).recordSchema).valid)
            throw new AgentRuntimeError('The working analysis is invalid.', 503);
        return { record, session: structuredClone(record.payload) as WorkingSession };
    }
    async verifySources(session: WorkingSession) {
        if (!session.sources.length) return;
        const acl = await this.ctx.authorizationService.buildAclSnapshot();
        for (const source of session.sources) {
            const record = await this.ctx.store.get(source.recordId);
            if (!record || !await this.ctx.authorizationService.canAccess(this.actor, 'read', record, acl))
                throw new AgentRuntimeError('Working-analysis source access was revoked: ' + source.recordId, 403);
            if (contentHash(record.payload) !== source.fingerprint)
                throw new AgentRuntimeError('A working-analysis source changed. Reselect its current version: ' + source.recordId, 409);
        }
    }
}
export class WorkingAnalysisStore {
    readonly reader: WorkingAnalysisReader;
    constructor(readonly ctx: AppContext, readonly actor: string) { this.reader = new WorkingAnalysisReader(ctx, actor); }
    idFor(input: Pick<WorkingSession, 'component' | 'runId' | 'taskOwner'>) { return this.reader.idFor(input); }
    async read(id: string) { return this.reader.read(id); }
    async verifySources(session: WorkingSession) { return this.reader.verifySources(session); }
    async create(input: Pick<WorkingSession, 'component' | 'runId' | 'taskOwner'>) {
        const id = this.idFor(input);
        return retryRecordDecision(this.ctx.store, { actorId: this.actor, operationId: 'working-analysis/' + id + '/create', input, message: 'Retain unreleased working analysis' }, async () => {
            const prior = await this.ctx.store.get(id);
            if (prior)
                return (await this.read(id)).session;
            const session: WorkingSession = { schemaVersion:1,kind: 'working-analysis-session', id, owner: this.actor, ...input, version: 0, checkpoint: 0, state: 'unreleased', dirty: true, configuration: {}, sources: [], sourceFingerprints: {}, jobs: {}, desiredJobs: {}, selectedResults: {}, requests: {}, frozenViews: [] };
            await this.write(session);
            return session;
        });
    }
    inputId(sessionId:string){return 'WKIN-'+contentHash([this.actor,sessionId]).slice(0,32).toUpperCase()}
    async ensureInput(session:WorkingSession){
        const id=this.inputId(session.id),before=await this.ctx.store.get(id),payload={kind:'working-analysis-input',id,owner:this.actor,sessionId:session.id,version:session.version,configurationHash:contentHash(session.configuration)};
        if(before){if(object(before.payload).owner!==this.actor||object(before.payload).sessionId!==session.id)throw new AgentRuntimeError('Working input ownership changed.',403);if(contentHash(before.payload)===contentHash(payload))return id;}
        const envelope={recordId:id,schemaId:workingAnalysisPolicy(this.ctx).inputSchema,payload},saved=before?await this.ctx.store.update({envelope,expectedSha:token(before)!,actor:this.actor}):await this.ctx.store.create({envelope,actor:this.actor});
        if(!saved.success||!await this.ctx.authorizationService.ensureOwnerPolicy(envelope,this.actor))throw new AgentRuntimeError('Could not retain the working input version.',409);
        return id;
    }
    async write(session: WorkingSession, before?: RecordEnvelope) {
        if (session.owner !== this.actor || session.state !== 'unreleased')
            throw new AgentRuntimeError('Working persistence cannot publish a scientific result.', 403);
        if (before && contentHash(before.payload) === contentHash(session))
            return;
        if (before)
            session.checkpoint = Number(object(before.payload).checkpoint) + 1;
        const envelope = { recordId: session.id, schemaId: workingAnalysisPolicy(this.ctx).recordSchema, payload: session };
        const result = before ? await this.ctx.store.update({ envelope, expectedSha: token(before)!, actor: this.actor }) : await this.ctx.store.create({ envelope, actor: this.actor });
        if (!result.success)
            throw new AgentRuntimeError('Could not retain working analysis: ' + JSON.stringify(result.error ?? result.validation ?? result.lint), 409);
        if (!await this.ctx.authorizationService.ensureOwnerPolicy(envelope, this.actor))
            throw new AgentRuntimeError('Could not preserve working-analysis ownership.', 503);
        if(!before||object(before.payload).version!==session.version)await this.ensureInput(session);
    }
    async change<T>(id: string, key: string, input: unknown, work: (session: WorkingSession) => T | Promise<T>) {
        return withRecordLock(this.ctx.store, 'working-analysis:' + id, () => retryRecordDecision(this.ctx.store, { actorId: this.actor, operationId: 'working-analysis/' + id + '/' + key, input, message: 'Checkpoint unreleased working analysis' }, async () => {
            const { record, session } = await this.read(id), value = await work(session);
            await this.write(session, record);
            return value;
        }));
    }
    /** Final review can retain a frozen view without adopting or signing it. */
    async freeze(id: string, expectedVersion: number, key: string) {
        return this.change(id, 'freeze/' + key, { expectedVersion, key }, session => {
            if (session.version !== expectedVersion)
                throw new AgentRuntimeError('The working analysis changed before review.', 409);
            const frozen = { id: key, version: session.version, configuration: structuredClone(session.configuration), sources: structuredClone(session.sources), selectedResults: structuredClone(session.selectedResults) };
            session.frozenViews.push(frozen);
            return frozen;
        });
    }
}
/** Restrict a native preparation/runner to new private working records and its
 * own existing working records. Adopted inputs are always read-only here. */
export function workingContext(ctx: AppContext, store: RecordStore, tag: WorkingTag) {
    const created = new Set<string>();
    const wrapped = new Proxy(store, { get(target, key) {
            if (key === 'operationActor')
                return () => tag.owner;
            if (key === 'create')
                return async (input: Parameters<RecordStore['create']>[0]) => {
                    const payload = object(input.envelope.payload), kind = String(payload.kind);
                    const envelope = { ...input.envelope, payload: { ...payload, ...(workingAnalysisPolicy(ctx).untaggedKinds.includes(kind) ? {} : { workingAnalysis: tag }) } };
                    const result = await target.create({ ...input, envelope, actor: tag.owner });
                    if (!result.success)
                        throw new AgentRuntimeError('Working ' + kind + ' validation: ' + JSON.stringify(result.validation ?? result.lint ?? result.error), 422);
                    created.add(envelope.recordId);
                    return result;
                };
            if (key === 'update')
                return async (input: Parameters<RecordStore['update']>[0]) => {
                    const before = await target.get(input.envelope.recordId), mark = object(object(before?.payload).workingAnalysis);
                    if (!created.has(input.envelope.recordId) && (mark.sessionId !== tag.sessionId || mark.owner !== tag.owner))
                        throw new AgentRuntimeError('Working analysis cannot update an adopted source.', 403);
                    return target.update({ ...input, envelope: { ...input.envelope, payload: { ...object(input.envelope.payload), ...(workingAnalysisPolicy(ctx).untaggedKinds.includes(String(object(input.envelope.payload).kind)) ? {} : { workingAnalysis: tag }) } }, actor: tag.owner });
                };
            if (key === 'delete')
                return async () => { throw new AgentRuntimeError('Working analysis cannot delete source evidence.', 403); };
            const value = Reflect.get(target, key);
            return typeof value === 'function' ? value.bind(target) : value;
        } });
    const authorizationService = new Proxy(ctx.authorizationService, { get(target, key) {
            if (key === 'canAccess')
                return async (actor: string, action: Parameters<AppContext['authorizationService']['canAccess']>[1], record: RecordEnvelope, snapshot?: Parameters<AppContext['authorizationService']['canAccess']>[3]) => actor === tag.owner && created.has(record.recordId) || target.canAccess(actor, action, record, snapshot);
            const value = Reflect.get(target, key);
            return typeof value === 'function' ? value.bind(target) : value;
        } });
    return { ctx: { ...ctx, store: wrapped, authorizationService } as AppContext, created };
}
const pools = new WeakMap<object, {
    active: number;
    waiters: Array<() => void>;
}>();
export async function withAnalysisSlot<T>(ctx: AppContext, work: () => Promise<T>) {
    let pool = pools.get(ctx.store);
    if (!pool) {
        pool = { active: 0, waiters: [] };
        pools.set(ctx.store, pool);
    }
    const current = pool;
    if (current.active >= workingAnalysisPolicy(ctx).concurrency)
        await new Promise<void>(resolve => current.waiters.push(resolve));
    else
        current.active++;
    try {
        return await work();
    }
    finally {
        const next = current.waiters.shift();
        if (next)
            next();
        else
            current.active--;
    }
}
