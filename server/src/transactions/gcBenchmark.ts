/** Isolated, synthetic native-accept baseline. Never accepts a user-supplied data root/config. */
import { mkdtemp, cp, writeFile, mkdir, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { gcAnalysisHarness, gcTestActor, gcTuple } from '../contracts/gcAnalysisHarness.js';
import { createEmbeddedGitRepoAdapter } from '../repo/EmbeddedGitRepoAdapter.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import { AuthorizationService } from '../security/AuthorizationService.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import { readGcAnalysisView } from '../analysis/GcAnalysis.js';
import { readGcSampleCollection } from '../analysis/GcSampleCollection.js';
import { JsonLdIndex } from '../jsonld-index/index.js';
import { JsonLdProjector } from '../jsonld/JsonLdProjector.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { OperationTrace, traceOperationStep } from './trace.js';
import type { AppContext } from '../server.js';
const fixtureVersion = 'gc-five-folders-22-files-v1';
export async function benchmarkGcAcceptance(progress: (phase: string) => void = () => { }) {
    progress('building isolated synthetic fixture');
    const sourceFixture = await gcAnalysisHarness(), directory = await mkdtemp(join(tmpdir(), 'computable-transactions-baseline-')), restore: Array<() => void> = [];
    let index: JsonLdIndex | undefined;
    try {
        const repo = createEmbeddedGitRepoAdapter({ repoId: 'benchmark', dataDir: directory, branch: 'main', recordsDir: 'records', authorName: 'Transaction benchmark', authorEmail: 'benchmark@example.test' });
        await repo.initialize();
        const files = await sourceFixture.ctx.repoAdapter.listFiles({ directory: 'records', recursive: true });
        const imported = await repo.commitFiles({ files: await Promise.all(files.map(async (path) => ({ path, operation: 'create' as const, content: (await sourceFixture.ctx.repoAdapter.getFile(path))!.content }))), message: 'Seed synthetic native acceptance benchmark' });
        if (!imported.success)
            throw new Error(imported.error);
        const trace = new OperationTrace();
        index = new JsonLdIndex({ dbPath: join(directory, 'index.sqlite') });
        const projector = new JsonLdProjector({ getUiSpec: id => sourceFixture.ctx.uiSpecLoader.get(id) });
        const store = createRecordStore(repo, sourceFixture.ctx.validator, sourceFixture.ctx.lintEngine, { writeHook: { onUpsert: envelope => traceOperationStep('indexing', () => index!.upsert(projector.project(envelope))), onDelete: id => traceOperationStep('indexing', () => index!.tombstone(id)) } });
        const ctx = { ...sourceFixture.ctx, repoAdapter: repo, store, authorizationService: new AuthorizationService(store), workspaceRoot: repo.worktreePath, recordsDir: 'records' } as AppContext;
        const native = new FormDraftService(ctx, gcTestActor), samples: Array<{
            folder: {
                deviceId: string;
                directoryKey: string;
            };
            label: string;
        }> = [], manifest: Array<{
            path: string;
            sha256: string;
            bytes: number;
        }> = [];
        for (let i = 1; i <= 5; i++) {
            const name = 'BENCH-' + i + '.D', path = join(sourceFixture.source, name);
            await cp(join(sourceFixture.source, 'SAMPLE.D'), path, { recursive: true });
            await mkdir(join(path, 'metadata'), { recursive: true });
            await writeFile(join(path, 'FID1A.CH'), Buffer.alloc(1075000, i));
            for (let j = 0; j < 16; j++)
                await writeFile(join(path, 'metadata', 'asset-' + j + '.txt'), 'Frozen metadata asset ' + j + '\n');
            const entries = await ctx.storageService.getProvider('source').list(name), walk = async (folder: string) => { for (const entry of await ctx.storageService.getProvider('source').list(folder)) {
                if (entry.isDirectory)
                    await walk(entry.path);
                else {
                    const bytes = await readFile(join(sourceFixture.source, entry.path));
                    manifest.push({ path: entry.path, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length });
                }
            } };
            if (!entries.length)
                throw new Error('Missing synthetic inputs');
            await walk(name);
            samples.push({ folder: { deviceId: 'source', directoryKey: name }, label: 'Synthetic sample ' + i });
        }
        manifest.sort((a, b) => a.path.localeCompare(b.path));
        for (const [target, method, label] of [[ctx.validator, 'validate', 'validation'], [ctx.lintEngine, 'lint', 'lint'], [ctx.authorizationService, 'buildAclSnapshot', 'authorization'], [ctx.authorizationService, 'canAccess', 'authorization'], [ctx.authorizationService, 'ensureOwnerPolicy', 'policy-planning'], [store, 'create', 'record-write'], [store, 'update', 'record-write'], [store, 'delete', 'record-write'], [native, 'evaluate', 'revalidation'], [repo, 'commitPaths', 'publication'], [repo, 'pushToBare', 'synchronization']] as const)
            restore.push(trace.wrap(target, method, label));
        // The private queue seam is measured only inside this disposable adapter.
        const queue = repo as unknown as {
            withWriteLock: <T>(fn: () => Promise<T>) => Promise<T>;
        }, originalQueue = queue.withWriteLock;
        queue.withWriteLock = function <T>(work: () => Promise<T>) { const start = performance.now(); return originalQueue.call(repo, () => { trace.record('lock-wait', performance.now() - start); return work(); }) as Promise<T>; };
        restore.push(() => { queue.withWriteLock = originalQueue; });
        const count = () => Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: repo.worktreePath, encoding: 'utf8' }).trim());
        progress('compiling five-sample native review');
        const draft = await trace.run('compile', () => native.compile({ adapter: 'gc-review', intent: { operation: 'save-gc-sample-collection', runId: 'RUN-GCA-TEST', title: 'Synthetic five-sample transaction baseline', annotatedStandardRef: sourceFixture.standard.annotatedStandardRef, samples } }, fixtureVersion));
        if (!draft.canAccept)
            throw new Error(JSON.stringify(draft.diagnostics));
        const before = count();
        progress('accepting reviewed records with the current serial writer');
        const result = await trace.run('accept', () => native.accept(gcTuple(draft))), after = count();
        const saved = await readGcSampleCollection(ctx, gcTestActor, result.collectionRef);
        if (saved.payload.samples.length !== 5 || saved.payload.samples.some(sample => sample.state !== 'awaiting-integration'))
            throw new Error('Unexpected collection evidence');
        progress('refreshing the native analysis data view');
        const view = await trace.run('refresh', () => traceOperationStep('ui-data-refresh', () => readGcAnalysisView(ctx, gcTestActor, 'RUN-GCA-TEST')));
        if (!view.sampleCollections.some(collection => collection.recordId === result.collectionId))
            throw new Error('Saved collection missing from refreshed view');
        const replayBefore = count();
        await trace.run('replay', () => native.accept(gcTuple(draft)));
        if (count() !== replayBefore)
            throw new Error('Idempotent replay created commits');
        const commits = execFileSync('git', ['log', `-${after - before}`, '--format=%s'], { cwd: repo.worktreePath, encoding: 'utf8' }).trim().split('\n');
        const plannedByKind: Record<string, number> = {};
        for (const write of draft.writes) {
            const kind = String(object(write.payload).kind);
            plannedByKind[kind] = (plannedByKind[kind] ?? 0) + 1;
        }
        if (draft.writes.length !== 147)
            throw new Error('The frozen five-folder fixture no longer stages 147 records: ' + draft.writes.length);
        progress('baseline complete; removing private fixture');
        return { version: 1, implementation: 'legacy-serial-writer', fixture: { version: fixtureVersion, fingerprint: contentHash({ version: fixtureVersion, manifest }), files: manifest.length, bytes: manifest.reduce((sum, file) => sum + file.bytes, 0), manifest, operationalIdsAndTimestamps: 'Generated for the isolated run; source bytes and parameters are fixed.' }, plannedRecords: draft.writes.length, plannedByKind, pinnedReads: Object.keys(draft.reads).length, acceptCommits: after - before, dataCommits: commits.filter(message => message === 'Accept draft ' + draft.draftId).length, policyCommits: commits.filter(message => message.startsWith('Create access policy for ')).length, pushes: trace.metrics.accept?.synchronization?.calls ?? 0, metrics: trace.metrics, uiPaint: { status: 'not-measured', reason: 'The headless baseline times the real post-save data refresh, not browser rendering.' }, isolation: { temporaryRoot: true, liveConfigurationLoaded: false, integrationExecuted: false, removedOnCompletion: true }, notes: ['Publication includes synchronization; selfMs excludes instrumented child spans.', 'lock-wait measures the adapter queue; no competing process is injected into this baseline.', 'Summed timings may overlap; end-to-end is authoritative wall duration.', 'Fixture setup/bootstrap commits are excluded from accept commit counts.'] };
    }
    finally {
        for (const undo of restore.reverse())
            undo();
        index?.close();
        await rm(directory, { recursive: true, force: true });
        await sourceFixture.close();
    }
}
