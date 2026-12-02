/** Atomic Git publication. Working trees and their indexes are never authoritative. */
import { assertPublicationEnabled, publicationMode, type PublicationMode } from '../transactions/rollout.js';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { compareAndSwapGitReference, recoverGitReference, assertNoForeignReferenceLock, ReferenceRecoveryPendingError, ReferenceDurabilityUnknownError, type ReferencePhase } from './AtomicGitReference.js';
import { FileLockTimeoutError, withFileLock } from './withFileLock.js';
import { traceOperationStep } from '../transactions/trace.js';
import { committedReadSnapshotSchema, gitOidSchema, relativeRepoPathSchema, transactionIdentitySchema, transactionReceiptDocumentSchema, transactionReceiptPath, validatePublishedReceipt, validateTransactionPlan, assertSameOperation, TransactionContractError, transactionCapabilitiesSchema, type CommittedReadSnapshot, type TransactionCapabilities, type TransactionIdentity, type TransactionPlan, type TransactionPublisher, type TransactionResult, type PublishedTransactionReceipt, type TransactionWrite, } from '../transactions/contract.js';
import type { CommitInfo, FileOperationResult, HistoryOptions, ListFilesOptions, RepoFile, TransactionPublicationChecks } from './types.js';
export type PublicationPhase = 'prepared' | 'before-ref' | 'after-ref' | 'after-push' | ReferencePhase;
export interface GitObjectRepositoryOptions {
    publicationMode?: PublicationMode;
    repositoryId: string;
    gitDirectory: string;
    branch: string;
    backend: 'embedded-git' | 'remote-git';
    authorName: string;
    authorEmail: string;
    commandCwd?: string;
    minimumDurability?: 'local-commit' | 'remote-ack';
    /** Internal failure-injection seam. Never loaded from application configuration. */
    onPhase?: (phase: PublicationPhase) => Promise<void>;
}
interface Entry {
    size:number;
    oid: string;
    mode: string;
    type: string;
}
export interface LegacyFileWrite {
    path: string;
    content?: string;
    operation: 'create' | 'update' | 'delete';
    expectedSha?: string;
}
const failure = (error: unknown) => error instanceof Error ? error.message : String(error);
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const cleanIdentity = (identity: TransactionIdentity) => transactionIdentitySchema.parse({ repositoryId: identity.repositoryId, actorId: identity.actorId, operationId: identity.operationId, requestFingerprint: identity.requestFingerprint });
/** Argument arrays, byte-exact stdin/stdout, no shell, no shared index. */
export function gitCommand(directory: string, args: string[], input?: string | Buffer, environment: NodeJS.ProcessEnv = {}, cwd?: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const child = spawn('git', ['--git-dir', directory, '--literal-pathspecs', '-c', 'core.fsync=all', ...args], {
            ...(cwd ? { cwd } : {}), env: { ...process.env, GIT_INDEX_FILE: undefined, GIT_WORK_TREE: undefined, GIT_DIR: undefined, GIT_COMMON_DIR: undefined, GIT_OBJECT_DIRECTORY: undefined, GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined, GIT_NAMESPACE: undefined, ...environment }, stdio: ['pipe', 'pipe', 'pipe'],
        });
        const output: Buffer[] = [], errors: Buffer[] = [];
        let size = 0, errorBytes = 0;
        const timer = setTimeout(() => child.kill(), 60000);
        timer.unref();
        child.stdout.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > 128 * 1024 * 1024)
                child.kill();
            else
                output.push(chunk);
        });
        child.stderr.on('data', (chunk: Buffer) => {
            if (errorBytes < 65536)
                errors.push(chunk.subarray(0, 65536 - errorBytes));
            errorBytes += chunk.length;
        });
        child.on('error', reject);
        child.on('close', code => {
            clearTimeout(timer);
            if (code === 0 && size <= 128 * 1024 * 1024)
                resolve(Buffer.concat(output));
            else {
                const diagnostic = Buffer.concat(errors).toString('utf8').slice(0, 2000).replace(/(https?:\/\/)[^\s/@]+@/g, '$1[redacted]@');
                reject(new Error(`Git ${args[0]} failed (${code}): ${diagnostic}`));
            }
        });
        child.stdin.on('error', () => { });
        child.stdin.end(input);
    });
}
export class GitObjectRepository implements TransactionPublisher {
    private readonly ref: string;
    private readonly trees = new Map<string, Promise<Map<string, Entry>>>();
    private readonly blobs = new Map<string, Buffer>();
    private blobBytes = 0;
    private readonly fileCommits = new Map<string,string>();
    constructor(readonly options: GitObjectRepositoryOptions) { publicationMode({ publicationMode: options.publicationMode }); this.ref = relativeRepoPathSchema.parse('refs/heads/' + options.branch); }
    private async git(args: string[], input?: string | Buffer, env?: NodeJS.ProcessEnv): Promise<string> { return (await gitCommand(this.options.gitDirectory, args, input, env, this.options.commandCwd)).toString('utf8').trim(); }
    private async locked<T>(work: () => Promise<T>, timeoutMs?: number): Promise<T> {
        return withFileLock(join(await realpath(this.options.gitDirectory), 'computable-publication.lock'), async () => { try {
            await recoverGitReference(this.options.gitDirectory);
            await assertNoForeignReferenceLock(this.options.gitDirectory, this.ref);
        }
        catch (error) {
            throw new ReferenceRecoveryPendingError(failure(error));
        } return work(); }, timeoutMs === undefined ? {} : { timeoutMs });
    }
    private updateReference(commit: string, expected: string | null): Promise<void> { return compareAndSwapGitReference({ directory: this.options.gitDirectory, ref: this.ref, commit, expected, current: () => this.head(), ...(this.options.onPhase ? { onPhase: this.options.onPhase } : {}) }); }
    private async head(): Promise<string | null> {
        // Ref replacement is atomic. This fast path avoids a process per record read.
        try {
            return gitOidSchema.parse((await readFile(join(this.options.gitDirectory, this.ref), 'utf8')).trim());
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                return this.git(['rev-parse', '--verify', this.ref + '^{commit}']);
        }
        try {
            for (const line of (await readFile(join(this.options.gitDirectory, 'packed-refs'), 'utf8')).split('\n')) {
                const [oid, ref] = line.split(' ');
                if (ref === this.ref)
                    return gitOidSchema.parse(oid);
            }
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                throw error;
        }
        return null;
    }
    async initialize(seedPath: string, initialCommit?: string): Promise<void> {
        relativeRepoPathSchema.parse(seedPath);
        await this.git(['check-ref-format', this.ref]);
        const format = await this.git(['config', '--get', 'extensions.refStorage']).catch(() => 'files');
        if (format !== 'files')
            throw new TransactionContractError('unsupported', 'Transaction publication requires the Git files reference backend.');
        await this.locked(async () => {
            if (await this.head())
                return;
            assertPublicationEnabled(this.options.publicationMode ?? 'enabled');
            if (initialCommit) {
                gitOidSchema.parse(initialCommit);
                await this.git(['cat-file', '-e', initialCommit + '^{commit}']);
                await this.updateReference(initialCommit, null);
                return;
            }
            const tree = await this.prepareTree(null, [{ operation: 'create', path: seedPath, category: 'repository-file', expected: { state: 'absent' }, content: '# Computable records repository\n' }]);
            const commit = await this.commit(tree, null, 'Initialize records repository', this.options.authorName, this.options.authorEmail);
            await this.updateReference(commit, null);
        });
    }
    transactionCapabilities(): TransactionCapabilities {
        return transactionCapabilitiesSchema.parse({ version: 1, backend: this.options.backend, atomicPublication: true, snapshotReads: true, compareAndSwap: true, crossProcessCoordination: true, durableReceipts: true, durabilities: this.options.backend === 'embedded-git' ? ['embedded-bare'] : this.options.minimumDurability === 'remote-ack' ? ['remote-ack'] : ['local-commit', 'remote-ack'] });
    }
    async captureSnapshot(): Promise<CommittedReadSnapshot> {
        const commit = await this.head();
        if (!commit)
            throw new Error('Repository has no committed head.');
        return { repositoryId: this.options.repositoryId, commit };
    }
    private snapshot(input: CommittedReadSnapshot): CommittedReadSnapshot {
        const snapshot = committedReadSnapshotSchema.parse(input);
        if (snapshot.repositoryId !== this.options.repositoryId)
            throw new TransactionContractError('conflict', 'Snapshot belongs to a different repository.');
        return snapshot;
    }
    private tree(commit: string): Promise<Map<string, Entry>> {
        gitOidSchema.parse(commit);
        const cached = this.trees.get(commit);
        if (cached)
            return cached;
        const pending = gitCommand(this.options.gitDirectory, ['ls-tree', '-rlz', '--full-tree', commit]).then(bytes => {
            const entries = new Map<string, Entry>();
            for (const row of bytes.toString('utf8').split('\0')) {
                if (!row)
                    continue;
                const tab = row.indexOf('\t'), [mode, type, oid, size] = row.slice(0, tab).trim().split(/\s+/);
                entries.set(row.slice(tab + 1), { mode: mode!, type: type!, oid: oid!, size:Number(size) });
            }
            return entries;
        });
        this.trees.set(commit, pending);
        if (this.trees.size > 8)
            this.trees.delete(this.trees.keys().next().value!);
        pending.catch(() => this.trees.delete(commit));
        return pending;
    }
    private async entry(path: string, snapshot: CommittedReadSnapshot): Promise<Entry | undefined> {
        relativeRepoPathSchema.parse(path);
        return (await this.tree(this.snapshot(snapshot).commit)).get(path);
    }
    private async bytes(entry: Entry): Promise<Buffer> {
        if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode))
            throw new TransactionContractError('unsupported', 'Only regular committed files are supported.');
        const cached = this.blobs.get(entry.oid);
        if (cached)
            return cached;
        const bytes = await gitCommand(this.options.gitDirectory, ['cat-file', 'blob', entry.oid]);
        const concurrent = this.blobs.get(entry.oid);
        if (concurrent)
            return concurrent;
        if (bytes.length <= 32 * 1024 * 1024) {
            while (this.blobBytes + bytes.length > 64 * 1024 * 1024 && this.blobs.size) {
                const key = this.blobs.keys().next().value!;
                this.blobBytes -= this.blobs.get(key)!.length;
                this.blobs.delete(key);
            }
            this.blobs.set(entry.oid, bytes);
            this.blobBytes += bytes.length;
        }
        return bytes;
    }
    async getFileHeader(path:string,input?:CommittedReadSnapshot) {
        const snapshot=this.snapshot(input??await this.captureSnapshot()),entry=await this.entry(path,snapshot);
        return entry&&entry.type==='blob'&&['100644','100755'].includes(entry.mode)?{path,blobSha:entry.oid,gitCommit:snapshot.commit,size:entry.size}:null;
    }
    async getFileBytes(path: string, input?: CommittedReadSnapshot): Promise<Buffer | null> {
        const entry = await this.entry(path, input ?? await this.captureSnapshot());
        return entry ? Buffer.from(await this.bytes(entry)) : null;
    }
    async getFile(path: string, input?: CommittedReadSnapshot): Promise<RepoFile | null> {
        const snapshot = this.snapshot(input ?? await this.captureSnapshot()), entry = await this.entry(path, snapshot);
        if (!entry)
            return null;
        const bytes = await this.bytes(entry);
        return { path, content: bytes.toString('utf8'), sha: sha(bytes).slice(0, 40), blobSha: entry.oid, gitCommit: snapshot.commit, size: bytes.length, encoding: 'utf-8' };
    }
    async isAncestorCommit(commit: string, input?: CommittedReadSnapshot): Promise<boolean> {
        const snapshot = this.snapshot(input ?? await this.captureSnapshot());
        gitOidSchema.parse(commit);
        try { await this.git(['merge-base', '--is-ancestor', commit, snapshot.commit]); return true; }
        catch { return false; } // Unverifiable ancestry never qualifies a historical pin.
    }
    /** Stable ancestor pin for this exact file version, independent of unrelated commits. */
    async getVerifiedCommit(path: string, input?: CommittedReadSnapshot): Promise<string|undefined> {
        const snapshot=this.snapshot(input??await this.captureSnapshot()),file=await this.getFile(path,snapshot);
        if(!file)return;
        const key=snapshot.commit+'\0'+path,cached=this.fileCommits.get(key);if(cached)return cached;
        let commit=gitOidSchema.parse(await this.git(['--literal-pathspecs','rev-list','-1',snapshot.commit,'--',path]));
        if((await this.getFile(path,{...snapshot,commit}))?.blobSha!==file.blobSha)commit=snapshot.commit;
        if(this.fileCommits.size>=10000)this.fileCommits.delete(this.fileCommits.keys().next().value!);
        this.fileCommits.set(key,commit);return commit;
    }
    async listFiles(options: ListFilesOptions, input?: CommittedReadSnapshot): Promise<string[]> {
        const directory = options.directory.replace(/\/+$/, '');
        if (directory && directory !== '.')
            relativeRepoPathSchema.parse(directory);
        const prefix = directory && directory !== '.' ? directory + '/' : '';
        return [...(await this.tree(this.snapshot(input ?? await this.captureSnapshot()).commit)).entries()].filter(([path, entry]) => {
            if (entry.type !== 'blob' || !path.startsWith(prefix))
                return false;
            const rest = path.slice(prefix.length), name = rest.split('/').at(-1)!;
            if (!options.recursive && rest.includes('/'))
                return false;
            const pattern = options.pattern;
            return !pattern || (pattern.startsWith('*.') ? name.endsWith(pattern.slice(1)) : pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern);
        }).map(([path]) => path).sort();
    }
    async getHistory(options: HistoryOptions): Promise<CommitInfo[]> {
        relativeRepoPathSchema.parse(options.path);
        const ref = options.ref ? await this.git(['rev-parse', '--verify', '--end-of-options', options.ref + '^{commit}']) : (await this.captureSnapshot()).commit;
        const fields = (await this.git(['log', `-n${Math.max(1, Math.min(options.limit ?? 20, 1000))}`, '--format=%H%x00%s%x00%an%x00%ae%x00%aI%x00', ref, '--', options.path])).split('\0');
        const result: CommitInfo[] = [];
        for (let i = 0; i + 4 < fields.length; i += 5)
            result.push({ sha: fields[i]!.trim(), message: fields[i + 1]!, author: fields[i + 2]!, email: fields[i + 3]!, timestamp: fields[i + 4]! });
        return result;
    }
    private async checkExpected(path: string, expected: TransactionWrite['expected'], snapshot: CommittedReadSnapshot): Promise<void> {
        const entry = await this.entry(path, snapshot);
        const matches = expected.state === 'absent' ? !entry : entry && (expected.version.kind === 'git-blob' ? entry.oid === expected.version.value : sha(await this.bytes(entry)) === expected.version.value);
        if (!matches)
            throw new TransactionContractError('conflict', 'Committed file precondition changed: ' + path);
    }
    private async prepareTree(base: string | null, writes: TransactionWrite[], deadline?: number): Promise<string> {
        const directory = await mkdtemp(join(tmpdir(), 'computable-git-index-')), env = { GIT_INDEX_FILE: join(directory, 'index') };
        try {
            await this.git(base ? ['read-tree', base] : ['read-tree', '--empty'], undefined, env);
            const before = base ? await this.tree(base) : new Map<string, Entry>();
            for (const write of writes) {
                if (deadline !== undefined && performance.now() > deadline)
                    throw new TransactionContractError('limit', 'Object staging budget expired.');
                if (write.operation === 'delete')
                    await this.git(['update-index', '-z', '--index-info'], `0 ${'0'.repeat(base?.length ?? 40)}\t${write.path}\0`, env);
                else {
                    const blob = await this.git(['hash-object', '-w', '--stdin'], write.content);
                    const mode = before.get(write.path)?.mode ?? '100644';
                    if (!['100644', '100755'].includes(mode))
                        throw new TransactionContractError('unsupported', 'Cannot replace a symlink or submodule.');
                    await this.git(['update-index', '--add', '--cacheinfo', mode, blob, write.path], undefined, env);
                }
            }
            const tree = await this.git(['write-tree'], undefined, env);
            if (base) {
                const changed = (await gitCommand(this.options.gitDirectory, ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', base, tree])).toString('utf8').split('\0').filter(Boolean);
                const intended = new Set(writes.map(write => write.path));
                if (changed.some(path => !intended.has(path)))
                    throw new TransactionContractError('invalid-plan', 'Prepared tree changes files outside the intended write set.');
            }
            return tree;
        }
        finally {
            await rm(directory, { recursive: true, force: true });
        }
    }
    private commit(tree: string, base: string | null, message: string, author: string, email: string): Promise<string> {
        const name = author.replace(/[<>\r\n]/g, ' ');
        return this.git(['commit-tree', tree, ...(base ? ['-p', base] : [])], message + '\n', { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: this.options.authorName, GIT_COMMITTER_EMAIL: this.options.authorEmail });
    }
    private async validateDependencies(plan: TransactionPlan, snapshot: CommittedReadSnapshot, checks?: TransactionPublicationChecks): Promise<void> {
        for (const read of plan.reads) {
            if (read.kind === 'file')
                await this.checkExpected(read.key, read.expected, snapshot);
            else if (!checks?.verify)
                throw new TransactionContractError('unsupported', 'A trusted resolver is required for record, authority and discovery dependencies.');
        }
        await checks?.verify?.({ snapshot: Object.freeze({ ...snapshot }), getFile: path => this.getFile(path, snapshot), getFileBytes: path => this.getFileBytes(path, snapshot), listFiles: options => this.listFiles(options, snapshot) }, plan.reads);
    }
    async publish(input: TransactionPlan, checks?: TransactionPublicationChecks): Promise<TransactionResult> {
        const started = performance.now() - (checks?.elapsedMs ?? 0);
        let plan: TransactionPlan;
        try {
            plan = validateTransactionPlan(input, checks?.elapsedMs ?? 0).plan;
            if (plan.request.repositoryId !== this.options.repositoryId)
                throw new TransactionContractError('conflict', 'Transaction belongs to another repository.');
            if (!this.transactionCapabilities().durabilities.includes(plan.request.durability))
                throw new TransactionContractError('unsupported', 'Requested durability is unavailable.');
            if (!plan.writes.length)
                throw new TransactionContractError('invalid-plan', 'Publication requires a persisted receipt.');
        }
        catch (error) {
            return this.rejected(error);
        }
        try {
            // Prepare immutable objects outside the publication lock. No refs or worktree change.
            const tree = await this.prepareTree(plan.baseCommit, plan.writes, started + plan.request.limits.maxDurationMs);
            await this.options.onPhase?.('prepared');
            return await this.locked(async () => {
                let attempted = false, committed: PublishedTransactionReceipt | undefined;
                try {
                    const existing = await this.findReceipt(cleanIdentity(plan.request));
                    if (existing)
                        return this.finish(existing, true);
                    assertPublicationEnabled(this.options.publicationMode ?? 'enabled');
                    const snapshot = await this.captureSnapshot();
                    if (snapshot.commit !== plan.baseCommit)
                        throw new TransactionContractError('conflict', 'Repository head changed; review against a new committed snapshot.');
                    for (const write of plan.writes)
                        await this.checkExpected(write.path, write.expected, snapshot);
                    await this.validateDependencies(plan, snapshot, checks);
                    validateTransactionPlan(plan, performance.now() - started);
                    const commit = await this.commit(tree, plan.baseCommit, plan.request.message, plan.request.actorId, this.options.authorEmail);
                    await this.options.onPhase?.('before-ref');
                    validateTransactionPlan(plan, performance.now() - started);
                    attempted = true;
                    await traceOperationStep('publication', () => this.updateReference(commit, plan.baseCommit));
                    const receiptWrite = plan.writes.find(write => write.category === 'receipt')!;
                    committed = this.wrapReceipt(transactionReceiptDocumentSchema.parse(JSON.parse('content' in receiptWrite ? receiptWrite.content : '')), commit);
                    await this.options.onPhase?.('after-ref');
                    return this.finish(committed, false);
                }
                catch (error) {
                    if (error instanceof ReferenceDurabilityUnknownError)
                        return { status: 'outcome-unknown', identity: cleanIdentity(plan.request), diagnostic: error.message, recovery: 'lookup-receipt' };
                    if (committed)
                        return { status: 'committed', receipt: committed, replayed: false, postCommitError: failure(error) };
                    if (attempted) {
                        try {
                            const found = await this.findReceipt(cleanIdentity(plan.request));
                            if (found)
                                return { status: 'committed', receipt: found, replayed: false, postCommitError: failure(error) };
                        }
                        catch (recoveryError) {
                            return { status: 'outcome-unknown', identity: cleanIdentity(plan.request), diagnostic: failure(recoveryError), recovery: 'lookup-receipt' };
                        }
                    }
                    if (attempted && (await this.head()) !== plan.baseCommit)
                        return this.rejected(new TransactionContractError('conflict', 'Reference changed during publication.'));
                    return this.rejected(error);
                }
            }, plan.request.limits.maxDurationMs - (performance.now() - started));
        }
        catch (error) {
            if (error instanceof ReferenceRecoveryPendingError)
                return { status: 'outcome-unknown', identity: cleanIdentity(plan.request), diagnostic: error.message, recovery: 'lookup-receipt' };
            return this.rejected(error);
        }
    }
    private rejected(error: unknown): TransactionResult { const code = error instanceof FileLockTimeoutError ? 'limit' : error instanceof TransactionContractError ? error.code : error instanceof SyntaxError || ((error as Error)?.name === 'ZodError') ? 'invalid-plan' : 'storage'; return { status: 'not-committed', error: { code, message: failure(error) }, recovery: code === 'conflict' ? 'review-again' : code === 'storage' ? 'retry-same-operation' : 'correct-input' }; }
    private wrapReceipt(document: PublishedTransactionReceipt['document'], commit: string): PublishedTransactionReceipt {
        return { document, commit, requiredDurability: document.durability, reached: [this.options.backend === 'embedded-git' ? 'embedded-bare' : 'local-commit'], indexState: 'pending', syncState: document.durability === 'remote-ack' ? 'pending' : 'not-required' };
    }
    private async findReceipt(identity: TransactionIdentity): Promise<PublishedTransactionReceipt | null> {
        if (identity.repositoryId !== this.options.repositoryId)
            throw new TransactionContractError('conflict', 'Receipt belongs to another repository.');
        const snapshot = await this.captureSnapshot(), path = transactionReceiptPath(identity), file = await this.getFile(path, snapshot);
        if (!file)
            return null;
        const document = transactionReceiptDocumentSchema.parse(JSON.parse(file.content));
        assertSameOperation(identity, document.identity);
        const commit = await this.git(['rev-list', '-1', snapshot.commit, '--', path]);
        gitOidSchema.parse(commit);
        const parent = await this.git(['rev-parse', commit + '^']);
        if (parent !== document.baseCommit)
            throw new TransactionContractError('invalid-plan', 'Receipt does not match the publication parent.');
        const receiptSnapshot = { repositoryId: identity.repositoryId, commit }, persisted = await this.getFile(path, receiptSnapshot);
        if (persisted?.content !== file.content)
            throw new TransactionContractError('invalid-plan', 'Receipt changed after publication.');
        const changed = (await gitCommand(this.options.gitDirectory, ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', commit])).toString('utf8').split('\0').filter(Boolean).sort();
        const oldTree = await this.tree(document.baseCommit), newTree = await this.tree(commit);
        const expected = [path, ...document.writes.filter(write => oldTree.get(write.path)?.oid !== newTree.get(write.path)?.oid).map(write => write.path)].sort();
        if (JSON.stringify(changed) !== JSON.stringify(expected))
            throw new TransactionContractError('invalid-plan', 'Publication contains files outside its receipt.');
        for (const write of document.writes) {
            await this.checkExpected(write.path, write.expected, { repositoryId: identity.repositoryId, commit: document.baseCommit });
            const bytes = await this.getFileBytes(write.path, receiptSnapshot);
            if (write.operation === 'delete' ? bytes !== null : bytes === null || sha(bytes) !== write.afterContentHash)
                throw new TransactionContractError('invalid-plan', 'Receipt file manifest does not match its committed bytes.');
        }
        return validatePublishedReceipt(this.wrapReceipt(document, commit), { ...document.identity, version: 1, message: 'Recover transaction', durability: document.durability, limits: { maxRecords: 1, maxFiles: 1, maxBytes: 1, maxDurationMs: 1 }, nesting: 'join' });
    }
    async lookupReceipt(identityInput: TransactionIdentity): Promise<PublishedTransactionReceipt | null> {
        const identity = cleanIdentity(identityInput);
        return this.locked(async () => {
            const receipt = await this.findReceipt(identity);
            if (receipt?.requiredDurability === 'remote-ack') {
                if (await this.remoteContains(receipt.commit)) {
                    receipt.reached.push('remote-ack');
                    receipt.syncState = 'complete';
                }
            }
            return receipt;
        });
    }
    async resumeTransaction(identityInput:TransactionIdentity):Promise<TransactionResult>{
      const value=cleanIdentity(identityInput);
      try{return await this.locked(async()=>{const receipt=await this.findReceipt(value);if(!receipt)throw new TransactionContractError('conflict','The transaction receipt was not found.');return this.finish(receipt,true);});}
      catch(error){if(error instanceof ReferenceRecoveryPendingError)return {status:'outcome-unknown',identity:value,diagnostic:failure(error),recovery:'lookup-receipt'};return this.rejected(error);}
    }
    private async remoteContains(commit: string): Promise<boolean> {
        try {
            const output = await this.git(['ls-remote', '--heads', 'origin', this.ref]), remote = output.split(/\s/)[0];
            if (!remote)
                return false;
            gitOidSchema.parse(remote);
            if (remote === commit)
                return true;
            await this.git(['fetch', '--no-write-fetch-head', '--no-tags', 'origin', this.ref]);
            await this.git(['merge-base', '--is-ancestor', commit, remote]);
            return true;
        }
        catch {
            return false;
        }
    }
    private async finish(receipt: PublishedTransactionReceipt, replayed: boolean): Promise<TransactionResult> {
        if (receipt.requiredDurability !== 'remote-ack')
            return { status: 'committed', receipt, replayed };
        try {
            if (!replayed || !await this.remoteContains(receipt.commit))
                await traceOperationStep('synchronization', () => this.git(['push', '--no-verify', 'origin', `${receipt.commit}:${this.ref}`]));
            receipt.reached.push('remote-ack');
            receipt.syncState = 'complete';
            await this.options.onPhase?.('after-push');
            return { status: 'committed', receipt, replayed };
        }
        catch (error) {
            if (await this.remoteContains(receipt.commit)) {
                if (!receipt.reached.includes('remote-ack'))
                    receipt.reached.push('remote-ack');
                receipt.syncState = 'complete';
            }
            else
                receipt.syncState = 'failed';
            return { status: 'committed', receipt, replayed, postCommitError: failure(error) };
        }
    }
    /** Compatibility writers share the same isolated tree and publication lock.
     * They do not claim the durable idempotency contract of publish(). */
    async commitFiles(files: LegacyFileWrite[], message: string, push = false, strict = false, author = this.options.authorName, email = this.options.authorEmail): Promise<FileOperationResult> {
        return this.locked(async () => {
            let published: CommitInfo | undefined;
            try {
                if (files.length) assertPublicationEnabled(this.options.publicationMode ?? 'enabled');
                const snapshot = await this.captureSnapshot(), paths = new Set<string>(), writes: TransactionWrite[] = [];
                for (const file of files) {
                    relativeRepoPathSchema.parse(file.path);
                    if (file.path === '.computable' || file.path.startsWith('.computable/'))
                        throw new TransactionContractError('forbidden', 'Legacy writes cannot modify transaction receipts.');
                    if (paths.has(file.path))
                        throw new TransactionContractError('invalid-plan', 'Duplicate write path.');
                    paths.add(file.path);
                    const current = await this.getFile(file.path, snapshot);
                    if (strict && file.operation === 'create' && current)
                        throw new TransactionContractError('conflict', 'File already exists: ' + file.path);
                    if (strict && file.operation !== 'create' && !current)
                        throw new TransactionContractError('conflict', 'File not found: ' + file.path);
                    if (file.expectedSha !== undefined && current?.sha !== file.expectedSha)
                        throw new TransactionContractError('conflict', 'SHA mismatch for ' + file.path);
                    if (file.operation === 'delete') {
                        if (current)
                            writes.push({ operation: 'delete', category: 'repository-file', path: file.path, expected: { state: 'present', version: { kind: 'git-blob', value: current.blobSha! } } });
                    }
                    else if (!current || current.content !== (file.content ?? ''))
                        writes.push(current ? { operation: 'update', category: 'repository-file', path: file.path, content: file.content ?? '', expected: { state: 'present', version: { kind: 'git-blob', value: current.blobSha! } } } : { operation: 'create', category: 'repository-file', path: file.path, content: file.content ?? '', expected: { state: 'absent' } });
                }
                if (writes.length) {
                    const tree = await this.prepareTree(snapshot.commit, writes), commit = await this.commit(tree, snapshot.commit, message, author, email);
                    await traceOperationStep('publication', () => this.updateReference(commit, snapshot.commit));
                    published = { sha: commit, message, author, email, timestamp: new Date().toISOString() };
                }
                if (push && this.options.backend === 'remote-git') {
                    const target = (await this.captureSnapshot()).commit;
                    await traceOperationStep('synchronization', () => this.git(['push', '--no-verify', 'origin', `${target}:${this.ref}`]));
                }
                return { success: true, ...(published ? { commit: published } : {}) };
            }
            catch (error) {
                return { success: Boolean(published), ...(published ? { commit: published } : {}), error: failure(error) };
            }
        });
    }
    async sync(push = true): Promise<void> {
        if (this.options.backend === 'embedded-git')
            return;
        await this.locked(async () => {
            const local = (await this.captureSnapshot()).commit;
            const output = await this.git(['ls-remote', '--heads', 'origin', this.ref]), remote = output.split(/\s/)[0];
            if (remote && remote !== local) {
                await this.git(['fetch', '--no-write-fetch-head', '--no-tags', 'origin', this.ref]);
                try {
                    await this.git(['merge-base', '--is-ancestor', local, remote]);
                    await this.updateReference(remote, local);
                    return;
                }
                catch { /* Only an ordinary fast-forward push may follow. */ }
            }
            if (push)
                await this.git(['push', '--no-verify', 'origin', `${local}:${this.ref}`]);
        });
    }
}
