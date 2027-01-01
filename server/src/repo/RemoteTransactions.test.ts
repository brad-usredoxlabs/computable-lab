import { afterEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { GitObjectRepository, gitCommand } from './GitObjectRepository.js';
import { OperationTrace } from '../transactions/trace.js';
import { createGitRepoAdapter } from './GitRepoAdapter.js';
import { createTransactionReceiptWrite, transactionFingerprint, transactionId, type TransactionPlan, type TransactionRequest } from '../transactions/contract.js';
import type { RepositoryConfig } from '../config/types.js';
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true }); });
async function fixture() { const root = await mkdtemp(join(tmpdir(), 'cl-remote-transaction-')); roots.push(root); const remote = join(root, 'remote.git'); execFileSync('git', ['init', '--bare', '--initial-branch=main', remote]); const workspace = join(root, 'workspace'); const config = { id: 'lab', git: { url: remote, branch: 'main', auth: { type: 'none' } }, records: { directory: 'records' }, sync: { mode: 'manual', autoCommit: true, autoPush: false } } as RepositoryConfig; const adapter = createGitRepoAdapter({ repoConfig: config, workspacePath: workspace }); await adapter.initialize(); const directory = join(workspace, '.git'); return { root, remote, workspace, adapter, directory, repo: new GitObjectRepository({ repositoryId: 'lab', gitDirectory: directory, branch: 'main', backend: 'remote-git', authorName: 'Service', authorEmail: 'test@example.test' }) }; }
async function plan(repo: GitObjectRepository, id: string, durability: TransactionRequest['durability'] = 'remote-ack'): Promise<TransactionPlan> { const snapshot = await repo.captureSnapshot(), request: TransactionRequest = { version: 1, repositoryId: 'lab', actorId: 'USR-TEST', operationId: id, requestFingerprint: transactionFingerprint({ id, durability }), message: 'Save remote', durability, nesting: 'join', limits: { maxRecords: 10, maxFiles: 10, maxBytes: 100000, maxDurationMs: 30000 } }, writes = [{ operation: 'create' as const, path: 'records/' + id, category: 'record' as const, content: id, expected: { state: 'absent' as const } }]; return { request, transactionId: transactionId(request), baseCommit: snapshot.commit, reads: [], writes: [...writes, createTransactionReceiptWrite(request, snapshot.commit, writes, '2026-11-29T00:00:00.000Z')] }; }
it('publishes one local commit and one non-force push while preserving a dirty index/worktree', async () => {
    const h = await fixture();
    await writeFile(join(h.workspace, 'dirty'), 'staged');
    execFileSync('git', ['add', 'dirty'], { cwd: h.workspace });
    const index = await readFile(join(h.directory, 'index'));
    const p = await plan(h.repo, 'success'), trace = new OperationTrace();
    const result = await trace.run('save', () => h.adapter.publish(p));
    expect(trace.metrics.save?.synchronization?.calls).toBe(1);
    expect(result).toMatchObject({ status: 'committed', receipt: { reached: ['local-commit', 'remote-ack'], syncState: 'complete' } });
    if (result.status !== 'committed')
        throw Error();
    expect((await gitCommand(h.remote, ['rev-parse', 'main'])).toString().trim()).toBe(result.receipt.commit);
    expect(await readFile(join(h.directory, 'index'))).toEqual(index);
    expect(await readFile(join(h.workspace, 'dirty'), 'utf8')).toBe('staged');
    expect(await trace.run('replay', () => h.adapter.publish(p))).toMatchObject({ status: 'committed', replayed: true });
    expect(trace.metrics.replay?.synchronization).toBeUndefined();
});
it('keeps local-only durability local and never claims remote acknowledgement', async () => { const h = await fixture(), p = await plan(h.repo, 'local', 'local-commit'); expect(await h.repo.publish(p)).toMatchObject({ status: 'committed', receipt: { reached: ['local-commit'], syncState: 'not-required' } }); await expect(gitCommand(h.remote, ['rev-parse', 'main'])).rejects.toThrow(); });
it('recovers a failed remote push using the existing receipt without another scientific commit', async () => {
    const h = await fixture();
    await mkdir(join(h.remote, 'hooks'), { recursive: true });
    const hook = join(h.remote, 'hooks/pre-receive');
    await writeFile(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const p = await plan(h.repo, 'retry'), result = await h.repo.publish(p);
    expect(result).toMatchObject({ status: 'committed', receipt: { reached: ['local-commit'], syncState: 'failed' } });
    if (result.status !== 'committed')
        throw Error();
    const before = (await gitCommand(h.directory, ['rev-list', '--count', 'main'])).toString();
    await rm(hook);
    const reopened = new GitObjectRepository(h.repo.options);
    expect(await reopened.lookupReceipt(p.request)).toMatchObject({ commit: result.receipt.commit });
    expect(await reopened.resumeTransaction(p.request)).toMatchObject({ status: 'committed', replayed: true, receipt: { syncState: 'complete' } });
    expect((await gitCommand(h.directory, ['rev-list', '--count', 'main'])).toString()).toBe(before);
});
it('does not force-push or rebase over an unrelated remote advance', async () => {
    const h = await fixture();
    await h.adapter.sync();
    const p = await plan(h.repo, 'diverged'), base = p.baseCommit, tree = (await gitCommand(h.remote, ['rev-parse', base + '^{tree}'])).toString().trim();
    const remoteCommit = (await gitCommand(h.remote, ['commit-tree', tree, '-p', base], 'Concurrent remote decision\n', { GIT_AUTHOR_NAME: 'Other', GIT_AUTHOR_EMAIL: 'other@example.test', GIT_COMMITTER_NAME: 'Other', GIT_COMMITTER_EMAIL: 'other@example.test' })).toString().trim();
    await gitCommand(h.remote, ['update-ref', 'refs/heads/main', remoteCommit, base]);
    expect(await h.repo.publish(p)).toMatchObject({ status: 'committed', receipt: { reached: ['local-commit'], syncState: 'failed' } });
    expect((await gitCommand(h.remote, ['rev-parse', 'main'])).toString().trim()).toBe(remoteCommit);
});
it('resolves a lost push acknowledgement from authoritative remote history', async () => {
    const h = await fixture(), repo = new GitObjectRepository({ ...h.repo.options, onPhase: async (phase) => { if (phase === 'after-push')
            throw Error('lost response'); } }), p = await plan(repo, 'lost');
    expect(await repo.publish(p)).toMatchObject({ status: 'committed', receipt: { syncState: 'complete', reached: ['local-commit', 'remote-ack'] }, postCommitError: 'lost response' });
    expect(await h.repo.lookupReceipt(p.request)).toMatchObject({ requiredDurability: 'remote-ack', reached: ['local-commit', 'remote-ack'] });
});
it('preserves a configured remote-ack requirement instead of accepting weaker local durability', async () => {
    const h = await fixture();
    const configured = createGitRepoAdapter({ repoConfig: { id: 'lab', git: { url: h.remote, branch: 'main', auth: { type: 'none' } }, records: { directory: 'records' }, sync: { mode: 'manual', autoCommit: true, autoPush: true } } as RepositoryConfig, workspacePath: h.workspace });
    await configured.initialize();
    expect(configured.transactionCapabilities().durabilities).toEqual(['remote-ack']);
    const local = await plan(h.repo, 'weaker', 'local-commit');
    expect(await configured.publish(local)).toMatchObject({ status: 'not-committed', error: { code: 'unsupported' } });
    expect(await configured.getFile('records/weaker')).toBeNull();
});
