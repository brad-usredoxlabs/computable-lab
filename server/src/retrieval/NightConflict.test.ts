import { describe, it, expect } from 'vitest';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { token } from '../revisions/RecordRevisionService.js';
import { retrievalFixture as fixture } from './retrievalFixture.js';
import type { Citation, Locator } from './types.js';

// Night-conflict retrieval evidence: two manuals with contradictory specifications share an
// identical title and the same logical filename, and one manual is revised to a conflicting
// spec. The assertions cover ONLY source identity (record/commit/blob identity), quote
// preservation (verbatim excerpts), and preservation of the pre-edit text through a historical
// locator. No assertion adjudicates which specification is "correct"; the fixtures are purely
// fictional and fully literal, so the suite is deterministic without random seeds, network,
// live inference, or external services.
//
// Schema note: controlled-document forbids undeclared properties (unevaluatedProperties:
// false), so a `file.name` payload field is not representable. The identical logical filename
// ("night-manual.txt" / "night-camera-manual.txt") is therefore carried as an identical
// "Source file:" line inside both bodies, which the rich-text adapter indexes like any body text.

const asOwner = <T>(work: () => Promise<T>) => withReadActor({ userId: 'USR-CONTRACT' }, work);
const manual = (id: string, body: string) => ({ kind: 'controlled-document', id, title: 'Night Printer Manual', state: 'draft', lifecycleId: 'document-controlled-signing', body });
const cameraManual = (id: string, body: string) => ({ kind: 'controlled-document', id, title: 'Night Camera Manual', state: 'draft', lifecycleId: 'document-controlled-signing', body });
const ownedRecordId = (citation: Citation) => citation.locator.kind === 'record-commit' ? citation.locator.recordId : citation.locator.ref.id;

async function saveDoc(f: Awaited<ReturnType<typeof fixture>>, id: string, payload: Record<string, unknown>) {
    const doc = await create(f.ctx, 'controlled-document', payload);
    await f.ctx.authorizationService.ensureOwnerPolicy(doc, 'USR-CONTRACT');
    return doc;
}

describe('night manuals with contradictory specifications', () => {
    it('keeps two same-title, same-filename manuals as distinct sources with verbatim contradictory quotes', async () => {
        const f = await fixture();
        try {
            // Two distinct controlled-document records whose titles are identical and whose bodies
            // declare the same logical filename, but carry contradictory specifications.
            const docA = await saveDoc(f, 'DOC-NIGHT-A', manual('DOC-NIGHT-A', '<h2 id="capacity">Capacity</h2><p>Source file: night-manual.txt</p><p>Maximum paper capacity is 200 sheets. Marker alpha-200.</p>'));
            const docB = await saveDoc(f, 'DOC-NIGHT-B', manual('DOC-NIGHT-B', '<h2 id="capacity">Capacity</h2><p>Source file: night-manual.txt</p><p>Maximum paper capacity is 500 sheets. Marker beta-500.</p>'));
            expect(docA.recordId).not.toBe(docB.recordId);
            await f.refresh();
            const specA = 'Maximum paper capacity is 200 sheets. Marker alpha-200.';
            const specB = 'Maximum paper capacity is 500 sheets. Marker beta-500.';
            // Source identity: each unique spec resolves to its own record, never merged or
            // attributed to the other manual.
            const hitsA = await asOwner(() => f.service.search({ query: '"Marker alpha-200"' }));
            const hitsB = await asOwner(() => f.service.search({ query: '"Marker beta-500"' }));
            expect(hitsA.hits.length).toBeGreaterThan(0);
            expect(hitsB.hits.length).toBeGreaterThan(0);
            const recordIdsA = new Set(hitsA.hits.map(h => ownedRecordId(h.citation)));
            const recordIdsB = new Set(hitsB.hits.map(h => ownedRecordId(h.citation)));
            expect([...recordIdsA]).toEqual([docA.recordId]);
            expect([...recordIdsB]).toEqual([docB.recordId]);
            expect(recordIdsA.has(docB.recordId)).toBe(false);
            expect(recordIdsB.has(docA.recordId)).toBe(false);
            // Quote preservation: each hit carries its own manual's verbatim spec sentence, and the
            // contradictory numbers/markers never cross into the other manual's excerpt.
            const quoteA = hitsA.hits.find(h => h.citation.excerpt.includes(specA));
            const quoteB = hitsB.hits.find(h => h.citation.excerpt.includes(specB));
            expect(quoteA, 'manual A excerpt must contain its verbatim spec sentence').toBeTruthy();
            expect(quoteB, 'manual B excerpt must contain its verbatim spec sentence').toBeTruthy();
            for (const hit of hitsA.hits) {
                expect(hit.citation.excerpt).not.toContain('500');
                expect(hit.citation.excerpt).not.toContain('beta-500');
            }
            for (const hit of hitsB.hits) {
                expect(hit.citation.excerpt).not.toContain('200');
                expect(hit.citation.excerpt).not.toContain('alpha-200');
            }
            // The identical logical filename is preserved identically in both bodies.
            expect(quoteA!.citation.excerpt).toContain('night-manual.txt');
            expect(quoteB!.citation.excerpt).toContain('night-manual.txt');
            // Round-trip: each citation reopens through a bounded source read with the same excerpt.
            const readA = await asOwner(() => f.service.readSource({ locator: quoteA!.citation.locator }));
            const readB = await asOwner(() => f.service.readSource({ locator: quoteB!.citation.locator }));
            expect(readA.excerpt).toBe(quoteA!.citation.excerpt);
            expect(readB.excerpt).toBe(quoteB!.citation.excerpt);
            expect(readA.excerpt).toContain(specA);
            expect(readB.excerpt).toContain(specB);
            // No truth adjudication is attempted: both contradictory specs are retrievable, each
            // attributed to its own record identity, with both quotes preserved verbatim.
        }
        finally {
            await f.close();
        }
    }, 90000);

    it('preserves both conflicting revisions of one manual as distinct commit identities with verbatim quotes', async () => {
        const f = await fixture();
        try {
            const specR1 = 'Night camera exposure lock is 1/60 s. Value one-sixty.';
            const specR2 = 'Night camera exposure lock is 1/125 s. Value one-one-twenty-five.';
            let doc = await saveDoc(f, 'DOC-NIGHT-CAM', cameraManual('DOC-NIGHT-CAM', `<h2 id="exposure">Exposure</h2><p>Source file: night-camera-manual.txt</p><p>${specR1}</p>`));
            await f.refresh();
            // Capture the pre-edit locator: a record-commit pin carrying commit and blob identity.
            const before = await asOwner(() => f.service.search({ query: '"Value one-sixty"' }));
            expect(before.hits.length).toBeGreaterThan(0);
            const hitR1 = before.hits.find(h => h.citation.excerpt.includes(specR1));
            expect(hitR1, 'revision 1 excerpt must contain its verbatim spec sentence').toBeTruthy();
            const locatorR1: Locator = hitR1!.citation.locator;
            expect(locatorR1.kind).toBe('record-commit');
            if (locatorR1.kind !== 'record-commit')
                throw new Error('expected a record-commit locator');
            expect(locatorR1.recordId).toBe(doc.recordId);
            expect(locatorR1.commit).toBeTruthy();
            expect(locatorR1.blobHash).toBeTruthy();
            // Revise the same record (same title, same filename) to the conflicting specification.
            const updated = await f.ctx.store.update({ envelope: { ...doc, payload: cameraManual(doc.recordId, `<h2 id="exposure">Exposure</h2><p>Source file: night-camera-manual.txt</p><p>${specR2}</p>`) }, expectedSha: token(doc)! });
            expect(updated.success).toBe(true);
            doc = (await f.ctx.store.get(doc.recordId))!;
            await f.refresh();
            // Current retrieval serves the new revision verbatim.
            const current = await asOwner(() => f.service.search({ query: '"Value one-one-twenty-five"' }));
            const hitR2 = current.hits.find(h => h.citation.excerpt.includes(specR2));
            expect(hitR2, 'revision 2 excerpt must contain its verbatim spec sentence').toBeTruthy();
            expect(ownedRecordId(hitR2!.citation)).toBe(doc.recordId);
            const locatorR2 = hitR2!.citation.locator;
            expect(locatorR2.kind).toBe('record-commit');
            if (locatorR2.kind !== 'record-commit' || locatorR1.kind !== 'record-commit')
                throw new Error('expected record-commit locators');
            expect(locatorR2.recordId).toBe(doc.recordId);
            // Distinct commit/blob identity between the conflicting revisions of the same record.
            expect(locatorR2.commit).not.toBe(locatorR1.commit);
            expect(locatorR2.blobHash).not.toBe(locatorR1.blobHash);
            // The superseded spec is no longer a current hit.
            const stale = await asOwner(() => f.service.search({ query: '"Value one-sixty"' }));
            expect(stale.hits).toEqual([]);
            // The historical locator still reopens the pre-edit text verbatim, marked historical.
            const historic = await asOwner(() => f.service.readSource({ locator: locatorR1 }));
            expect(historic.sourceState).toBe('historical');
            expect(historic.excerpt).toContain(specR1);
            expect(historic.excerpt).not.toContain(specR2);
            // The current read round-trips the new revision verbatim as well.
            const currentRead = await asOwner(() => f.service.readSource({ locator: locatorR2 }));
            expect(currentRead.excerpt).toBe(hitR2!.citation.excerpt);
            expect(currentRead.excerpt).toContain(specR2);
            // No truth adjudication is attempted: both revision quotes are preserved verbatim, each
            // reachable through its own commit identity; which spec is "correct" is never asserted.
        }
        finally {
            await f.close();
        }
    }, 90000);
});