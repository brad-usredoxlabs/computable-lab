/** Isolated qualification of the shared store; native acceptance remains phase four. */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { recordHarness, BASE } from '../contracts/recordHarness.js';
import { createEmbeddedGitRepoAdapter } from '../repo/EmbeddedGitRepoAdapter.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import { contentHash, RecordRevisionService } from '../revisions/RecordRevisionService.js';
import { AuthorizationService } from '../security/AuthorizationService.js';
import { JsonLdIndex } from '../jsonld-index/JsonLdIndex.js';
import { JsonLdProjector } from '../jsonld/JsonLdProjector.js';
import { OperationTrace, traceOperationStep } from './trace.js';
import type { TransactionRequest } from './contract.js';
export async function benchmarkRecordBatch() {
    const fixture = await recordHarness(), cases = [];
    try {
        for (const mode of ['per-record', 'batch'] as const) {
            const repo = createEmbeddedGitRepoAdapter({ repoId: 'benchmark', dataDir: join(fixture.root, mode), branch: 'main', recordsDir: 'records', authorName: 'Benchmark', authorEmail: 'benchmark@example.test' });
            await repo.initialize();
            const imported = await repo.commitFiles({ files: await Promise.all((await fixture.ctx.repoAdapter.listFiles({ directory: 'records', recursive: true })).map(async (path) => ({ path, operation: 'create' as const, content: (await fixture.ctx.repoAdapter.getFile(path))!.content }))), message: 'Seed isolated record benchmark' });
            if (!imported.success)
                throw new Error(imported.error);
            const store = createRecordStore(repo, fixture.ctx.validator, fixture.ctx.lintEngine), trace = new OperationTrace();
            const index = new JsonLdIndex({ dbPath: join(fixture.root, mode + '.sqlite') }), projector = new JsonLdProjector();
            const restore: Array<() => void> = [];
            try {
                store.setWriteHook({ onUpsert() { }, onDelete() { }, onCommit: notification => traceOperationStep('indexing', () => index.applyRecordTransaction(notification, record => projector.project(record))) });
                for (const [target, method, label] of [[fixture.ctx.validator, 'validate', 'validation'], [fixture.ctx.lintEngine, 'lint', 'lint'], [AuthorizationService.prototype, 'ensureOwnerPolicy', 'policy-planning']] as const)
                    restore.push(trace.wrap(target, method, label));
                const count = () => Number(execFileSync('git', ['--git-dir', repo.bareRepoPath, 'rev-list', '--count', 'main'], { encoding: 'utf8' }).trim());
                const before = count(), revisions = new RecordRevisionService(store, () => '2026-11-29T00:00:00.000Z');
                const work = async () => {
                    for (let i = 0; i < 20; i++) {
                        const recordId = 'STU-BENCH-' + i, result = await store.create({ actor: 'USR-CONTRACT', envelope: { recordId, schemaId: BASE + 'study.schema.yaml', payload: { kind: 'study', recordId, title: 'Synthetic study ' + i, shortSlug: 'synthetic-' + i } } });
                        if (!result.success || !result.envelope)
                            throw new Error(JSON.stringify(result));
                        // Bind the helper's actor explicitly in the per-record case as well,
                        // so both modes save exactly the same resources and policies.
                        if (mode === 'batch')
                            await revisions.capture(result.envelope, 'USR-CONTRACT', 'edit');
                        else {
                            const revision = await store.transaction({ ...request, operationId: request.operationId + '/revision/' + recordId, requestFingerprint: contentHash({ recordId, purpose: 'edit' }) }, () => revisions.capture(result.envelope!, 'USR-CONTRACT', 'edit'));
                            if (revision.status !== 'committed')
                                throw new Error(JSON.stringify(revision));
                        }
                    }
                };
                const request: TransactionRequest = { version: 1, repositoryId: 'benchmark', actorId: 'USR-CONTRACT', operationId: 'twenty-studies-with-revisions-v1', requestFingerprint: contentHash({ studies: 20, revisionPurpose: 'edit' }), message: 'Save twenty studies and revisions', durability: 'embedded-bare', nesting: 'join', limits: { maxRecords: 100, maxFiles: 100, maxBytes: 1000000, maxDurationMs: 60000 } };
                const result = await trace.run('save', async () => mode === 'batch' ? store.transaction(request, work) : work());
                if (mode === 'batch' && result?.status !== 'committed')
                    throw new Error(JSON.stringify(result));
                const commits = count() - before, expectedRecords = 80, publications = mode === 'batch' ? 1 : 40;
                if (commits !== publications || trace.metrics.save?.publication?.calls !== publications || trace.metrics.save?.indexing?.calls !== publications || trace.metrics.save?.synchronization) throw new Error('Publication/index batching contract changed.');
                if (index.size() !== expectedRecords)
                    throw new Error('Unexpected projected record count: ' + index.size());
                const replayBefore = count();
                if (mode === 'batch')
                    await trace.run('replay', () => store.transaction(request, async () => { throw new Error('Replay must not execute the callback'); }));
                if (count() !== replayBefore)
                    throw new Error('Replay created another scientific commit');
                cases.push({ mode, studies: 20, revisions: 20, policies: 40, projectedRecords: index.size(), commits, pushes: trace.metrics.save?.synchronization?.calls ?? 0, metrics: trace.metrics });
            }
            finally {
                for (const undo of restore.reverse())
                    undo();
                index.close();
            }
        }
        return { version: 1, fixture: 'twenty-studies-and-revisions-v1', isolation: 'Temporary repositories and SQLite files only; no live configuration or GC acquisitions', scope: 'Shared record unit of work. Native acceptance is still serial until phase four.', notes: ['Both modes bind the scientist actor for revisions; per-record uses one transaction per revision helper and standalone study create. Batch joins all helpers into one transaction.', 'Timings include schema/lint checks, metadata planning, Git publication and SQLite projection; setup commits are excluded.', 'This is a shared-store qualification, not the five-sample native GC benchmark or a controlled cold/warm trial.'], cases };
    }
    finally {
        await fixture.close();
    }
}
