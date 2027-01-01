import type { AppContext } from '../server.js';
import { contentHash, object, withRecordLock } from '../revisions/RecordRevisionService.js';
import { prepareRecordDecision, retryRecordDecision, RecordDecisionError } from '../transactions/recordOperation.js';
import { AgentRuntimeError } from '../agent-runtime/AgentTaskRuntime.js';
import { gcReviewContext, gcWorkflowPolicy, gcWorkingResult, readGcRecord, stageGcAttachment, verifyGcAnalysisSources } from './GcWorkflow.js';
import { stageGcReview, gcReviewPolicy } from './GcReview.js';
import { verifyAcquisitionPackage } from '../storage/acquisitionPackage.js';
import { AnalysisRunner } from './analysisRunner.js';
import { AnalysisService } from './analysisService.js';
import { type WorkingSession, WorkingAnalysisStore, WORKING_SCHEMA, workingAnalysisPolicy, workingContext, workingPin, withAnalysisSlot, type WorkingPin,type WorkingJob, type WorkingTag } from './WorkingAnalysis.js';
export type {WorkingSample,GcWorkingConfiguration} from './GcWorkingTypes.js';
import type {WorkingSample,GcWorkingConfiguration} from './GcWorkingTypes.js';
import {readWorkingStandard,workingSamples,WORKING_STANDARD_ID} from './GcWorkingStandard.js';
import {readWorkingGcEvidence} from './GcWorkingEvidence.js';
import {captureAlignmentUndo, type AlignmentHistory} from './GcAlignmentUndo.js';
import {retentionAlignmentProblem} from './GcRetentionAlignment.js';
export interface WorkingIntent extends Record<string, unknown> {
    operation: string;
    expectedVersion: number;
    configuration?: GcWorkingConfiguration;
    sampleIds?: string[];
    jobIds?: string[];
    rerun?: boolean;
    evidenceHash?:string;
}
const active = new WeakMap<object, Map<string, AbortController>>();
const fingerprint = (configuration: GcWorkingConfiguration, sample: WorkingSample, sourceFingerprint: string) => contentHash({ sourceFingerprint, standard: sample.id===WORKING_STANDARD_ID?configuration.standardSource?.source:undefined, source: sample.source, parameters: sample.parameters });
/** Keep undo in the private working session, outside the scientific configuration and exports. */
function updateAlignmentHistory(session: WorkingSession, old: GcWorkingConfiguration, next: GcWorkingConfiguration) {
    const previous = session.domainState?.alignmentHistory as AlignmentHistory | undefined;
    const history = new Map<string, AlignmentHistory[string]>();
    const sameReference = contentHash([old.standardRef, old.standardSource?.source]) === contentHash([next.standardRef, next.standardSource?.source]);
    for (const sample of next.samples) {
        if (!sample.alignment || !sameReference) continue;
        const before = old.samples?.find(s => s.id === sample.id);
        if (!before || contentHash(before.source) !== contentHash(sample.source)) continue;
        const stack = previous && Object.hasOwn(previous, sample.id) ? previous[sample.id]! : [];
        const last = stack.at(-1);
        let retained = stack;
        if (contentHash(before.alignment) !== contentHash(sample.alignment)) {
            retained = last?.previous && contentHash(last.previous) === contentHash(sample.alignment)
                ? stack.slice(0, -1)
                : [...stack, captureAlignmentUndo(before, sample)];
        }
        if (retained.length) history.set(sample.id, retained);
    }
    if (history.size) session.domainState = {...session.domainState, alignmentHistory: Object.fromEntries(history)};
    else if (session.domainState) delete session.domainState.alignmentHistory;
}
/** GC owner for unreleased work. It invokes ordinary acquisition/integration
 * preparation and the existing runner; it never accepts a scientific draft. */
export class GcWorkingAnalysis {
    readonly sessions: WorkingAnalysisStore;
    constructor(readonly ctx: AppContext, readonly actor: string, private readonly authorize: () => Promise<void>, private readonly execute?: (ctx: AppContext, runId: string, signal: AbortSignal) => Promise<unknown>) { this.sessions = new WorkingAnalysisStore(ctx, actor); }
    async get(id: string) { const { session } = await this.sessions.read(id); await this.sessions.verifySources(session); return session; }
    async configure(id: string, expectedVersion: number, configuration: GcWorkingConfiguration, key: string, requestFingerprint?: string) {
        if (!this.ctx.validator.validate(configuration, WORKING_SCHEMA + '#/$defs/configuration').valid)
            throw new AgentRuntimeError('Invalid working GC selection or parameters.', 400);
        // An applied alignment must be internally consistent with its own
        // measured anchors before it can enter a working version. Drift against
        // the current peak tables is verified whenever evidence is read.
        for (const sample of configuration.samples)
            if (sample.alignment) {
                const problem = retentionAlignmentProblem(sample.alignment);
                if (problem) throw new AgentRuntimeError('The retention alignment is not usable: ' + problem, 400);
            }
        const owner=(await this.sessions.read(id)).session,mode=workingAnalysisPolicy(this.ctx).components[owner.component];
        if(!mode||mode.standardOnly&&(!configuration.standardSource||configuration.samples.length)||!mode.standardOnly&&configuration.review)throw new AgentRuntimeError('This selection does not belong to this working surface.',400);
        if(configuration.samples.some(s=>s.id===WORKING_STANDARD_ID))throw new AgentRuntimeError('That sample identity is reserved for the standard.',400);
        if (new Set(workingSamples(configuration).map(s => s.id)).size !== workingSamples(configuration).length)
            throw new AgentRuntimeError('Working sample identities must be unique.', 400);
        const standard=await readWorkingStandard(this.ctx,this.actor,configuration,true),next=structuredClone(configuration),pins=[...standard.pins];
        if(next.standardSource)next.standardSource.parameters=structuredClone(standard.parameters);
        if(next.review?.libraryId){const reference=(await import('./GcFormProposal.js')).gcReferenceTable(next.review.libraryId);if(next.review.referenceRevision&&next.review.referenceRevision!==reference.revision)throw new AgentRuntimeError('The selected reference library changed. Choose its current version.',409);next.review.referenceRevision=reference.revision;}
        const standardPins = [...pins], sourceFingerprints: Record<string, string> = {};
        for (const sample of workingSamples(next)) {
            const samplePins: WorkingPin[] = [];
            let starting = { ...standard.parameters };
            delete starting.manual_splits;
            if (sample.source.measurementId) {
                const source = await gcReviewContext(this.ctx, this.actor, { measurementId: sample.source.measurementId });
                if (object(source.target.payload).workingAnalysis && !(mode.standardOnly && sample.id===WORKING_STANDARD_ID && configuration.review?.baseStandardRef))
                    throw new AgentRuntimeError('Select an original acquisition rather than another private working copy.', 400);
                samplePins.push(...[source.target, source.method, source.pkg].map(workingPin));
                if (sample.source.analysisRunId) {
                    const measured = await gcWorkingResult(this.ctx, this.actor, { measurementId: sample.source.measurementId, analysisRunId: sample.source.analysisRunId });
                    starting = object(measured.analysisRun.payload).parameters as typeof starting;
                    samplePins.push(workingPin(measured.analysisRun), ...Object.values(measured.artifacts).map(workingPin));
                }
            }
            pins.push(...samplePins);
            const sourcePins=sample.id===WORKING_STANDARD_ID?[...standardPins,...samplePins]:samplePins;
            sourceFingerprints[sample.id] = mode.standardOnly?await (await import('./GcStandardWorking.js')).standardCalculationFingerprint(this.ctx,sourcePins):contentHash(sourcePins);
            sample.parameters = sample.parameters ?? starting;
            if (!this.ctx.validator.validate(sample.parameters, 'https://computable-lab.com/schema/computable-lab/workflow/gc-review.schema.yaml#/$defs/parameters').valid)
                throw new AgentRuntimeError('Working integration parameters are invalid.', 400);
        }
        return this.sessions.change(id, 'configure/' + key, { expectedVersion, configuration }, session => {
            if (session.version !== expectedVersion)
                throw new AgentRuntimeError('Another edit changed this working analysis. Reload its current selection.', 409);
            if (contentHash(session.configuration) === contentHash(next) && contentHash(session.sourceFingerprints) === contentHash(sourceFingerprints)) {
                if (requestFingerprint)
                    session.requests[key] = { fingerprint: requestFingerprint, version: session.version, jobIds: [], phase: 'configured' };
                return session;
            }
            const old = session.configuration as GcWorkingConfiguration;
            const oldFingerprints = session.sourceFingerprints;
            session.sourceFingerprints = sourceFingerprints;
            if (session.component === 'gc-analysis') updateAlignmentHistory(session, old, next);
            session.configuration = next;
            session.sources = [...new Map(pins.map(p => [p.recordId, p])).values()];
            session.version++;
            session.dirty = true;
            for (const sampleId of new Set([...Object.keys(session.selectedResults), ...Object.keys(session.desiredJobs)])) {
                const before = (old.samples?workingSamples(old):[]).find(s=>s.id===sampleId), after = workingSamples(next).find(s => s.id === sampleId);
                if (!before || !after || fingerprint(old, before, oldFingerprints[sampleId]!) !== fingerprint(next, after, sourceFingerprints[sampleId]!)) {
                    if(before&&after&&contentHash(before.source)===contentHash(after.source)&&oldFingerprints[sampleId]===sourceFingerprints[sampleId]){if(session.selectedResults[sampleId])(session.previousResults??={})[sampleId]=session.selectedResults[sampleId]!;}else if(session.previousResults)delete session.previousResults[sampleId];
                    delete session.selectedResults[sampleId];
                    delete session.desiredJobs[sampleId];
                }
            }
            if (requestFingerprint)
                session.requests[key] = { fingerprint: requestFingerprint, version: session.version, jobIds: [], phase: 'configured' };
            return session;
        });
    }
    async perform(id: string, intent: WorkingIntent, requestId: string) {
        if (!this.ctx.validator.validate(intent, WORKING_SCHEMA + '#/$defs/operation').valid)
            throw new AgentRuntimeError('Invalid working-analysis operation.', 400);
        const policy = workingAnalysisPolicy(this.ctx), first = (await this.sessions.read(id)).session, requestHash = contentHash(intent);
        let prior = first.requests[requestId];
        if (prior && prior.fingerprint !== requestHash)
            throw new AgentRuntimeError('This working request ID was already used for different input.', 409);
        if (!prior) {
            if (first.version !== intent.expectedVersion)
                throw new AgentRuntimeError('The working analysis changed. Reload its current version.', 409);
            if (intent.configuration) {
                await this.configure(id, intent.expectedVersion, intent.configuration, requestId, requestHash);
                prior = (await this.sessions.read(id)).session.requests[requestId];
            }
        }
        if (prior?.phase === 'configured' && first.requests[requestId] && first.version !== prior.version)
            throw new AgentRuntimeError('The working inputs changed after this request was prepared.', 409);
        if (intent.rerun && intent.operation !== policy.operations.analyze)
            throw new AgentRuntimeError('Only an explicit Analyze request can start a fresh trial.', 400);
        if (intent.operation === policy.operations.cancel) {
            await this.sessions.change(id, 'cancel/' + requestId, intent, session => {
                for (const job of Object.values(session.jobs))
                    if ((!intent.jobIds || intent.jobIds.includes(job.id)) && ['queued', 'running', 'interrupted'].includes(job.status)) {
                        job.status = 'cancelled';
                        active.get(this.ctx.store)?.get(job.id)?.abort();
                    }
                session.requests[requestId] = { fingerprint: requestHash, version: session.version, jobIds: [] };
                return null;
            });
            const cancelled = (await this.sessions.read(id)).session;
            await this.ctx.actionProvenance?.recordExternal('cancelled',requestId,{reason:'Native working analysis cancellation recorded.'});
            for (const job of Object.values(cancelled.jobs))
                if (job.status === 'cancelled' && job.analysisRunId)
                    await this.cancelQueuedRun(id, job.analysisRunId);
            return (await this.sessions.read(id)).session;
        }
        if(intent.operation===policy.operations.save){
            if(prior?.phase==='complete'){await this.sessions.change(id,'save-view/'+requestId,intent,()=>null);return this.get(id);}
            const session=await this.get(id),evidence=await readWorkingGcEvidence(this.ctx,this.actor,session);
            if(intent.evidenceHash!==evidence.evidenceHash)throw new AgentRuntimeError('The displayed analysis changed. Review the current values before saving.',409);
            await this.sessions.change(id,'save-view/'+requestId,intent,current=>{
                if(current.version!==evidence.version||contentHash(current.selectedResults)!==contentHash(session.selectedResults))throw new AgentRuntimeError('The analysis changed while saving this view.',409);
                current.frozenViews.push({id:'GCVIEW-'+contentHash([id,requestId]).slice(0,24),version:current.version,configuration:structuredClone(current.configuration),sources:structuredClone(current.sources),selectedResults:structuredClone(current.selectedResults),evidence:{evidenceHash:evidence.evidenceHash,matrix:evidence.matrix,targets:evidence.targets,matches:evidence.matches,standardStatus:evidence.standardStatus,artifactPins:evidence.artifactPins,presentation:evidence.presentation,diagnostics:evidence.diagnostics,traceSources:evidence.traces.map(t=>({id:t.id,analysisRunId:t.analysisRunId,signalArtifactId:t.signalArtifactId,peakArtifactId:t.peakArtifactId,raw:t.raw??false}))}});
                current.dirty=false;current.requests[requestId]={fingerprint:requestHash,version:current.version,jobIds:[],phase:'complete'};return null;
            });return this.get(id);
        }
        if (intent.operation === policy.operations.update) {
            await this.sessions.change(id, 'update/' + requestId, intent, session => { session.requests[requestId] = { fingerprint: requestHash, version: session.version, jobIds: [] }; return null; });
            return this.get(id);
        }
        await this.authorize();
        const selection = await this.get(id), configuration = selection.configuration as GcWorkingConfiguration;
        if (!(configuration.standardRef||configuration.standardSource) || configuration.samples.length<(workingAnalysisPolicy(this.ctx).components[selection.component]?.minSamples??Infinity))
            throw new AgentRuntimeError('Choose a standard and sample acquisitions.', 400);
        let jobIds = prior?.phase === 'queued' ? prior.jobIds : undefined;
        if (!jobIds) {
            const expectedVersion = prior?.version ?? intent.expectedVersion;
            if (selection.version !== expectedVersion)
                throw new AgentRuntimeError('The selection changed before analysis could be queued.', 409);
            if (intent.sampleIds?.some(sampleId => !workingSamples(configuration).some(sample => sample.id === sampleId)))
                throw new AgentRuntimeError('Choose samples from this working analysis.', 400);
            // An explicit new analysis revalidates original bytes before cached reuse.
            // A retry of the same request recovers its original jobs without re-running.
            const invalidCached = new Set<string>();
            for (const job of Object.values(selection.jobs).filter(j => j.status === 'succeeded')) {
                const sample = workingSamples(configuration).find(s => s.id === job.sampleId);
                if (sample?.source.folder && job.packageId)
                    try {
                        await verifyAcquisitionPackage(this.ctx, job.packageId);
                    }
                    catch {
                        invalidCached.add(job.id);
                    }
            }
            jobIds = await this.sessions.change(id, 'queue/' + requestId, intent, session => {
                if (session.version !== expectedVersion)
                    throw new AgentRuntimeError('The selection changed before analysis could be queued.', 409);
                const config = session.configuration as GcWorkingConfiguration, ids: string[] = [];
                for (const sample of workingSamples(config).filter(s => !intent.sampleIds || intent.sampleIds.includes(s.id))) {
                    const hash = fingerprint(config, sample, session.sourceFingerprints[sample.id]!), cached = Object.values(session.jobs).find(j => !intent.rerun && !invalidCached.has(j.id) && j.sampleId === sample.id && j.fingerprint === hash && ['succeeded', 'queued', 'running', 'interrupted'].includes(j.status));
                    if (cached) {
                        session.desiredJobs[sample.id] = cached.id;
                        ids.push(cached.id);
                        if (cached.status === 'succeeded')
                            session.selectedResults[sample.id] = cached.result!;
                        continue;
                    }
                    const jobId = 'WJOB-' + contentHash([id, requestId, sample.id, hash]).slice(0, 32).toUpperCase();
                    session.desiredJobs[sample.id] = jobId;
                    if (Object.values(session.jobs).some(j => j.sampleId === sample.id && j.fingerprint === hash && invalidCached.has(j.id)))
                        delete session.selectedResults[sample.id];
                    session.jobs[jobId] = { id: jobId, sampleId: sample.id, fingerprint: hash, version: session.version, status: 'queued' };
                    ids.push(jobId);
                }
                session.requests[requestId] = { fingerprint: requestHash, version: session.version, jobIds: ids, phase: 'queued' };
                return ids;
            });
        }
        await Promise.all(jobIds.map(jobId => withAnalysisSlot(this.ctx, () => this.run(id, jobId))));
        return this.get(id);
    }
    private async prepare(id: string, jobId: string) {
        const tag: WorkingTag = { sessionId: id, owner: this.actor, state: 'unreleased' };
        const operation = { actorId: this.actor, operationId: 'working-analysis/' + id + '/prepare/' + jobId, input: { id, jobId }, message: 'Prepare private GC integration trial' };
        // Prepare one record plan at a time. Engines and evidence reads remain
        // concurrent; a second long preparation must not starve the first
        // through repeated repository-head invalidation. No Git lock or record
        // transaction is held while acquisition bytes are staged.
        return withRecordLock(this.ctx.store, 'working-analysis-prepare', async () => {
        for (let attempt = 0;; attempt++)
            try {
                return await prepareRecordDecision(this.ctx.store, operation, async (store) => {
                    const { session } = await this.sessions.read(id);
                    await this.sessions.verifySources(session);
                    const job = session.jobs[jobId]!, configuration = session.configuration as GcWorkingConfiguration, sample = workingSamples(configuration).find(s => s.id === job.sampleId);
                    if (!sample || job.status === 'cancelled' || fingerprint(configuration, sample, session.sourceFingerprints[sample.id]!) !== job.fingerprint)
                        return null;
                    const standard = await readWorkingStandard(this.ctx,this.actor,configuration), working = workingContext(this.ctx, store, tag), ctx = working.ctx;
                    if (sample.source.measurementId && sample.source.analysisRunId) {
                        const result = await gcWorkingResult(this.ctx, this.actor, { measurementId: sample.source.measurementId, analysisRunId: sample.source.analysisRunId });
                        if (contentHash(object(result.analysisRun.payload).parameters) === contentHash(sample.parameters)) {
                            const source = await gcReviewContext(this.ctx, this.actor, { measurementId: sample.source.measurementId });
                            return { analysisRunId: result.analysisRun.recordId, measurementId: sample.source.measurementId, methodId: source.method.recordId, packageId: source.pkg.recordId, reused: true };
                        }
                    }
                    let method=standard.method;
                    if(!method){
                        const policy=gcWorkflowPolicy(),methodId=policy.prefixes.method+policy.workingMethod.idSuffix+contentHash([id,jobId]).slice(0,24).toUpperCase();
                        if(!await ctx.store.get(methodId))await ctx.store.create({envelope:{recordId:methodId,schemaId:policy.schemas.method,payload:{kind:'gc-method',id:methodId,name:policy.workingMethod.name,method_version:policy.workingMethod.methodVersion,createdBy:this.actor}}});
                        method=(await ctx.store.get(methodId))!;
                    }
                    const source = sample.source.measurementId ? await gcReviewContext(this.ctx, this.actor, { measurementId: sample.source.measurementId }) : null;
                    const attached = await stageGcAttachment(ctx, this.actor, { operation: source ? 'use-gc-package' : 'attach-gc-package', requestId: jobId, runId: source?.run.recordId ?? session.runId, methodId: method.recordId, ...(source ? { packageId: source.pkg.recordId } : sample.source.folder) }, () => new Date().toISOString(), method, tag);
                    const queued = object(await stageGcReview(ctx, this.actor, { operation: 'integrate-gc', requestId: jobId, measurementId: attached.measurementId, parameters: sample.parameters }, () => new Date().toISOString(), tag));
                    await this.ctx.actionProvenance?.bindResult(queued);
                    for (const recordId of working.created) {
                        const record = await store.get(recordId);
                        if (record && object(record.payload).kind !== 'access-policy' && !await this.ctx.authorizationService.ensureOwnerPolicy(record, this.actor))
                            throw new AgentRuntimeError('Could not retain private working source ownership.', 503);
                    }
                    return { analysisRunId: String(queued.analysisRunId), measurementId: String(attached.measurementId), methodId: String(attached.methodId), packageId: String(attached.packageId), reused: false };
                });
            }
            catch (error) {
                const code = object(object((error as {
                    transaction?: unknown;
                }).transaction).error).code;
                if (attempt + 1 >= workingAnalysisPolicy(this.ctx).prepareAttempts || code !== 'conflict')
                    throw error;
            }
        });
    }
    private async run(id: string, jobId: string) {
        return withRecordLock(this.ctx.store, 'working-analysis-job:' + jobId, async () => {
            const { session } = await this.sessions.read(id), job = session.jobs[jobId];
            if (!job || ['cancelled', 'failed'].includes(job.status))
                return;
            if (job.status === 'succeeded') {
                if (job.result)
                    await this.sessions.change(id, 'completed/' + jobId, job.result, () => null);
                return;
            }
            let controllers = active.get(this.ctx.store);
            if (!controllers) {
                controllers = new Map();
                active.set(this.ctx.store, controllers);
            }
            const controller = new AbortController();
            controllers.set(jobId, controller);
            try {
                await this.authorize();
                await this.sessions.verifySources(session);
                const prepared = job.analysisRunId ? { analysisRunId: job.analysisRunId, measurementId: job.measurementId!, methodId: job.methodId, packageId: job.packageId, reused: job.reused ?? false } : await this.prepare(id, jobId);
                if (!prepared) {
                    await this.checkpoint(id, jobId, 'cancelled');
                    return;
                }
                await this.sessions.change(id, 'prepared/' + jobId, prepared, current => {
                    const latest = current.jobs[jobId]!;
                    Object.assign(latest, prepared);
                    if (latest.status !== 'cancelled')
                        latest.status = 'running';
                    return null;
                });
                const current = (await this.sessions.read(id)).session;
                if (current.jobs[jobId]?.status === 'cancelled') {
                    await this.cancelQueuedRun(id, prepared.analysisRunId);
                    return;
                }
                const latestSample = workingSamples(current.configuration as GcWorkingConfiguration).find(s => s.id === job.sampleId);
                if (!latestSample || fingerprint(current.configuration as GcWorkingConfiguration, latestSample, current.sourceFingerprints[latestSample.id]!) !== job.fingerprint) {
                    await this.checkpoint(id, jobId, 'cancelled');
                    await this.cancelQueuedRun(id, prepared.analysisRunId);
                    return;
                }
                await this.authorize();
                await this.sessions.verifySources(current);
                const context = await gcReviewContext(this.ctx, this.actor, { measurementId: prepared.measurementId });
                await verifyAcquisitionPackage(this.ctx, context.pkg.recordId);
                if (!prepared.reused) {
                    const run = await readGcRecord(this.ctx, this.actor, prepared.analysisRunId, 'analysis-run'), revision = await readGcRecord(this.ctx, this.actor, object(object(run.payload).revisionRef).id, 'analysis-revision');
                    await verifyGcAnalysisSources(this.ctx, this.actor, context, revision);
                    const tag: WorkingTag = { sessionId: id, owner: this.actor, state: 'unreleased' }, working = workingContext(this.ctx, this.ctx.store, tag);
                    if (this.execute)
                        await this.execute(working.ctx, prepared.analysisRunId, controller.signal);
                    else
                        await new AnalysisRunner(working.ctx, undefined, undefined, this.actor).executeRun(prepared.analysisRunId, { signal: controller.signal });
                }
                const measured = await gcWorkingResult(this.ctx, this.actor, { measurementId: prepared.measurementId, analysisRunId: prepared.analysisRunId }), recipe = gcReviewPolicy().recipe;
                const result = { analysisRunId: prepared.analysisRunId, measurementId: prepared.measurementId, parameters: object(measured.analysisRun.payload).parameters, peakArtifactId: measured.artifacts[recipe.outputs.peaks]!.recordId, signalArtifactId: measured.artifacts[recipe.outputs.signal]!.recordId, state: 'unreleased' };
                await this.sessions.change(id, 'completed/' + jobId, result, latest => {
                    const item = latest.jobs[jobId]!;
                    item.result = result;
                    if (item.status === 'cancelled')
                        return null;
                    item.status = 'succeeded';
                    const config = latest.configuration as GcWorkingConfiguration, sample = workingSamples(config).find(s => s.id === item.sampleId);
                    if (sample && latest.desiredJobs[item.sampleId] === jobId && fingerprint(config, sample, latest.sourceFingerprints[sample.id]!) === item.fingerprint)
                        {latest.selectedResults[item.sampleId] = result;latest.dirty=true;}
                    return null;
                });
            }
            catch (error) {
                // Preserve a durable/uncertain outcome and recover this same unit
                // on explicit retry. Never turn saved success into a failed job.
                if (error instanceof RecordDecisionError && error.transaction.status !== 'not-committed')
                    throw error;
                const interrupted = String((error as {
                    code?: string;
                }).code) === 'RUN_ALREADY_STARTED';
                await this.checkpoint(id, jobId, controller.signal.aborted ? 'cancelled' : interrupted ? 'interrupted' : 'failed', (error as Error).message);
            }
            finally {
                controllers.delete(jobId);
            }
        });
    }
    private async cancelQueuedRun(id: string, runId: string) {
        if (object((await this.ctx.store.get(runId))?.payload).status !== 'queued')
            return;
        await withRecordLock(this.ctx.store, 'analysis:' + runId, async () => {
            const run = await this.ctx.store.get(runId);
            if (run && object(run.payload).status === 'queued' && object(object(run.payload).workingAnalysis).sessionId === id) {
                const working = workingContext(this.ctx, this.ctx.store, { sessionId: id, owner: this.actor, state: 'unreleased' });
                await retryRecordDecision(working.ctx.store,{input:{runId,status:'cancelled'},message:'Cancel queued working integration'},()=>new AnalysisService(working.ctx).setRunStatus(runId,'cancelled'));
            }
        });
    }
    private checkpoint(id: string, jobId: string, status: WorkingJob['status'], error?: string) {
        return this.sessions.change(id, 'status/' + jobId + '/' + status, { status, error: error ?? null }, session => {
            const job = session.jobs[jobId];
            if (job && !['cancelled', 'succeeded'].includes(job.status)) {
                job.status = status;
                if (error)
                    job.error = error;
            }
            return null;
        });
    }
}
