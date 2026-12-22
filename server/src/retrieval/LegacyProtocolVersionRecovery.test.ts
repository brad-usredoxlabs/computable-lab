import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { withReadActor } from '../security/SourceReadService.js';
import { create } from '../contracts/recordHarness.js';
import { RecordRevisionService, contentHash, token } from '../revisions/RecordRevisionService.js';
import type { SourcePin } from '../provenance/ActionContext.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';

// Stage 1 reproduction of the deployed "version-unavailable" symptom for legacy
// protocol text, plus proof that a schema-valid immutable version supplied through
// the supported revision-checked update path becomes searchable, reopenable and
// exactly cited. Synthetic, nonbiological fixture only (an instrument manual).
const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);
const PROTOCOL_SCHEMA = 'https://computable-lab.com/schema/computable-lab/protocol.schema.yaml';
const RECORD_ID = 'PRT-LEGACY-X100';

/** Synthetic legacy protocol record: manual-era payload that violates the current
 * protocol schema — it omits the required `steps` array and carries a
 * `protocolVersion` field that no longer exists in protocol.schema.yaml. This is
 * the shape a record takes after schema drift, with no migration path. */
const legacyPayload = () => ({
    kind: 'protocol',
    recordId: RECORD_ID,
    title: 'Centrifuge X100 Spin Protocol — manual text',
    description: 'Legacy manual-format spin protocol captured before the current schema.',
    protocolVersion: 'legacy-0.9',
    state: 'draft',
});

/** Schema-valid repair: the same manual text re-expressed under the current
 * protocol schema. Only this shape satisfies validator.validate(). */
const repairedPayload = () => ({
    kind: 'protocol',
    recordId: RECORD_ID,
    title: 'Centrifuge X100 Spin Protocol — manual text',
    description: 'Centrifuge X100 spin protocol migrated to the current schema.',
    state: 'draft',
    steps: [
        {
            stepId: 'spin-x100',
            label: 'Spin the plate',
            ordinal: 1,
            kind: 'other',
            description: 'Centrifuge X100 spins the plate at 13000 relative centrifugal force for five minutes.',
            // Newly authored protocols must be intent-bearing (protocol.lint.yaml
            // legacy-literal-bounded), so the repaired step carries the semantic verb ref.
            intent: {
                semanticVerb: { ref: { kind: 'record', type: 'verb-definition', id: 'VRB-SYNTHETIC-SPIN' } },
                intentNotes: 'Migrated manual instruction: spin the plate to pellet the sample.',
            },
        },
    ],
});

/** Commit the legacy record through the store with validation skipped, the only
 * way a pre-drift payload can enter the current repository. */
const createLegacy = async (f: Awaited<ReturnType<typeof fixture>>) => {
    const created = await f.ctx.store.create({ envelope: { recordId: RECORD_ID, schemaId: PROTOCOL_SCHEMA, payload: legacyPayload() }, skipValidation: true, skipLint: true });
    expect(created.success).toBe(true);
    // The fixture's own validator must reject the legacy payload under the current schema,
    // which is exactly the condition SourceVersions.committed() enforces on every read.
    expect(f.ctx.validator.validate(legacyPayload(), PROTOCOL_SCHEMA).valid).toBe(false);
};

describe('legacy protocol version-unavailable recovery', () => {
    it('reproduces the deployed symptom exactly: failed manifest, unknown state, version-unavailable, no version', async () => {
        const f = await fixture();
        try {
            await createLegacy(f);
            await f.refresh();
            // The published manifest matches the deployed symptom field for field:
            // state failed, sourceState unknown, diagnostic code version-unavailable,
            // empty sourceHash and NO version identity at all.
            const row = f.service.index.current().find(c => c.record_id === RECORD_ID);
            expect(row, 'a current pointer must exist for the failed source').toBeTruthy();
            const manifest = f.service.index.manifest(row!.manifest_key)!;
            expect(manifest).toMatchObject({ recordId: RECORD_ID, adapterId: 'protocol-text', state: 'failed', sourceState: 'unknown', sourceHash: '', headerHash: expect.any(String) });
            expect(manifest.diagnostic?.code).toBe('version-unavailable');
            expect(manifest.version).toBeUndefined();
            // Search stays honest: a partial gap that says absence is NOT established,
            // never an absence claim, and no hit or placeholder identity for the record.
            const result = await asOwner(() => f.service.search({ query: 'X100' }));
            expect(result.completeness).toBe('partial');
            const gap = result.gaps.find(g => g.diagnostic.code === 'version-unavailable');
            expect(gap, 'the search gap must carry the version-unavailable diagnosis').toBeTruthy();
            expect(gap!.diagnostic.message).toContain('absence is not established');
            expect(result.hits.filter(h => h.citation.sourceClass === 'protocol')).toEqual([]);
            expect(JSON.stringify(result)).not.toContain('legacy-0.9');
        }
        finally {
            await f.close();
        }
    }, 90000);

    it('recovers through the supported revision-checked update: searchable, reopenable, exactly cited', async () => {
        const f = await fixture();
        try {
            await createLegacy(f);
            await f.refresh();
            // Precondition: before the repair the deployed gap is real.
            const before = await asOwner(() => f.service.search({ query: 'X100' }));
            expect(before.gaps.some(g => g.diagnostic.code === 'version-unavailable')).toBe(true);
            expect(before.hits.some(h => h.citation.locator.kind === 'record-commit' && h.citation.locator.recordId === RECORD_ID)).toBe(false);
            // Repair ONLY through the supported revision-checked path: store.update with
            // expectedSha, validated against the current schema (no skipValidation).
            const legacy = (await f.ctx.store.get(RECORD_ID))!;
            const updated = await f.ctx.store.update({ envelope: { ...legacy, payload: repairedPayload() }, expectedSha: token(legacy)!, message: 'Migrate legacy Centrifuge X100 manual to the current protocol schema' });
            expect(updated.success).toBe(true);
            await f.refresh();
            // The repaired source becomes searchable and the result is complete.
            const found = await asOwner(() => f.service.search({ query: 'X100' }));
            expect(found.completeness).toBe('complete');
            expect(found.gaps).toEqual([]);
            // The unique manual text of the migrated step is found and cited with an
            // exact field-level locator.
            const step = await asOwner(() => f.service.search({ query: 'centrifugal' }));
            expect(step.completeness).toBe('complete');
            const hit = step.hits.find(h => h.citation.locator.kind === 'record-commit' && h.citation.locator.recordId === RECORD_ID);
            expect(hit, 'the repaired protocol step text must be found by search').toBeTruthy();
            const citation = hit!.citation;
            expect(citation.locator.fieldPath).toBe('$.steps[0].description');
            expect(citation.excerpt).toContain('Centrifuge X100');
            // Exact record-commit attribution: commit, blobHash, fieldPath, textHash
            // and the payload contentHash — verifiable against the live repository.
            expect(citation.locator.kind).toBe('record-commit');
            const snapshot = await f.ctx.repoAdapter.captureSnapshot!();
            const entry = (await f.metadata.query({})).find(e => e.recordId === RECORD_ID)!;
            expect(citation.locator.commit).toBe(snapshot.commit);
            expect(citation.locator.path).toBe(entry.path);
            const header = await f.ctx.repoAdapter.getFileHeader!(entry.path, { repositoryId: snapshot.repositoryId, commit: snapshot.commit });
            expect(citation.locator.blobHash).toBe(header!.blobSha);
            expect(citation.locator.contentHash).toBe(contentHash(repairedPayload()));
            expect(citation.locator.fieldPath).toMatch(/^\$\.steps\[0\]\.(description|label)$/);
            expect(citation.locator.textHash).toBeTruthy();
            expect(citation.sourceState).toBe('draft');
            // readSource reopens the exact committed excerpt under current permissions.
            const reopened = await asOwner(() => f.service.readSource({ locator: citation.locator }));
            expect(reopened.excerpt).toBe(citation.excerpt);
            expect(reopened.excerpt).toContain('Centrifuge X100');
            expect(reopened.sourceState).toBe('draft');
        }
        finally {
            await f.close();
        }
    }, 90000);
});
// ---------------------------------------------------------------------------
// Stage 2 challenge characterization tests. Each challenge asserts an honest
// rejection or gap — never an absence claim, never a minted or placeholder
// version, never a relaxed access check. Synthetic nonbiological fixtures only.
// ---------------------------------------------------------------------------
const documentPayload = (id: string, body: string) => ({ kind: 'controlled-document', id, title: 'Instrument manual challenge', state: 'draft', lifecycleId: 'document-controlled-signing', body });

describe('legacy protocol version-unavailable challenges', () => {
    it('challenge: a stale revision pin is rejected with version-unavailable and never a minted or placeholder version', async () => {
        const f = await fixture();
        try {
            const doc = await create(f.ctx, 'controlled-document', documentPayload('DOC-CHALLENGE-PIN', 'Centrifuge X100 spins at 13000 x g.'));
            await f.ctx.authorizationService.ensureOwnerPolicy(doc, 'USR-CONTRACT');
            const rev = await new RecordRevisionService(f.ctx.store).capture(doc, 'USR-CONTRACT', 'research-use');
            const validPin: SourcePin = { kind: 'record', type: 'controlled-document', id: doc.recordId, revisionRef: { kind: 'record', type: 'record-revision', id: rev.recordId }, contentHash: contentHash(doc.payload) };
            await f.refresh();
            // A pin whose contentHash no longer matches the committed revision content
            // (the stale-pin shape: captured against different content) must be
            // honestly rejected — no hit, no citation, no invented version identity.
            const stale = { ...validPin, contentHash: contentHash('stale-untrusted-content') };
            const rejected = await asOwner(() => f.service.search({ query: '13000', version: { mode: 'explicit', sourcePins: [stale] } }));
            expect(rejected.completeness).toBe('partial');
            expect(rejected.gaps.some(g => g.diagnostic.code === 'version-unavailable')).toBe(true);
            expect(rejected.gaps.every(g => g.diagnostic.message.includes('absence is not established'))).toBe(true);
            expect(rejected.hits).toEqual([]);
            expect(JSON.stringify(rejected)).not.toContain('13000');
            // The same pin with its true contentHash still resolves the immutable revision:
            // rejection is about the stale identity, not about access or the record.
            const resolved = await asOwner(() => f.service.search({ query: '13000', version: { mode: 'explicit', sourcePins: [validPin] } }));
            expect(resolved.completeness).toBe('complete');
            expect(resolved.hits.some(h => h.citation.locator.kind === 'record' && h.citation.locator.ref.id === doc.recordId)).toBe(true);
        }
        finally {
            await f.close();
        }
    }, 90000);

    it('challenge: a revoked record yields an unavailable-source gap with no excerpt or identity leakage', async () => {
        const f = await fixture();
        try {
            await create(f.ctx, 'user', { kind: 'user', recordId: 'USR-CHALLENGE-NEW', username: 'challenge-new-owner', displayName: 'Challenge new owner', email: 'challenge-new@example.test', status: 'active' });
            const doc = await create(f.ctx, 'controlled-document', documentPayload('DOC-CHALLENGE-REVOKED', 'Vortex 7700 mixer keeps the pellet suspended at 400 x g.'));
            await f.ctx.authorizationService.ensureOwnerPolicy(doc, 'USR-CONTRACT');
            const rev = await new RecordRevisionService(f.ctx.store).capture(doc, 'USR-CONTRACT', 'research-use');
            const pin: SourcePin = { kind: 'record', type: 'controlled-document', id: doc.recordId, revisionRef: { kind: 'record', type: 'record-revision', id: rev.recordId }, contentHash: contentHash(doc.payload) };
            await f.refresh();
            // Visible to its owner before revocation.
            const before = await asOwner(() => f.service.search({ query: 'Vortex' }));
            expect(before.hits.length).toBeGreaterThan(0);
            // Revocation through the supported ACL path: transfer ownership, revision-checked.
            const acl = (await f.ctx.store.list({ kind: 'access-policy' })).find(r => (r.payload as { resourceRef?: { id?: string } }).resourceRef?.id === doc.recordId)!;
            const revoked = await f.ctx.store.update({ envelope: { ...acl, payload: { ...acl.payload as object, ownerUserId: 'USR-CHALLENGE-NEW' } }, expectedSha: token(acl)! });
            expect(revoked.success).toBe(true);
            await f.refresh();
            // Current-mode search: no hits, no record identity, no excerpt leakage.
            const after = await asOwner(() => f.service.search({ query: 'Vortex' }));
            expect(after.hits.some(h => h.citation.sourceClass === 'controlled-document')).toBe(false);
            expect(JSON.stringify(after)).not.toContain('DOC-CHALLENGE-REVOKED');
            expect(JSON.stringify(after)).not.toContain('Vortex 7700');
            // Explicit pin path: the revoked source gets the honest unavailable-source gap.
            const pinned = await asOwner(() => f.service.search({ query: 'Vortex', version: { mode: 'explicit', sourcePins: [pin] } }));
            expect(pinned.completeness).toBe('partial');
            expect(pinned.gaps.some(g => g.diagnostic.code === 'unavailable-source')).toBe(true);
            expect(pinned.hits).toEqual([]);
            // The response payload carries no identity or excerpt of the revoked record.
            // (The echoed request block necessarily contains the caller-supplied pin.)
            expect(JSON.stringify({ hits: pinned.hits, gaps: pinned.gaps })).not.toContain('DOC-CHALLENGE-REVOKED');
            expect(JSON.stringify(pinned)).not.toContain('Vortex 7700');
        }
        finally {
            await f.close();
        }
    }, 90000);

    it('challenge: stale cursors and invalid pins or search requests are rejected with 400, never served or gapped away', async () => {
        const f = await fixture();
        try {
            const doc = await create(f.ctx, 'controlled-document', documentPayload('DOC-CHALLENGE-INPUTS', 'Centrifuge X100 spins at 13000 x g.'));
            await f.ctx.authorizationService.ensureOwnerPolicy(doc, 'USR-CONTRACT');
            await f.refresh();
            // A well-formed but context-mismatched (stale) cursor is a 400 rejection.
            const staleCursor = Buffer.from(JSON.stringify({ context: 'bogus-context', offset: 0 })).toString('base64url');
            await expect(asOwner(() => f.service.search({ query: '13000', cursor: staleCursor }))).rejects.toMatchObject({ status: 400 });
            await expect(asOwner(() => f.service.search({ query: '13000', cursor: Buffer.from('{}').toString('base64url') }))).rejects.toThrow(/cursor/i);
            // Schema-invalid search requests are rejected by validate with 400.
            await expect(asOwner(() => f.service.search({ query: '' } as never))).rejects.toMatchObject({ status: 400 });
            await expect(asOwner(() => f.service.search({ query: '13000', bogusField: true } as never))).rejects.toMatchObject({ status: 400 });
            // Schema-invalid pins are rejected with 400 — never resolved, never gapped.
            await expect(asOwner(() => f.service.readPin({ pin: {} as never }))).rejects.toMatchObject({ status: 400 });
            await expect(asOwner(() => f.service.readPin({ pin: { kind: 'record', type: 'controlled-document', id: 'DOC-CHALLENGE-INPUTS', revisionRef: { kind: 'record', type: 'record-revision', id: 'REV-MISSING' }, contentHash: contentHash('x') } as never }))).rejects.toThrow();
        }
        finally {
            await f.close();
        }
    }, 90000);

    it('challenge: a source in metadata without a matching passage-index header reports index-not-current, not absence', async () => {
        const f = await fixture();
        try {
            const doc = await create(f.ctx, 'controlled-document', documentPayload('DOC-CHALLENGE-UNVERSIONED', 'Vortex 7700 mixer keeps the pellet suspended at 400 x g.'));
            await f.ctx.authorizationService.ensureOwnerPolicy(doc, 'USR-CONTRACT');
            // Metadata sees the record but the passage index has no current pointer yet.
            await f.metadata.rebuild(join(f.root, 'empty'));
            const absent = await asOwner(() => f.service.search({ query: 'Vortex' }));
            expect(absent.completeness).toBe('partial');
            expect(absent.gaps.some(g => g.diagnostic.code === 'index-not-current')).toBe(true);
            expect(absent.gaps.every(g => g.diagnostic.message.includes('absence is not established'))).toBe(true);
            expect(absent.hits).toEqual([]);
            // Fully indexed, then the committed header moves without re-projection:
            // the stale header hash still yields the honest index-not-current gap.
            await f.refresh();
            expect((await asOwner(() => f.service.search({ query: 'Vortex' }))).completeness).toBe('complete');
            const current = (await f.ctx.store.get(doc.recordId))!;
            const edited = await f.ctx.store.update({ envelope: { ...current, payload: documentPayload(doc.recordId, 'Vortex 7700 mixer manual revision 2.') }, expectedSha: token(current)! });
            expect(edited.success).toBe(true);
            await f.metadata.rebuild(join(f.root, 'empty'));
            const staleHeader = await asOwner(() => f.service.search({ query: 'Vortex' }));
            expect(staleHeader.completeness).toBe('partial');
            expect(staleHeader.gaps.some(g => g.diagnostic.code === 'index-not-current')).toBe(true);
            expect(staleHeader.hits).toEqual([]);
        }
        finally {
            await f.close();
        }
    }, 90000);

    it('challenge: a version-like payload field never mints locator identity, citation version or search identity', async () => {
        const f = await fixture();
        try {
            // Schema- and lint-valid protocol carrying a human version-like field.
            const payload = { ...repairedPayload(), version: '9.9.9-untrusted-metadata' };
            const created = await f.ctx.store.create({ envelope: { recordId: RECORD_ID, schemaId: PROTOCOL_SCHEMA, payload } });
            expect(created.success).toBe(true);
            await f.refresh();
            const found = await asOwner(() => f.service.search({ query: 'centrifugal' }));
            expect(found.completeness).toBe('complete');
            const hit = found.hits.find(h => h.citation.locator.kind === 'record-commit' && h.citation.locator.recordId === RECORD_ID);
            expect(hit, 'the protocol text must be found through commit identity').toBeTruthy();
            const citation = hit!.citation;
            // Locator identity is exactly the record-commit shape: git commit + blob +
            // payload content hash + field path + text hash. The untrusted version-like
            // string appears nowhere in the locator or citation identity.
            expect(citation.locator).toMatchObject({ kind: 'record-commit', recordId: RECORD_ID, fieldPath: '$.steps[0].description' });
            expect(JSON.stringify(citation.locator)).not.toContain('9.9.9-untrusted-metadata');
            expect(JSON.stringify(citation)).not.toContain('9.9.9-untrusted-metadata');
            // Identity is verified against the live repository, not against metadata.
            const snapshot = await f.ctx.repoAdapter.captureSnapshot!();
            expect(citation.locator.kind === 'record-commit' && citation.locator.commit).toBe(snapshot.commit);
            expect(citation.locator.kind === 'record-commit' && citation.locator.contentHash).toBe(contentHash(payload));
            // The exact excerpt reopens through the commit identity.
            const reopened = await asOwner(() => f.service.readSource({ locator: citation.locator }));
            expect(reopened.excerpt).toBe(citation.excerpt);
        }
        finally {
            await f.close();
        }
    }, 90000);
});
