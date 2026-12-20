/**
 * R1 isolation worker; invoked only by PersistenceIsolation.test.ts with
 * CL_PERSISTENCE_ISOLATION set. Every scenario constructs fresh native
 * services (recordHarness/retrievalFixture) from the same disposable root in
 * its own OS process, so persistence, versioning and authorization are proven
 * across process boundaries instead of same-process close/reopen.
 */
import { it } from 'vitest';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { create } from '../contracts/recordHarness.js';
import { retrievalFixture } from './retrievalFixture.js';
import { withReadActor } from '../security/SourceReadService.js';
import { RecordRevisionService, contentHash, token } from '../revisions/RecordRevisionService.js';
import { ChatTaskService } from '../agent-runtime/ChatTaskService.js';
import { HistoricalRecovery } from '../provenance/HistoricalRecovery.js';
import { SourceUnavailable } from './types.js';
import type { SourcePin } from './types.js';

/** Neutral synthetic travel manuals. The parent suite derives every expected
 * marker, page number and hash from these generated values. */
export const OWNER_A = 'USR-ISO-OWNER-A';
export const OWNER_B = 'USR-ISO-OWNER-B';
export const READER = 'USR-ISO-READER';
export const MANUAL_A = 'VPDF-ISOLATION-A';
export const MANUAL_B = 'VPDF-ISOLATION-B';
export const TOKEN_V1 = '7Q42K';
export const TOKEN_V2 = '9M17D';
export const pagesV1 = [
    { pageNumber: 1, text: 'Harborview transit manual, edition one. Present token 7Q42K at the north gate.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Night buses use platform 4. Keep token 7Q42K for the return trip.' },
];
export const pagesV2 = [
    { pageNumber: 1, text: 'Harborview transit manual, edition two. Present token 9M17D at the north gate.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Night buses use platform 4. Keep token 9M17D for the return trip.' },
];
/** Counterexample chain: one manual whose bytes and revision never change; only
 * the reader's ACL is revoked between processes. */
export const MANUAL_ACL = 'VPDF-ISOLATION-ACL';
export const TOKEN_ACL = '3F88W';
export const pagesAcl = [
    { pageNumber: 1, text: 'Harborview transit manual, ACL counterexample. Present token 3F88W at the north gate.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Night buses use platform 4. Keep token 3F88W for the return trip.' },
];
/** Cross-owner cursor-replay chain: byte-identical twin under a distinct owner,
 * a reader granted only the first manual, then an ACL-only revocation. */
export const MANUAL_REPLAY = 'VPDF-ISOLATION-REPLAY';
export const TWIN_REPLAY = 'VPDF-ISOLATION-TWIN';
export const TOKEN_REPLAY = '8W53P';
export const pagesReplay = [
    { pageNumber: 1, text: 'Harborview transit manual, replay chain. Present token 8W53P at the north gate.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Night buses use platform 4. Keep token 8W53P for the return trip.' },
];
/** Actor-binding chain: one manual both owners are authorized for, so the
 * minting actor and the replaying actor see the identical authorized record
 * set and only the bound actor differs in the cursor context. */
export const MANUAL_SHARED = 'VPDF-ISOLATION-ACTOR';
export const TOKEN_ACTOR = '5R28C';
export const pagesActor = [
    { pageNumber: 1, text: 'Harborview transit manual, actor-binding chain. Present token 5R28C at the north gate.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Night buses use platform 4. Keep token 5R28C for the return trip.' },
];
/** Membership-change chain: a cursor minted by OWNER_A before a second owner
 * (OWNER_B) is granted access to the same bytes. The grant changes the
 * authorized record set, so the minted cursor must be invalidated even for
 * the minting actor, while the prior pin stays exact. */
export const MANUAL_SET = 'VPDF-ISOLATION-SET';
export const TOKEN_SET = '2H94M';
export const pagesSet = [
    { pageNumber: 1, text: 'Harborview transit manual, membership chain. Present token 2H94M at the north gate.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Night buses use platform 4. Keep token 2H94M for the return trip.' },
];
/** Synthetic chat prompt captured as a historical-capture request. */
export const HIST_QUESTION = 'What does the Harborview manual say about the north gate token?';
export const RUN_HIST = 'RUN-ISO-HIST';
export const UNRELATED = 'USR-ISO-UNRELATED';
/** Identical manual bytes under a distinct record ID: only recordId differs. */
const manual = (recordId: string, pages: Array<{ pageNumber: number; text: string }>) => ({
    kind: 'vendor-pdf',
    recordId,
    title: 'Harborview transit manual',
    state: 'ingested',
    source: { engine: 'upload', url: 'https://fixture.invalid/harborview.pdf', ingestedAt: '2026-01-01T00:00:00Z' },
    extractedText: pages,
});

interface WorkerConfig { root: string; scenario: string; result: string; inputs?: Record<string, unknown>; }
const input = process.env.CL_PERSISTENCE_ISOLATION;

/** Observe failures without letting a worker die on an expected denial. */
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

async function policyFor(fixture: Awaited<ReturnType<typeof retrievalFixture>>, recordId: string) {
    const policy = (await fixture.ctx.store.list({ kind: 'access-policy' })).find(r => (r.payload as { resourceRef?: { id?: string } }).resourceRef?.id === recordId);
    if (!policy) throw new Error(`Missing access policy for ${recordId}`);
    return policy;
}

const pinOf = (recordId: string, revisionRecordId: string, payload: Record<string, unknown>): SourcePin => ({
    kind: 'record', type: 'vendor-pdf', id: recordId,
    revisionRef: { kind: 'record', type: 'record-revision', id: revisionRecordId },
    contentHash: contentHash(payload),
});

/** Wire the native historical-recovery reader onto a fresh fixture so
 * historical-capture locators round-trip through service.readSource. The
 * journal lives under <root>/threads and survives across processes. */
async function attachHistorical(fixture: Awaited<ReturnType<typeof retrievalFixture>>, root: string) {
    Object.assign(fixture.ctx, { sourceReads: fixture.reads, sourceRetrieval: fixture.service });
    const threads = join(root, 'threads');
    const recovery = new HistoricalRecovery(fixture.ctx, threads);
    return { recovery, threads };
}

async function seed(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        for (const user of [OWNER_A, OWNER_B, READER])
            await create(fixture.ctx, 'user', { kind: 'user', recordId: user, username: user.toLowerCase(), displayName: user, email: user + '@example.test', status: 'active' });
        const manualA = await create(fixture.ctx, 'vendor-pdf', manual(MANUAL_A, pagesV1));
        await fixture.ctx.authorizationService.ensureOwnerPolicy(manualA, OWNER_A);
        const manualB = await create(fixture.ctx, 'vendor-pdf', manual(MANUAL_B, pagesV1));
        await fixture.ctx.authorizationService.ensureOwnerPolicy(manualB, OWNER_B);
        // Durable non-cascade referrer: a later native delete of MANUAL_A must
        // refuse with HAS_DEPENDENTS instead of bypassing the cascade policy.
        await create(fixture.ctx, 'term', { kind: 'other', id: 'TERM-iso-gate-9x2k', preferredLabel: 'Harborview gate token', aliases: ['gate token'], status: 'active', root_ref: { kind: 'record', type: 'vendor-pdf', id: MANUAL_A } });
        // Grant the independent reader read access to MANUAL_A only.
        const policy = await policyFor(fixture, MANUAL_A);
        const granted = await fixture.ctx.store.update({
            envelope: { ...policy, payload: { ...(policy.payload as object), visibility: 'shared', grants: [{ principalType: 'user', principalId: READER, role: 'viewer' }] } },
            expectedSha: token(policy)!,
        });
        if (!granted.success) throw new Error(JSON.stringify(granted));
        // Pin revision one before any warm reads so the captured cursor is the
        // last write of this process; later processes never write on reads.
        const revision = await new RecordRevisionService(fixture.ctx.store).capture(manualA, OWNER_A, 'research-use');
        const pinV1 = pinOf(MANUAL_A, revision.recordId, manualA.payload);
        await fixture.refresh();
        const before = await fixture.ctx.repoAdapter.captureSnapshot!();
        const readerFirst = await withReadActor({ userId: READER }, () => fixture.service.search({ query: TOKEN_V1, limit: 1 }));
        const readerCitation = readerFirst.hits[0]!.citation;
        const ownerASearch = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_V1 }));
        const ownerACitation = ownerASearch.hits.find(h => h.citation.locator.kind === 'record-commit' && h.citation.locator.recordId === MANUAL_A)!.citation;
        const ownerBSearch = await withReadActor({ userId: OWNER_B }, () => fixture.service.search({ query: TOKEN_V1 }));
        const ownerBCitation = ownerBSearch.hits.find(h => h.citation.locator.kind === 'record-commit' && h.citation.locator.recordId === MANUAL_B)!.citation;
        const readBack = await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator: ownerACitation.locator }));
        const after = await fixture.ctx.repoAdapter.captureSnapshot!();
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, commit: before.commit, readsCreatedNoCommit: before.commit === after.commit,
            readerFirst, readerCitation, ownerASearch, ownerACitation, ownerBSearch, ownerBCitation, readBack, pinV1,
            counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function verify(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        const before = await fixture.ctx.repoAdapter.captureSnapshot!();
        // Rebuild every native index inside this fresh process from the durable root.
        await fixture.refresh();
        const readerSearch = await withReadActor({ userId: READER }, () => fixture.service.search({ query: TOKEN_V1, limit: 1 }));
        // A cursor may be legitimately rejected (for example after a cold index
        // rebuild); observe the denial instead of failing the worker.
        const readerPage = await attempt(() => withReadActor({ userId: READER }, () => fixture.service.search({ query: TOKEN_V1, limit: 1, cursor: String(config.inputs!.seedCursor) })));
        const ownerASearch = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_V1 }));
        const ownerARead = await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator: config.inputs!.ownerACitationLocator as never }));
        // Direct readPin entry point in a fresh process: the authorized owner
        // reopens the pinned revision through the bounded pin reader.
        const ownerAPinRead = await withReadActor({ userId: OWNER_A }, () => fixture.service.readPin({ pin: config.inputs!.pinV1 as SourcePin }));
        // The explicitly granted reader resolves the same pin identically.
        const readerPinRead = await withReadActor({ userId: READER }, () => fixture.service.readPin({ pin: config.inputs!.pinV1 as SourcePin }));
        const ownerBSearch = await withReadActor({ userId: OWNER_B }, () => fixture.service.search({ query: TOKEN_V1 }));
        const after = await fixture.ctx.repoAdapter.captureSnapshot!();
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, readsCreatedNoCommit: before.commit === after.commit,
            readerSearch, readerPage, ownerASearch, ownerARead, ownerAPinRead, readerPinRead, ownerBSearch, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function revise(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        const doc = await fixture.ctx.store.get(MANUAL_A);
        if (!doc) throw new Error('Missing seeded manual');
        const stale = doc;
        const updated = await fixture.ctx.store.update({ envelope: { ...doc, payload: manual(MANUAL_A, pagesV2) }, expectedSha: token(doc)! });
        if (!updated.success) throw new Error(JSON.stringify(updated));
        const revision2 = await new RecordRevisionService(fixture.ctx.store).capture(updated.envelope ?? doc, OWNER_A, 'research-use');
        const pinV2 = pinOf(MANUAL_A, revision2.recordId, (updated.envelope ?? doc).payload);
        // Conflicting later revision: retrying the stale envelope with the
        // superseded expected SHA must be refused natively.
        const conflict = await fixture.ctx.store.update({ envelope: { ...stale, payload: { ...(stale.payload as object), title: 'Conflicting late edit' } }, expectedSha: token(stale)! });
        await fixture.refresh();
        const pinnedV1 = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_V1, version: { mode: 'explicit', sourcePins: [config.inputs!.pinV1 as SourcePin] } }));
        const pinnedV2 = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_V2, version: { mode: 'explicit', sourcePins: [pinV2] } }));
        const current = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_V1 }));
        const currentV2 = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_V2 }));
        const readPinnedV1 = pinnedV1.hits.length ? await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator: pinnedV1.hits[0]!.citation.locator })) : undefined;
        const readPinnedV2 = pinnedV2.hits.length ? await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator: pinnedV2.hits[0]!.citation.locator })) : undefined;
        const readOldCommit = await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator: config.inputs!.ownerACitationLocator as never }));
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, pinV2, conflict: { success: conflict.success, error: conflict.error },
            pinnedV1, pinnedV2,
            readPinnedV1, readPinnedV2, readOldCommit,
            currentV1Absent: current, currentV2: currentV2, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function revokeDelete(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        const policy = await policyFor(fixture, MANUAL_A);
        const revoked = await fixture.ctx.store.update({
            envelope: { ...policy, payload: { ...(policy.payload as object), visibility: 'private', grants: [] } },
            expectedSha: token(policy)!,
        });
        if (!revoked.success) throw new Error(JSON.stringify(revoked));
        const manualB = await fixture.ctx.store.get(MANUAL_B);
        if (!manualB) throw new Error('Missing second manual before delete');
        // Native delete through the store: only the declared access-policy
        // cascade applies; immutable revision records are never touched.
        const deleted = await fixture.ctx.store.delete({ recordId: MANUAL_B, actor: OWNER_B, expectedSha: token(manualB) });
        // HAS_DEPENDENTS guard: a declared non-cascade referrer must refuse.
        const refused = await fixture.ctx.store.delete({ recordId: MANUAL_A, actor: OWNER_A });
        await fixture.refresh();
        const policies = await fixture.ctx.store.list({ kind: 'access-policy' });
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, revoked: revoked.success, deleted,
            manualBGone: (await fixture.ctx.store.get(MANUAL_B)) === null,
            manualAIntact: Boolean(await fixture.ctx.store.get(MANUAL_A)),
            policyBCascadeGone: !policies.some(r => (r.payload as { resourceRef?: { id?: string } }).resourceRef?.id === MANUAL_B),
            deleteRefused: refused.success ? { success: true } : { success: false, error: refused.error, referrers: refused.referrers },
            counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function final(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        await fixture.refresh();
        const countsFirst = dbCounts(fixture);
        // Repeated rebuilds must not duplicate manifests, passages or FTS rows.
        await fixture.refresh();
        const countsSecond = dbCounts(fixture);
        const readerSearch = await withReadActor({ userId: READER }, () => fixture.service.search({ query: TOKEN_V1 }));
        const readerSearchV2 = await withReadActor({ userId: READER }, () => fixture.service.search({ query: TOKEN_V2 }));
        const staleCursor = await attempt(() => withReadActor({ userId: READER }, () => fixture.service.search({ query: TOKEN_V1, limit: 1, cursor: String(config.inputs!.seedCursor) })));
        const readerOldCitation = await attempt(() => withReadActor({ userId: READER }, () => fixture.service.readSource({ locator: config.inputs!.readerCitationLocator as never })));
        const ownerBOldCitation = await attempt(() => withReadActor({ userId: OWNER_B }, () => fixture.service.readSource({ locator: config.inputs!.ownerBCitationLocator as never })));
        const ownerBSearch = await withReadActor({ userId: OWNER_B }, () => fixture.service.search({ query: TOKEN_V1 }));
        const ownerACitation = await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator: config.inputs!.ownerACitationLocator as never }));
        // Cross-owner counterexample: OWNER_B holds a pin for MANUAL_A's
        // revision; identical bytes must never answer through another owner.
        const crossOwnerPin = await attempt(() => withReadActor({ userId: OWNER_B }, () => fixture.service.search({ query: TOKEN_V1, version: { mode: 'explicit', sourcePins: [config.inputs!.pinV1 as SourcePin] } })));
        // Direct readPin entry point after revocation/deletion: the surviving
        // owner keeps the exact pinned revision; revoked and unrelated actors
        // receive the same generic denial.
        const ownerAPinRead = await withReadActor({ userId: OWNER_A }, () => fixture.service.readPin({ pin: config.inputs!.pinV1 as SourcePin }));
        const readerPinRead = await attempt(() => withReadActor({ userId: READER }, () => fixture.service.readPin({ pin: config.inputs!.pinV1 as SourcePin })));
        const ownerBPinRead = await attempt(() => withReadActor({ userId: OWNER_B }, () => fixture.service.readPin({ pin: config.inputs!.pinV1 as SourcePin })));
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, countsFirst, countsSecond,
            readerSearch, readerSearchV2, staleCursor, readerOldCitation, ownerBOldCitation, ownerBSearch, ownerACitation, crossOwnerPin,
            ownerAPinRead, readerPinRead, ownerBPinRead,
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

/**
 * Counterexample chain isolating ACL invalidation from revision/deletion:
 * aclWarm seeds one manual whose bytes and revision never change, warms a
 * paginated search plus a readPin citation, then aclRevoke revokes only the
 * reader's ACL in a fresh process, then aclVerify reopens everything in a
 * third process. The old cursor and pin must be rejected or explicitly
 * unavailable for the revoked reader while the owner's pin stays exact.
 */
async function aclWarm(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        for (const user of [OWNER_A, READER, UNRELATED])
            await create(fixture.ctx, 'user', { kind: 'user', recordId: user, username: user.toLowerCase(), displayName: user, email: user + '@example.test', status: 'active' });
        const manualAcl = await create(fixture.ctx, 'vendor-pdf', manual(MANUAL_ACL, pagesAcl));
        await fixture.ctx.authorizationService.ensureOwnerPolicy(manualAcl, OWNER_A);
        const run = await create(fixture.ctx, 'run', { kind: 'run', recordId: RUN_HIST, title: 'Harborview gate question', status: 'planned' });
        await fixture.ctx.authorizationService.ensureOwnerPolicy(run, OWNER_A);
        const policy = await policyFor(fixture, MANUAL_ACL);
        const granted = await fixture.ctx.store.update({
            envelope: { ...policy, payload: { ...(policy.payload as object), visibility: 'shared', grants: [{ principalType: 'user', principalId: READER, role: 'viewer' }] } },
            expectedSha: token(policy)!,
        });
        if (!granted.success) throw new Error(JSON.stringify(granted));
        // Capture the current revision once; later processes never revise it.
        const revision = await new RecordRevisionService(fixture.ctx.store).capture(manualAcl, OWNER_A, 'research-use');
        const pin = pinOf(MANUAL_ACL, revision.recordId, manualAcl.payload);
        await fixture.refresh();
        const before = await fixture.ctx.repoAdapter.captureSnapshot!();
        // Warm a paginated search and a direct readPin citation as the reader.
        const readerFirst = await withReadActor({ userId: READER }, () => fixture.service.search({ query: TOKEN_ACL, limit: 1 }));
        const readerReadPin = await withReadActor({ userId: READER }, () => fixture.service.readPin({ pin }));
        // Warm a native historical capture from a synthetic chat question.
        const chat = new ChatTaskService(fixture.ctx, join(config.root, 'threads'));
        await chat.run(OWNER_A, HIST_QUESTION, 'run-workspace', { runId: run.recordId, journeyThread: { endpoint: 'event-editor', scope: run.recordId, threadId: 'iso-thread', messageId: 'iso-message-1', originRoute: '/runs/' + RUN_HIST } }, async () => ({ success: true, notes: ['Synthetic historical response'] }), () => { });
        await fixture.refresh();
        const { recovery } = await attachHistorical(fixture, config.root);
        const inventory = await withReadActor({ userId: OWNER_A }, () => recovery.inventory({ limit: 20 }));
        const item = inventory.items.find(entry => entry.kind === 'task' && entry.requests.some(request => request.text === HIST_QUESTION));
        if (!item) throw new Error('Historical chat task missing from inventory');
        const taskId = item.requests.find(request => request.text === HIST_QUESTION)!.taskId!;
        const migrated = await withReadActor({ userId: OWNER_A }, () => recovery.migrate({ limit: 20 }));
        const history = await withReadActor({ userId: OWNER_A }, () => recovery.history({ kind: 'task', conversationId: item.identity, taskId }));
        const historicalCitation = history.citations!.find(citation => citation.excerpt === HIST_QUESTION);
        if (!historicalCitation) throw new Error('Historical citation missing');
        const historicalRead = await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator: historicalCitation.locator }));
        const after = await fixture.ctx.repoAdapter.captureSnapshot!();
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, readsCreatedNoCommit: before.commit === after.commit,
            readerFirst, readerReadPin, pin, historicalCitation, historicalRead, migrated, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function aclRevoke(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        // Revoke only the reader's ACL. Source bytes and the captured revision
        // stay untouched; no deletion happens in this chain.
        const policy = await policyFor(fixture, MANUAL_ACL);
        const revoked = await fixture.ctx.store.update({
            envelope: { ...policy, payload: { ...(policy.payload as object), visibility: 'private', grants: [] } },
            expectedSha: token(policy)!,
        });
        if (!revoked.success) throw new Error(JSON.stringify(revoked));
        const before = await fixture.ctx.repoAdapter.captureSnapshot!();
        await fixture.refresh();
        const after = await fixture.ctx.repoAdapter.captureSnapshot!();
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, revoked: revoked.success, readsCreatedNoCommit: before.commit === after.commit, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function aclVerify(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        await fixture.refresh();
        const { recovery } = await attachHistorical(fixture, config.root);
        const before = await fixture.ctx.repoAdapter.captureSnapshot!();
        // Revoked reader: the warm cursor, a fresh search and the warm pin must
        // all be rejected or explicitly unavailable without content leakage.
        const readerStaleCursor = await attempt(() => withReadActor({ userId: READER }, () => fixture.service.search({ query: TOKEN_ACL, limit: 1, cursor: String(config.inputs!.seedCursor) })));
        const readerSearch = await withReadActor({ userId: READER }, () => fixture.service.search({ query: TOKEN_ACL }));
        const readerPin = await attempt(() => withReadActor({ userId: READER }, () => fixture.service.readPin({ pin: config.inputs!.pin as SourcePin })));
        const readerHistorical = await attempt(() => withReadActor({ userId: READER }, () => fixture.service.readSource({ locator: config.inputs!.historicalLocator as never })));
        // Unrelated actor: every path receives the same generic denial.
        const unrelatedSearch = await withReadActor({ userId: UNRELATED }, () => fixture.service.search({ query: TOKEN_ACL }));
        const unrelatedPin = await attempt(() => withReadActor({ userId: UNRELATED }, () => fixture.service.readPin({ pin: config.inputs!.pin as SourcePin })));
        const unrelatedHistorical = await attempt(() => withReadActor({ userId: UNRELATED }, () => fixture.service.readSource({ locator: config.inputs!.historicalLocator as never })));
        // Authorized owner: source bytes and revision unchanged, so the warm
        // search, the original pin and the historical capture all stay exact.
        const ownerSearch = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_ACL }));
        const ownerPin = await withReadActor({ userId: OWNER_A }, () => fixture.service.readPin({ pin: config.inputs!.pin as SourcePin }));
        const ownerHistorical = await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator: config.inputs!.historicalLocator as never }));
        const after = await fixture.ctx.repoAdapter.captureSnapshot!();
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, readsCreatedNoCommit: before.commit === after.commit,
            readerStaleCursor, readerSearch, readerPin, readerHistorical,
            unrelatedSearch, unrelatedPin, unrelatedHistorical,
            ownerSearch, ownerPin, ownerHistorical, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

/**
 * Cross-owner cursor-replay counterexample chain. replayWarm seeds byte-identical
 * twins under two owners, grants the reader the first manual only, captures a
 * pin and mints a paginated cursor as the granted reader. replayRevoke revokes
 * only that reader ACL. replayVerify replays the reader-minted cursor as the
 * twin owner and as an unrelated actor; both must be refused without content
 * leakage while the authorized owner's search, pin and historical citation
 * stay exact. The bytes and revision never change in this chain.
 */
async function replayWarm(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        for (const user of [OWNER_A, OWNER_B, READER, UNRELATED])
            await create(fixture.ctx, 'user', { kind: 'user', recordId: user, username: user.toLowerCase(), displayName: user, email: user + '@example.test', status: 'active' });
        // Byte-identical extracted text under a distinct record ID and owner.
        const manualReplay = await create(fixture.ctx, 'vendor-pdf', manual(MANUAL_REPLAY, pagesReplay));
        await fixture.ctx.authorizationService.ensureOwnerPolicy(manualReplay, OWNER_A);
        const twinReplay = await create(fixture.ctx, 'vendor-pdf', manual(TWIN_REPLAY, pagesReplay));
        await fixture.ctx.authorizationService.ensureOwnerPolicy(twinReplay, OWNER_B);
        // The reader is granted only the first manual, never the twin.
        const policy = await policyFor(fixture, MANUAL_REPLAY);
        const granted = await fixture.ctx.store.update({
            envelope: { ...policy, payload: { ...(policy.payload as object), visibility: 'shared', grants: [{ principalType: 'user', principalId: READER, role: 'viewer' }] } },
            expectedSha: token(policy)!,
        });
        if (!granted.success) throw new Error(JSON.stringify(granted));
        // Capture the current revision once; later processes never revise it.
        const revision = await new RecordRevisionService(fixture.ctx.store).capture(manualReplay, OWNER_A, 'research-use');
        const pin = pinOf(MANUAL_REPLAY, revision.recordId, manualReplay.payload);
        await fixture.refresh();
        const before = await fixture.ctx.repoAdapter.captureSnapshot!();
        // Mint a paginated cursor as the granted reader, and record the
        // authorized owner's baseline reads plus the twin owner's view.
        const readerFirst = await withReadActor({ userId: READER }, () => fixture.service.search({ query: TOKEN_REPLAY, limit: 1 }));
        if (!readerFirst.nextCursor) throw new Error('Reader cursor was not minted');
        const ownerSearch = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_REPLAY }));
        const ownerCitation = ownerSearch.hits.find(h => h.citation.locator.kind === 'record-commit' && h.citation.locator.recordId === MANUAL_REPLAY)!.citation;
        const ownerPinRead = await withReadActor({ userId: OWNER_A }, () => fixture.service.readPin({ pin }));
        const twinSearch = await withReadActor({ userId: OWNER_B }, () => fixture.service.search({ query: TOKEN_REPLAY }));
        // Pre-revocation historical read of the owner's committed citation, so
        // the verify process can compare the exact reopened citation identity.
        const ownerHistorical = await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator: ownerCitation.locator }));
        const after = await fixture.ctx.repoAdapter.captureSnapshot!();
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, readsCreatedNoCommit: before.commit === after.commit,
            readerFirst, ownerSearch, ownerCitation, ownerPinRead, twinSearch, ownerHistorical, pin, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function replayRevoke(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        // Revoke only the reader's ACL. Bytes, twin and revision stay untouched.
        const policy = await policyFor(fixture, MANUAL_REPLAY);
        const revoked = await fixture.ctx.store.update({
            envelope: { ...policy, payload: { ...(policy.payload as object), visibility: 'private', grants: [] } },
            expectedSha: token(policy)!,
        });
        if (!revoked.success) throw new Error(JSON.stringify(revoked));
        const before = await fixture.ctx.repoAdapter.captureSnapshot!();
        await fixture.refresh();
        const after = await fixture.ctx.repoAdapter.captureSnapshot!();
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, revoked: revoked.success, readsCreatedNoCommit: before.commit === after.commit,
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function replayVerify(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        const before = await fixture.ctx.repoAdapter.captureSnapshot!();
        await fixture.refresh();
        // The reader-minted cursor replayed by the twin owner and by an
        // unrelated actor: both must be refused without content leakage.
        const ownerReplay = await attempt(() => withReadActor({ userId: OWNER_B }, () => fixture.service.search({ query: TOKEN_REPLAY, limit: 1, cursor: String(config.inputs!.readerCursor) })));
        const unrelatedReplay = await attempt(() => withReadActor({ userId: UNRELATED }, () => fixture.service.search({ query: TOKEN_REPLAY, limit: 1, cursor: String(config.inputs!.readerCursor) })));
        // The reader-minted cursor replayed as the twin owner or unrelated actor must fail.
        const readerReplay = await attempt(() => withReadActor({ userId: READER }, () => fixture.service.search({ query: TOKEN_REPLAY, limit: 1, cursor: String(config.inputs!.readerCursor) })));
        // Revoked reader: fresh search sees nothing of the revoked manual.
        const readerSearch = await withReadActor({ userId: READER }, () => fixture.service.search({ query: TOKEN_REPLAY }));
        // Fresh twin-owner search after the revocation: only the twin manual,
        // never the revoked manual's record identity.
        const ownerBFreshSearch = await withReadActor({ userId: OWNER_B }, () => fixture.service.search({ query: TOKEN_REPLAY }));
        // Authorized owner: bytes and revision unchanged, so search, pin and
        // the pre-revocation historical citation all stay exact.
        const ownerSearch = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_REPLAY }));
        const ownerPinRead = await withReadActor({ userId: OWNER_A }, () => fixture.service.readPin({ pin: config.inputs!.pin as SourcePin }));
        const ownerHistorical = await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator: config.inputs!.ownerCitationLocator as never }));
        const after = await fixture.ctx.repoAdapter.captureSnapshot!();
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, readsCreatedNoCommit: before.commit === after.commit,
            ownerReplay, unrelatedReplay, readerReplay, readerSearch, ownerBFreshSearch, ownerSearch, ownerPinRead, ownerHistorical, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

/**
 * Actor-binding counterexample chain. actorWarm seeds one manual owned by
 * OWNER_A with an explicit viewer grant for OWNER_B, so both actors authorize
 * over the identical record set, captures a pin and both owners' saved
 * citations, and mints a paginated cursor as OWNER_A. actorReplay replays
 * that cursor as OWNER_B in a fresh process: the cursor context binds the
 * minting actor, so the replay must be refused without content leakage while
 * the minting actor's own replay still works and both owners' saved citations
 * stay exact. No ACL changes happen in this chain.
 */
async function actorWarm(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        for (const user of [OWNER_A, OWNER_B])
            await create(fixture.ctx, 'user', { kind: 'user', recordId: user, username: user.toLowerCase(), displayName: user, email: user + '@example.test', status: 'active' });
        const shared = await create(fixture.ctx, 'vendor-pdf', manual(MANUAL_SHARED, pagesActor));
        await fixture.ctx.authorizationService.ensureOwnerPolicy(shared, OWNER_A);
        // Grant OWNER_B viewer access: both actors now see the same record set.
        const policy = await policyFor(fixture, MANUAL_SHARED);
        const granted = await fixture.ctx.store.update({
            envelope: { ...policy, payload: { ...(policy.payload as object), visibility: 'shared', grants: [{ principalType: 'user', principalId: OWNER_B, role: 'viewer' }] } },
            expectedSha: token(policy)!,
        });
        if (!granted.success) throw new Error(JSON.stringify(granted));
        const revision = await new RecordRevisionService(fixture.ctx.store).capture(shared, OWNER_A, 'research-use');
        const pin = pinOf(MANUAL_SHARED, revision.recordId, shared.payload);
        await fixture.refresh();
        const before = await fixture.ctx.repoAdapter.captureSnapshot!();
        // Mint a paginated cursor as OWNER_A and record both owners' full
        // search views plus their saved citations of the committed locator.
        const ownerAFirst = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_ACTOR, limit: 1 }));
        if (!ownerAFirst.nextCursor) throw new Error('OWNER_A cursor was not minted');
        const ownerASearch = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_ACTOR }));
        const ownerBSearch = await withReadActor({ userId: OWNER_B }, () => fixture.service.search({ query: TOKEN_ACTOR }));
        const locator = ownerASearch.hits.find(h => h.citation.locator.kind === 'record-commit')!.citation.locator;
        const readA = await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator }));
        const readB = await withReadActor({ userId: OWNER_B }, () => fixture.service.readSource({ locator }));
        const after = await fixture.ctx.repoAdapter.captureSnapshot!();
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, readsCreatedNoCommit: before.commit === after.commit,
            ownerAFirst, ownerASearch, ownerBSearch, readA, readB, pin, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function actorReplay(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        const before = await fixture.ctx.repoAdapter.captureSnapshot!();
        await fixture.refresh();
        // Cross-owner replay: identical authorized record set, only the bound
        // actor differs. Must be refused without content leakage.
        const ownerBReplay = await attempt(() => withReadActor({ userId: OWNER_B }, () => fixture.service.search({ query: TOKEN_ACTOR, limit: 1, cursor: String(config.inputs!.actorCursor) })));
        // Control: the minting actor's own cursor replay still works, proving
        // the refusal above is actor binding and not global invalidation.
        const ownerAReplay = await attempt(() => withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_ACTOR, limit: 1, cursor: String(config.inputs!.actorCursor) })));
        // Both owners' saved citations reopen exact in this fresh process.
        const ownerARead = await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator: config.inputs!.readALocator as never }));
        const ownerBRead = await withReadActor({ userId: OWNER_B }, () => fixture.service.readSource({ locator: config.inputs!.readBLocator as never }));
        const ownerAFresh = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_ACTOR }));
        const ownerBFresh = await withReadActor({ userId: OWNER_B }, () => fixture.service.search({ query: TOKEN_ACTOR }));
        const after = await fixture.ctx.repoAdapter.captureSnapshot!();
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, readsCreatedNoCommit: before.commit === after.commit,
            ownerBReplay, ownerAReplay, ownerARead, ownerBRead, ownerAFresh, ownerBFresh, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

/**
 * Membership-change counterexample chain. setWarm seeds one manual owned by
 * OWNER_A (no second owner yet), captures a pin and a saved citation, and
 * mints a paginated cursor as OWNER_A. setGrant grants OWNER_B viewer access
 * to the same bytes, changing the authorized record set. setReplay replays the
 * minted cursor as the same OWNER_A: the cursor context binds the authorized
 * record set, so it must be refused without content leakage while the prior
 * pin and saved citation stay exact for both owners.
 */
const extra = 'VPDF-ISOLATION-EXTRA';
async function setWarm(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        for (const user of [OWNER_A, OWNER_B])
            await create(fixture.ctx, 'user', { kind: 'user', recordId: user, username: user.toLowerCase(), displayName: user, email: user + '@example.test', status: 'active' });
        const other = await create(fixture.ctx, 'vendor-pdf', manual(extra, pagesSet));
        await fixture.ctx.authorizationService.ensureOwnerPolicy(other, OWNER_B);
        const manualSet = await create(fixture.ctx, 'vendor-pdf', manual(MANUAL_SET, pagesSet));
        await fixture.ctx.authorizationService.ensureOwnerPolicy(manualSet, OWNER_A);
        const revision = await new RecordRevisionService(fixture.ctx.store).capture(manualSet, OWNER_A, 'research-use');
        const pin = pinOf(MANUAL_SET, revision.recordId, manualSet.payload);
        await fixture.refresh();
        const before = await fixture.ctx.repoAdapter.captureSnapshot!();
        // Mint a paginated cursor as OWNER_A before any second owner is granted.
        if ((await fixture.reads.view({userId: OWNER_A})).ids.has(extra)) throw Error('Unexpected pre-grant access');
        const ownerAFirst = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_SET, scope: {recordIds:[MANUAL_SET]}, limit: 1 }));
        if (!ownerAFirst.nextCursor) throw new Error('OWNER_A cursor was not minted');
        const locator = ownerAFirst.hits.find(h => h.citation.locator.kind === 'record-commit')!.citation.locator;
        const pinRead = await withReadActor({ userId: OWNER_A }, () => fixture.service.readPin({ pin }));
        const savedCitation = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_SET, scope: {recordIds:[MANUAL_SET]} })).then(s => s.hits.find(h => h.citation.locator.kind === 'record-commit')!.citation);
        // readSource baseline of the saved locator: the replay process compares
        // its reopened citation against this exact baseline.
        const savedRead = await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator }));
        const after = await fixture.ctx.repoAdapter.captureSnapshot!();
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, readsCreatedNoCommit: before.commit === after.commit,
            ownerAFirst, pin, pinRead, savedCitation, savedRead, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function setGrant(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        // Grant OWNER_B viewer access to the same bytes. No revision, no
        // deletion: only the authorized record set changes.
        const policy = await policyFor(fixture, MANUAL_SET);
        const granted = await fixture.ctx.store.update({
            envelope: { ...policy, payload: { ...(policy.payload as object), visibility: 'shared', grants: [{ principalType: 'user', principalId: OWNER_B, role: 'viewer' }] } },
            expectedSha: token(policy)!,
        });
        if (!granted.success) throw new Error(JSON.stringify(granted));
        const other = await policyFor(fixture, extra);
        const added = await fixture.ctx.store.update({
            envelope: { ...other, payload: { ...(other.payload as object), visibility: 'shared', grants: [{ principalType: 'user', principalId: OWNER_A, role: 'viewer' }] } },
            expectedSha: token(other)!,
        });
        if (!added.success) throw Error('Second grant failed');
        await fixture.refresh();
        await writeFile(config.result, JSON.stringify({ ok: true, pid: process.pid, granted: granted.success }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

async function setReplay(config: WorkerConfig) {
    const fixture = await retrievalFixture(config.root);
    try {
        const before = await fixture.ctx.repoAdapter.captureSnapshot!();
        await fixture.refresh();
        // Hold commit, scope, selected keys and generation constant. Mint with
        // exactly the newly granted ID hidden, then restore the actual ACL.
        const view = fixture.reads.view.bind(fixture.reads);
        if (!(await view({userId: OWNER_A})).ids.has(extra)) throw Error('Grant invisible');
        const page = (cursor?: string) => withReadActor({ userId: OWNER_A }, () =>
            fixture.service.search({query:TOKEN_SET, scope:{recordIds:[MANUAL_SET]}, limit:1, ...(cursor ? {cursor} : {})}));
        fixture.reads.view = async actor => {
            const current = await view(actor);
            const ids = new Set(current.ids);
            ids.delete(extra);
            return {...current, ids};
        };
        const cursor = (await page()).nextCursor;
        if (!cursor || !(await page(cursor)).hits.length) throw Error('Control cursor failed');
        fixture.reads.view = view;
        const changed = await attempt(() => page(cursor));
        if (changed.ok || !/cursor/i.test(changed.message)) throw Error('Membership-only change accepted');
        // Same actor, identical bytes, changed record set: the minted cursor
        // must be refused. Observe the denial instead of dying on it.
        const ownerAReplay = await attempt(() => withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_SET, scope: {recordIds:[MANUAL_SET]}, limit: 1, cursor: String(config.inputs!.actorCursor) })));
        // The prior pin and saved citation stay exact for the minting owner.
        const ownerPin = await withReadActor({ userId: OWNER_A }, () => fixture.service.readPin({ pin: config.inputs!.pin as SourcePin }));
        const savedReopen = await withReadActor({ userId: OWNER_A }, () => fixture.service.readSource({ locator: config.inputs!.savedLocator as never }));
        const ownerASearch = await withReadActor({ userId: OWNER_A }, () => fixture.service.search({ query: TOKEN_SET, scope: {recordIds:[MANUAL_SET]} }));
        // The newly granted owner sees the identical bytes.
        const ownerBFresh = await withReadActor({ userId: OWNER_B }, () => fixture.service.search({ query: TOKEN_SET, scope: {recordIds:[MANUAL_SET]} }));
        const after = await fixture.ctx.repoAdapter.captureSnapshot!();
        await writeFile(config.result, JSON.stringify({
            ok: true, pid: process.pid, readsCreatedNoCommit: before.commit === after.commit,
            ownerAReplay, ownerPin, savedReopen, ownerASearch, ownerBFresh, counts: dbCounts(fixture),
        }));
    }
    catch (error) {
        await writeFile(config.result, JSON.stringify({ ok: false, message: (error as Error).message }));
        throw error;
    }
    finally { await fixture.close(); }
}

const scenarios: Record<string, (config: WorkerConfig) => Promise<void>> = { seed, verify, revise, revokeDelete, final, aclWarm, aclRevoke, aclVerify, replayWarm, replayRevoke, replayVerify, actorWarm, actorReplay, setWarm, setGrant, setReplay };

it.skipIf(!input)('runs the disposable persistence isolation worker', async () => {
    const config = JSON.parse(input!) as WorkerConfig;
    const scenario = scenarios[config.scenario];
    if (!scenario) throw new Error(`Unknown persistence isolation scenario ${config.scenario}`);
    await scenario(config);
}, 240000);
