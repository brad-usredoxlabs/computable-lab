import { describe, it, expect, vi } from 'vitest';
import { join } from 'node:path';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';

/**
 * Night-coverage contract check: when one manual is pending (saved but not yet
 * passage-indexed) or exceeds the per-source ceiling, scoped searches must REFUSE
 * with an honest diagnostic gap — a zero-hit result may never be reported as
 * `complete`, because that would be an unsupported absence claim. Each scenario
 * compares the complete and partial searches before and after recovery:
 *
 * - pending manual: `index-not-current` gap, partial, zero hits BEFORE recovery;
 *   the SAME request returns `complete` with a token hit AFTER `refresh()`;
 * - ceiling-exceeding manual: `budget-exceeded` gap, partial, zero hits, and the
 *   oversized body is never opened; an explicit `rebuild()` recovery attempt must
 *   NOT flip the permanent deterministic failure into a `complete` claim;
 * - a fully indexed control manual answers `complete` with hits before and after
 *   recovery, proving the harness can produce complete results (the partial
 *   results above are honest, not incidental) and that recovery does not regress
 *   healthy sources.
 *
 * Fixtures are two fictional manuals (printer/camera vendor-pdf records) plus one
 * controlled-copy service manual whose canonical body exceeds the default
 * per-source ceiling. All data is deterministic and in-process; no network, no
 * inference, no randomness.
 */
const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);
const PRINTER_ID = 'VPDF-NIGHT-PRINTER';
const PRINTER_TOKEN = 'NIGHT-PRN-7Q42K';
const CAMERA_ID = 'VPDF-NIGHT-CAM-9M17D';
const CAMERA_TOKEN = 'NIGHT-CAM-9M17D';
const OVERSIZED_ID = 'DOC-NIGHT-FAX-6P24Q';
const manual = (recordId: string, title: string, pages: Array<{ pageNumber: number; text: string }>) => ({
    kind: 'vendor-pdf', recordId, title, state: 'extracted',
    source: { engine: 'upload', url: `https://example.test/${recordId}.pdf`, ingestedAt: '2026-01-01T00:00:00.000Z' },
    extractedText: pages,
});
const printerPages = [
    { pageNumber: 1, text: `NightPress 4000 printer manual. Calibration token ${PRINTER_TOKEN}.` },
    { pageNumber: 2, text: `Replace the waste pad before the ${PRINTER_TOKEN} service window closes.` },
];
const cameraPages = [
    { pageNumber: 1, text: `NightCam 900 camera manual. Pairing token ${CAMERA_TOKEN}.` },
    { pageNumber: 2, text: `Store the sensor cap away from any ${CAMERA_TOKEN} magnet.` },
];
async function saveManual(f: Awaited<ReturnType<typeof fixture>>, recordId: string, title: string, pages: Array<{ pageNumber: number; text: string }>) {
    await create(f.ctx, 'vendor-pdf', manual(recordId, title, pages));
    await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get(recordId))!, 'USR-CONTRACT');
}
const ownedRecordIdOf = (citation: { locator: { kind: string, recordId?: string, ref?: { id: string } } }) => citation.locator.kind === 'record' ? citation.locator.ref?.id : citation.locator.recordId;

describe('night coverage: refusal vs unsupported absence claims around pending and ceiling-exceeding manuals', () => {
    it('refuses a pending manual as partial index-not-current, never as a complete absence, and completes after recovery', async () => {
        const f = await fixture();
        try {
            // The control manual is fully indexed first: scoped searches against it
            // must be complete with hits both before and after the pending-manual
            // recovery below.
            await saveManual(f, PRINTER_ID, 'NightPress 4000 printer manual', printerPages);
            await f.refresh();
            const controlRequest = { query: PRINTER_TOKEN, scope: { recordIds: [PRINTER_ID] } };
            const controlBefore = await asOwner(() => f.service.search(controlRequest));
            expect(controlBefore.completeness).toBe('complete');
            expect(controlBefore.hits.length).toBeGreaterThan(0);
            expect(controlBefore.hits.every(h => ownedRecordIdOf(h.citation) === PRINTER_ID)).toBe(true);

            // The camera manual is saved and authorized but NOT passage-indexed:
            // only the metadata projection is refreshed, never service.rebuild().
            await saveManual(f, CAMERA_ID, 'NightCam 900 camera manual', cameraPages);
            await f.metadata.rebuild(join(f.root, 'empty'));

            // Before recovery: the pending manual must be refused honestly. A
            // zero-hit scoped search over it is NOT a complete result.
            const pendingRequest = { query: CAMERA_TOKEN, scope: { recordIds: [CAMERA_ID] } };
            const pending = await asOwner(() => f.service.search(pendingRequest));
            expect(pending.completeness).toBe('partial');
            expect(pending.completeness).not.toBe('complete');
            expect(pending.gaps.some(g => g.diagnostic.code === 'index-not-current')).toBe(true);
            expect(pending.hits).toEqual([]);

            // Recovery: the full refresh indexes the pending manual. The SAME
            // request object now yields a complete result with a real hit.
            await f.refresh();
            const recovered = await asOwner(() => f.service.search(pendingRequest));
            expect(recovered.completeness).toBe('complete');
            expect(recovered.gaps).toEqual([]);
            const hit = recovered.hits.find(h => ownedRecordIdOf(h.citation) === CAMERA_ID && h.citation.excerpt.includes(CAMERA_TOKEN));
            expect(hit, 'the pending manual must yield a token hit after recovery').toBeTruthy();
            expect(['record-commit', 'record']).toContain(hit!.citation.locator.kind);

            // The control manual stays complete after recovery (no regression).
            const controlAfter = await asOwner(() => f.service.search(controlRequest));
            expect(controlAfter.completeness).toBe('complete');
            expect(controlAfter.hits.length).toBeGreaterThan(0);
        }
        finally {
            await f.close();
        }
    }, 90000);

    it('refuses a ceiling-exceeding manual as partial budget-exceeded without opening the oversized body, and a rebuild recovery attempt never flips it to complete', async () => {
        const f = await fixture();
        try {
            // Fictional service manual whose canonical body exceeds the default
            // per-source ceiling (policy.maxSourceBytes, 1 MiB in the active
            // policy). Same shape as the established bounded-indexing oversized
            // fixtures; the vendor-pdf manuals above cover the manual corpus.
            await create(f.ctx, 'controlled-document', { kind: 'controlled-document', id: OVERSIZED_ID, title: 'NightFax 900 service manual (controlled copy)', state: 'draft', lifecycleId: 'document-controlled-signing', body: 'x'.repeat(f.service.policy.maxSourceBytes + 1) });
            await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get(OVERSIZED_ID))!, 'USR-CONTRACT');
            // Make the record visible to the read view WITHOUT indexing it yet.
            await f.metadata.rebuild(join(f.root, 'empty'));
            const entry = (await f.metadata.query({})).find(e => e.recordId === OVERSIZED_ID)!;
            // The oversized body must never be opened: the canonical size check
            // rejects the source from the committed header alone.
            const original = f.ctx.repoAdapter.getFile.bind(f.ctx.repoAdapter);
            const get = vi.spyOn(f.ctx.repoAdapter, 'getFile').mockImplementation(async (path, snapshot) => {
                if (path === entry.path)
                    throw new Error('Oversized source body must not be opened');
                return original(path, snapshot);
            });
            const oversizedRequest = { query: 'x', scope: { recordIds: [OVERSIZED_ID] } };
            // Before the first indexing attempt the source is simply not covered:
            // the refusal is partial index-not-current, never a complete absence.
            const unindexed = await asOwner(() => f.service.search(oversizedRequest));
            expect(unindexed.completeness).toBe('partial');
            expect(unindexed.gaps.some(g => g.diagnostic.code === 'index-not-current')).toBe(true);
            expect(unindexed.hits).toEqual([]);
            // The rebuild attempt fails the source deterministically at the
            // canonical ceiling (header size check, before any body read).
            await f.service.rebuild();
            expect(get.mock.calls.some(([path]) => path === entry.path)).toBe(false);
            const failed = await asOwner(() => f.service.search(oversizedRequest));
            expect(failed.completeness).toBe('partial');
            expect(failed.completeness).not.toBe('complete');
            expect(failed.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
            expect(failed.hits).toEqual([]);
            // Recovery attempt: a second explicit rebuild re-tries the failed
            // source. The deterministic ceiling failure must stay a permanent
            // partial refusal — it may never become a complete (absence) claim.
            await f.service.rebuild();
            const after = await asOwner(() => f.service.search(oversizedRequest));
            expect(after.completeness).toBe('partial');
            expect(after.completeness).not.toBe('complete');
            expect(after.gaps.some(g => g.diagnostic.code === 'budget-exceeded')).toBe(true);
            expect(after.hits).toEqual([]);
            expect(get.mock.calls.some(([path]) => path === entry.path)).toBe(false);
        }
        finally {
            await f.close();
        }
    }, 90000);
});