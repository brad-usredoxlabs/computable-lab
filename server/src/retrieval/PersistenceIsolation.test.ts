/**
 * R1 | Persistence and isolation.
 *
 * Proves cited-finding persistence, versioned citations, distinct-owner
 * isolation of identical bytes, revocation/deletion through the native store,
 * and stale-cache invalidation across genuinely independent OS processes.
 * Each worker (PersistenceIsolationProcess.test.ts) builds fresh native
 * services from the same disposable root; same-process close/reopen is never
 * treated as cross-process persistence. No inference, OCR, external services
 * or private corpora are used; all content is generated synthetic text.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { textHash } from './PassageAdapters.js';
import type { Anchor, Citation, Locator, SearchResult, SourcePin } from './types.js';

/** Generated synthetic content, mirrored from PersistenceIsolationProcess.test.ts.
 * Every expectation below is derived from these values; divergence fails loudly
 * through the exact hash and identity assertions. */
const MANUAL_A = 'VPDF-ISOLATION-A';
const MANUAL_B = 'VPDF-ISOLATION-B';
const TOKEN_V1 = '7Q42K';
const TOKEN_V2 = '9M17D';
const pagesV1 = [
    { pageNumber: 1, text: 'Harborview transit manual, edition one. Present token 7Q42K at the north gate.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Night buses use platform 4. Keep token 7Q42K for the return trip.' },
];
const pagesV2 = [
    { pageNumber: 1, text: 'Harborview transit manual, edition two. Present token 9M17D at the north gate.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Night buses use platform 4. Keep token 9M17D for the return trip.' },
];
/** Counterexample chain values mirrored from PersistenceIsolationProcess.test.ts. */
const MANUAL_ACL = 'VPDF-ISOLATION-ACL';
const TOKEN_ACL = '3F88W';
const pagesAcl = [
    { pageNumber: 1, text: 'Harborview transit manual, ACL counterexample. Present token 3F88W at the north gate.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Night buses use platform 4. Keep token 3F88W for the return trip.' },
];
/** Cross-owner cursor-replay chain values mirrored from PersistenceIsolationProcess.test.ts. */
const MANUAL_REPLAY = 'VPDF-ISOLATION-REPLAY';
const TWIN_REPLAY = 'VPDF-ISOLATION-TWIN';
const TOKEN_REPLAY = '8W53P';
const pagesReplay = [
    { pageNumber: 1, text: 'Harborview transit manual, replay chain. Present token 8W53P at the north gate.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Night buses use platform 4. Keep token 8W53P for the return trip.' },
];
/** Actor-binding chain values mirrored from PersistenceIsolationProcess.test.ts. */
const MANUAL_SHARED = 'VPDF-ISOLATION-ACTOR';
const TOKEN_ACTOR = '5R28C';
const pagesActor = [
    { pageNumber: 1, text: 'Harborview transit manual, actor-binding chain. Present token 5R28C at the north gate.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Night buses use platform 4. Keep token 5R28C for the return trip.' },
];
/** Membership-change chain values mirrored from PersistenceIsolationProcess.test.ts:
 * a cursor minted before a second owner is granted access to the same bytes. */
const MANUAL_SET = 'VPDF-ISOLATION-SET';
const TOKEN_SET = '2H94M';
const pagesSet = [
    { pageNumber: 1, text: 'Harborview transit manual, membership chain. Present token 2H94M at the north gate.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Night buses use platform 4. Keep token 2H94M for the return trip.' },
];
const HIST_QUESTION = 'What does the Harborview manual say about the north gate token?';
const RUN_HIST = 'RUN-ISO-HIST';
const UNRELATED = 'USR-ISO-UNRELATED';

interface DbCounts { manifests: number; distinctManifestRecords: number; passages: number; fts: number; current: number; orphanFts: number; jobs: number; }
type AttemptResult = { ok: true; value: unknown } | { ok: false; code?: string; status?: number; message: string };
interface SeedResult { pid: number; commit: string; readsCreatedNoCommit: boolean; readerFirst: SearchResult; readerCitation: Citation; ownerASearch: SearchResult; ownerACitation: Citation; ownerBSearch: SearchResult; ownerBCitation: Citation; readBack: Citation; pinV1: SourcePin; counts: DbCounts; }
interface VerifyResult { pid: number; readsCreatedNoCommit: boolean; readerSearch: SearchResult; readerPage: AttemptResult; ownerASearch: SearchResult; ownerARead: Citation; ownerAPinRead: Citation; readerPinRead: Citation; ownerBSearch: SearchResult; counts: DbCounts; }
interface ReviseResult { pid: number; pinV2: SourcePin; conflict: { success: boolean; error?: string }; pinnedV1: SearchResult; pinnedV2: SearchResult; readPinnedV1?: Citation; readPinnedV2?: Citation; readOldCommit: Citation; currentV1Absent: SearchResult; currentV2: SearchResult; counts: DbCounts; }
interface RevokeDeleteResult { pid: number; revoked: boolean; deleted: { success: boolean; error?: string }; manualBGone: boolean; manualAIntact: boolean; policyBCascadeGone: boolean; deleteRefused: { success: boolean; error?: string }; counts: DbCounts; }
interface FinalResult { pid: number; countsFirst: DbCounts; countsSecond: DbCounts; readerSearch: SearchResult; readerSearchV2: SearchResult; staleCursor: AttemptResult; readerOldCitation: AttemptResult; ownerBOldCitation: AttemptResult; ownerBSearch: SearchResult; ownerACitation: Citation; crossOwnerPin: AttemptResult; ownerAPinRead: Citation; readerPinRead: AttemptResult; ownerBPinRead: AttemptResult; }
interface AclWarmResult { pid: number; readsCreatedNoCommit: boolean; readerFirst: SearchResult; readerReadPin: Citation; pin: SourcePin; historicalCitation: Citation; historicalRead: Citation; migrated: { imported: number; retained: number }; counts: DbCounts; }
interface AclRevokeResult { pid: number; revoked: boolean; readsCreatedNoCommit: boolean; counts: DbCounts; }
interface AclVerifyResult { pid: number; readsCreatedNoCommit: boolean; readerStaleCursor: AttemptResult; readerSearch: SearchResult; readerPin: AttemptResult; readerHistorical: AttemptResult; unrelatedSearch: SearchResult; unrelatedPin: AttemptResult; unrelatedHistorical: AttemptResult; ownerSearch: SearchResult; ownerPin: Citation; ownerHistorical: Citation; counts: DbCounts; }
interface ReplayWarmResult { pid: number; readsCreatedNoCommit: boolean; readerFirst: SearchResult; ownerSearch: SearchResult; ownerCitation: Citation; ownerPinRead: Citation; twinSearch: SearchResult; ownerHistorical: Citation; pin: SourcePin; counts: DbCounts; }
interface ReplayRevokeResult { pid: number; revoked: boolean; readsCreatedNoCommit: boolean; }
interface ReplayVerifyResult { pid: number; readsCreatedNoCommit: boolean; ownerReplay: AttemptResult; unrelatedReplay: AttemptResult; readerReplay: AttemptResult; readerSearch: SearchResult; ownerBFreshSearch: SearchResult; ownerSearch: SearchResult; ownerPinRead: Citation; ownerHistorical: Citation; counts: DbCounts; }
interface ActorWarmResult { pid: number; readsCreatedNoCommit: boolean; ownerAFirst: SearchResult; ownerASearch: SearchResult; ownerBSearch: SearchResult; readA: Citation; readB: Citation; pin: SourcePin; counts: DbCounts; }
interface ActorReplayResult { pid: number; readsCreatedNoCommit: boolean; ownerBReplay: AttemptResult; ownerAReplay: AttemptResult; ownerARead: Citation; ownerBRead: Citation; ownerAFresh: SearchResult; ownerBFresh: SearchResult; counts: DbCounts; }
interface SetWarmResult { pid: number; readsCreatedNoCommit: boolean; ownerAFirst: SearchResult; pin: SourcePin; pinRead: Citation; savedCitation: Citation; savedRead: Citation; counts: DbCounts; }
interface SetGrantResult { pid: number; granted: boolean; }
interface SetReplayResult { pid: number; readsCreatedNoCommit: boolean; ownerAReplay: AttemptResult; ownerPin: Citation; savedReopen: Citation; ownerASearch: SearchResult; ownerBFresh: SearchResult; counts: DbCounts; }

/** Locator record identity across both locator kinds. */
const locatorRecordId = (locator: Locator): string => locator.kind === 'record-commit' ? locator.recordId : locator.ref.id;

/** Page text for a cited locator, derived from the anchor's page number. */
const pagesReplayPage = (locator: Extract<Locator, { kind: 'record-commit' }>): string => pagesActor[(locator.anchor as Anchor).pageNumber - 1]!.text;

const evidenceDir = process.env.CL_PERSISTENCE_ISOLATION_ROOT
    ?? (existsSync('/run/fleet/evidence') ? '/run/fleet/evidence' : tmpdir());
const root = mkdtempSync(join(evidenceDir, 'cl-persistence-isolation-'));
/** Separate disposable root for the ACL-only counterexample chain so revision
 * and deletion from the main chain cannot contaminate it. */
const aclRoot = mkdtempSync(join(evidenceDir, 'cl-persistence-isolation-acl-'));
/** Separate disposable root for the cross-owner cursor-replay chain. */
const replayRoot = mkdtempSync(join(evidenceDir, 'cl-persistence-isolation-replay-'));
/** Separate disposable root for the actor-binding counterexample chain. */
const actorRoot = mkdtempSync(join(evidenceDir, 'cl-persistence-isolation-actor-'));
/** Separate disposable root for the membership-change counterexample chain. */
const setRoot = mkdtempSync(join(evidenceDir, 'cl-persistence-isolation-set-'));
const resultPath = (name: string) => join(root, name + '.result.json');
const workerJobs: Array<{ kill: () => void }> = [];

afterAll(async () => {
    for (const job of workerJobs.splice(0)) job.kill();
    await rm(root, { recursive: true, force: true });
    await rm(aclRoot, { recursive: true, force: true });
    await rm(replayRoot, { recursive: true, force: true });
    await rm(actorRoot, { recursive: true, force: true });
    await rm(setRoot, { recursive: true, force: true });
});

/** Spawn one real OS process per scenario and collect its structured result.
 * `workerRoot` defaults to the main disposable root; the ACL counterexample
 * chain passes its own root so revision/deletion cannot contaminate it. */
async function runWorker<T>(scenario: string, inputs: Record<string, unknown> = {}, workerRoot: string = root): Promise<T> {
    const result = resultPath(scenario);
    await rm(result, { force: true });
    const child = spawn(process.execPath, [resolve('node_modules/vitest/vitest.mjs'), 'run', '--no-cache', 'src/retrieval/PersistenceIsolationProcess.test.ts', '--pool=forks', '--poolOptions.forks.singleFork'], {
        cwd: process.cwd(), detached: true,
        env: { ...process.env, CL_PERSISTENCE_ISOLATION: JSON.stringify({ root: workerRoot, scenario, result, inputs }) },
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

const expectDenied = (result: AttemptResult, code?: string) => {
    if (result.ok) throw new Error('Expected a denial, got: ' + JSON.stringify(result.value));
    expect(result.message).toBe('Source unavailable.');
    if (code) expect(result.code).toBe(code);
};

const recordCommitLocator = (citation: Citation): Locator => citation.locator;

describe('persistence and isolation across independent processes', () => {
    let seeded: SeedResult;
    /** Pre-revision pin read of pinV1 by OWNER_A (sourceState 'current'). */
    let pinReadBaseline: Citation;

    it('persists a cited finding across independent OS processes without rewriting history', async () => {
        seeded = await runWorker<SeedResult>('seed');
        expect(seeded.pid).not.toBe(process.pid);
        expect(seeded.readsCreatedNoCommit).toBe(true);
        // Seeded state: identical bytes under two owners. Each owner and the
        // granted reader see only their authorized source; never the twin.
        expect(seeded.readerFirst.hits.map(h => locatorRecordId(h.citation.locator))).toEqual([MANUAL_A]);
        expect(seeded.ownerASearch.hits.length).toBeGreaterThan(0);
        expect(seeded.ownerASearch.hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_A)).toBe(true);
        expect(seeded.ownerBSearch.hits.length).toBeGreaterThan(0);
        expect(seeded.ownerBSearch.hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_B)).toBe(true);
        expect(JSON.stringify(seeded.ownerASearch)).not.toContain(MANUAL_B);
        expect(JSON.stringify(seeded.ownerBSearch)).not.toContain(MANUAL_A);
        expect(seeded.readerFirst.nextCursor).toBeTruthy();

        const verified = await runWorker<VerifyResult>('verify', {
            seedCursor: seeded.readerFirst.nextCursor,
            ownerACitationLocator: recordCommitLocator(seeded.ownerACitation),
            pinV1: seeded.pinV1,
        });
        expect(verified.pid).not.toBe(seeded.pid);
        expect(verified.pid).not.toBe(process.pid);
        expect(verified.readsCreatedNoCommit).toBe(true);
        // Citation identity, excerpt and locator version survive the process boundary.
        expect(verified.readerSearch.hits[0]!.citation.id).toBe(seeded.readerCitation.id);
        expect(verified.readerSearch.hits[0]!.citation.excerpt).toBe(seeded.readerCitation.excerpt);
        expect(verified.readerSearch.hits[0]!.citation.locator).toEqual(seeded.readerCitation.locator);
        // Repository/commit/path/blob and content-hash identity of the pinned locator.
        const locator = seeded.readerCitation.locator;
        if (locator.kind !== 'record-commit') throw new Error('Expected a record-commit locator');
        expect(locator.recordId).toBe(MANUAL_A);
        expect(locator.commit).toMatch(/^[0-9a-f]{7,40}$/);
        expect(locator.repositoryId).toBeTruthy();
        expect(locator.path).toContain(MANUAL_A);
        expect(locator.blobHash).toMatch(/^[0-9a-f]{7,64}$/);
        expect(locator.contentHash).toMatch(/^[0-9a-f]{64}$/);
        // Page anchor: original page numbering with a blank page skipped, exact text hash.
        const pageCitations = verified.ownerASearch.hits.filter(h => h.citation.locator.kind === 'record-commit' && h.citation.locator.recordId === MANUAL_A);
        expect(pageCitations.map(h => (h.citation.locator.anchor as Anchor).pageNumber).sort()).toEqual([1, 3]);
        for (const hit of pageCitations) {
            if (hit.citation.locator.kind !== 'record-commit') throw new Error('Expected a record-commit locator');
            const anchor = hit.citation.locator.anchor as Anchor;
            expect(anchor.kind).toBe('page');
            const page = pagesV1.find(p => p.pageNumber === anchor.pageNumber)!;
            expect(hit.citation.locator.textHash).toBe(textHash(page.text));
            expect(anchor.span!.start).toBe(0);
            expect(anchor.span!.end).toBe(page.text.length);
            expect(anchor.span!.representation).toBe('extracted-text');
        }
        // Reopened exact committed text matches the first-process citation byte for byte.
        expect(verified.ownerARead.excerpt).toBe(seeded.readBack.excerpt);
        expect(verified.ownerARead.sourceState).toBe(seeded.readBack.sourceState);
        expect(verified.ownerARead.id).toBe(seeded.readBack.id);
        expect(JSON.stringify(verified.ownerARead)).toContain(TOKEN_V1);
        // Direct readPin entry point in the fresh process: the owner reopens the
        // pinned revision with exact content, page and hash identity.
        expect(verified.ownerAPinRead.excerpt).toContain(TOKEN_V1);
        expect(verified.ownerAPinRead.sourceState).toBe('current');
        if (verified.ownerAPinRead.locator.kind !== 'record') throw new Error('Expected a record pin locator');
        expect(verified.ownerAPinRead.locator.ref.contentHash).toBe(seeded.pinV1.contentHash);
        expect(verified.ownerAPinRead.locator.ref.revisionRef.id).toBe(seeded.pinV1.revisionRef.id);
        expect((verified.ownerAPinRead.locator.anchor as Anchor).pageNumber).toBe(1);
        expect(verified.ownerAPinRead.locator.textHash).toBe(textHash(pagesV1[0]!.text));
        // The granted reader resolves the same pin to the identical citation.
        expect(verified.readerPinRead.id).toBe(verified.ownerAPinRead.id);
        expect(verified.readerPinRead.excerpt).toBe(verified.ownerAPinRead.excerpt);
        pinReadBaseline = verified.ownerAPinRead;
        // Identical bytes stay owner-scoped after reopen.
        expect(verified.ownerBSearch.hits.length).toBeGreaterThan(0);
        expect(verified.ownerBSearch.hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_B)).toBe(true);
        expect(JSON.stringify(verified.ownerBSearch)).not.toContain(MANUAL_A);
        expect(JSON.stringify(verified.readerSearch)).not.toContain(MANUAL_B);
        // Unchanged content keeps the pagination cursor valid across processes.
        if (!verified.readerPage.ok) throw new Error('Warm-cache cursor was rejected: ' + verified.readerPage.message);
        expect((verified.readerPage.value as SearchResult).hits[0]!.citation.id).not.toBe(seeded.readerCitation.id);
        // Index counts persist without duplicates; FTS rows match passage rows.
        expect(verified.counts).toEqual(seeded.counts);
        expect(verified.counts.orphanFts).toBe(0);
        expect(verified.counts.jobs).toBe(0);
        expect(verified.counts.current).toBe(2);
    }, 420000);

    it('keeps pinned and conflicting revisions distinct with exact page and hash identity', async () => {
        const revised = await runWorker<ReviseResult>('revise', {
            pinV1: seeded.pinV1,
            ownerACitationLocator: recordCommitLocator(seeded.ownerACitation),
        });
        expect(revised.pid).not.toBe(seeded.pid);
        // The stale expected-SHA revision is refused natively (SHA mismatch).
        expect(revised.conflict.success).toBe(false);
        expect(revised.conflict.error).toMatch(/SHA mismatch/i);
        // Old pin returns exactly its own v1 content; new pin returns v2.
        expect(revised.pinnedV1.hits.length).toBeGreaterThan(0);
        expect(revised.pinnedV1.hits.every(h => h.citation.locator.kind === 'record')).toBe(true);
        expect(revised.pinnedV1.hits.every(h => h.citation.locator.kind === 'record' && h.citation.locator.ref.contentHash === seeded.pinV1.contentHash)).toBe(true);
        expect(revised.pinnedV1.hits.some(h => h.citation.excerpt.includes(TOKEN_V1))).toBe(true);
        expect(revised.pinnedV2.hits.some(h => h.citation.excerpt.includes(TOKEN_V2))).toBe(true);
        expect(revised.pinnedV2.hits.every(h => !h.citation.excerpt.includes(TOKEN_V1))).toBe(true);
        // Pinned reads reopen the exact pinned text with complete pinned
        // locator identity: revision ref, content hash, page anchor, text hash
        // and the expected historical lifecycle transition.
        const pinnedV1 = revised.readPinnedV1!;
        expect(pinnedV1.excerpt).toContain(TOKEN_V1);
        if (pinnedV1.locator.kind !== 'record') throw new Error('Expected a record pin locator');
        expect(pinnedV1.locator.ref.id).toBe(MANUAL_A);
        expect(pinnedV1.locator.ref.revisionRef.id).toBe(seeded.pinV1.revisionRef.id);
        expect(pinnedV1.locator.ref.contentHash).toBe(seeded.pinV1.contentHash);
        expect((pinnedV1.locator.anchor as Anchor).kind).toBe('page');
        expect(pinnedV1.locator.textHash).toBe(textHash(pagesV1[(pinnedV1.locator.anchor as Anchor).pageNumber - 1]!.text));
        expect(pinnedV1.sourceState).toBe('historical');
        const pinnedV2 = revised.readPinnedV2!;
        expect(pinnedV2.excerpt).toContain(TOKEN_V2);
        if (pinnedV2.locator.kind !== 'record') throw new Error('Expected a record pin locator');
        expect(pinnedV2.locator.ref.id).toBe(MANUAL_A);
        expect(pinnedV2.locator.ref.revisionRef.id).toBe(revised.pinV2.revisionRef.id);
        expect(pinnedV2.locator.ref.contentHash).toBe(revised.pinV2.contentHash);
        expect((pinnedV2.locator.anchor as Anchor).kind).toBe('page');
        expect(pinnedV2.locator.textHash).toBe(textHash(pagesV2[(pinnedV2.locator.anchor as Anchor).pageNumber - 1]!.text));
        // v2 is the current revision; its pin read stays in the current bucket.
        expect(pinnedV2.sourceState).toBe('current');
        // The prior current citation stays pinned and historical; never rebound.
        // vendor-pdf state 'ingested' maps to the 'current' lifecycle bucket.
        // Identity stays byte-exact while the lifecycle transitions current→historical.
        expect(revised.readOldCommit.id).toBe(seeded.readBack.id);
        expect(revised.readOldCommit.excerpt).toBe(seeded.readBack.excerpt);
        expect(revised.readOldCommit.locator).toEqual(seeded.readBack.locator);
        expect(revised.readOldCommit.sourceState).toBe('historical');
        expect(revised.readOldCommit.capturedState).toBe('current');
        // Current search reflects only the new revision; superseded text is absent.
        expect(revised.currentV1Absent.hits).toEqual([]);
        expect(revised.currentV2.completeness).toBe('complete');
        expect(revised.currentV2.hits.every(h => h.citation.excerpt.includes(TOKEN_V2))).toBe(true);
    }, 300000);

    it('invalidates warm caches and answers revocation, deletion and cross-owner reads without leakage', async () => {
        const revoked = await runWorker<RevokeDeleteResult>('revokeDelete');
        expect(revoked.revoked).toBe(true);
        expect(revoked.deleted.success).toBe(true);
        expect(revoked.manualBGone).toBe(true);
        expect(revoked.manualAIntact).toBe(true);
        // Declared cascade removed the deleted source's access policy.
        expect(revoked.policyBCascadeGone).toBe(true);
        // HAS_DEPENDENTS refusal kept the referenced source intact.
        expect(revoked.deleteRefused.success).toBe(false);
        expect(revoked.deleteRefused.error).toContain('HAS_DEPENDENTS');
        expect(revoked.counts.current).toBe(1);

        const final = await runWorker<FinalResult>('final', {
            seedCursor: seeded.readerFirst.nextCursor,
            readerCitationLocator: recordCommitLocator(seeded.readerCitation),
            ownerBCitationLocator: recordCommitLocator(seeded.ownerBCitation),
            ownerACitationLocator: recordCommitLocator(seeded.ownerACitation),
            pinV1: seeded.pinV1,
        });
        expect(final.pid).not.toBe(revoked.pid);
        expect(final.pid).not.toBe(seeded.pid);
        // Revoked reader: current results disappear with a generic, content-free answer.
        expect(final.readerSearch.hits).toEqual([]);
        expect(JSON.stringify(final.readerSearch)).not.toContain(MANUAL_A);
        expect(JSON.stringify(final.readerSearch)).not.toContain(TOKEN_V1);
        // The revoked reader's prior citation is explicitly unavailable, not rebound.
        expectDenied(final.readerOldCitation, 'unavailable-source');
        // Deleted source: gone for its owner, never substituted with identical bytes.
        expectDenied(final.ownerBOldCitation);
        expect(final.ownerBSearch.hits).toEqual([]);
        expect(JSON.stringify(final.ownerBSearch)).not.toContain(MANUAL_A);
        expect(JSON.stringify(final.ownerBSearch)).not.toContain(TOKEN_V1);
        // Cross-owner pin: another owner's revision pin cannot surface content.
        if (!final.crossOwnerPin.ok) throw new Error('Cross-owner pin search failed: ' + final.crossOwnerPin.message);
        expect((final.crossOwnerPin.value as SearchResult).hits).toEqual([]);
        expect(JSON.stringify(final.crossOwnerPin.value)).not.toContain(TOKEN_V1);
        // Direct readPin after revocation/deletion: the surviving owner keeps
        // the exact pinned revision (readPin resolves the first passage, page 1);
        // revoked and unrelated actors are denied.
        // Identity stays byte-exact against the pre-revision pin read while
        // the lifecycle transitions current→historical after the revision.
        expect(final.ownerAPinRead.id).toBe(pinReadBaseline.id);
        expect(final.ownerAPinRead.excerpt).toBe(pinReadBaseline.excerpt);
        expect(final.ownerAPinRead.locator).toEqual(pinReadBaseline.locator);
        expect(final.ownerAPinRead.excerpt).toBe(pagesV1[0]!.text);
        expect(final.ownerAPinRead.sourceState).toBe('historical');
        if (final.ownerAPinRead.locator.kind !== 'record') throw new Error('Expected a record pin locator');
        expect(final.ownerAPinRead.locator.ref.id).toBe(MANUAL_A);
        expect(final.ownerAPinRead.locator.ref.revisionRef.id).toBe(seeded.pinV1.revisionRef.id);
        expect(final.ownerAPinRead.locator.ref.contentHash).toBe(seeded.pinV1.contentHash);
        expect((final.ownerAPinRead.locator.anchor as Anchor).kind).toBe('page');
        expect((final.ownerAPinRead.locator.anchor as Anchor).pageNumber).toBe(1);
        expect(final.ownerAPinRead.locator.textHash).toBe(textHash(pagesV1[0]!.text));
        expect(final.ownerAPinRead.sourceState).toBe('historical');
        expect(final.ownerAPinRead.capturedState).toBe('current');
        expectDenied(final.readerPinRead, 'unavailable-source');
        expectDenied(final.ownerBPinRead, 'unavailable-source');
        // Stale cursor from the warm cache is rejected after revision/revocation/deletion.
        if (final.staleCursor.ok) throw new Error('Stale cursor was accepted');
        expect(final.staleCursor.message).toMatch(/cursor/i);
        // The surviving owner keeps the exact historical citation, still
        // pinned: identity byte-exact with the pre-revision committed read,
        // lifecycle transitioned current→historical, never rebound.
        expect(final.ownerACitation.id).toBe(seeded.readBack.id);
        expect(final.ownerACitation.excerpt).toBe(seeded.readBack.excerpt);
        expect(final.ownerACitation.locator).toEqual(seeded.readBack.locator);
        expect(final.ownerACitation.sourceState).toBe('historical');
        expect(final.ownerACitation.capturedState).toBe('current');
        // Repeated rebuilds add no duplicate manifests, passages or FTS rows
        // and leave no queued jobs behind after either rebuild.
        expect(final.countsFirst).toEqual(final.countsSecond);
        expect(final.countsSecond.orphanFts).toBe(0);
        expect(final.countsFirst.jobs).toBe(0);
        expect(final.countsSecond.jobs).toBe(0);
        expect(final.countsSecond.current).toBe(1);
        expect(final.countsSecond.manifests).toBe(final.countsFirst.manifests);
    }, 480000);

    it('isolates ACL revocation from revisions: warm cursor and pin are denied while the owner pin stays exact', async () => {
        const warm = await runWorker<AclWarmResult>('aclWarm', {}, aclRoot);
        expect(warm.pid).not.toBe(process.pid);
        expect(warm.readsCreatedNoCommit).toBe(true);
        expect(warm.readerFirst.hits.map(h => locatorRecordId(h.citation.locator))).toEqual([MANUAL_ACL]);
        expect(warm.readerFirst.nextCursor).toBeTruthy();
        // Warm readPin citation: exact pinned content, page anchor and hash.
        expect(warm.readerReadPin.excerpt).toContain(TOKEN_ACL);
        expect(warm.readerReadPin.sourceState).toBe('current');
        if (warm.readerReadPin.locator.kind !== 'record') throw new Error('Expected a record pin locator');
        expect(warm.readerReadPin.locator.ref.contentHash).toBe(warm.pin.contentHash);
        expect((warm.readerReadPin.locator.anchor as Anchor).pageNumber).toBe(1);
        expect(warm.readerReadPin.locator.textHash).toBe(textHash(pagesAcl[0]!.text));
        // Warm historical capture from the synthetic chat question.
        expect(warm.historicalCitation.locator.kind).toBe('historical-capture');
        expect(warm.historicalCitation.excerpt).toBe(HIST_QUESTION);
        expect(warm.historicalRead.excerpt).toBe(HIST_QUESTION);
        expect(warm.historicalRead.sourceState).toBe('historical');
        expect(warm.migrated.imported + warm.migrated.retained).toBeGreaterThan(0);

        const revoked = await runWorker<AclRevokeResult>('aclRevoke', {}, aclRoot);
        expect(revoked.pid).not.toBe(warm.pid);
        expect(revoked.revoked).toBe(true);
        expect(revoked.readsCreatedNoCommit).toBe(true);

        const final = await runWorker<AclVerifyResult>('aclVerify', {
            seedCursor: warm.readerFirst.nextCursor,
            pin: warm.pin,
            historicalLocator: warm.historicalCitation.locator,
        }, aclRoot);
        expect(final.pid).not.toBe(revoked.pid);
        expect(final.pid).not.toBe(warm.pid);
        expect(final.readsCreatedNoCommit).toBe(true);
        // Revoked reader: stale cursor rejected without leakage.
        if (final.readerStaleCursor.ok) throw new Error('Stale ACL cursor was accepted');
        expect(final.readerStaleCursor.message).toMatch(/cursor/i);
        expect(final.readerStaleCursor.message).not.toContain(MANUAL_ACL);
        expect(final.readerStaleCursor.message).not.toContain(TOKEN_ACL);
        // Revoked reader: fresh search and warm pin denied without leakage.
        expect(final.readerSearch.hits).toEqual([]);
        expect(JSON.stringify(final.readerSearch)).not.toContain(MANUAL_ACL);
        expect(JSON.stringify(final.readerSearch)).not.toContain(TOKEN_ACL);
        expectDenied(final.readerPin, 'unavailable-source');
        expect(final.readerPin.message).not.toContain(MANUAL_ACL);
        expect(final.readerPin.message).not.toContain(TOKEN_ACL);
        // Revoked reader: the warm historical capture is unavailable to them.
        if (final.readerHistorical.ok) throw new Error('Revoked reader reopened a historical capture');
        expect(final.readerHistorical).toEqual({ok:false,status:404,message:'Historical source unavailable.'});
        // Unrelated actor: every path receives the same generic denial.
        expect(final.unrelatedSearch.hits).toEqual([]);
        expect(JSON.stringify(final.unrelatedSearch)).not.toContain(MANUAL_ACL);
        expectDenied(final.unrelatedPin, 'unavailable-source');
        if (final.unrelatedHistorical.ok) throw new Error('Unrelated actor reopened a historical capture');
        expect(final.unrelatedHistorical).toEqual({ok:false,status:404,message:'Historical source unavailable.'});
        // Authorized owner: bytes and revision unchanged, so the warm search,
        // the original pin and the historical capture all stay exact.
        expect(final.ownerSearch.hits.length).toBeGreaterThan(0);
        expect(final.ownerSearch.hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_ACL)).toBe(true);
        // Full citation equality with the warm pin read of the same pin.
        expect(final.ownerPin).toEqual(warm.readerReadPin);
        expect(final.ownerPin.id).toBe(warm.readerReadPin.id);
        expect(final.ownerPin.excerpt).toBe(warm.readerReadPin.excerpt);
        expect(final.ownerPin.sourceState).toBe('current');
        if (final.ownerPin.locator.kind !== 'record') throw new Error('Expected a record pin locator');
        expect(final.ownerPin.locator.ref.id).toBe(MANUAL_ACL);
        expect(final.ownerPin.locator.ref.revisionRef.id).toBe(warm.pin.revisionRef.id);
        expect(final.ownerPin.locator.ref.contentHash).toBe(warm.pin.contentHash);
        expect((final.ownerPin.locator.anchor as Anchor).kind).toBe('page');
        expect((final.ownerPin.locator.anchor as Anchor).pageNumber).toBe(1);
        expect(final.ownerPin.locator.textHash).toBe(textHash(pagesAcl[0]!.text));
        // Full citation equality with the warm historical read.
        expect(final.ownerHistorical).toEqual(warm.historicalRead);
        expect(final.ownerHistorical.excerpt).toBe(HIST_QUESTION);
        expect(final.ownerHistorical.id).toBe(warm.historicalRead.id);
        expect(final.ownerHistorical.sourceState).toBe('historical');
        expect(final.ownerHistorical.locator.kind).toBe('historical-capture');
        if (final.ownerHistorical.locator.kind !== 'historical-capture') throw new Error('Expected a historical-capture locator');
        expect(final.ownerHistorical.locator.captureId).toBe(warm.historicalCitation.locator.kind === 'historical-capture' ? warm.historicalCitation.locator.captureId : '');
        expect(final.ownerHistorical.locator.captureHash).toBe(warm.historicalCitation.locator.kind === 'historical-capture' ? warm.historicalCitation.locator.captureHash : '');
        expect(final.ownerHistorical.locator.textHash).toBe(textHash(HIST_QUESTION));
        // The ACL-only chain never revised or deleted: index counts are stable.
        expect(final.counts).toEqual(warm.counts);
        expect(final.counts.orphanFts).toBe(0);
    }, 540000);

    it('refuses cross-owner cursor replay after ACL-only revocation while authorized historical reads stay exact', async () => {
        const warm = await runWorker<ReplayWarmResult>('replayWarm', {}, replayRoot);
        expect(warm.pid).not.toBe(process.pid);
        expect(warm.readsCreatedNoCommit).toBe(true);
        // Byte-identical twins: both owners' hits carry the same page text hashes.
        expect(warm.readerFirst.hits.map(h => locatorRecordId(h.citation.locator))).toEqual([MANUAL_REPLAY]);
        expect(warm.readerFirst.nextCursor).toBeTruthy();
        for (const [search, recordId] of [[warm.ownerSearch, MANUAL_REPLAY], [warm.twinSearch, TWIN_REPLAY]] as const) {
            expect(search.hits.length).toBeGreaterThan(0);
            expect(search.hits.every(h => locatorRecordId(h.citation.locator) === recordId)).toBe(true);
            const pages = search.hits.filter(h => h.citation.locator.kind === 'record-commit').map(h => {
                const locator = h.citation.locator as Extract<Locator, { kind: 'record-commit' }>;
                return { pageNumber: (locator.anchor as Anchor).pageNumber, textHash: locator.textHash };
            });
            expect(pages.map(p => p.pageNumber).sort()).toEqual([1, 3]);
            for (const page of pages) expect(page.textHash).toBe(textHash(pagesReplay[page.pageNumber - 1]!.text));
        }
        // The warm pin read is exact for the authorized owner.
        expect(warm.ownerPinRead.excerpt).toContain(TOKEN_REPLAY);
        if (warm.ownerPinRead.locator.kind !== 'record') throw new Error('Expected a record pin locator');
        expect(warm.ownerPinRead.locator.ref.contentHash).toBe(warm.pin.contentHash);
        expect((warm.ownerPinRead.locator.anchor as Anchor).pageNumber).toBe(1);
        expect(warm.ownerPinRead.locator.textHash).toBe(textHash(pagesReplay[0]!.text));

        const revoked = await runWorker<ReplayRevokeResult>('replayRevoke', {}, replayRoot);
        expect(revoked.pid).not.toBe(warm.pid);
        expect(revoked.revoked).toBe(true);
        expect(revoked.readsCreatedNoCommit).toBe(true);

        const final = await runWorker<ReplayVerifyResult>('replayVerify', {
            readerCursor: warm.readerFirst.nextCursor,
            pin: warm.pin,
            ownerCitationLocator: warm.ownerCitation.locator,
        }, replayRoot);
        expect(final.pid).not.toBe(revoked.pid);
        expect(final.pid).not.toBe(warm.pid);
        expect(final.readsCreatedNoCommit).toBe(true);
        // Counterexample: the reader-minted cursor replayed as the twin owner
        // or as an unrelated actor must be refused, without any content leakage.
        for (const replay of [final.ownerReplay, final.unrelatedReplay, final.readerReplay]) {
            if (replay.ok) throw new Error('Cross-owner or stale cursor replay was accepted: ' + JSON.stringify(replay.value).slice(0, 500));
            expect(replay.message).toMatch(/cursor/i);
            expect(replay.message).not.toContain(MANUAL_REPLAY);
            expect(replay.message).not.toContain(TWIN_REPLAY);
            expect(replay.message).not.toContain(TOKEN_REPLAY);
        }
        // Revoked reader: fresh search sees nothing, and the denial carries no content.
        expect(final.readerSearch.hits).toEqual([]);
        expect(JSON.stringify(final.readerSearch)).not.toContain(MANUAL_REPLAY);
        expect(JSON.stringify(final.readerSearch)).not.toContain(TOKEN_REPLAY);
        // Fresh twin-owner search after revocation: only the twin manual's
        // record identity, never the revoked manual's record identity.
        expect(final.ownerBFreshSearch.hits.length).toBeGreaterThan(0);
        expect(final.ownerBFreshSearch.hits.every(h => locatorRecordId(h.citation.locator) === TWIN_REPLAY)).toBe(true);
        expect(JSON.stringify(final.ownerBFreshSearch)).not.toContain(MANUAL_REPLAY);
        // The twin owner keeps seeing only their own twin, never the revoked manual.
        expect(final.ownerSearch.hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_REPLAY)).toBe(true);
        expect(JSON.stringify(final.ownerSearch)).not.toContain(TWIN_REPLAY);
        // Authorized historical reads stay exact after the revocation: the
        // search, the pin and the pre-revocation citation all resolve byte-exact.
        expect(final.ownerSearch.hits.length).toBeGreaterThan(0);
        expect(final.ownerSearch.hits.some(h => h.citation.excerpt.includes(TOKEN_REPLAY))).toBe(true);
        expect(final.ownerPinRead.id).toBe(warm.ownerPinRead.id);
        expect(final.ownerPinRead.excerpt).toBe(warm.ownerPinRead.excerpt);
        expect(final.ownerPinRead.sourceState).toBe('current');
        // Complete pin locator survives the process boundary unchanged:
        // revision ref, content hash, field path, adapter, page anchor, text hash.
        expect(final.ownerPinRead.locator).toEqual(warm.ownerPinRead.locator);
        if (final.ownerPinRead.locator.kind !== 'record') throw new Error('Expected a record pin locator');
        expect(final.ownerPinRead.locator.ref.id).toBe(MANUAL_REPLAY);
        expect(final.ownerPinRead.locator.ref.revisionRef.id).toBe(warm.pin.revisionRef.id);
        expect(final.ownerPinRead.locator.ref.contentHash).toBe(warm.pin.contentHash);
        expect((final.ownerPinRead.locator.anchor as Anchor).pageNumber).toBe(1);
        expect((final.ownerPinRead.locator.anchor as Anchor).kind).toBe('page');
        expect(final.ownerPinRead.locator.textHash).toBe(textHash(pagesReplay[0]!.text));
        // Complete historical locator survives: repository, commit, path, blob
        // and content hash, plus the page anchor and text hash.
        expect(final.ownerHistorical.id).toBe(warm.ownerHistorical.id);
        expect(final.ownerHistorical.excerpt).toBe(warm.ownerHistorical.excerpt);
        expect(final.ownerHistorical.sourceState).toBe('current');
        expect(final.ownerHistorical.capturedState).toBe(warm.ownerHistorical.capturedState);
        expect(final.ownerHistorical.locator).toEqual(warm.ownerHistorical.locator);
        if (final.ownerHistorical.locator.kind !== 'record-commit') throw new Error('Expected a record-commit locator');
        const hist = final.ownerHistorical.locator;
        expect(hist.recordId).toBe(MANUAL_REPLAY);
        expect(hist.repositoryId).toBeTruthy();
        expect(hist.commit).toMatch(/^[0-9a-f]{7,40}$/);
        expect(hist.path).toContain(MANUAL_REPLAY);
        expect(hist.blobHash).toMatch(/^[0-9a-f]{7,64}$/);
        expect(hist.contentHash).toMatch(/^[0-9a-f]{64}$/);
        expect(hist.contentHash).toBe(warm.ownerCitation.locator.kind === 'record-commit' ? warm.ownerCitation.locator.contentHash : '');
        // Page anchor and text hash derive from the cited page itself.
        expect((hist.anchor as Anchor).kind).toBe('page');
        const histPage = pagesReplay[(hist.anchor as Anchor).pageNumber - 1];
        expect(histPage).toBeTruthy();
        expect(hist.textHash).toBe(textHash(histPage.text));
        expect(hist.textHash).toBe(warm.ownerHistorical.locator.textHash);
        // The replay chain never revised or deleted: index counts are stable.
        expect(final.counts).toEqual(warm.counts);
        expect(final.counts.orphanFts).toBe(0);
    }, 420000);

    it('binds cursors to their minting actor: cross-owner replay is refused while both owners keep exact saved citations', async () => {
        const warm = await runWorker<ActorWarmResult>('actorWarm', {}, actorRoot);
        expect(warm.pid).not.toBe(process.pid);
        expect(warm.readsCreatedNoCommit).toBe(true);
        // Both actors authorize over the identical record set: both warm
        // searches are nonempty, carry only the shared manual, and return
        // identical citations; the saved citations are fully equal.
        expect(warm.ownerASearch.hits.length).toBeGreaterThan(0);
        expect(warm.ownerBSearch.hits.length).toBeGreaterThan(0);
        expect(warm.ownerASearch.hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_SHARED)).toBe(true);
        expect(warm.ownerBSearch.hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_SHARED)).toBe(true);
        expect(warm.ownerASearch.hits.map(h => h.citation)).toEqual(warm.ownerBSearch.hits.map(h => h.citation));
        expect(warm.ownerAFirst.nextCursor).toBeTruthy();
        expect(warm.readA).toEqual(warm.readB);
        expect(warm.readA.excerpt).toContain(TOKEN_ACTOR);
        expect(warm.readA.sourceState).toBe('current');
        if (warm.readA.locator.kind !== 'record-commit') throw new Error('Expected a record-commit locator');
        expect(warm.readA.locator.recordId).toBe(MANUAL_SHARED);
        expect(warm.readA.locator.repositoryId).toBeTruthy();
        expect(warm.readA.locator.commit).toMatch(/^[0-9a-f]{7,40}$/);
        expect(warm.readA.locator.path).toContain(MANUAL_SHARED);
        expect(warm.readA.locator.blobHash).toMatch(/^[0-9a-f]{7,64}$/);
        expect(warm.readA.locator.contentHash).toMatch(/^[0-9a-f]{64}$/);
        expect(warm.readA.locator.textHash).toBe(textHash(pagesReplayPage(warm.readA.locator)));

        const replay = await runWorker<ActorReplayResult>('actorReplay', {
            actorCursor: warm.ownerAFirst.nextCursor,
            readALocator: warm.readA.locator,
            readBLocator: warm.readB.locator,
        }, actorRoot);
        expect(replay.pid).not.toBe(warm.pid);
        expect(replay.readsCreatedNoCommit).toBe(true);
        // Counterexample: same authorized record set, only the actor differs.
        // The OWNER_A-minted cursor replayed by OWNER_B must be refused with a
        // generic, content-free denial.
        if (replay.ownerBReplay.ok) throw new Error('Actor-bound cursor replay was accepted by the other owner: ' + JSON.stringify(replay.ownerBReplay.value).slice(0, 500));
        expect(replay.ownerBReplay.message).toMatch(/cursor/i);
        expect(replay.ownerBReplay.message).not.toContain(MANUAL_SHARED);
        expect(replay.ownerBReplay.message).not.toContain(TOKEN_ACTOR);
        // Control: the minting actor's own replay still resolves, so the
        // refusal above is actor binding, not global cursor invalidation.
        if (!replay.ownerAReplay.ok) throw new Error('Minting actor\u0027s own cursor replay was rejected: ' + replay.ownerAReplay.message);
        expect((replay.ownerAReplay.value as SearchResult).hits.length).toBeGreaterThan(0);
        expect((replay.ownerAReplay.value as SearchResult).hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_SHARED)).toBe(true);
        // Both owners' saved citations reopen with full citation equality in
        // the fresh process, and the two owners' reopened citations are equal.
        expect(replay.ownerARead).toEqual(warm.readA);
        expect(replay.ownerBRead).toEqual(warm.readB);
        expect(replay.ownerARead).toEqual(replay.ownerBRead);
        expect(replay.ownerARead.id).toBe(warm.readA.id);
        expect(replay.ownerARead.excerpt).toBe(warm.readA.excerpt);
        expect(replay.ownerARead.locator).toEqual(warm.readA.locator);
        expect(replay.ownerBRead.id).toBe(warm.readB.id);
        expect(replay.ownerBRead.excerpt).toBe(warm.readB.excerpt);
        expect(replay.ownerBRead.locator).toEqual(warm.readB.locator);
        for (const read of [replay.ownerARead, replay.ownerBRead]) {
            expect(read.sourceState).toBe('current');
            if (read.locator.kind !== 'record-commit') throw new Error('Expected a record-commit locator');
            expect(read.locator.recordId).toBe(MANUAL_SHARED);
            expect(read.locator.repositoryId).toBeTruthy();
            expect(read.locator.commit).toMatch(/^[0-9a-f]{7,40}$/);
            expect(read.locator.path).toContain(MANUAL_SHARED);
            expect(read.locator.blobHash).toMatch(/^[0-9a-f]{7,64}$/);
            expect(read.locator.contentHash).toMatch(/^[0-9a-f]{64}$/);
            expect(read.locator.textHash).toBe(textHash(pagesReplayPage(read.locator)));
        }
        // Fresh searches by both owners stay exact and equal on the shared manual.
        expect(replay.ownerAFresh.hits.length).toBeGreaterThan(0);
        expect(replay.ownerBFresh.hits.length).toBeGreaterThan(0);
        expect(replay.ownerAFresh.hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_SHARED)).toBe(true);
        expect(replay.ownerBFresh.hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_SHARED)).toBe(true);
        expect(replay.ownerAFresh.hits.map(h => h.citation)).toEqual(replay.ownerBFresh.hits.map(h => h.citation));
        // The actor-binding chain never revised or revoked: counts are stable.
        expect(replay.counts).toEqual(warm.counts);
        expect(replay.counts.orphanFts).toBe(0);
        expect(replay.counts.jobs).toBe(0);
    }, 420000);

    it('invalidates a minted cursor when the authorized record set grows, while the prior pin stays exact', async () => {
        const warm = await runWorker<SetWarmResult>('setWarm', {}, setRoot);
        expect(warm.pid).not.toBe(process.pid);
        expect(warm.readsCreatedNoCommit).toBe(true);
        // OWNER_A mints a paginated cursor before any second owner is granted.
        expect(warm.ownerAFirst.hits.length).toBeGreaterThan(0);
        expect(warm.ownerAFirst.hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_SET)).toBe(true);
        expect(warm.ownerAFirst.nextCursor).toBeTruthy();
        // The pre-grant pin read is exact: content, page anchor, hashes, lifecycle.
        expect(warm.pinRead.excerpt).toContain(TOKEN_SET);
        expect(warm.pinRead.sourceState).toBe('current');
        if (warm.pinRead.locator.kind !== 'record') throw new Error('Expected a record pin locator');
        expect(warm.pinRead.locator.ref.id).toBe(MANUAL_SET);
        expect(warm.pinRead.locator.ref.revisionRef.id).toBe(warm.pin.revisionRef.id);
        expect(warm.pinRead.locator.ref.contentHash).toBe(warm.pin.contentHash);
        expect((warm.pinRead.locator.anchor as Anchor).kind).toBe('page');
        expect((warm.pinRead.locator.anchor as Anchor).pageNumber).toBe(1);
        expect(warm.pinRead.locator.textHash).toBe(textHash(pagesSet[0]!.text));
        // The pre-grant saved citation of the committed locator.
        if (warm.savedCitation.locator.kind !== 'record-commit') throw new Error('Expected a record-commit locator');
        expect(warm.savedCitation.excerpt).toContain(TOKEN_SET);
        expect(warm.savedCitation.sourceState).toBe('current');

        const granted = await runWorker<SetGrantResult>('setGrant', {}, setRoot);
        expect(granted.pid).not.toBe(warm.pid);
        expect(granted.granted).toBe(true);

        const replay = await runWorker<SetReplayResult>('setReplay', {
            actorCursor: warm.ownerAFirst.nextCursor,
            pin: warm.pin,
            savedLocator: warm.savedCitation.locator,
        }, setRoot);
        expect(replay.pid).not.toBe(granted.pid);
        expect(replay.readsCreatedNoCommit).toBe(true);
        // Counterexample: same actor, identical bytes, but the authorized
        // record set changed after the grant. The minted cursor must be
        // refused with a generic, content-free denial.
        if (replay.ownerAReplay.ok) throw new Error('Cursor survived a record-set change: ' + JSON.stringify(replay.ownerAReplay.value).slice(0, 500));
        expect(replay.ownerAReplay.message).toMatch(/cursor/i);
        expect(replay.ownerAReplay.message).not.toContain(MANUAL_SET);
        expect(replay.ownerAReplay.message).not.toContain(TOKEN_SET);
        // The prior pin remains exact across the membership change.
        expect(replay.ownerPin).toEqual(warm.pinRead);
        expect(replay.ownerPin.excerpt).toContain(TOKEN_SET);
        if (replay.ownerPin.locator.kind !== 'record') throw new Error('Expected a record pin locator');
        expect(replay.ownerPin.locator.ref.contentHash).toBe(warm.pin.contentHash);
        expect((replay.ownerPin.locator.anchor as Anchor).pageNumber).toBe(1);
        expect(replay.ownerPin.locator.textHash).toBe(textHash(pagesSet[0]!.text));
        // The pre-grant saved citation reopens with full equality against the
        // pre-grant readSource baseline of the same locator.
        expect(replay.savedReopen).toEqual(warm.savedRead);
        if (replay.savedReopen.locator.kind !== 'record-commit') throw new Error('Expected a record-commit locator');
        expect(replay.savedReopen.locator.recordId).toBe(MANUAL_SET);
        expect(replay.savedReopen.locator.textHash).toBe(warm.savedCitation.locator.textHash);
        // Both owners now search the identical bytes; nonempty and exact.
        expect(replay.ownerASearch.hits.length).toBeGreaterThan(0);
        expect(replay.ownerASearch.hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_SET)).toBe(true);
        expect(replay.ownerBFresh.hits.length).toBeGreaterThan(0);
        expect(replay.ownerBFresh.hits.every(h => locatorRecordId(h.citation.locator) === MANUAL_SET)).toBe(true);
        // The membership chain never revised or deleted: counts are stable.
        expect(replay.counts).toEqual(warm.counts);
        expect(replay.counts.orphanFts).toBe(0);
        expect(replay.counts.jobs).toBe(0);
    }, 420000);
});
