/**
 * Night versions | historical citations after document replacement, deletion
 * and process restart.
 *
 * Proves across genuinely independent OS processes (each worker runs as its
 * own vitest fork over one disposable root, mirroring the
 * PersistenceIsolation pattern) that:
 *  - a replaced document's superseded text never surfaces as a current search
 *    hit, while the replacement is current with byte-exact version identity;
 *  - a pre-replacement record-commit citation still reopens with its exact v1
 *    identity (blob/content/text hashes, anchor, excerpt) and is explicitly
 *    labelled historical, never rebound to the new version;
 *  - an immutably pinned revision resolves byte-exactly through readPin;
 *  - a natively deleted document is unsearchable and unreadable with zero
 *    orphan FTS rows, and a declared referrer still refuses native deletion
 *    with HAS_DEPENDENTS.
 * Same-process close/reopen is never treated as cross-process persistence.
 * All content is generated synthetic text about fictional printers and
 * cameras; no inference, OCR, external services or private corpora.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { create } from '../contracts/recordHarness.js';
import { retrievalFixture } from './retrievalFixture.js';
import { withReadActor } from '../security/SourceReadService.js';
import { RecordRevisionService, contentHash, token } from '../revisions/RecordRevisionService.js';
import { textHash } from './PassageAdapters.js';
import { SourceUnavailable } from './types.js';
import type { Anchor, Citation, Locator, SearchResult, SourcePin } from './types.js';

/** Fictional, deterministic fixtures. Every parent expectation is derived
 * from these generated values; divergence fails loudly through exact hash,
 * locator and excerpt assertions. */
export const OWNER = 'USR-NV-OWNER';
export const PRINTER = 'VPDF-NIGHT-PRINTER';
export const CAMERA = 'VPDF-NIGHT-CAMERA';
export const TOKEN_V1 = 'PRN7Q4';
export const TOKEN_V2 = 'PRN9M1';
export const TOKEN_CAMERA = 'CAM8W5';
export const pagesV1 = [
    { pageNumber: 1, text: 'Meridian MP-9 printer manual, edition one. Service token PRN7Q4 opens the tonne cartridge bay.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Drum replacement follows token PRN7Q4 in the maintenance appendix.' },
];
export const pagesV2 = [
    { pageNumber: 1, text: 'Meridian MP-9 printer manual, edition two. Service token PRN9M1 opens the tonne cartridge bay.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Drum replacement follows token PRN9M1 in the maintenance appendix.' },
];
export const pagesCamera = [
    { pageNumber: 1, text: 'Lantern LC-4 camera manual. Shutter calibration token CAM8W5 releases the lens ring.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Firmware notes keep token CAM8W5 for the service counter.' },
];

/** Identical manual envelope shape for the fictional vendor PDFs. */
const manual = (recordId: string, title: string, pages: Array<{ pageNumber: number; text: string }>) => ({
    kind: 'vendor-pdf',
    recordId,
    title,
    state: 'ingested',
    source: { engine: 'upload', url: 'https://fixture.invalid/night.pdf', ingestedAt: '2026-01-01T00:00:00Z' },
    extractedText: pages,
});

interface WorkerConfig { root: string; scenario: string; result: string; inputs?: Record<string, unknown>; }
const input = process.env.NIGHT_VERSIONS;

/** Observe denials without letting a worker die on an expected rejection. */
async function attempt<T>(work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; code?: string; status?: number; message: string }> {
    try { return { ok: true, value: await work() }; }
    catch (error) {
        const e = error as Error & { code?: string; status?: number };
        return { ok: false, code: e instanceof SourceUnavailable ? e.code : undefined, status: e.status, message: e.message };
    }
}

const dbCounts = (fixture: Awaited<ReturnType<typeof retrievalFixture>>) => {
    const db = fixture.service.index.db;
    const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    return {
        manifests: n('SELECT COUNT(*) AS n FROM manifests'),
        distinctManifestRecords: n('SELECT COUNT(DISTINCT record_id) AS n FROM manifests'),
        passages: n('SELECT COUNT(*) AS n FROM passages'),
        fts: n('SELECT COUNT(*) AS n FROM passage_fts'),
        current: n('SELECT COUNT(*) AS n FROM current_sources'),
        orphanFts: n('SELECT COUNT(*) AS n FROM passage_fts f LEFT JOIN passages p ON p.id = f.rowid WHERE p.id IS NULL'),
        jobs: n('SELECT COUNT(*) AS n FROM jobs'),
    };
};

const pinOf = (recordId: string, revisionRecordId: string, payload: Record<string, unknown>): SourcePin => ({
    kind: 'record', type: 'vendor-pdf', id: recordId,
    revisionRef: { kind: 'record', type: 'record-revision', id: revisionRecordId },
    contentHash: contentHash(payload),
});

const searchHits = (result: SearchResult) => result.hits.map(h => h.citation);

async function seed(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        await create(fixture.ctx, 'user', { kind: 'user', recordId: OWNER, username: OWNER.toLowerCase(), displayName: OWNER, email: OWNER + '@example.test', status: 'active' });
        const printer = await create(fixture.ctx, 'vendor-pdf', manual(PRINTER, 'Meridian MP-9 printer manual', pagesV1));
        await fixture.ctx.authorizationService.ensureOwnerPolicy(printer, OWNER);
        const camera = await create(fixture.ctx, 'vendor-pdf', manual(CAMERA, 'Lantern LC-4 camera manual', pagesCamera));
        await fixture.ctx.authorizationService.ensureOwnerPolicy(camera, OWNER);
        // Durable non-cascade referrer: the later native delete of the printer
        // must refuse with HAS_DEPENDENTS instead of bypassing the cascade policy.
        await create(fixture.ctx, 'term', { kind: 'other', id: 'TERM-night-printer-7k2m', preferredLabel: 'Meridian service token', aliases: ['service token'], status: 'active', root_ref: { kind: 'record', type: 'vendor-pdf', id: PRINTER } });
        // Pin revision one before any warm reads so the captured cursor is the
        // last write of this process; later processes never write on reads.
        const revision = await new RecordRevisionService(fixture.ctx.store).capture(printer, OWNER, 'research-use');
        const pinV1 = pinOf(PRINTER, revision.recordId, printer.payload);
        await fixture.refresh();
        // Warm current searches for both tokens and record the citations.
        const printerSearch = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_V1 }));
        const printerCitation = searchHits(printerSearch).find(c => c.locator.kind === 'record-commit' && c.locator.recordId === PRINTER)!;
        const cameraSearch = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_CAMERA }));
        const cameraCitation = searchHits(cameraSearch).find(c => c.locator.kind === 'record-commit' && c.locator.recordId === CAMERA)!;
        const printerReadBack = await withReadActor({ userId: OWNER }, () => fixture.service.readSource({ locator: printerCitation.locator }));
        const cameraReadBack = await withReadActor({ userId: OWNER }, () => fixture.service.readSource({ locator: cameraCitation.locator }));
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, printerSearch, printerCitation, printerReadBack,
            cameraSearch, cameraCitation, cameraReadBack, pinV1, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function replaceDelete(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        const doc = await fixture.ctx.store.get(PRINTER);
        if (!doc) throw new Error('Missing seeded printer manual');
        const updated = await fixture.ctx.store.update({ envelope: { ...doc, payload: manual(PRINTER, 'Meridian MP-9 printer manual', pagesV2) }, expectedSha: token(doc)! });
        if (!updated.success) throw new Error(JSON.stringify(updated));
        const revision2 = await new RecordRevisionService(fixture.ctx.store).capture(updated.envelope ?? doc, OWNER, 'research-use');
        const pinV2 = pinOf(PRINTER, revision2.recordId, (updated.envelope ?? doc).payload);
        // HAS_DEPENDENTS guard: the declared referrer must refuse native
        // deletion of the printer, keeping its version history intact.
        const printerDelete = await fixture.ctx.store.delete({ recordId: PRINTER, actor: OWNER });
        // Native delete of the camera through the store with its expected SHA.
        const cameraDoc = await fixture.ctx.store.get(CAMERA);
        if (!cameraDoc) throw new Error('Missing seeded camera manual before delete');
        const cameraDelete = await fixture.ctx.store.delete({ recordId: CAMERA, actor: OWNER, expectedSha: token(cameraDoc) });
        await fixture.refresh();
        // Record the post-replacement current citation identity in this same
        // process; the restart worker compares against it byte for byte.
        const v2Search = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_V2 }));
        const v2Citation = searchHits(v2Search).find(c => c.locator.kind === 'record-commit' && c.locator.recordId === PRINTER)!;
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, pinV2,
            printerDelete: { success: printerDelete.success, error: printerDelete.error },
            cameraDelete: { success: cameraDelete.success, error: cameraDelete.error },
            cameraGone: (await fixture.ctx.store.get(CAMERA)) === null,
            printerIntact: Boolean(await fixture.ctx.store.get(PRINTER)),
            v2Search, v2Citation, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function restart(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        // Rebuild every native index inside this fresh process from the
        // durable root, then rebuild again to prove count stability.
        await fixture.refresh();
        const countsFirst = dbCounts(fixture);
        await fixture.refresh();
        const countsSecond = dbCounts(fixture);
        // Stale-text check: the superseded v1 token must never surface as a
        // current hit, and no hit may carry the v1 text at all.
        const staleSearch = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_V1 }));
        // Replacement check: the v2 token returns current hits whose locator
        // identity (commit, blobHash, contentHash, textHash) matches the
        // replacement process byte for byte.
        const currentSearch = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_V2 }));
        // Historical citation: the pre-replacement record-commit locator must
        // reopen with its exact v1 identity and be labelled historical.
        const historicalRead = await withReadActor({ userId: OWNER }, () => fixture.service.readSource({ locator: config.inputs!.printerV1Locator as never }));
        // Pinned revision: readPin resolves the v1 pin byte-exactly.
        const pinRead = await withReadActor({ userId: OWNER }, () => fixture.service.readPin({ pin: config.inputs!.pinV1 as SourcePin }));
        // Deleted camera: unsearchable, unreadable, and absent from the store.
        const cameraSearch = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_CAMERA }));
        const cameraRead = await attempt(() => withReadActor({ userId: OWNER }, () => fixture.service.readSource({ locator: config.inputs!.cameraLocator as never })));
        const cameraGone = (await fixture.ctx.store.get(CAMERA)) === null;
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, countsFirst, countsSecond,
            staleSearch, currentSearch, historicalRead, pinRead, cameraSearch, cameraRead, cameraGone,
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

const scenarios: Record<string, (config: WorkerConfig) => Promise<void>> = { seed, replaceDelete, restart };

it.skipIf(!input)('runs the disposable night-versions worker', async () => {
    const config = JSON.parse(input!) as WorkerConfig;
    const scenario = scenarios[config.scenario];
    if (!scenario) throw new Error(`Unknown night-versions scenario ${config.scenario}`);
    await scenario(config);
}, 240000);

interface DbCounts { manifests: number; distinctManifestRecords: number; passages: number; fts: number; current: number; orphanFts: number; jobs: number; }
type AttemptResult = { ok: true; value: unknown } | { ok: false; code?: string; status?: number; message: string };
interface SeedResult { pid: number; printerSearch: SearchResult; printerCitation: Citation; printerReadBack: Citation; cameraSearch: SearchResult; cameraCitation: Citation; cameraReadBack: Citation; pinV1: SourcePin; counts: DbCounts; }
interface ReplaceDeleteResult { pid: number; pinV2: SourcePin; printerDelete: { success: boolean; error?: string }; cameraDelete: { success: boolean; error?: string }; cameraGone: boolean; printerIntact: boolean; v2Search: SearchResult; v2Citation: Citation; counts: DbCounts; }
interface RestartResult { pid: number; countsFirst: DbCounts; countsSecond: DbCounts; staleSearch: SearchResult; currentSearch: SearchResult; historicalRead: Citation; pinRead: Citation; cameraSearch: SearchResult; cameraRead: AttemptResult; cameraGone: boolean; }

/** Locator record identity across both locator kinds. */
const locatorRecordId = (locator: Locator): string => locator.kind === 'record-commit' ? locator.recordId : locator.ref.id;

const evidenceDir = process.env.NIGHT_VERSIONS_ROOT
    ?? (existsSync('/run/fleet/evidence') ? '/run/fleet/evidence' : tmpdir());
const root = mkdtempSync(join(evidenceDir, 'night-versions-'));
const resultPath = (name: string) => join(root, name + '.result.json');
const workerJobs: Array<{ kill: () => void }> = [];

afterAll(async () => {
    for (const job of workerJobs.splice(0)) job.kill();
    await rm(root, { recursive: true, force: true });
});

/** Spawn one real OS process per scenario and collect its structured result. */
async function runWorker<T>(scenario: string, inputs: Record<string, unknown> = {}): Promise<T> {
    const result = resultPath(scenario);
    await rm(result, { force: true });
    const child = spawn(process.execPath, [resolve('node_modules/vitest/vitest.mjs'), 'run', '--no-cache', 'src/retrieval/NightVersions.test.ts', '--pool=forks', '--poolOptions.forks.singleFork'], {
        cwd: process.cwd(), detached: true,
        env: { ...process.env, NIGHT_VERSIONS: JSON.stringify({ root, scenario, result, inputs }) },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '', done = false;
    child.stdout.on('data', chunk => { output += chunk.toString(); });
    child.stderr.on('data', chunk => { output += chunk.toString(); });
    const job = { kill: () => { if (!done) try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already exited */ } } };
    workerJobs.push(job);
    const code = await new Promise<number | null>((resolveCode, fail) => {
        const timer = setTimeout(() => { job.kill(); fail(new Error(`Worker ${scenario} timed out:\n` + output.slice(-4000))); }, 180000);
        child.on('error', error => { clearTimeout(timer); fail(error); });
        child.on('close', exit => { clearTimeout(timer); done = true; resolveCode(exit); });
    });
    expect(code, `Worker ${scenario} exited ${code}:\n` + output.slice(-4000)).toBe(0);
    const observed = JSON.parse(await readFile(result, 'utf8')) as T & { ok?: boolean; message?: string };
    expect(observed.ok ?? true, `Worker ${scenario} failed: ` + observed.message).toBe(true);
    return observed;
}

/** The parent suite must never run inside a worker process; the env guard
 * keeps worker children to their single scenario. */
describe.skipIf(Boolean(input))('historical citations after replacement, deletion and restart', () => {
    let seeded: SeedResult;
    let replaced: ReplaceDeleteResult;

    it('seeds both fictional manuals with pinned v1 printer identity in a first process', async () => {
        seeded = await runWorker<SeedResult>('seed');
        expect(seeded.pid).not.toBe(process.pid);
        // Seeded state: both tokens find their own manual only.
        expect(seeded.printerSearch.hits.length).toBeGreaterThan(0);
        expect(seeded.printerSearch.hits.every(h => locatorRecordId(h.citation.locator) === PRINTER)).toBe(true);
        expect(seeded.printerCitation.sourceState).toBe('current');
        expect(seeded.printerCitation.excerpt).toContain(TOKEN_V1);
        expect(seeded.cameraSearch.hits.length).toBeGreaterThan(0);
        expect(seeded.cameraSearch.hits.every(h => locatorRecordId(h.citation.locator) === CAMERA)).toBe(true);
        expect(seeded.cameraCitation.sourceState).toBe('current');
        // Read-backs are current and byte-exact against the fixture pages.
        expect(seeded.printerReadBack.sourceState).toBe('current');
        expect(seeded.printerReadBack.excerpt).toBe(pagesV1[(seeded.printerReadBack.locator.anchor as Anchor).pageNumber - 1]!.text);
        expect(seeded.printerReadBack.locator.textHash).toBe(textHash(seeded.printerReadBack.excerpt));
        expect(seeded.cameraReadBack.sourceState).toBe('current');
        expect(seeded.cameraReadBack.excerpt).toBe(pagesCamera[(seeded.cameraReadBack.locator.anchor as Anchor).pageNumber - 1]!.text);
        // Two current sources, no orphan FTS rows, no jobs.
        expect(seeded.counts.current).toBe(2);
        expect(seeded.counts.orphanFts).toBe(0);
        expect(seeded.counts.jobs).toBe(0);
    }, 300000);

    it('replaces the printer, deletes the camera and refuses guarded deletion in a second process', async () => {
        replaced = await runWorker<ReplaceDeleteResult>('replaceDelete');
        expect(replaced.pid).not.toBe(process.pid);
        expect(replaced.pid).not.toBe(seeded.pid);
        // The declared referrer refuses native deletion of the printer.
        expect(replaced.printerDelete.success).toBe(false);
        expect(replaced.printerDelete.error).toContain('HAS_DEPENDENTS');
        expect(replaced.printerIntact).toBe(true);
        // The camera deletes natively with its expected SHA and is gone.
        expect(replaced.cameraDelete.success).toBe(true);
        expect(replaced.cameraGone).toBe(true);
        // The replacement is current in the same process that wrote it.
        const v2Hits = searchHits(replaced.v2Search);
        expect(v2Hits.length).toBeGreaterThan(0);
        expect(v2Hits.every(c => c.sourceState === 'current' && c.excerpt.includes(TOKEN_V2))).toBe(true);
        expect(v2Hits.every(c => !c.excerpt.includes(TOKEN_V1))).toBe(true);
        expect(replaced.v2Citation.locator.kind).toBe('record-commit');
        // One current source remains after the deletion.
        expect(replaced.counts.current).toBe(1);
        expect(replaced.counts.orphanFts).toBe(0);
    }, 300000);

    it('reopens everything in a third process: stale text absent, historical identity exact, deleted record unavailable', async () => {
        const restarted = await runWorker<RestartResult>('restart', {
            pinV1: seeded.pinV1,
            printerV1Locator: seeded.printerCitation.locator,
            cameraLocator: seeded.cameraCitation.locator,
        });
        expect(restarted.pid).not.toBe(process.pid);
        expect(restarted.pid).not.toBe(seeded.pid);
        expect(restarted.pid).not.toBe(replaced.pid);

        // Stale text never appears as current: no current hit, and no hit at
        // all carrying the superseded v1 text, after a full cross-process
        // index rebuild.
        const staleHits = searchHits(restarted.staleSearch);
        expect(staleHits.filter(c => c.sourceState === 'current')).toEqual([]);
        expect(staleHits.filter(c => c.excerpt.includes(TOKEN_V1))).toEqual([]);

        // The replacement is current with byte-exact version identity carried
        // across the restart: same commit, blobHash, contentHash, textHash and
        // anchor as the process that performed the replacement.
        const currentHits = searchHits(restarted.currentSearch);
        expect(currentHits.length).toBeGreaterThan(0);
        expect(currentHits.every(c => c.sourceState === 'current')).toBe(true);
        expect(currentHits.every(c => c.excerpt.includes(TOKEN_V2))).toBe(true);
        expect(currentHits.every(c => !c.excerpt.includes(TOKEN_V1))).toBe(true);
        const v2Locator = restarted.currentSearch.hits.find(h => h.citation.locator.kind === 'record-commit' && h.citation.locator.recordId === PRINTER)!.citation.locator;
        expect(v2Locator).toEqual(replaced.v2Citation.locator);
        if (v2Locator.kind !== 'record-commit') throw new Error('Expected a record-commit locator');
        expect(v2Locator.contentHash).toBe(replaced.pinV2.contentHash);
        expect(v2Locator.textHash).toBe(textHash(pagesV2[(v2Locator.anchor as Anchor).pageNumber - 1]!.text));

        // Historical citation: the pre-replacement locator reopens with its
        // exact v1 identity, explicitly labelled historical, never rebound.
        const historical = restarted.historicalRead;
        expect(historical.id).toBe(seeded.printerReadBack.id);
        expect(historical.excerpt).toBe(seeded.printerReadBack.excerpt);
        expect(historical.locator).toEqual(seeded.printerReadBack.locator);
        expect(historical.sourceState).toBe('historical');
        expect(historical.capturedState).toBe('current');
        if (historical.locator.kind !== 'record-commit') throw new Error('Expected a record-commit locator');
        expect(historical.locator.contentHash).toBe(seeded.pinV1.contentHash);
        expect(historical.locator.blobHash).toBe((seeded.printerCitation.locator as Extract<Locator, { kind: 'record-commit' }>).blobHash);
        expect(historical.locator.textHash).toBe(textHash(historical.excerpt));
        expect(historical.excerpt).toContain(TOKEN_V1);

        // Pinned revision: readPin resolves the v1 pin byte-exactly with the
        // expected historical lifecycle transition.
        const pin = restarted.pinRead;
        expect(pin.excerpt).toContain(TOKEN_V1);
        expect(pin.excerpt).not.toContain(TOKEN_V2);
        if (pin.locator.kind !== 'record') throw new Error('Expected a record pin locator');
        expect(pin.locator.ref.id).toBe(PRINTER);
        expect(pin.locator.ref.revisionRef.id).toBe(seeded.pinV1.revisionRef.id);
        expect(pin.locator.ref.contentHash).toBe(seeded.pinV1.contentHash);
        expect((pin.locator.anchor as Anchor).kind).toBe('page');
        expect(pin.locator.textHash).toBe(textHash(pagesV1[(pin.locator.anchor as Anchor).pageNumber - 1]!.text));
        expect(pin.sourceState).toBe('historical');

        // Deleted camera: unsearchable, unreadable, absent from the store,
        // with zero orphan FTS rows and stable counts across repeated rebuilds.
        expect(searchHits(restarted.cameraSearch)).toEqual([]);
        expect(restarted.cameraRead.ok).toBe(false);
        if (!restarted.cameraRead.ok) {
            expect(restarted.cameraRead.message).toBe('Source unavailable.');
            expect(restarted.cameraRead.code).toBe('unavailable-source');
        }
        expect(restarted.cameraGone).toBe(true);
        expect(restarted.countsFirst).toEqual(restarted.countsSecond);
        expect(restarted.countsSecond.orphanFts).toBe(0);
        expect(restarted.countsSecond.jobs).toBe(0);
        expect(restarted.countsSecond.current).toBe(1);
    }, 300000);
});