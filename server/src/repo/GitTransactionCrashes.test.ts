import { afterEach, expect, it } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createEmbeddedGitRepoAdapter } from './EmbeddedGitRepoAdapter.js';
import { createTransactionReceiptWrite, transactionFingerprint, transactionId, type TransactionPlan, type TransactionRequest } from '../transactions/contract.js';
const roots: string[] = [];
afterEach(async () => {
    for (const root of roots.splice(0))
        await rm(root, { recursive: true, force: true });
});
async function fixture() { const root = await mkdtemp(join(tmpdir(), 'cl-transaction-process-')); roots.push(root); const adapter = createEmbeddedGitRepoAdapter({ repoId: 'lab', dataDir: root }); await adapter.initialize(); return { root, adapter, count: () => Number(execFileSync('git', ['--git-dir', adapter.bareRepoPath, 'rev-list', '--count', 'main'], { encoding: 'utf8' })) }; }
async function plan(adapter: Awaited<ReturnType<typeof fixture>>['adapter'], operationId: string): Promise<TransactionPlan> {
    const snapshot = await adapter.captureSnapshot(), writes = [{ operation: 'create' as const, path: 'records/a', category: 'record' as const, content: 'a', expected: { state: 'absent' as const } }, { operation: 'create' as const, path: 'records/b', category: 'record' as const, content: 'b', expected: { state: 'absent' as const } }], request: TransactionRequest = { version: 1, ...snapshot, actorId: 'USR-TEST', operationId, requestFingerprint: transactionFingerprint({ operationId, writes }), message: 'Publish worker', durability: 'embedded-bare', nesting: 'join', limits: { maxRecords: 10, maxFiles: 10, maxBytes: 100000, maxDurationMs: 30000 } };
    delete (request as unknown as {
        commit?: string;
    }).commit;
    return { request, transactionId: transactionId(request), baseCommit: snapshot.commit, reads: [], writes: [...writes, createTransactionReceiptWrite(request, snapshot.commit, writes, '2026-11-29T00:00:00.000Z')] };
}
async function worker(root: string, directory: string, input: TransactionPlan, name: string, stop?: string) {
    const source = join(root, name + '.plan.json'), result = join(root, name + '.result.json');
    await writeFile(source, JSON.stringify(input));
    const child = spawn(process.execPath, [resolve('node_modules/vitest/vitest.mjs'), 'run', 'src/repo/GitTransactionProcess.test.ts', '--pool=forks', '--poolOptions.forks.singleFork'], { cwd: process.cwd(), detached: true, env: { ...process.env, CL_TRANSACTION_PROCESS: JSON.stringify({ directory, plan: source, result, stop }) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let readyResolve!: () => void, readyReject!: (error: Error) => void;
    const ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
    child.stdout.on('data', chunk => {
        output += chunk.toString();
        if (output.includes('TRANSACTION_STOP_POINT'))
            readyResolve();
    });
    child.stderr.on('data', chunk => output += chunk.toString());
    const closed = new Promise<void>((resolve, reject) => {
        child.on('error', reject);
        child.on('close', (code, signal) => {
            if (!stop && code !== 0)
                reject(new Error(output));
            else
                resolve();
            if (stop && signal !== 'SIGKILL')
                readyReject(new Error(output));
        });
    });
    const timer = setTimeout(() => {
        try {
            process.kill(-child.pid!, 'SIGKILL');
        }
        catch { }
        readyReject(new Error('Publication worker timed out: ' + output));
    }, 45000);
    void closed.finally(() => clearTimeout(timer)).catch(() => { });
    return { ready, closed, result, kill: () => { process.kill(-child.pid!, 'SIGKILL'); } };
}
it.each(['before-ref', 'ref-locked', 'ref-renamed', 'after-ref'])('recovers after actual process death at %s without partial visibility or repeated publication', async (point) => {
    const h = await fixture(), p = await plan(h.adapter, 'crash-' + point), before = h.count(), job = await worker(h.root, h.adapter.bareRepoPath, p, 'crash', point);
    await job.ready;
    try {
        const current = await h.adapter.captureSnapshot();
        expect(await h.adapter.getFile('records/a', current)).toEqual(['before-ref', 'ref-locked'].includes(point) ? null : expect.objectContaining({ content: 'a' }));
        expect(await h.adapter.getFile('records/b', current)).toEqual(['before-ref', 'ref-locked'].includes(point) ? null : expect.objectContaining({ content: 'b' }));
    }
    finally {
        job.kill();
        await job.closed;
    }
    const reopened = createEmbeddedGitRepoAdapter({ repoId: 'lab', dataDir: h.root });
    await reopened.initialize();
    const receipt = await reopened.lookupReceipt(p.request);
    expect(Boolean(receipt)).toBe(['ref-renamed', 'after-ref'].includes(point));
    const result = await reopened.publish(p);
    expect(result).toMatchObject({ status: 'committed', replayed: ['ref-renamed', 'after-ref'].includes(point) });
    expect(h.count()).toBe(before + 1);
}, 60000);
it('coordinates two real publisher processes using one repository reference', async () => {
    const h = await fixture(), p = await plan(h.adapter, 'one'), q = await plan(h.adapter, 'two'), before = h.count();
    const [one, two] = await Promise.all([worker(h.root, h.adapter.bareRepoPath, p, 'one'), worker(h.root, h.adapter.bareRepoPath, q, 'two')]);
    await Promise.all([one.closed, two.closed]);
    const results = await Promise.all([one.result, two.result].map(async (path) => JSON.parse(await readFile(path, 'utf8'))));
    expect(results.map(result => result.status).sort()).toEqual(['committed', 'not-committed']);
    expect(h.count()).toBe(before + 1);
}, 60000);
