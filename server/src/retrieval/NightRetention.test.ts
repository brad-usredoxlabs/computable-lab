/**
 * Night retention: evidence annotations (v1 record pins and saved citations)
 * must survive a store close/reopen and stay bound to the correct original
 * revision (v1), never to the later v2 revision.
 *
 * WHAT THIS PROVES — PERSISTENCE ONLY, NOT COMPREHENSION.
 * The assertions below are hard-equality checks on stored bytes and record
 * identity: the pinned v1 excerpt is byte-exact, the pin locator still binds
 * the v1 `revisionRef.id` and `contentHash`, the page anchor keeps its
 * original page number with the exact `textHash` of the v1 page text, and
 * superseded v1 text is absent from the current index. That is evidence that
 * the durable store persisted the annotations and their original revision
 * binding across a reopen. Nothing here measures or claims comprehension:
 * no inference, no LLM, no semantic evaluation is invoked anywhere in this
 * file, and the comprehension benchmarks
 * (`server/src/benchmark/comprehension.ts`, `.../retention.ts`) are
 * untouched and out of scope. Passing this file says "the bytes and their
 * revision association survived"; it says nothing about whether any reader
 * understands the content.
 *
 * SCOPE NOTE — REOPEN MECHANISM.
 * Following the PersistenceIsolation pattern, the reopen here is a same-process
 * `fixture.close()` followed by `retrievalFixture(existingRoot)` on the same
 * disposable root, mirroring the fresh-service construction used by
 * PersistenceIsolationProcess.test.ts. Per the PersistenceIsolation header,
 * same-process close/reopen is NOT treated as cross-OS-process persistence;
 * the genuine cross-process proof lives in that suite. This file therefore
 * proves durable-root reopen persistence, and the limitation is repeated in
 * NightRetention.md.
 *
 * All content is generated synthetic text for fictional printer and camera
 * manuals. No external services, no live data, no network calls, no commits.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create } from '../contracts/recordHarness.js';
import { retrievalFixture } from './retrievalFixture.js';
import { withReadActor } from '../security/SourceReadService.js';
import { RecordRevisionService, contentHash, token } from '../revisions/RecordRevisionService.js';
import { textHash } from './PassageAdapters.js';
import type { Anchor, Citation, SourcePin } from './types.js';

const OWNER = 'USR-NIGHT-OWNER';

/** Fictional printer manual: v1 token PR7XQ is superseded by v2 token P9K2W. */
const MANUAL_PRT = 'VPDF-NIGHT-PRT';
const TOKEN_PRT_V1 = 'PR7XQ';
const TOKEN_PRT_V2 = 'P9K2W';
const pagesPrtV1 = [
    { pageNumber: 1, text: 'Nightfall laser printer manual, edition one. Clear the PR7XQ paper path before powering on.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'The maintenance drawer holds the PR7XQ tonal cartridge. Never force the fuser.' },
];
const pagesPrtV2 = [
    { pageNumber: 1, text: 'Nightfall laser printer manual, edition two. Clear the P9K2W paper path before powering on.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'The maintenance drawer holds the P9K2W tonal cartridge. Never force the fuser.' },
];

/** Fictional camera manual: v1 token C4M9Z is superseded by v2 token Z6T3Q. */
const MANUAL_CAM = 'VPDF-NIGHT-CAM';
const TOKEN_CAM_V1 = 'C4M9Z';
const TOKEN_CAM_V2 = 'Z6T3Q';
const pagesCamV1 = [
    { pageNumber: 1, text: 'Nightwatch field camera manual, edition one. Seat the C4M9Z shutter plate level.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Store the C4M9Z lens caps with the body. Wipe the sensor only in dry air.' },
];
const pagesCamV2 = [
    { pageNumber: 1, text: 'Nightwatch field camera manual, edition two. Seat the Z6T3Q shutter plate level.' },
    { pageNumber: 2, text: '' },
    { pageNumber: 3, text: 'Store the Z6T3Q lens caps with the body. Wipe the sensor only in dry air.' },
];

const manual = (recordId: string, title: string, pages: Array<{ pageNumber: number; text: string }>) => ({
    kind: 'vendor-pdf',
    recordId,
    title,
    state: 'ingested',
    source: { engine: 'upload', url: 'https://fixture.invalid/night-manual.pdf', ingestedAt: '2026-01-01T00:00:00Z' },
    extractedText: pages,
});

const pinOf = (recordId: string, revisionRecordId: string, payload: Record<string, unknown>): SourcePin => ({
    kind: 'record', type: 'vendor-pdf', id: recordId,
    revisionRef: { kind: 'record', type: 'record-revision', id: revisionRecordId },
    contentHash: contentHash(payload),
});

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

/** The record-commit locator of the manual's page hits, as saved evidence. */
const savedCommitCitation = (search: { hits: Citation[] }, recordId: string): Citation => {
    const hit = search.hits.find(h => h.citation.locator.kind === 'record-commit' && h.citation.locator.recordId === recordId);
    if (!hit) throw new Error(`Missing saved record-commit citation for ${recordId}`);
    return hit.citation;
};

const evidenceDir = existsSync('/run/fleet/evidence') ? '/run/fleet/evidence' : tmpdir();
const root = mkdtempSync(join(evidenceDir, 'cl-night-retention-'));

afterAll(async () => { await rm(root, { recursive: true, force: true }); });

/** Baseline captured before any revision, reused for byte-exact reopen checks. */
interface ChainBaseline {
    pinV1Prt: SourcePin; pinV1Cam: SourcePin;
    pinReadPrtV1: Citation; pinReadCamV1: Citation;
    savedPrt: Citation; savedCam: Citation;
    savedReadPrt: Citation; savedReadCam: Citation;
    counts: ReturnType<typeof dbCounts>;
}
const baseline = {} as ChainBaseline;
let revisionV2PrtId = '';
let revisionV2CamId = '';
let pinV2Prt: SourcePin | undefined;
let pinV2Cam: SourcePin | undefined;

describe('night retention: evidence annotations survive reopen bound to the original revision', () => {
    it('seeds fictional printer and camera manuals, captures v1 pins and saved citations, then closes the store', async () => {
        const fixture = await retrievalFixture(root);
        try {
            await create(fixture.ctx, 'user', { kind: 'user', recordId: OWNER, username: OWNER.toLowerCase(), displayName: OWNER, email: OWNER + '@example.test', status: 'active' });
            const manualPrt = await create(fixture.ctx, 'vendor-pdf', manual(MANUAL_PRT, 'Nightfall printer manual', pagesPrtV1));
            await fixture.ctx.authorizationService.ensureOwnerPolicy(manualPrt, OWNER);
            const manualCam = await create(fixture.ctx, 'vendor-pdf', manual(MANUAL_CAM, 'Nightwatch camera manual', pagesCamV1));
            await fixture.ctx.authorizationService.ensureOwnerPolicy(manualCam, OWNER);
            // Capture the v1 revision of each manual: these revisions are the
            // originals the evidence annotations must stay bound to.
            const revisionPrt = await new RecordRevisionService(fixture.ctx.store).capture(manualPrt, OWNER, 'research-use');
            const revisionCam = await new RecordRevisionService(fixture.ctx.store).capture(manualCam, OWNER, 'research-use');
            const pinV1Prt = pinOf(MANUAL_PRT, revisionPrt.recordId, manualPrt.payload);
            const pinV1Cam = pinOf(MANUAL_CAM, revisionCam.recordId, manualCam.payload);
            await fixture.refresh();

            // Warm the evidence annotations as the owner: current pin reads and
            // saved record-commit citations of the v1 committed locator.
            const pinReadPrtV1 = await withReadActor({ userId: OWNER }, () => fixture.service.readPin({ pin: pinV1Prt }));
            const pinReadCamV1 = await withReadActor({ userId: OWNER }, () => fixture.service.readPin({ pin: pinV1Cam }));
            // Pre-revision pins must resolve in the current bucket.
            expect(pinReadPrtV1.sourceState).toBe('current');
            expect(pinReadCamV1.sourceState).toBe('current');
            expect(pinReadPrtV1.excerpt).toBe(pagesPrtV1[0]!.text);
            expect(pinReadCamV1.excerpt).toBe(pagesCamV1[0]!.text);

            const searchPrt = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_PRT_V1 }));
            const searchCam = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_CAM_V1 }));
            const savedPrt = savedCommitCitation(searchPrt, MANUAL_PRT);
            const savedCam = savedCommitCitation(searchCam, MANUAL_CAM);
            const savedReadPrt = await withReadActor({ userId: OWNER }, () => fixture.service.readSource({ locator: savedPrt.locator }));
            const savedReadCam = await withReadActor({ userId: OWNER }, () => fixture.service.readSource({ locator: savedCam.locator }));
            expect(savedReadPrt.sourceState).toBe('current');
            expect(savedReadCam.sourceState).toBe('current');

            // Every expected value below is derived from these generated
            // constants; any divergence fails through exact equality.
            const counts = dbCounts(fixture);
            expect(counts.current).toBe(2);
            expect(counts.orphanFts).toBe(0);
            expect(counts.jobs).toBe(0);
            Object.assign(baseline, { pinV1Prt, pinV1Cam, pinReadPrtV1, pinReadCamV1, savedPrt, savedCam, savedReadPrt, savedReadCam, counts });
        }
        finally { await fixture.close(); }
    }, 240000);

    it('revises both manuals to v2 bytes and captures v2 revisions so a wrong binding becomes falsifiable', async () => {
        const fixture = await retrievalFixture(root);
        try {
            const docPrt = await fixture.ctx.store.get(MANUAL_PRT);
            if (!docPrt) throw new Error('Missing seeded printer manual');
            const updatedPrt = await fixture.ctx.store.update({ envelope: { ...docPrt, payload: manual(MANUAL_PRT, 'Nightfall printer manual', pagesPrtV2) }, expectedSha: token(docPrt)! });
            if (!updatedPrt.success) throw new Error(JSON.stringify(updatedPrt));
            const revision2Prt = await new RecordRevisionService(fixture.ctx.store).capture(updatedPrt.envelope ?? docPrt, OWNER, 'research-use');
            revisionV2PrtId = revision2Prt.recordId;
            pinV2Prt = pinOf(MANUAL_PRT, revision2Prt.recordId, (updatedPrt.envelope ?? docPrt).payload);

            const docCam = await fixture.ctx.store.get(MANUAL_CAM);
            if (!docCam) throw new Error('Missing seeded camera manual');
            const updatedCam = await fixture.ctx.store.update({ envelope: { ...docCam, payload: manual(MANUAL_CAM, 'Nightwatch camera manual', pagesCamV2) }, expectedSha: token(docCam)! });
            if (!updatedCam.success) throw new Error(JSON.stringify(updatedCam));
            const revision2Cam = await new RecordRevisionService(fixture.ctx.store).capture(updatedCam.envelope ?? docCam, OWNER, 'research-use');
            revisionV2CamId = revision2Cam.recordId;
            pinV2Cam = pinOf(MANUAL_CAM, revision2Cam.recordId, (updatedCam.envelope ?? docCam).payload);

            // The v1 and v2 revisions must be distinct record ids, otherwise a
            // wrong binding could not be distinguished from the right one.
            expect(revisionV2PrtId).not.toBe(baseline.pinV1Prt.revisionRef.id);
            expect(revisionV2CamId).not.toBe(baseline.pinV1Cam.revisionRef.id);

            await fixture.refresh();
            // In-process confirmation that the revision really took effect:
            // the current index answers only the v2 tokens now.
            const currentPrt = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_PRT_V1 }));
            const currentCam = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_CAM_V1 }));
            expect(currentPrt.hits).toEqual([]);
            expect(currentCam.hits).toEqual([]);
        }
        finally { await fixture.close(); }
    }, 240000);

    it('reopens on the same durable root: v1 pins resolve historical, byte-exact and bound to the v1 revision identity for both fixtures', async () => {
        // Fresh native services over the same durable root: the reopen under test.
        const fixture = await retrievalFixture(root);
        try {
            for (const [recordId, pinV1, pinRead, pagesV1, tokenV1, tokenV2, revisionV2Id, pinV2] of [
                [MANUAL_PRT, baseline.pinV1Prt, baseline.pinReadPrtV1, pagesPrtV1, TOKEN_PRT_V1, TOKEN_PRT_V2, revisionV2PrtId, pinV2Prt],
                [MANUAL_CAM, baseline.pinV1Cam, baseline.pinReadCamV1, pagesCamV1, TOKEN_CAM_V1, TOKEN_CAM_V2, revisionV2CamId, pinV2Cam],
            ] as const) {
                // The v1 evidence pin survives the reopen and resolves in the
                // historical bucket, never rebound to the current revision.
                const read = await withReadActor({ userId: OWNER }, () => fixture.service.readPin({ pin: pinV1 }));
                expect(read.sourceState).toBe('historical');
                expect(read.capturedState).toBe('current');
                // Byte-exact v1 excerpt: the original annotation text, and
                // provably NOT the v2 bytes of the same manual.
                expect(read.excerpt).toBe(pagesV1[0]!.text);
                expect(read.excerpt).toContain(tokenV1);
                expect(read.excerpt).not.toContain(tokenV2);
                // Complete pinned locator identity: record, original v1
                // revisionRef, v1 content hash, page anchor and text hash.
                if (read.locator.kind !== 'record') throw new Error('Expected a record pin locator');
                expect(read.locator.ref.id).toBe(recordId);
                expect(read.locator.ref.revisionRef.id).toBe(pinV1.revisionRef.id);
                expect(read.locator.ref.revisionRef.id).not.toBe(revisionV2Id);
                expect(read.locator.ref.contentHash).toBe(pinV1.contentHash);
                expect(read.locator.ref.contentHash).not.toBe(pinV2!.contentHash);
                expect((read.locator.anchor as Anchor).kind).toBe('page');
                expect((read.locator.anchor as Anchor).pageNumber).toBe(1);
                expect(read.locator.textHash).toBe(textHash(pagesV1[0]!.text));
                // Identity stays byte-exact with the pre-revision pin read.
                expect(read.id).toBe(pinRead.id);
                expect(read.excerpt).toBe(pinRead.excerpt);
                expect(read.locator).toEqual(pinRead.locator);
            }

            // The saved v1 citations (evidence annotations) reopen as explicit
            // historical reads: identity stays byte-exact with the pre-revision
            // baseline while the lifecycle transitions current→historical.
            const savedReopenPrt = await withReadActor({ userId: OWNER }, () => fixture.service.readSource({ locator: baseline.savedPrt.locator }));
            const savedReopenCam = await withReadActor({ userId: OWNER }, () => fixture.service.readSource({ locator: baseline.savedCam.locator }));
            for (const [reopen, pre, tokenV1, tokenV2] of [
                [savedReopenPrt, baseline.savedReadPrt, TOKEN_PRT_V1, TOKEN_PRT_V2],
                [savedReopenCam, baseline.savedReadCam, TOKEN_CAM_V1, TOKEN_CAM_V2],
            ] as const) {
                expect(reopen.id).toBe(pre.id);
                expect(reopen.excerpt).toBe(pre.excerpt);
                expect(reopen.locator).toEqual(pre.locator);
                expect(reopen.sourceState).toBe('historical');
                expect(reopen.capturedState).toBe('current');
                expect(reopen.excerpt).toContain(tokenV1);
                expect(reopen.excerpt).not.toContain(tokenV2);
            }

            // Counterexample: a current-binding expectation must fail. The
            // superseded v1 text is absent from the current index, so any
            // assertion that the annotations still bind to current content —
            // or to the v2 revision — would be falsified here.
            const currentSearchPrtV1 = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_PRT_V1 }));
            const currentSearchCamV1 = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_CAM_V1 }));
            expect(currentSearchPrtV1.hits).toEqual([]);
            expect(currentSearchCamV1.hits).toEqual([]);
            expect(JSON.stringify(currentSearchPrtV1)).not.toContain(TOKEN_PRT_V1);
            expect(JSON.stringify(currentSearchCamV1)).not.toContain(TOKEN_CAM_V1);
            // The current search answers only v2 content.
            const currentSearchPrtV2 = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_PRT_V2 }));
            const currentSearchCamV2 = await withReadActor({ userId: OWNER }, () => fixture.service.search({ query: TOKEN_CAM_V2 }));
            expect(currentSearchPrtV2.hits.length).toBeGreaterThan(0);
            expect(currentSearchCamV2.hits.length).toBeGreaterThan(0);
            expect(currentSearchPrtV2.hits.every(h => h.citation.excerpt.includes(TOKEN_PRT_V2) && !h.citation.excerpt.includes(TOKEN_PRT_V1))).toBe(true);
            expect(currentSearchCamV2.hits.every(h => h.citation.excerpt.includes(TOKEN_CAM_V2) && !h.citation.excerpt.includes(TOKEN_CAM_V1))).toBe(true);
            for (const hit of currentSearchPrtV2.hits) {
                if (hit.citation.locator.kind !== 'record-commit') throw new Error('Expected a record-commit locator');
                expect(hit.citation.locator.recordId).toBe(MANUAL_PRT);
            }
            for (const hit of currentSearchCamV2.hits) {
                if (hit.citation.locator.kind !== 'record-commit') throw new Error('Expected a record-commit locator');
                expect(hit.citation.locator.recordId).toBe(MANUAL_CAM);
            }

            // Repeated rebuilds after reopen add no duplicates; index counts
            // stay stable and orphan-free.
            const countsFirst = dbCounts(fixture);
            await fixture.refresh();
            const countsSecond = dbCounts(fixture);
            expect(countsSecond).toEqual(countsFirst);
            expect(countsSecond.orphanFts).toBe(0);
            expect(countsSecond.jobs).toBe(0);
            expect(countsSecond.current).toBe(2);
            expect(countsSecond.distinctManifestRecords).toBe(2);
        }
        finally { await fixture.close(); }
    }, 240000);
});