import { assertPublicationEnabled, TransactionMonitor } from '../transactions/rollout.js';
import { operationResultPath, type RecordOperation } from '../transactions/recordOperation.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { RepoAdapter } from '../repo/types.js';
import type { RecordStore, RecordEnvelope, StoreResult, CreateRecordOptions, UpdateRecordOptions, DeleteRecordOptions } from './types.js';
import type { Mutation, RecordTransactionOutcome, TransactionStoreFactory, RecordChange, RecordWriteBatch } from './transactionTypes.js';
import { TransactionRepository } from './TransactionRepository.js';
import { AuthorizationService, type MintPrincipalRefusal } from '../security/AuthorizationService.js';
import { OwnershipPolicyService } from '../security/OwnershipPolicyService.js';
import { findReferrers } from './referenceCascade.js';
import { parseRecord } from './RecordParser.js';
import { object, contentHash } from '../revisions/RecordRevisionService.js';
import { createTransactionReceiptWrite, transactionId, transactionRequestSchema, transactionIdentitySchema, validatePublishedReceipt, validateTransactionPlan, joinTransactionRequest, TransactionContractError, type TransactionRequest, type TransactionResult, type PublishedTransactionReceipt, type CommittedReadSnapshot, type TransactionWrite, relativeRepoPathSchema, transactionIdSchema } from '../transactions/contract.js';
const identity = (request: TransactionRequest) => transactionIdentitySchema.parse({ repositoryId: request.repositoryId, actorId: request.actorId, operationId: request.operationId, requestFingerprint: request.requestFingerprint });
const outboxDirectory = '.computable/record-transactions';
const manifestSchema = z.object({ version: z.literal(1), identity: transactionIdentitySchema, transactionId: transactionIdSchema, changes: z.array(z.object({ recordId: z.string().min(1), path: relativeRepoPathSchema, operation: z.enum(['upsert', 'delete']) }).strict()) }).strict();
interface Context {
    publications?: Map<string, { output: string; prepare: () => void; commit: (sha: string) => void }>;
    request: TransactionRequest;
    snapshot: CommittedReadSnapshot;
    overlay: TransactionRepository;
    raw: RecordStore;
    committed: RecordStore;
    store: RecordStore;
    verifyProvisional?: () => void;
    phase: 'staging' | 'publishing' | 'closed';
    pending: Set<Promise<unknown>>;
    owners: Map<string, Promise<void>>;
    mintRefusals: Map<string, MintPrincipalRefusal[]>;
    seeds: Map<string, string>;
    failure?: StoreResult;
    failureCause?: unknown;
    started: number;
    metadata: RecordStore;
    trusted: boolean;
    ownership: boolean;
}
type Options = CreateRecordOptions | UpdateRecordOptions | DeleteRecordOptions;
function fail(error: unknown): TransactionResult { const code = error instanceof TransactionContractError ? error.code : ((error as Error)?.name === 'ZodError' ? 'invalid-plan' : 'validation'); return { status: 'not-committed', error: { code, message: error instanceof Error ? error.message : String(error) }, recovery: code === 'conflict' ? 'review-again' : code === 'storage' ? 'retry-same-operation' : 'correct-input' }; }
function receiptResult(result: TransactionResult): TransactionResult {
    const publication: TransactionResult & { value?: unknown } = { ...result };
    delete publication.value;
    return publication;
}
/** Instance-scoped async context; no process-global current transaction. */
export class RecordTransactions {
    private readonly monitor = new TransactionMonitor();
    status() { return this.monitor.snapshot(this.repo.publicationMode?.() ?? 'enabled', this.repo.transactionCapabilities?.()); }
    private readonly actors = new AsyncLocalStorage<string>();
    private readonly preparation = new AsyncLocalStorage<{store:RecordStore;committed:RecordStore;overlay:TransactionRepository;pending:Set<Promise<unknown>>;fail:(error:unknown)=>void}>();
    private readonly context = new AsyncLocalStorage<Context>();
    constructor(private readonly repo: RepoAdapter, private readonly factory: TransactionStoreFactory) { }
    async verifyVersion(recordId: string, expectedSha: string|undefined, commit: string): Promise<string|undefined> {
        if(!expectedSha)return;
        try{const snapshot=this.context.getStore()?.snapshot??await this.repo.captureSnapshot!();
            if(!await this.repo.isAncestorCommit?.(commit,snapshot))return;
            const record=await this.readAt(snapshot.repositoryId,commit,store=>store.get(recordId));
            return record&&(record.meta?.contentSha??record.meta?.commitSha)===expectedSha?commit:undefined;
        }catch{return;}
    }
    async request(operation: RecordOperation): Promise<TransactionRequest> {
        this.assertSupported();
        const snapshot = await this.repo.captureSnapshot!(), caps = this.repo.transactionCapabilities!();
        const durability = caps.durabilities.includes('embedded-bare') ? 'embedded-bare' : caps.durabilities.includes('local-commit') ? 'local-commit' : 'remote-ack';
        return transactionRequestSchema.parse({version:1,repositoryId:snapshot.repositoryId,actorId:operation.actorId,operationId:operation.operationId,
            requestFingerprint:contentHash({input:operation.input,durability}),message:operation.message,durability,nesting:'join',
            limits:{maxRecords:1000,maxFiles:1500,maxBytes:32*1024*1024,maxDurationMs:60000}});
    }
    serviceIdentity():string { return this.factory.serviceActor; }
    actor():string|undefined { return this.context.getStore()?.request.actorId ?? this.actors.getStore(); }
    withActor<T>(actor:string,work:()=>Promise<T>):Promise<T> {
        if(this.context.getStore() && this.context.getStore()!.request.actorId!==actor)throw new TransactionContractError('conflict','The authenticated actor cannot change inside a transaction.');
        return this.actors.run(actor,work);
    }
    serviceRun<T>(request:TransactionRequest,work:(store:RecordStore)=>Promise<T>):Promise<RecordTransactionOutcome<T>> {
        if(request.actorId!==this.factory.serviceActor)throw new TransactionContractError('forbidden','Only the configured internal service identity can use service authority.');
        return this.run(request,work,{trusted:true,ownership:false});
    }
    isPreparing():boolean { return Boolean(this.preparation.getStore()); }
    async prepareDecision<T>(work:()=>Promise<T>):Promise<T> {
        const context=this.preparation.getStore();
        if(!context)throw new TransactionContractError('conflict','No record preparation is active.');
        const pending=work();context.pending.add(pending);
        pending.then(()=>context.pending.delete(pending),error=>{context.pending.delete(pending);context.fail(error);});
        return pending;
    }
    async find(input:TransactionRequest):Promise<TransactionResult|null> {
        try { const request=transactionRequestSchema.parse(input); this.assertSupported(request);
            return await this.repo.lookupReceipt!(identity(request)) ? this.recover(request) : null;
        } catch(error) {
            if(error instanceof TransactionContractError)return fail(error);
            return {status:'outcome-unknown',identity:identity(input),diagnostic:String(error),recovery:'lookup-receipt'};
        }
    }
    /** Pure staging for long preparation. No root async context, publication lock or transaction deadline is held. */
    async prepare<T>(prepare:(store:RecordStore)=>Promise<T>):Promise<{value:T;apply:()=>Promise<void>}> {
        if(this.context.getStore())throw new TransactionContractError('forbidden','External preparation cannot run in an open record transaction.');
        assertPublicationEnabled(this.repo.publicationMode?.() ?? 'enabled');
        const snapshot=await this.repo.captureSnapshot!(),overlay=new TransactionRepository(this.repo,snapshot);
        const raw=this.factory.create(overlay,{onUpsert(){},onDelete(){}},true);
        const options=new Map<string,Options>(),pending=new Set<Promise<unknown>>();let failure:unknown;
        const stage=this.facade(raw,true);
        stage.preparingRecords=()=>true;
        stage.activeTransaction=()=>undefined;
        stage.operationActor=()=>this.actor();
        stage.serviceIdentity=()=>this.serviceIdentity();
        stage.transactionRequest=operation=>this.request(operation);
        stage.preparationDecision=work=>this.prepareDecision(work);
        stage.transactionRepository=()=>overlay.files();
        stage.transaction=async()=>{throw new TransactionContractError('forbidden','Preparation cannot publish records.');};
        for(const kind of ['create','update','delete'] as const)(stage[kind] as unknown)=(input:Options)=>{
            const operation=(async()=>{
                const result=await Reflect.apply(raw[kind],raw,[input]);
                options.set('recordId' in input?input.recordId:input.envelope.recordId,input);
                if(!result.success)failure??=new Error(result.error??'A prepared mutation was refused.');
                if(result.envelope?.meta?.path&&overlay.staged.has(result.envelope.meta.path))delete result.envelope.meta.gitCommit;
                return result;
            })();
            pending.add(operation);operation.then(()=>pending.delete(operation),error=>{pending.delete(operation);failure??=error;});
            return operation;
        };
        let value:T;
        try { value=await this.preparation.run({store:stage,committed:this.readonlyStore(snapshot),overlay,pending,fail:error=>{failure??=error;}},()=>prepare(stage));
            while(pending.size)await Promise.all([...pending]);
        } catch(error) { overlay.close(); throw error; }
        if(failure){overlay.close();throw failure;}
        const writes=await overlay.writes();overlay.close();
        return {value,apply:async()=>{
            const current=this.context.getStore();
            if(!current||current.phase!=='staging'||current.snapshot.commit!==snapshot.commit)
                throw new TransactionContractError('conflict','Sources changed during preparation. Retain the prepared output and renew the save.');
            for(const write of writes){
                if(overlay.rawPaths.has(write.path)){
                    const files=current.overlay.files(),before=await files.getFile(write.path);
                    const result=write.operation==='delete'?before?await files.deleteFile({path:write.path,sha:before.sha,message:current.request.message}):{success:true}
                        :before?await files.updateFile({path:write.path,sha:before.sha,content:write.content!,message:current.request.message})
                        :await files.createFile({path:write.path,content:write.content!,message:current.request.message});
                    if(!result.success)throw new TransactionContractError('storage',result.error??'Could not stage a prepared artifact.');
                    continue;
                }
                const source=write.operation==='delete'?await this.repo.getFile(write.path,snapshot):{content:write.content};
                let envelope=source&&parseRecord(source.content,write.path).envelope;
                if(!envelope)throw new TransactionContractError('invalid-plan','Prepared output is not a validated record.');
                const previous=await current.store.get(envelope.recordId),original=options.get(envelope.recordId);
                // serializeRecord injects recordId into the file payload for self-description, and
                // parseRecord only strips it back when the payload also carries `id`. Restore the
                // caller's original payload shape so re-validation sees exactly what was staged.
                const originalPayload=original&&'envelope' in original?(original.envelope as {payload?:unknown}).payload:undefined;
                if(originalPayload&&typeof originalPayload==='object'&&!Array.isArray(originalPayload)&&!('recordId' in (originalPayload as object))&&'recordId' in (envelope.payload as object)){
                    const {recordId:_injected,...restPayload}=envelope.payload as Record<string,unknown>;
                    envelope={...envelope,payload:restPayload};
                }
                const flags=original&&'envelope' in original?{...(original.skipValidation?{skipValidation:true}:{}),...(original.skipLint?{skipLint:true}:{}),...(original.actor?{actor:original.actor}:{})}:{};
                const result=write.operation==='delete'?previous?await current.store.delete({recordId:envelope.recordId,...((previous.meta?.contentSha??previous.meta?.commitSha)?{expectedSha:(previous.meta?.contentSha??previous.meta?.commitSha)!}:{})}):{success:true}
                    :previous?await current.store.update({envelope,...flags,...((previous.meta?.contentSha??previous.meta?.commitSha)?{expectedSha:(previous.meta?.contentSha??previous.meta?.commitSha)!}:{})})
                    :await current.store.create({envelope,...flags});
                if(!result.success)throw new TransactionContractError('validation',result.error??'Could not save prepared records.');
            }
        }};
    }
    async stageProvisionalScope(scopeHash:string,content:string,verify:()=>void):Promise<void> {
        const context=this.context.getStore();
        if (!context || context.phase!=='staging' || context.verifyProvisional ||
            !/^[a-f0-9]{64}$/.test(scopeHash) || !context.request.operationId.startsWith('provisional/'+scopeHash+'/'))
            throw new TransactionContractError('forbidden','A scoped provisional decision is required.');
        context.verifyProvisional=verify;
        context.overlay.stageProvisionalScope(scopeHash,content);
    }
    async stageValue(request:TransactionRequest,value:unknown):Promise<void> {
        const context=this.context.getStore();
        if(!context || context.phase!=='staging' || transactionId(context.request)!==transactionId(request) || context.request.requestFingerprint!==request.requestFingerprint)
            throw new TransactionContractError('conflict','Only the active decision can stage its result.');
        await context.overlay.stageResult(operationResultPath(request),JSON.stringify({version:1,identity:{actorId:request.actorId,operationId:request.operationId,requestFingerprint:request.requestFingerprint},hasValue:value!==undefined,...(value!==undefined?{value}:{})})+'\n');
    }
    async value(request:TransactionRequest, receipt:PublishedTransactionReceipt):Promise<unknown> {
        validatePublishedReceipt(receipt,request);
        const path = operationResultPath(request), proof = receipt.document.writes.find(write => write.path === path);
        const file = await this.repo.getFile(path,{repositoryId:request.repositoryId,commit:receipt.commit});
        if (!file || !proof?.afterContentHash || createHash('sha256').update(file.content).digest('hex') !== proof.afterContentHash)
            throw new TransactionContractError('conflict','The committed operation result could not be verified.');
        const result = JSON.parse(file.content);
        if (result.version !== 1 || result.identity?.actorId !== request.actorId || result.identity?.operationId !== request.operationId || result.identity?.requestFingerprint !== request.requestFingerprint)
            throw new TransactionContractError('conflict','The operation result belongs to a different request.');
        return result.hasValue ? result.value : undefined;
    }
    activeRequest(): TransactionRequest | undefined { return this.context.getStore()?.request; }
    repository(): RepoAdapter | undefined {
        const context = this.context.getStore();
        if (!context) return this.preparation.getStore()?.overlay.files();
        if (context.phase !== 'staging') throw new TransactionContractError('conflict', 'The record transaction is closed.');
        return context.overlay.files();
    }
    hasWrites(): boolean { return Boolean(this.context.getStore()?.overlay.staged.size); }
    current(): RecordStore | undefined {
        const context = this.context.getStore();
        if (!context)
            return this.preparation.getStore()?.store;
        if (context.phase !== 'staging')
            throw new TransactionContractError('conflict', 'The record transaction has finished staging.');
        return context.store;
    }
    private assertSupported(request?: TransactionRequest) {
        const capability = this.repo.transactionCapabilities?.();
        if (!capability?.atomicPublication || !capability.snapshotReads || !capability.compareAndSwap || !capability.crossProcessCoordination || !capability.durableReceipts || !this.repo.captureSnapshot || !this.repo.publish || !this.repo.lookupReceipt || !this.repo.resumeTransaction)
            throw new TransactionContractError('unsupported', 'The repository does not support record transactions; serial fallback is prohibited.');
        if (request && !capability.durabilities.includes(request.durability))
            throw new TransactionContractError('unsupported', 'Requested transaction durability is unavailable.');
    }
    private readonlyStore(snapshot: CommittedReadSnapshot, seedReader?: (path: string) => string): RecordStore { const overlay = new TransactionRepository(this.repo, snapshot); overlay.close(); const store = this.factory.create(overlay, { onUpsert() { }, onDelete() { } }, false, seedReader); return { ...this.facade(store), create: async () => { throw new Error('Committed snapshots are read-only.'); }, update: async () => { throw new Error('Committed snapshots are read-only.'); }, delete: async () => { throw new Error('Committed snapshots are read-only.'); } }; }
    private facade(store: RecordStore, preparationFallback=false): RecordStore {
        return {
            get: id => store.get(id), getByPath: path => store.getByPath(path),
            getWithValidation: input => store.getWithValidation(input), list: filter => store.list(filter),
            exists: id => store.exists(id), validate: env => store.validate(env), lint: env => store.lint(env),
            getVerifiedCommit: async (id, sha, ancestor) => {
                if (ancestor) return this.verifyVersion(id,sha,ancestor);
                const verified = await store.getVerifiedCommit?.(id,sha);
                if (verified) return verified;
                // An edit may capture its before-image after staging the new
                // bytes. The pinned committed base still proves the old token;
                // staged new versions have no containing commit of their own.
                const context = this.context.getStore();
                if(context?.raw===store)return context.committed.getVerifiedCommit?.(id,sha);
                return preparationFallback?this.preparation.getStore()?.committed.getVerifiedCommit?.(id,sha,ancestor):undefined;
            },
            create: input => store.create(input), update: input => store.update(input), delete: input => store.delete(input),
        };
    }
    async committed<T>(read: (store: RecordStore) => Promise<T>): Promise<T> {
        const context = this.context.getStore();
        if (context) {
            if (context.phase === 'closed')
                throw new Error('The transaction has closed.');
            return read(context.committed);
        }
        if(this.preparation.getStore())return read(this.preparation.getStore()!.committed);
        this.assertSupported();
        return read(this.readonlyStore(await this.repo.captureSnapshot!()));
    }
    private track<T>(context: Context, promise: Promise<T>): Promise<T> { context.pending.add(promise); promise.then(() => context.pending.delete(promise), error => { context.failure ??= { success: false, error: error instanceof Error ? error.message : String(error) }; context.failureCause ??= error; context.pending.delete(promise); }); return promise; }
    private async stage(context: Context, kind: Mutation, options: Options, internal = false): Promise<StoreResult> {
        if (context.phase !== 'staging')
            throw new TransactionContractError('conflict', 'The record transaction is closed.');
        if (options.actor && options.actor !== context.request.actorId)
            throw new TransactionContractError('conflict', 'A nested mutation cannot change the transaction actor.');
        if (performance.now() - context.started > context.request.limits.maxDurationMs)
            throw new TransactionContractError('limit', 'Record transaction deadline exceeded.');
        const id = 'recordId' in options ? options.recordId : options.envelope.recordId;
        const before = await context.committed.get(id);
        if (!internal && !context.trusted && before) {
            const action = object(before.payload).kind === 'access-policy' ? 'admin' : 'write';
            if (!await new AuthorizationService(context.committed).canAccess(context.request.actorId, action, before)) {
                const result = { success: false, error: 'Write access denied for ' + id };
                context.failure ??= result;
                context.failureCause ??= new TransactionContractError('forbidden', result.error);
                return result;
            }
        }
        const result = kind === 'create' ? await context.raw.create(options as CreateRecordOptions) : kind === 'update' ? await context.raw.update(options as UpdateRecordOptions) : await context.raw.delete(options as DeleteRecordOptions);
        if (!result.success) {
            context.failure ??= result;
            return result;
        }
        const record = result.envelope;
        // Input metadata may carry an ancestor pin. A changed staged version has
        // content identity only until publication returns its real commit.
        if (record?.meta?.path && context.overlay.staged.has(record.meta.path))
            delete record.meta.gitCommit;
        if (record && context.ownership && !internal && !result.unchanged && !['user', 'group', 'access-policy'].includes(String(object(record.payload).kind))) {
            let policy = context.owners.get(id);
            if (!policy) {
                policy = (async () => {
                    const refusals: MintPrincipalRefusal[] = [];
                    context.mintRefusals.set(id, refusals);
                    const service = new AuthorizationService(context.metadata, new OwnershipPolicyService(context.committed));
                    const saved = await service.ensureOwnerPolicy(record, context.request.actorId, refusals, kind === 'create' ? (options as CreateRecordOptions).visibilityLimit : undefined);
                    if (!saved)
                        throw new TransactionContractError('validation', 'Could not stage the owner policy for ' + id);
                })();
                context.owners.set(id, policy);
            }
            await policy;
            const refusals = context.mintRefusals.get(id);
            if (refusals?.length) result.mintRefusals = refusals;
        }
        return result;
    }
    private createContext(request: TransactionRequest, snapshot: CommittedReadSnapshot, trusted: boolean, ownership: boolean): Context {
        let context!: Context;
        const overlay = new TransactionRepository(this.repo, snapshot, () => {
            const writes = overlay.staged;
            if (writes.size + 1 > context.request.limits.maxRecords || writes.size + 2 > context.request.limits.maxFiles || [...writes.values()].reduce((sum, value) => sum + (value === null ? 0 : Buffer.byteLength(value, 'utf8')), 0) > context.request.limits.maxBytes)
                throw new TransactionContractError('limit', 'Record staging budget exceeded.');
        });
        const texts = new Map<string, string>(), seeds = new Map<string, string>();
        const seedReader = (path: string) => {
            if (texts.has(path))
                return texts.get(path)!;
            const content = readFileSync(path, 'utf8');
            texts.set(path, content);
            seeds.set(path, createHash('sha256').update(content, 'utf8').digest('hex'));
            return content;
        };
        const committed = this.readonlyStore(snapshot, seedReader), raw = this.factory.create(overlay, { onUpsert() { }, onDelete() { } }, true, seedReader);
        const assertActive = () => { if (context.phase !== 'staging')
            throw new TransactionContractError('conflict', 'The staged store has closed.'); if (performance.now() - context.started > context.request.limits.maxDurationMs)
            throw new TransactionContractError('limit', 'Record transaction deadline exceeded.'); };
        const store = this.facade(raw);
        for (const key of ['get', 'getByPath', 'getWithValidation', 'list', 'exists', 'validate', 'lint', 'getVerifiedCommit'] as const) {
            const read = store[key]!;
            (store[key] as unknown) = async (...args: unknown[]) => { assertActive(); return Reflect.apply(read, store, args); };
        }
        context = { request, snapshot, overlay, raw, committed, store, phase: 'staging', pending: new Set(), owners: new Map(), mintRefusals: new Map(), seeds, trusted, ownership, metadata: committed, started: performance.now() };
        for (const kind of ['create', 'update', 'delete'] as const)
            (store[kind] as unknown) = (input: Options) => this.track(context, this.stage(context, kind, input));
        store.stageTransactionValue = (request,value) => this.stageValue(request,value);
        store.activeTransaction = () => { assertActive(); return context.request; };
        store.transactionRepository = () => { assertActive(); return overlay.files(); };
        store.hasTransactionWrites = () => { assertActive(); return Boolean(overlay.staged.size); };
        store.transaction = async (nested, work) => { assertActive(); return this.run(nested, work); };
        store.withCommittedSnapshot = async (read) => { assertActive(); return read(committed); };
        context.metadata = { ...this.facade(committed), create: input => this.track(context, this.stage(context, 'create', input, true)) };
        return context;
    }
    async run<T>(input: TransactionRequest, work: (store: RecordStore) => Promise<T>, internal?: {trusted:boolean;ownership:boolean}): Promise<RecordTransactionOutcome<T>> {
        if (this.context.getStore()) return this.runUnit(input,work,internal);
        const started=performance.now();
        try { const result=await this.runUnit(input,work,internal);this.monitor.observe(result,performance.now()-started);return result; }
        catch(error) { this.monitor.observe(fail(error),performance.now()-started);throw error; }
    }
    private async runUnit<T>(input: TransactionRequest, work: (store: RecordStore) => Promise<T>, internal?: {
        trusted: boolean;
        ownership: boolean;
    }): Promise<RecordTransactionOutcome<T>> {
        if(this.preparation.getStore())throw new TransactionContractError('forbidden','Preparation cannot publish scientific records.');
        const started = performance.now();
        let request: TransactionRequest;
        try {
            request = transactionRequestSchema.parse(input);
            this.assertSupported(request);
        }
        catch (error) {
            const parent = this.context.getStore();
            if (parent) {
                parent.failure ??= { success: false, error: String(error) };
                parent.failureCause ??= error;
            }
            return fail(error);
        }
        const parent = this.context.getStore();
        if (parent) {
            if (parent.phase !== 'staging')
                throw new TransactionContractError('conflict', 'The parent record transaction has closed.');
            return this.track(parent, (async () => {
                try {
                    parent.request = joinTransactionRequest(parent.request, request);
                    return { status: 'staged' as const, transactionId: transactionId(request), value: await work(parent.store) };
                }
                catch (error) {
                    parent.failure ??= { success: false, error: error instanceof Error ? error.message : String(error) };
                    parent.failureCause ??= error;
                    throw error;
                }
            })());
        }
        let existing: PublishedTransactionReceipt | null;
        try {
            existing = await this.repo.lookupReceipt!(identity(request));
            if (existing) {
                validatePublishedReceipt(existing, request);
                return await this.recoverUnit(request);
            }
        }
        catch (error) {
            if (error instanceof TransactionContractError || ((error as Error)?.name === 'ZodError'))
                return fail(error);
            return { status: 'outcome-unknown', identity: identity(request), diagnostic: error instanceof Error ? error.message : String(error), recovery: 'lookup-receipt' };
        }
        try { assertPublicationEnabled(this.repo.publicationMode?.() ?? 'enabled'); } catch(error) { return fail(error); }
        let snapshot: CommittedReadSnapshot;
        try {
            snapshot = await this.repo.captureSnapshot!();
        }
        catch (error) {
            return fail(new TransactionContractError('storage', String(error)));
        }
        if (snapshot.repositoryId !== request.repositoryId)
            return fail(new TransactionContractError('conflict', 'The transaction belongs to another repository.'));
        const context = this.createContext(request, snapshot, internal?.trusted ?? false, internal?.ownership ?? request.actorId.startsWith('USR-'));
        context.started = started;
        return this.context.run(context, async () => {
            try {
                const value = await work(context.store);
                while (context.pending.size)
                    await Promise.all([...context.pending]);
                if (context.failure)
                    return { ...fail(context.failureCause ?? new TransactionContractError('validation', context.failure.error ?? 'A staged mutation failed.')), value };
                if (performance.now() - started > context.request.limits.maxDurationMs)
                    throw new TransactionContractError('limit', 'Record transaction deadline exceeded.');
                const writes = await context.overlay.writes();
                if (!writes.length)
                    return { status: 'unchanged', value };
                const changes: RecordChange[] = [];
                for (const write of writes) {
                    if (context.overlay.rawPaths.has(write.path)) { write.category = 'repository-file'; continue; }
                    const source = write.operation === 'delete' ? await this.repo.getFile(write.path, snapshot) : { content: write.content };
                    const record = source && parseRecord(source.content, write.path).envelope;
                    if (!record)
                        throw new TransactionContractError('validation', 'A staged record cannot be parsed: ' + write.path);
                    const kind = String(object(record.payload).kind);
                    write.category = kind === 'access-policy' ? 'access-policy' : kind === 'record-revision' ? 'record-revision' : 'record';
                    changes.push({ recordId: record.recordId, path: write.path, operation: write.operation === 'delete' ? 'delete' : 'upsert' });
                    if (write.operation === 'delete') {
                        const refused = this.factory.deleteError?.(record);
                        if (refused)
                            throw new TransactionContractError('validation', refused);
                    }
                }
                const deletions = changes.filter(item => item.operation === 'delete');
                const final = deletions.length ? await context.raw.list() : [];
                for (const change of deletions)
                    if (!await context.raw.get(change.recordId) && findReferrers(final, change.recordId).length)
                        throw new TransactionContractError('validation', 'A staged deletion still has referrers: ' + change.recordId);
                const id = transactionId(context.request), manifest = manifestSchema.parse({ version: 1, identity: identity(context.request), transactionId: id, changes });
                const metadata: TransactionWrite = { operation: 'create', category: 'repository-file', path: outboxDirectory + '/' + id + '.json', expected: { state: 'absent' }, content: JSON.stringify(manifest) + '\n' };
                writes.push(metadata);
                const refs = changes.filter(change => change.operation === 'upsert').map(change => ({ id: change.recordId, type: 'record' }));
                writes.push(createTransactionReceiptWrite(context.request, snapshot.commit, writes, new Date().toISOString(), refs));
                const plan = { request: context.request, transactionId: id, baseCommit: snapshot.commit, reads: [...context.overlay.reads.values()], writes };
                validateTransactionPlan(plan, performance.now() - started);
                for (const [path, publication] of context.publications ?? []) {
                    const write = writes.find(w => w.path === path);
                    if (!write || write.operation === 'delete' || write.content !== publication.output)
                        throw new TransactionContractError('conflict','Controlled publication bytes changed.');
                    publication.prepare();
                }
                context.phase = 'publishing';
                const result = await this.repo.publish!(plan, { elapsedMs: performance.now() - started, verify: async () => {
                        if (!context.trusted) {
                            const authorization = new AuthorizationService(context.committed), acl = await authorization.buildAclSnapshot(), deleted = new Set(changes.filter(change => change.operation === 'delete').map(change => change.recordId));
                            for (const change of changes) {
                                const before = await context.committed.get(change.recordId);
                                if (!before)
                                    continue;
                                const policy = object(before.payload);
                                if (change.operation === 'delete' && policy.kind === 'access-policy' && deleted.has(String(object(policy.resourceRef).id)))
                                    continue;
                                if (!await authorization.canAccess(context.request.actorId, policy.kind === 'access-policy' ? 'admin' : 'write', before, acl))
                                    throw new TransactionContractError('forbidden', 'Committed authority denies ' + change.recordId);
                            }
                        }
                        context.verifyProvisional?.();
                        for (const [path, hash] of context.seeds)
                            if (createHash('sha256').update(await readFile(path)).digest('hex') !== hash)
                                throw new TransactionContractError('conflict', 'A seed source changed during staging.');
                    } });
                if (result.status !== 'committed')
                    return { ...result, value };
                try {
                    for (const [path, publication] of context.publications ?? []) {
                        const file = await this.repo.getFile(path, {repositoryId:snapshot.repositoryId, commit:result.receipt.commit});
                        if (file?.content !== publication.output) throw new Error('Unverified publication');
                        publication.commit(result.receipt.commit);
                    }
                } catch (error) {
                    return {...result, value, postCommitError: 'QMS_INTEGRITY: quarantined after publication. ' + String(error)};
                }
                return this.context.exit(async () => ({ ...await this.projectResult(result), value }));
            }
            catch (error) {
                return fail(error);
            }
            finally {
                context.phase = 'closed';
                context.overlay.close();
            }
        });
    }
    // Only the outer publisher can attest the final bytes and containing commit.
    deferPublication(path: string, output: string, prepare: () => void, commit: (sha: string) => void) {
        const context = this.context.getStore();
        if (!context || context.phase !== 'staging' || this.preparation.getStore())
            throw new TransactionContractError('forbidden', 'Controlled publication needs an active transaction.');
        context.publications ??= new Map();
        if (context.publications.has(path)) throw new TransactionContractError('conflict','One controlled revision per transaction.');
        context.publications.set(path,{output, prepare, commit});
    }

    async standalone(kind: Mutation, options: Options): Promise<StoreResult> {
        if (this.repo.standaloneWritesEnabled === false) {
            const transaction = fail(new TransactionContractError('unsupported', 'Standalone record saves require autoCommit; use an explicit transaction.'));
            return {success:false,error:'Standalone record saves require autoCommit; use an explicit transaction.',transaction};
        }
        const explicit = options.actor ?? this.actors.getStore();
        const creator = 'envelope' in options ? options.envelope.meta?.createdBy : undefined;
        const actor = explicit ?? (kind === 'create' && creator?.startsWith('USR-') ? creator : undefined);
        const scientist = actor?.startsWith('USR-') ?? false;
        let snapshot: CommittedReadSnapshot;
        try { this.assertSupported(); snapshot = await this.repo.captureSnapshot!(); }
        catch (error) {
            const transaction = fail(error instanceof TransactionContractError ? error : new TransactionContractError('storage', String(error)));
            return {success:false,error:transaction.status === 'not-committed' ? transaction.error.message : String(error),transaction};
        }
        const capability = this.repo.transactionCapabilities!();
        const request: TransactionRequest = { version: 1, repositoryId: snapshot.repositoryId, actorId: actor ?? this.factory.serviceActor, operationId: 'record/' + kind + '/' + randomUUID(), requestFingerprint: contentHash({ kind, options }), message: options.message ?? 'Record ' + kind, durability: capability.durabilities.includes('embedded-bare') ? 'embedded-bare' : capability.durabilities.includes('remote-ack') && !capability.durabilities.includes('local-commit') ? 'remote-ack' : 'local-commit', nesting: 'join', limits: { maxRecords: 1000, maxFiles: 1500, maxBytes: 32 * 1024 * 1024, maxDurationMs: 60000 } };
        const outcome = await this.run(request, store => kind === 'create' ? store.create(options as CreateRecordOptions) : kind === 'update' ? store.update(options as UpdateRecordOptions) : store.delete(options as DeleteRecordOptions), { trusted: !scientist, ownership: scientist });
        if (outcome.status === 'unchanged' || outcome.status === 'staged')
            return outcome.value;
        if (outcome.status !== 'committed')
            return { ...(outcome.value ?? {}), success: false, error: outcome.status === 'not-committed' ? outcome.error.message : outcome.diagnostic, transaction: receiptResult(outcome) };
        if (outcome.postCommitError?.startsWith('QMS_INTEGRITY:'))
            return { success:false, error:outcome.postCommitError, transaction:receiptResult(outcome) };
        const result = outcome.value ?? { success: true };
        const id = 'recordId' in options ? options.recordId : options.envelope.recordId;
        let record: RecordEnvelope | null | undefined;
        let publication = outcome;
        try {
            record = kind === 'delete' ? undefined : await this.readAt(outcome.receipt.document.identity.repositoryId, outcome.receipt.commit, store => store.get(id));
        }
        catch (error) {
            publication = { ...outcome, postCommitError: [outcome.postCommitError, 'Saved record reload failed: ' + String(error)].filter(Boolean).join('; ') };
        }
        return { ...result, success: true, ...(record ? { envelope: record } : {}), commit: { sha: outcome.receipt.commit, message: request.message, timestamp: outcome.receipt.document.recordedAt }, transaction: receiptResult(publication) };
    }
    private readAt<T>(repositoryId: string, commit: string, read: (store: RecordStore) => Promise<T>): Promise<T> { return read(this.readonlyStore({ repositoryId, commit })); }
    private async projectResult(result: Extract<TransactionResult, {
        status: 'committed';
    }>): Promise<TransactionResult> {
        try {
            const hook = this.factory.hook();
            if (!hook)
                return result;
            const receipt = result.receipt;
            const file = await this.repo.getFile(outboxDirectory + '/' + receipt.document.transactionId + '.json', { repositoryId: receipt.document.identity.repositoryId, commit: receipt.commit });
            if (!file)
                return result;
            const manifest = manifestSchema.parse(JSON.parse(file.content));
            const expectedChanges = receipt.document.writes.filter(write => write.category !== 'repository-file');
            if (manifest.transactionId !== receipt.document.transactionId || contentHash(manifest.identity) !== contentHash(receipt.document.identity) || manifest.changes.length !== expectedChanges.length || manifest.changes.some(change => !expectedChanges.some(write => write.path === change.path && (write.operation === 'delete' ? 'delete' : 'upsert') === change.operation)))
                throw new Error('Record transaction manifest changed.');
            for (const change of manifest.changes) {
                const source = await this.repo.getFile(change.path, { repositoryId: receipt.document.identity.repositoryId, commit: change.operation === 'delete' ? receipt.document.baseCommit : receipt.commit });
                if (!source || parseRecord(source.content, change.path).envelope?.recordId !== change.recordId)
                    throw new Error('Record notification identity does not match its committed file.');
            }
            const loadCurrent = async (): Promise<RecordWriteBatch> => {
                const snapshot = await this.repo.captureSnapshot!();
                const store = this.readonlyStore(snapshot), upserts: RecordEnvelope[] = [], deletes: string[] = [];
                for (const change of manifest.changes) {
                    const record = await store.get(change.recordId);
                    if (record)
                        upserts.push(record);
                    else
                        deletes.push(change.recordId);
                }
                return { receipt, projectionCommit: snapshot.commit, upserts, deletes };
            };
            if (hook.onCommit)
                await hook.onCommit({ receipt, loadCurrent });
            else {
                const batch = await loadCurrent();
                for (const record of batch.upserts)
                    await hook.onUpsert(record);
                for (const id of batch.deletes)
                    await hook.onDelete(id);
            }
            return { ...result, receipt: { ...receipt, indexState: 'complete' } };
        }
        catch (error) {
            return { ...result, receipt: { ...result.receipt, indexState: 'failed' }, postCommitError: [result.postCommitError, error instanceof Error ? error.message : String(error)].filter(Boolean).join('; ') };
        }
    }
    async recover(input: TransactionRequest): Promise<TransactionResult> {
        const started=performance.now(),result=await this.recoverUnit(input);
        this.monitor.observe(result,performance.now()-started);return result;
    }
    private async recoverUnit(input: TransactionRequest): Promise<TransactionResult> {
        let request: TransactionRequest;
        try {
            request = transactionRequestSchema.parse(input);
            this.assertSupported(request);
        }
        catch (error) {
            return fail(error);
        }
        try {
            const result = await this.repo.resumeTransaction!(identity(request));
            if (result.status !== 'committed')
                return result;
            validatePublishedReceipt(result.receipt, request);
            return this.context.exit(() => this.projectResult(result));
        }
        catch (error) {
            return { status: 'outcome-unknown', identity: identity(request), diagnostic: String(error), recovery: 'lookup-receipt' };
        }
    }
    async replayPendingIndexes(): Promise<number> {
        this.assertSupported();
        const snapshot = await this.repo.captureSnapshot!();
        let count = 0;
        const failures: string[] = [];
        for (const path of await this.repo.listFiles({ directory: outboxDirectory, recursive: true, pattern: '*.json' }, snapshot)) {
            const file = await this.repo.getFile(path, snapshot);
            if (!file)
                continue;
            const manifest = manifestSchema.parse(JSON.parse(file.content));
            if (path !== outboxDirectory + '/' + manifest.transactionId + '.json')
                throw new Error('Noncanonical record notification path.');
            const receipt = await this.repo.lookupReceipt!(manifest.identity);
            if (!receipt)
                throw new Error('Record notification has no committed receipt.');
            const result = await this.projectResult({ status: 'committed', receipt, replayed: true });
            if (result.status === 'committed' && result.receipt.indexState === 'complete')
                count++;
            else failures.push(manifest.transactionId + ': ' + (result.status === 'committed' ? result.postCommitError ?? result.receipt.indexState : result.status));
        }
        if (failures.length) throw new Error(failures.length + ' committed record index notifications remain pending: ' + failures.join('; '));
        return count;
    }
}
