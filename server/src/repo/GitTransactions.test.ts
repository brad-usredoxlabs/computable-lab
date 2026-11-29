import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createEmbeddedGitRepoAdapter } from './EmbeddedGitRepoAdapter.js';
import { GitObjectRepository, gitCommand, type PublicationPhase } from './GitObjectRepository.js';
import { createTransactionReceiptWrite, transactionFingerprint, transactionId, TransactionContractError, type TransactionPlan, type TransactionRequest, type TransactionWrite } from '../transactions/contract.js';
import { withFileLock } from './withFileLock.js';
import { OperationTrace } from '../transactions/trace.js';
import { resolveRawFile } from '../measurement/rawFileResolver.js';
import type { AppContext } from '../server.js';
import { createLocalRepoAdapter } from './LocalRepoAdapter.js';
const roots: string[] = [];
afterEach(async () => {
    for (const root of roots.splice(0))
        await rm(root, { recursive: true, force: true });
});
async function harness(hook?: (phase: PublicationPhase) => Promise<void>) {
    const root = await mkdtemp(join(tmpdir(), 'cl-transaction-'));
    roots.push(root);
    const adapter = createEmbeddedGitRepoAdapter({ repoId: 'lab', dataDir: root });
    await adapter.initialize();
    const repo = new GitObjectRepository({ repositoryId: 'lab', gitDirectory: adapter.bareRepoPath, branch: 'main', backend: 'embedded-git', authorName: 'Service', authorEmail: 'test@example.test', ...(hook ? { onPhase: hook } : {}) });
    return { root, adapter, repo, count: () => Number(execFileSync('git', ['--git-dir', adapter.bareRepoPath, 'rev-list', '--count', 'main'], { encoding: 'utf8' })) };
}
export async function makePlan(repo: Pick<GitObjectRepository, 'captureSnapshot'>, operationId: string, writes: TransactionWrite[], durability: TransactionRequest['durability'] = 'embedded-bare'): Promise<TransactionPlan> {
    const snapshot = await repo.captureSnapshot(), request: TransactionRequest = { version: 1, repositoryId: snapshot.repositoryId, actorId: 'USR-TEST', operationId, requestFingerprint: transactionFingerprint({ operationId, writes, durability }), message: 'Save ' + operationId, durability, nesting: 'join', limits: { maxRecords: 100, maxFiles: 100, maxBytes: 1000000, maxDurationMs: 30000 } };
    return { request, transactionId: transactionId(request), baseCommit: snapshot.commit, reads: [], writes: [...writes, createTransactionReceiptWrite(request, snapshot.commit, writes, '2026-11-29T00:00:00.000Z')] };
}
const create = (path: string, content: string): TransactionWrite => ({ operation: 'create', path, content, category: 'record', expected: { state: 'absent' } });
describe('atomic Git transactions', () => {
    it('publishes the exact record/policy/revision/receipt set in one bare commit, with no push, and replays after restart', async () => {
        const h = await harness(), before = h.count();
        const plan = await makePlan(h.repo, 'save', [create('records/a', 'a'), { ...create('records/p', 'policy'), category: 'access-policy' }, { ...create('records/r', 'revision'), category: 'record-revision' }]);
        const result = await h.adapter.publish(plan);
        expect(result.status).toBe('committed');
        expect(h.count()).toBe(before + 1);
        if (result.status !== 'committed')
            throw Error(JSON.stringify(result));
        expect(result.receipt.reached).toEqual(['embedded-bare']);
        expect(result.receipt.indexState).toBe('pending');
        const names = execFileSync('git', ['--git-dir', h.adapter.bareRepoPath, 'diff-tree', '--no-commit-id', '--name-only', '-r', result.receipt.commit], { encoding: 'utf8' }).trim().split('\n').sort();
        expect(names).toEqual(plan.writes.map(write => write.path).sort());
        const reopened = createEmbeddedGitRepoAdapter({ repoId: 'lab', dataDir: h.root });
        await reopened.initialize();
        expect(await reopened.lookupReceipt(plan.request)).toMatchObject({ commit: result.receipt.commit });
        expect(await reopened.publish(plan)).toMatchObject({ status: 'committed', replayed: true });
        expect(h.count()).toBe(before + 1);
        const different = await makePlan(h.repo, 'save', [create('records/other', 'different')]);
        expect(await reopened.publish(different)).toMatchObject({ status: 'not-committed', error: { code: 'conflict' } });
    });
    it('never stages, changes or resets dirty worktree/index files, and reads a complete pinned generation', async () => {
        const h = await harness();
        const old = await h.adapter.captureSnapshot();
        const dirty = join(h.adapter.worktreePath, 'user.txt');
        await writeFile(dirty, 'staged');
        execFileSync('git', ['add', 'user.txt'], { cwd: h.adapter.worktreePath });
        const index = await readFile(join(h.adapter.worktreePath, '.git/index'));
        await writeFile(dirty, 'unstaged');
        const plan = await makePlan(h.repo, 'generation', [create('records/a', 'new-a'), create('records/b', 'new-b')]);
        expect(await h.adapter.publish(plan)).toMatchObject({ status: 'committed' });
        expect(await readFile(dirty, 'utf8')).toBe('unstaged');
        expect(await readFile(join(h.adapter.worktreePath, '.git/index'))).toEqual(index);
        expect(await h.adapter.getFile('user.txt')).toBeNull();
        expect(await h.adapter.listFiles({ directory: 'records', recursive: true }, old)).toEqual(['records/.gitkeep']);
        expect(await h.adapter.getFile('records/a', old)).toBeNull();
        expect((await h.adapter.getFile('records/a'))?.content).toBe('new-a');
        expect((await h.adapter.getFile('records/b'))?.content).toBe('new-b');
    });
    it('checks updates, deletes, negative reads and SHA-256 versions and preserves unchanged files', async () => {
        const h = await harness();
        await h.adapter.createFile({ path: 'records/a', content: 'old', message: 'seed' });
        await h.adapter.createFile({ path: 'records/b', content: 'delete', message: 'seed' });
        const a = (await h.adapter.getFile('records/a'))!, b = (await h.adapter.getFile('records/b'))!;
        const writes: TransactionWrite[] = [{ operation: 'update', path: 'records/a', content: 'new', category: 'record', expected: { state: 'present', version: { kind: 'content-sha256', value: createHash('sha256').update('old').digest('hex') } } }, { operation: 'delete', path: 'records/b', category: 'record', expected: { state: 'present', version: { kind: 'git-blob', value: b.blobSha! } } }];
        const p = await makePlan(h.repo, 'edit', writes);
        p.reads = [{ kind: 'file', key: 'records/no-collision', expected: { state: 'absent' } }];
        const outcome = await h.repo.publish(p);
        expect(outcome, JSON.stringify(outcome)).toMatchObject({ status: 'committed' });
        expect((await h.adapter.getFile('records/a'))?.content).toBe('new');
        expect(await h.adapter.getFile('records/b')).toBeNull();
        const stale = await makePlan(h.repo, 'stale', [{ ...writes[0]!, operation: 'update', content: 'wrong', expected: { state: 'present', version: { kind: 'git-blob', value: a.blobSha! } } } as TransactionWrite]);
        expect(await h.repo.publish(stale)).toMatchObject({ status: 'not-committed', error: { code: 'conflict' } });
    });
    it('serializes independent adapters, conflicts on stale heads and does not lose a concurrent legacy write', async () => {
        const h = await harness(), other = createEmbeddedGitRepoAdapter({ repoId: 'lab', dataDir: h.root });
        await other.initialize();
        const p = await makePlan(h.repo, 'first', [create('records/a', 'one')]), q = await makePlan(h.repo, 'second', [create('records/b', 'two')]);
        const before = h.count();
        const results = await Promise.all([h.adapter.publish(p), other.publish(q)]);
        expect(results.map(result => result.status).sort()).toEqual(['committed', 'not-committed']);
        expect(h.count()).toBe(before + 1);
        expect(await other.createFile({ path: 'records/legacy', content: 'legacy', message: 'legacy' })).toMatchObject({ success: true });
        expect((await h.adapter.listFiles({ directory: 'records', recursive: true })).length).toBe(3);
    });
    it('requires trusted domain/authority dependency checks and leaves no publication on denial', async () => {
        const h = await harness(), p = await makePlan(h.repo, 'denied', [create('records/a', 'one')]);
        p.reads = [{ kind: 'authority', key: 'acl', expected: { state: 'absent' } }];
        const before = h.count();
        expect(await h.repo.publish(p)).toMatchObject({ status: 'not-committed', error: { code: 'unsupported' } });
        expect(await h.repo.publish(p, { verify: async (reader) => { expect(reader.snapshot.commit).toBe(p.baseCommit); throw new TransactionContractError('forbidden', 'Authority changed'); } })).toMatchObject({ status: 'not-committed', error: { code: 'forbidden' } });
        expect(h.count()).toBe(before);
        expect(await h.repo.getFile('records/a')).toBeNull();
    });
    it.each(['prepared', 'before-ref'] as const)('leaves no authoritative changes after failure at %s', async (point) => {
        const h = await harness(async (phase) => {
            if (phase === point)
                throw Error('injected');
        }), p = await makePlan(h.repo, 'failure', [create('records/a', 'a')]), before = h.count();
        expect(await h.repo.publish(p)).toMatchObject({ status: 'not-committed' });
        expect(h.count()).toBe(before);
        expect(await h.repo.lookupReceipt(p.request)).toBeNull();
    });
    it('keeps a successful publication committed when its acknowledgement is lost', async () => {
        const h = await harness(async (phase) => {
            if (phase === 'after-ref')
                throw Error('lost acknowledgement');
        }), p = await makePlan(h.repo, 'lost', [create('records/a', 'a')]), before = h.count();
        expect(await h.repo.publish(p)).toMatchObject({ status: 'committed', postCommitError: 'lost acknowledgement' });
        expect(await h.adapter.publish(p)).toMatchObject({ status: 'committed', replayed: true });
        expect(h.count()).toBe(before + 1);
    });
    it('supports an unchanged update in the intended manifest without breaking receipt recovery', async () => {
        const h = await harness();
        await h.adapter.createFile({ path: 'records/a', content: 'a', message: 'seed' });
        const file = (await h.adapter.getFile('records/a'))!;
        const p = await makePlan(h.repo, 'same', [{ operation: 'update', category: 'record', path: 'records/a', content: 'a', expected: { state: 'present', version: { kind: 'git-blob', value: file.blobSha! } } }]);
        expect(await h.repo.publish(p)).toMatchObject({ status: 'committed' });
        expect(await h.repo.lookupReceipt(p.request)).not.toBeNull();
    });
    it('reconciles a reference update whose response was lost, including an initially unknown outcome', async () => {
        const h = await harness(), p = await makePlan(h.repo, 'uncertain', [create('records/a', 'a')]), before = h.count();
        const internals = h.repo as unknown as {
            updateReference: (commit: string, expected: string | null) => Promise<void>;
            head: () => Promise<string | null>;
        };
        const original = internals.updateReference.bind(h.repo), head = internals.head.bind(h.repo);
        let published = false;
        internals.updateReference = async (commit, expected) => { await original(commit, expected); published = true; throw Error('ack lost'); };
        internals.head = async () => { if (published)
            throw Error('unavailable acknowledgement channel'); return head(); };
        expect(await h.repo.publish(p)).toMatchObject({ status: 'outcome-unknown', recovery: 'lookup-receipt' });
        expect(await h.adapter.lookupReceipt(p.request)).not.toBeNull();
        expect(await h.adapter.publish(p)).toMatchObject({ status: 'committed', replayed: true });
        expect(h.count()).toBe(before + 1);
    });
    it('uses reference CAS even when a writer outside the protocol races the final checks', async () => {
        const h = await harness();
        const p = await makePlan(h.repo, 'cas', [create('records/a', 'a')]);
        const repo = new GitObjectRepository({ ...h.repo.options, onPhase: async (phase) => {
                if (phase === 'before-ref') {
                    const tree = (await gitCommand(h.adapter.bareRepoPath, ['rev-parse', p.baseCommit + '^{tree}'])).toString().trim();
                    const commit = (await gitCommand(h.adapter.bareRepoPath, ['commit-tree', tree, '-p', p.baseCommit], 'External commit\n', { GIT_AUTHOR_NAME: 'Other', GIT_AUTHOR_EMAIL: 'other@example.test', GIT_COMMITTER_NAME: 'Other', GIT_COMMITTER_EMAIL: 'other@example.test' })).toString().trim();
                    await gitCommand(h.adapter.bareRepoPath, ['update-ref', 'refs/heads/main', commit, p.baseCommit]);
                }
            } });
        expect(await repo.publish(p)).toMatchObject({ status: 'not-committed', error: { code: 'conflict' } });
        expect(await h.repo.getFile('records/a')).toBeNull();
    });
    it.each(['update', 'delete'] as const)('conflicts two competing %s operations without losing a version', async (operation) => {
        const h = await harness();
        await h.adapter.createFile({ path: 'records/a', content: 'old', message: 'seed' });
        const a = (await h.adapter.getFile('records/a'))!;
        const write: TransactionWrite = operation === 'delete' ? { operation, category: 'record', path: 'records/a', expected: { state: 'present', version: { kind: 'git-blob', value: a.blobSha! } } } : { operation, category: 'record', path: 'records/a', content: 'new', expected: { state: 'present', version: { kind: 'git-blob', value: a.blobSha! } } };
        const p = await makePlan(h.repo, 'op-one', [write]), q = await makePlan(h.repo, 'op-two', [write]);
        const results = await Promise.all([h.adapter.publish(p), h.repo.publish(q)]);
        expect(results.map(result => result.status).sort()).toEqual(['committed', 'not-committed']);
    });
    it('rejects bounded staging and a conflicting file/directory replacement before publication', async () => {
        const h = await harness();
        await h.adapter.createFile({ path: 'records/a', content: 'old', message: 'seed' });
        const before = h.count();
        const p = await makePlan(h.repo, 'overlap', [create('records', 'replacement')]);
        expect(await h.repo.publish(p)).toMatchObject({ status: 'not-committed' });
        expect(h.count()).toBe(before);
        expect((await h.repo.getFile('records/a'))?.content).toBe('old');
        const limited = await makePlan(h.repo, 'limit', [create('records/new', 'new')]);
        limited.request.limits.maxBytes = 1;
        expect(await h.repo.publish(limited)).toMatchObject({ status: 'not-committed', error: { code: 'limit' } });
        expect(h.count()).toBe(before);
        limited.request.limits.maxBytes = 100000;
        expect(await h.repo.publish(limited, { elapsedMs: limited.request.limits.maxDurationMs + 1 })).toMatchObject({ status: 'not-committed', error: { code: 'limit' } });
        expect(h.count()).toBe(before);
    });
    it.each([1, 20])('uses one authoritative publication for %s files and never pushes to the embedded bare repository', async (files) => {
        const h = await harness(), trace = new OperationTrace(), p = await makePlan(h.repo, 'bounded-' + files, Array.from({ length: files }, (_, index) => create('records/item-' + index, 'value'))), before = h.count();
        expect(await trace.run('save', () => h.repo.publish(p))).toMatchObject({ status: 'committed' });
        expect(h.count()).toBe(before + 1);
        expect(trace.metrics.save?.publication?.calls).toBe(1);
        expect(trace.metrics.save?.synchronization).toBeUndefined();
    });
    it('honors the transaction budget while another process holds the publication lock', async () => {
        const h = await harness(), p = await makePlan(h.repo, 'timed', [create('records/a', 'a')]);
        p.request.limits.maxDurationMs = 400;
        let release!: () => void, ready!: () => void;
        const acquired = new Promise<void>(resolve => ready = resolve), released = new Promise<void>(resolve => release = resolve);
        const held = withFileLock(join(h.adapter.bareRepoPath, 'computable-publication.lock'), async () => { ready(); await released; });
        await acquired;
        try {
            expect(await h.repo.publish(p)).toMatchObject({ status: 'not-committed', error: { code: 'limit' } });
        }
        finally {
            release();
            await held;
        }
        expect(await h.repo.lookupReceipt(p.request)).toBeNull();
    });
    it('resolves measurement metadata and raw bytes from one commit even when the head changes between reads', async () => {
        const h = await harness();
        await h.adapter.createFile({ path: 'measurements/input.csv', content: 'old bytes', message: 'seed' });
        const get = h.adapter.getFile.bind(h.adapter);
        let changed = false;
        h.adapter.getFile = async (path, snapshot) => {
            const file = await get(path, snapshot);
            if (!changed && file) {
                changed = true;
                await h.adapter.updateFile({ path, sha: file.sha, content: 'new bytes', message: 'race' });
            }
            return file;
        };
        const ctx = { repoAdapter: h.adapter, workspaceRoot: h.adapter.worktreePath } as unknown as AppContext;
        expect(await resolveRawFile(ctx, 'measurements/input.csv')).toEqual({ content: 'old bytes', source: 'git' });
        expect((await get('measurements/input.csv'))?.content).toBe('new bytes');
    });
    it('upgrades legacy unpushed commits without staging or discarding working edits', async () => {
        const h = await harness();
        await writeFile(join(h.adapter.worktreePath, 'legacy.yaml'), 'legacy committed');
        execFileSync('git', ['add', 'legacy.yaml'], { cwd: h.adapter.worktreePath });
        execFileSync('git', ['-c', 'user.name=Legacy', '-c', 'user.email=legacy@example.test', 'commit', '-m', 'Legacy unsynchronized commit'], { cwd: h.adapter.worktreePath });
        await writeFile(join(h.adapter.worktreePath, 'legacy.yaml'), 'unsaved edit');
        const index = await readFile(join(h.adapter.worktreePath, '.git/index'));
        const reopened = createEmbeddedGitRepoAdapter({ repoId: 'lab', dataDir: h.root });
        await reopened.initialize();
        expect((await reopened.getFile('legacy.yaml'))?.content).toBe('legacy committed');
        expect(await readFile(join(h.adapter.worktreePath, 'legacy.yaml'), 'utf8')).toBe('unsaved edit');
        expect(await readFile(join(h.adapter.worktreePath, '.git/index'))).toEqual(index);
    });
    it('supports SHA-256 Git object identities and byte-exact binary snapshot reads', async () => {
        const root = await mkdtemp(join(tmpdir(), 'cl-transaction-sha256-'));
        roots.push(root);
        const directory = join(root, 'repo.git');
        execFileSync('git', ['init', '--bare', '--object-format=sha256', '--initial-branch=main', directory]);
        const repo = new GitObjectRepository({ repositoryId: 'lab', gitDirectory: directory, branch: 'main', backend: 'embedded-git', authorName: 'Test', authorEmail: 'test@example.test' });
        await repo.initialize('records/.gitkeep');
        expect((await repo.captureSnapshot()).commit).toHaveLength(64);
        const p = await makePlan(repo, 'sha256', [create('records/a', 'utf8 é')]);
        expect(await repo.publish(p)).toMatchObject({ status: 'committed' });
        expect(await repo.lookupReceipt(p.request)).not.toBeNull();
        const bytes = Buffer.from([0, 0xff, 0xfe, 0x61]), blob = (await gitCommand(directory, ['hash-object', '-w', '--stdin'], bytes)).toString().trim(), tree = (await gitCommand(directory, ['mktree'], `100644 blob ${blob}\traw.cdf\n`)).toString().trim(), snapshot = await repo.captureSnapshot(), commit = (await gitCommand(directory, ['commit-tree', tree, '-p', snapshot.commit], 'Seed historical binary fixture\n', { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.test', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.test' })).toString().trim();
        await gitCommand(directory, ['update-ref', 'refs/heads/main', commit, snapshot.commit]);
        expect(await repo.getFileBytes('raw.cdf')).toEqual(bytes);
        expect((await repo.getFile('raw.cdf'))?.size).toBe(4);
    });
    it('treats quoted, Unicode and option-like paths literally for both creation and deletion', async () => {
        const h = await harness(), names = ['"quoted-name"', '--option-name', 'records/é spaced name'];
        const p = await makePlan(h.repo, 'literal-create', names.map(name => create(name, 'literal')));
        expect(await h.repo.publish(p)).toMatchObject({ status: 'committed' });
        const files = await Promise.all(names.map(name => h.repo.getFile(name)));
        const q = await makePlan(h.repo, 'literal-delete', names.map((path, index) => ({ operation: 'delete', category: 'record', path, expected: { state: 'present', version: { kind: 'git-blob', value: files[index]!.blobSha! } } })));
        expect(await h.repo.publish(q)).toMatchObject({ status: 'committed' });
        expect(await h.repo.lookupReceipt(q.request)).not.toBeNull();
    });
    it('copies a supplied snapshot before awaiting its file bytes', async () => {
        const h = await harness();
        await h.adapter.createFile({ path: 'records/a', content: 'stable', message: 'seed' });
        const snapshot = await h.repo.captureSnapshot(), expected = snapshot.commit, reading = h.repo.getFile('records/a', snapshot);
        snapshot.commit = 'f'.repeat(expected.length);
        const file = await reading;
        expect(file?.content).toBe('stable');
        expect(file?.gitCommit).toBe(expected);
    });
    it('never removes an unrelated Git reference lock or declares receipt absence while it exists', async () => {
        const h = await harness(), p = await makePlan(h.repo, 'foreign-lock', [create('records/a', 'a')]), lock = join(h.adapter.bareRepoPath, 'refs/heads/main.lock');
        await writeFile(lock, 'foreign lock');
        expect(await h.repo.publish(p)).toMatchObject({ status: 'outcome-unknown' });
        await expect(h.repo.lookupReceipt(p.request)).rejects.toThrow(/ownership/);
        expect(await readFile(lock, 'utf8')).toBe('foreign lock');
        await rm(lock);
        expect(await h.repo.publish(p)).toMatchObject({ status: 'committed' });
        await expect(access(join(h.adapter.bareRepoPath, 'computable-publication.json'))).rejects.toThrow();
    });
    it('publishes a loose reference safely over a packed reference', async () => {
        const h = await harness();
        await gitCommand(h.adapter.bareRepoPath, ['pack-refs', '--all', '--prune']);
        const p = await makePlan(h.repo, 'packed', [create('records/a', 'packed base')]);
        expect(await h.repo.publish(p)).toMatchObject({ status: 'committed' });
        expect(await h.repo.lookupReceipt(p.request)).not.toBeNull();
        await gitCommand(h.adapter.bareRepoPath, ['fsck', '--strict']);
    });
    it('keeps the filesystem backend explicitly unsupported', async () => { const h = await harness(), local = createLocalRepoAdapter({ basePath: join(h.root, 'local') }); expect(local.transactionCapabilities().durabilities).toEqual([]); expect(await local.publish(await makePlan(h.repo, 'local', [create('records/a', 'a')]))).toMatchObject({ status: 'not-committed', error: { code: 'unsupported' } }); });
});
