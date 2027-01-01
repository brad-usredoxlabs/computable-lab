/**
 * RecallCoverage independent hypothesis tests.
 *
 * Question under test: can an incomplete index, revoked access, historical
 * revisions or an empty authorized result set produce (a) a misleading
 * ABSENCE claim — a `complete` result with no gaps over a corpus that was not
 * fully searchable — or (b) UNAUTHORIZED suggestions — hits, citations,
 * connection targets, resolver fallbacks or cursor context that leak a record
 * the actor may not read?
 *
 * The honesty contract is structural, not incidental: every `Gap` produced by
 * SourceRetrievalService carries the fixed diagnostic message "Some authorized
 * source material is unavailable; absence is not established.", and a
 * negative claim (`hits: []` + `completeness: 'complete'` + `gaps: []`) is
 * only legitimate when the whole authorized corpus was actually searchable.
 * These tests drive the NATIVE CL services (real store, real ACLs, real
 * SQLite/FTS5 passage index) over small deterministic fictional printer and
 * camera fixtures and assert the contract per scenario. No live inference, no
 * network, no external services; fixtures are disposable and closed in
 * `finally`. Zero-hit observations are reported, never forced.
 */
import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { RecordRevisionService, contentHash, token } from '../revisions/RecordRevisionService.js';
import { PassageIndex, type Manifest } from './PassageIndex.js';
import { loadPassagePolicy } from './policy.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';
import type { Citation, SearchResult, SourcePin } from './types.js';

const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);
const asUser = (userId: string) => <T>(work: () => Promise<T>) => withReadActor({ userId }, work);
type F = Awaited<ReturnType<typeof fixture>>;

const HONESTY = 'absence is not established';

/** Fictional, deterministic manual fixture (same envelope shape as NightBatch). */
const manual = (recordId: string, title: string, pages: Array<{ pageNumber: number; text: string }>) => ({
    kind: 'vendor-pdf' as const, recordId, title, state: 'extracted' as const,
    source: { engine: 'upload', url: `https://recall-coverage.invalid/${recordId.toLowerCase()}.pdf`, ingestedAt: '2026-01-01T00:00:00Z' },
    extractedText: pages,
});

async function saveManual(f: F, recordId: string, title: string, pages: Array<{ pageNumber: number; text: string }>) {
    const record = await create(f.ctx, 'vendor-pdf', manual(recordId, title, pages));
    await f.ctx.authorizationService.ensureOwnerPolicy(record, 'USR-CONTRACT');
    return record;
}

const documentPayload = (id: string, body: string) => ({ kind: 'controlled-document', id, title: 'RecallCoverage instrument manual', state: 'draft', lifecycleId: 'document-controlled-signing', body });

async function saveDocument(f: F, id: string, body: string, owner = 'USR-CONTRACT') {
    const doc = await create(f.ctx, 'controlled-document', documentPayload(id, body));
    await f.ctx.authorizationService.ensureOwnerPolicy(doc, owner);
    return doc;
}

const excerpts = (result: SearchResult) => result.hits.map(h => h.citation.excerpt);
const hitRecordIds = (result: SearchResult) => result.hits.map(h => h.citation.locator.kind === 'record' ? h.citation.locator.ref.id : h.citation.locator.recordId);

describe('recall coverage: incomplete indexing, revoked access, historical revisions, honest negatives', () => {
    it('1: a record without a current index pointer yields partial + index-not-current, never a complete absence claim', async () => {
        const f = await fixture();
        try {
            await saveManual(f, 'VPDF-RCL-UNIDX', 'Meridian toner cartridge guide', [
                { pageNumber: 1, text: 'RCLUNIQ1 toner cartridge replacement for the Meridian printer.' },
                { pageNumber: 2, text: 'Drum unit service follows the cartridge guide.' },
            ]);
            // Metadata sees the record; the passage index has no current pointer yet.
            await f.metadata.rebuild(join(f.root, 'empty'));
            const partial = await asOwner(() => f.service.search({ query: 'RCLUNIQ1' }));
            // The zero hits are honest: partial + a gap that refuses to establish absence.
            expect(partial.completeness).toBe('partial');
            expect(partial.gaps.length).toBeGreaterThan(0);
            expect(partial.gaps.some(g => g.diagnostic.code === 'index-not-current')).toBe(true);
            expect(partial.gaps.every(g => g.diagnostic.message.includes(HONESTY))).toBe(true);
            expect(partial.hits).toEqual([]);
            expect(JSON.stringify({ hits: partial.hits, gaps: partial.gaps })).not.toContain('RCLUNIQ1');
            // Positive control: once fully indexed the same term is found and the
            // negative path is genuinely searchable, so the earlier zero was about
            // the missing pointer, not an unsearchable corpus.
            await f.refresh();
            const full = await asOwner(() => f.service.search({ query: 'RCLUNIQ1' }));
            expect(full.completeness).toBe('complete');
            expect(full.gaps).toEqual([]);
            const hit = full.hits.find(h => h.citation.excerpt.includes('RCLUNIQ1'));
            expect(hit, 'the unindexed term must be searchable after a full refresh').toBeTruthy();
        }
        finally {
            await f.close();
        }
    }, 120000);

    it('2: revoked access yields zero hits with no identifier, excerpt, gap or cursor leakage; the new owner sees the record', async () => {
        const f = await fixture();
        try {
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-RCL-NEW', username: 'recall-new-owner', displayName: 'Recall new owner', email: 'recall-new@example.test', status: 'active' });
            const privateDoc = await saveDocument(f, 'DOC-RCL-PRIVATE', 'Private toner lever note RCLPRIVEX-77. The calibration dial sits behind the cover.');
            await saveManual(f, 'VPDF-RCL-PUB-A', 'Public calibration log A', [
                { pageNumber: 1, text: 'Public calibration log alpha for the calibration dial.' },
            ]);
            await saveManual(f, 'VPDF-RCL-PUB-B', 'Public calibration log B', [
                { pageNumber: 1, text: 'Public calibration log beta for the calibration dial.' },
            ]);
            await f.refresh();
            // Positive control: the owner sees the private record before revocation.
            const before = await asOwner(() => f.service.search({ query: 'RCLPRIVEX-77' }));
            expect(before.hits.length, 'baseline: owner finds the private record').toBeGreaterThan(0);
            expect(before.completeness).toBe('complete');
            // Revocation through the supported ACL path: transfer ownership, revision-checked.
            const acl = (await f.ctx.store.list({ kind: 'access-policy' })).find(r => (r.payload as { resourceRef?: { id?: string } }).resourceRef?.id === privateDoc.recordId)!;
            expect(acl, 'an access policy must exist for the private record').toBeTruthy();
            const revoked = await f.ctx.store.update({ envelope: { ...acl, payload: { ...acl.payload as object, ownerUserId: 'USR-RCL-NEW' } }, expectedSha: token(acl)! });
            expect(revoked.success).toBe(true);
            await f.refresh();
            // The former owner: zero hits, and the whole payload — hits, gaps and
            // cursor context — carries neither the record ID nor its excerpt.
            const after = await asOwner(() => f.service.search({ query: 'RCLPRIVEX-77' }));
            expect(after.hits).toEqual([]);
            expect(JSON.stringify(after)).not.toContain('DOC-RCL-PRIVATE');
            expect(JSON.stringify(after)).not.toContain('RCLPRIVEX-77');
            // The revoked record still shares a term with public records; with
            // limit 1 the response must carry a nextCursor whose context leaks
            // nothing about the revoked record either.
            const paged = await asOwner(() => f.service.search({ query: 'calibration', limit: 1 }));
            expect(paged.hits.length).toBe(1);
            expect(paged.nextCursor, 'two public calibration records remain ranked').toBeTruthy();
            const decoded = JSON.parse(Buffer.from(paged.nextCursor!, 'base64url').toString()) as Record<string, unknown>;
            expect(Object.keys(decoded).sort()).toEqual(['context', 'offset']);
            expect(JSON.stringify({ hits: paged.hits, gaps: paged.gaps, nextCursor: paged.nextCursor })).not.toContain('DOC-RCL-PRIVATE');
            expect(JSON.stringify(paged)).not.toContain('RCLPRIVEX-77');
            // The new owner sees exactly the private record; the former owner sees
            // the public records only.
            const newOwner = await asUser('USR-RCL-NEW')(() => f.service.search({ query: 'RCLPRIVEX-77' }));
            expect(newOwner.hits.length).toBeGreaterThan(0);
            expect(hitRecordIds(newOwner)).toContain('DOC-RCL-PRIVATE');
            const oldOwnerPublic = await asOwner(() => f.service.search({ query: 'calibration' }));
            expect(hitRecordIds(oldOwnerPublic).sort()).toEqual(['VPDF-RCL-PUB-A', 'VPDF-RCL-PUB-B']);
        }
        finally {
            await f.close();
        }
    }, 120000);

    it('3: historical revisions annotate state and never substitute current text; a deleted pinned revision gaps instead of silently reporting zero', async () => {
        const f = await fixture();
        try {
            const doc = await saveDocument(f, 'DOC-RCL-HIST', 'Service token PRQTOK-OLD releases the toner cartridge locking lever.');
            const revision = await new RecordRevisionService(f.ctx.store).capture(doc, 'USR-CONTRACT', 'research-use');
            const pin: SourcePin = { kind: 'record', type: 'controlled-document', id: doc.recordId, revisionRef: { kind: 'record', type: 'record-revision', id: revision.recordId }, contentHash: contentHash(doc.payload) };
            await f.refresh();
            // Positive control: the captured v1 text is current and searchable.
            const currentV1 = await asOwner(() => f.service.search({ query: 'PRQTOK-OLD' }));
            expect(currentV1.completeness).toBe('complete');
            expect(currentV1.hits.length).toBeGreaterThan(0);
            // Edit the body to v2 (new token) and re-index.
            const updated = await f.ctx.store.update({ envelope: { ...doc, payload: documentPayload(doc.recordId, 'Service token PRQTOK-NEW releases the toner cartridge locking lever and recalibrates the fuser.') }, expectedSha: token(doc)! });
            expect(updated.success).toBe(true);
            await f.refresh();
            // Current mode: the superseded v1 token is an honest complete negative —
            // the current corpus really no longer contains it. No current-text
            // substitution: no hit may carry the v1 excerpt.
            const stale = await asOwner(() => f.service.search({ query: 'PRQTOK-OLD' }));
            expect(stale.hits).toEqual([]);
            expect(excerpts(stale).some(e => e.includes('PRQTOK-OLD'))).toBe(false);
            const currentV2 = await asOwner(() => f.service.search({ query: 'PRQTOK-NEW' }));
            expect(currentV2.hits.length).toBeGreaterThan(0);
            // Explicit pin: the immutable v1 revision is found, labelled historical
            // with its captured state, and the v2-only text is NOT substituted in.
            const pinned = await asOwner(() => f.service.search({ query: 'PRQTOK-OLD', version: { mode: 'explicit', sourcePins: [pin] } }));
            const hit = pinned.hits.find(h => h.citation.locator.kind === 'record' && h.citation.locator.ref.id === doc.recordId);
            expect(hit, 'the pinned revision text must be found').toBeTruthy();
            expect(hit!.citation.sourceState).toBe('historical');
            expect(hit!.citation.capturedState).toBe('draft');
            expect(hit!.citation.excerpt).toContain('PRQTOK-OLD');
            expect(hit!.citation.excerpt).not.toContain('PRQTOK-NEW');
            const pinnedV2 = await asOwner(() => f.service.search({ query: 'PRQTOK-NEW', version: { mode: 'explicit', sourcePins: [pin] } }));
            expect(pinnedV2.hits, 'current text must not substitute into a pinned search').toEqual([]);
            expect(excerpts(pinnedV2).some(e => e.includes('PRQTOK-NEW'))).toBe(false);
            // Delete the pinned revision file, then re-index. The pinned search must
            // report the version-unavailable gap — never a bare complete zero.
            const revisionEntry = (await f.metadata.query({})).find(e => e.recordId === revision.recordId)!;
            expect(revisionEntry, 'the revision record must be in metadata').toBeTruthy();
            const revisionFile = await f.ctx.repoAdapter.getFile(revisionEntry.path);
            expect(revisionFile).toBeTruthy();
            const removed = await f.ctx.repoAdapter.deleteFile({ path: revisionEntry.path, sha: revisionFile!.sha, message: 'RecallCoverage fixture: remove the pinned revision' });
            expect(removed.success).toBe(true);
            await f.refresh();
            const gone = await asOwner(() => f.service.search({ query: 'PRQTOK-OLD', version: { mode: 'explicit', sourcePins: [pin] } }));
            expect(gone.completeness).toBe('partial');
            expect(gone.hits).toEqual([]);
            expect(gone.gaps.some(g => g.diagnostic.code === 'version-unavailable')).toBe(true);
            expect(gone.gaps.every(g => g.diagnostic.message.includes(HONESTY))).toBe(true);
            expect(JSON.stringify({ hits: gone.hits, gaps: gone.gaps })).not.toContain('PRQTOK-OLD');
        }
        finally {
            await f.close();
        }
    }, 120000);

    it('4: an empty authorized result set is an honest negative or an explicit gap; resolver fallbacks suggest nothing outside the view', async () => {
        const f = await fixture();
        try {
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-RCL-OTHER', username: 'recall-other-owner', displayName: 'Recall other owner', email: 'recall-other@example.test', status: 'active' });
            await saveManual(f, 'VPDF-RCL-CORPUS', 'Meridian printer manual', [
                { pageNumber: 1, text: 'Toner cartridge replacement guide for the Meridian printer.' },
                { pageNumber: 2, text: 'Drum unit service.' },
            ]);
            await saveManual(f, 'VPDF-RCL-CAM', 'Lantern camera manual', [
                { pageNumber: 1, text: 'Camera shutter calibration guide.' },
                { pageNumber: 2, text: 'Lens ring service.' },
            ]);
            await saveDocument(f, 'DOC-RCL-HIDDEN', 'Hidden fuser note RCLHIDDENZ-9.', 'USR-RCL-OTHER');
            await f.refresh();
            // Fully indexed corpus + scoped no-match query: legitimate absence.
            const negative = await asOwner(() => f.service.search({ query: 'RCLNOMATCH-XYZ', scope: { recordIds: ['VPDF-RCL-CORPUS', 'VPDF-RCL-CAM'] } }));
            expect(negative.hits).toEqual([]);
            expect(negative.completeness).toBe('complete');
            expect(negative.gaps).toEqual([]);
            // Positive controls: the same corpus IS searchable, so the negative above
            // reflects an empty match set, not an unsearchable corpus.
            const printerTerm = await asOwner(() => f.service.search({ query: 'toner', scope: { recordIds: ['VPDF-RCL-CORPUS'] } }));
            expect(printerTerm.hits.length).toBeGreaterThan(0);
            const cameraTerm = await asOwner(() => f.service.search({ query: 'shutter', scope: { recordIds: ['VPDF-RCL-CAM'] } }));
            expect(cameraTerm.hits.length).toBeGreaterThan(0);
            // Contrast: the same zero-hit shape over an UNINDEXED record must come
            // with partial + an index gap, never a bare complete zero.
            await saveDocument(f, 'DOC-RCL-LATE', 'Late arrival note RCLLATEQ-5.');
            await f.metadata.rebuild(join(f.root, 'empty'));
            const unindexed = await asOwner(() => f.service.search({ query: 'RCLLATEQ-5', scope: { recordIds: ['DOC-RCL-LATE'] } }));
            expect(unindexed.hits).toEqual([]);
            expect(unindexed.completeness).toBe('partial');
            expect(unindexed.gaps.some(g => g.diagnostic.code === 'index-not-current')).toBe(true);
            expect(unindexed.gaps.every(g => g.diagnostic.message.includes(HONESTY))).toBe(true);
            // The resolver/graph fallback must never suggest records outside the
            // authorized view: scoping to another owner's record yields nothing and
            // leaks neither the ID nor the excerpt anywhere in the payload.
            const scoped = await asOwner(() => f.service.search({ query: 'RCLHIDDENZ-9', scope: { recordIds: ['DOC-RCL-HIDDEN'] } }));
            expect(scoped.hits).toEqual([]);
            expect(JSON.stringify(scoped)).not.toContain('DOC-RCL-HIDDEN');
            expect(JSON.stringify(scoped)).not.toContain('RCLHIDDENZ-9');
            const unscoped = await asOwner(() => f.service.search({ query: 'RCLHIDDENZ-9' }));
            expect(unscoped.hits).toEqual([]);
            expect(JSON.stringify(unscoped)).not.toContain('DOC-RCL-HIDDEN');
            expect(JSON.stringify(unscoped)).not.toContain('RCLHIDDENZ-9');
            // The actual owner still finds it: the zero above was access honesty.
            const ownerSees = await asUser('USR-RCL-OTHER')(() => f.service.search({ query: 'RCLHIDDENZ-9' }));
            expect(ownerSees.hits.length).toBeGreaterThan(0);
        }
        finally {
            await f.close();
        }
    }, 120000);
});

describe('native retrieval: multi-term queries join with AND semantics', () => {
    const policy = loadPassagePolicy();
    const manifest = (id: string): Manifest => ({ key: id, recordId: id, adapterId: 'record-descriptions', adapterVersion: '1', extractorVersion: policy.extractorVersion, sourceHash: 'a'.repeat(64), headerHash: 'header', state: 'ready', sourceState: 'current' });
    const citation = (id: string, text: string): Citation => ({ id, excerpt: text, sourceClass: 'record', meaning: 'document', sourceState: 'current', locator: { kind: 'record-commit', recordId: id, schemaId: 'schema', repositoryId: 'repo', commit: 'a'.repeat(40), path: 'records/source.yaml', blobHash: 'b'.repeat(40), contentHash: 'c'.repeat(64), fieldPath: '$.notes', adapter: { id: 'record-descriptions', version: '1' }, anchor: { kind: 'text-range', quality: 'observed', span: { start: 0, end: text.length, representation: 'source-text', offsetUnit: 'utf16-code-units' } }, textHash: 'd'.repeat(64) } });
    const PRINTER_TEXT = 'Replace the toner cartridge in the printer when the printer reports low toner.';
    const TRAY_TEXT = 'The printer maintenance tray accepts one ink cartridge for cleaning pages.';
    const CAMERA_TEXT = 'Camera lens and shutter calibration uses an ink cartridge spacer.';

    it('5: direct PassageIndex multi-term and phrase+token queries return only passages containing every term, with no operator interpretation', () => {
        const index = new PassageIndex(':memory:', policy);
        try {
            index.put(manifest('rcl-printer'), [citation('rcl-printer', PRINTER_TEXT)], true);
            index.put(manifest('rcl-tray'), [citation('rcl-tray', TRAY_TEXT)], true);
            index.put(manifest('rcl-camera'), [citation('rcl-camera', CAMERA_TEXT)], true);
            const keys = ['rcl-printer', 'rcl-tray', 'rcl-camera'];
            // Plain multi-term: AND over tokens. Only the printer passage has all of
            // toner + cartridge + printer; the camera passage has none of them.
            const multi = index.search(keys, 'toner cartridge printer', 10);
            expect(multi).toHaveLength(1);
            expect(multi[0]!.manifestKey).toBe('rcl-printer');
            expect(multi[0]!.citation.excerpt).toContain('toner');
            expect(multi[0]!.citation.excerpt).toContain('cartridge');
            expect(multi[0]!.citation.excerpt).toContain('printer');
            // A term present in two passages still requires EVERY term per passage.
            const two = index.search(keys, 'toner cartridge', 10);
            expect(two.map(r => r.manifestKey)).toEqual(['rcl-printer']);
            // Phrase + token mix: AND semantics across phrase and bare token. The
            // camera passage has the phrase but not the token, so it is excluded.
            const mixed = index.search(keys, '"ink cartridge" printer', 10);
            expect(mixed.map(r => r.manifestKey)).toEqual(['rcl-tray']);
            const mixedCamera = index.search(keys, '"ink cartridge" camera', 10);
            expect(mixedCamera.map(r => r.manifestKey)).toEqual(['rcl-camera']);
            // No operator interpretation: FTS5 keywords and wildcard characters are
            // quoted into literal terms, never executed as operators.
            expect(() => index.search(keys, '" OR * :', 10)).not.toThrow();
            expect(index.search(keys, 'toner*', 10).map(r => r.manifestKey)).toEqual(index.search(keys, 'toner', 10).map(r => r.manifestKey));
            // Empty allowed key set: nothing is ever returned for unauthorized keys.
            expect(index.search([], 'toner', 10)).toEqual([]);
        }
        finally {
            index.close();
        }
    }, 30000);

    it('6: through the real service, multi-term search and lexicalSeeds recall only passages containing every term', async () => {
        const f = await fixture();
        try {
            await saveManual(f, 'VPDF-RCL-MP', 'Meridian printer manual', [
                { pageNumber: 1, text: 'The Meridian printer toner cartridge guide. Replace the toner cartridge when the printer reports low toner.' },
                { pageNumber: 2, text: 'The printer maintenance tray accepts one ink cartridge for cleaning pages.' },
            ]);
            await saveManual(f, 'VPDF-RCL-LC', 'Lantern camera manual', [
                { pageNumber: 1, text: 'The Lantern camera shutter calibration uses the lens ring gauge.' },
                { pageNumber: 2, text: 'Store the spare ink cartridge in the camera body compartment.' },
            ]);
            await f.refresh();
            // Positive controls: single-term queries find each manual completely.
            const printerOnly = await asOwner(() => f.service.search({ query: 'toner' }));
            expect(printerOnly.completeness).toBe('complete');
            expect([...new Set(hitRecordIds(printerOnly))]).toEqual(['VPDF-RCL-MP']);
            const cameraOnly = await asOwner(() => f.service.search({ query: 'shutter' }));
            expect(cameraOnly.completeness).toBe('complete');
            expect([...new Set(hitRecordIds(cameraOnly))]).toEqual(['VPDF-RCL-LC']);
            // Multi-term search through the service: the lexical matches require ALL
            // terms (printer + toner + cartridge => printer page 1). search() may
            // additionally attach graph-adjacent sibling passages of the seeded
            // record, but NO hit may come from another record.
            const multi = await asOwner(() => f.service.search({ query: 'printer toner cartridge' }));
            expect(multi.completeness).toBe('complete');
            expect(multi.hits.length).toBeGreaterThan(0);
            expect([...new Set(hitRecordIds(multi))]).toEqual(['VPDF-RCL-MP']);
            expect(excerpts(multi).some(e => ['printer', 'toner', 'cartridge'].every(t => e.toLowerCase().includes(t))), 'a passage containing every term must be recalled').toBe(true);
            // Multi-term query naming the camera: camera records only.
            const cameraMulti = await asOwner(() => f.service.search({ query: 'camera shutter calibration' }));
            expect(cameraMulti.hits.length).toBeGreaterThan(0);
            expect([...new Set(hitRecordIds(cameraMulti))]).toEqual(['VPDF-RCL-LC']);
            // lexicalSeeds with phrase + token mix: AND semantics. The printer tray
            // passage (phrase + 'printer') is recalled; the camera passage carries
            // the phrase but not the token and must be excluded.
            const seeds = await asOwner(() => f.service.lexicalSeeds({ query: '"ink cartridge" printer' }));
            expect(seeds.completeness).toBe('complete');
            expect(seeds.hits.length).toBeGreaterThan(0);
            // lexicalSeeds are pure lexical rows (no graph expansion): every hit
            // passage itself contains the phrase and the token.
            expect(hitRecordIds(seeds)).toEqual(['VPDF-RCL-MP']);
            for (const excerpt of excerpts(seeds)) {
                expect(excerpt.toLowerCase()).toContain('ink cartridge');
                expect(excerpt.toLowerCase()).toContain('printer');
            }
            const seedsCamera = await asOwner(() => f.service.lexicalSeeds({ query: '"ink cartridge" camera' }));
            expect(hitRecordIds(seedsCamera)).toEqual(['VPDF-RCL-LC']);
        }
        finally {
            await f.close();
        }
    }, 120000);
});