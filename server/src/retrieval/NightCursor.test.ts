/**
 * NightCursor: pagination behavior across index rebuilds and workspace
 * membership changes. Test-only evidence on the unchanged integration snapshot.
 *
 * Contract under test (server/src/retrieval/SourceRetrievalService.ts:530-540):
 * a page cursor is base64url(JSON {context, offset}) where
 * context = contentHash({query, scope, version, actor, ids:[...view.ids].sort(),
 * commit, keys, generation}); any context mismatch or non-safe/non-negative
 * offset is rejected with 400 "The source search cursor is invalid or stale."
 * Generation moves only when the visible current generation changes
 * (PassageIndex.ts:351-359), so a no-op rebuild leaves cursors valid while a
 * rebuild that republishes a record bumps generation and invalidates them.
 *
 * Fixtures are fictional, deterministic controlled-document records standing
 * in for a printer run and a camera run. No LLM, no external services.
 */
import { describe, it, expect } from 'vitest';
import { create } from '../contracts/recordHarness.js';
import { retrievalFixture } from './retrievalFixture.js';
import { withReadActor } from '../security/SourceReadService.js';
import { token } from '../revisions/RecordRevisionService.js';
import type { Citation, SearchRequest, SearchResult } from './types.js';

const TOKEN = 'NIGHTSHIMMER7';
const OWNER_A = 'USR-NIGHT-A';
const OWNER_B = 'USR-NIGHT-B';
const PRINTER = 'DOC-NIGHT-PRINTER';
const CAMERA = 'DOC-NIGHT-CAMERA';

/** One passage per heading section; each carries a unique marker so hit
 * identity can be checked independently of ranking internals. */
const body = (prefix: string, sections: Array<{ id: string; marker: string; text?: string }>) =>
    sections.map(s => `<h2 id="${s.id}">${s.text ?? `Night ${prefix} section ${s.marker}: token ${TOKEN} logged.`}</h2>`).join('');
const printerBody = () => body('printer', [
    { id: 'p1', marker: 'P1' },
    { id: 'p2', marker: 'P2' },
    { id: 'p3', marker: 'P3' },
]);
const cameraBody = () => body('camera', [
    { id: 'c1', marker: 'C1' },
    { id: 'c2', marker: 'C2' },
    { id: 'c3', marker: 'C3' },
]);
const document = (id: string, title: string, bodyHtml: string) => ({ kind: 'controlled-document', id, title, state: 'draft', lifecycleId: 'document-controlled-signing', body: bodyHtml });

type Fixture = Awaited<ReturnType<typeof retrievalFixture>>;
const as = <T>(actor: string, work: () => Promise<T>): Promise<T> => withReadActor({ userId: actor }, work);
const generation = (f: Fixture) => Number(f.service.index.state('generation') ?? 0);

async function saveDoc(f: Fixture, id: string, title: string, bodyHtml: string, owner: string) {
    const doc = await create(f.ctx, 'controlled-document', document(id, title, bodyHtml));
    await f.ctx.authorizationService.ensureOwnerPolicy(doc, owner);
    return doc;
}

/** Follow nextCursor until absent; hard-bounded so a cursor loop cannot hang. */
type Hit = SearchResult['hits'][number];
async function walk(f: Fixture, actor: string, request: SearchRequest): Promise<{ pages: SearchResult[]; hits: Hit[] }> {
    const pages: SearchResult[] = [], hits: Citation[] = [];
    let cursor: string | undefined;
    for (;;) {
        const page = await as(actor, () => f.service.search({ ...request, ...(cursor ? { cursor } : {}) }));
        pages.push(page);
        hits.push(...page.hits);
        if (!page.nextCursor)
            return { pages, hits };
        cursor = page.nextCursor;
        if (pages.length > 50)
            throw new Error('Pagination did not terminate within 50 pages.');
    }
}

// Result sets legitimately include non-lexical graph candidates: search()
// admits every passage of each seed record (SourceRetrievalService.ts
// search(): graphKeys candidates, score=ranking.graph), even passages that
// do not match the query token. Each document therefore contributes its 3
// token-bearing sections, its title passage, and (after a content edit) any
// edited passage still present in the record. Titles carry no section marker
// and are the '' entries below.
const markerOf = (citation: Citation) => citation.excerpt.match(/section ([PC][0-9])/)?.[1] ?? '';
const idsOf = (hits: Hit[]) => hits.map(h => h.citation.id);
const recordIdsOf = (hits: Hit[]) => hits.map(h => h.citation.locator.recordId);

async function expectStaleCursor(work: () => Promise<SearchResult>) {
    let caught: unknown;
    try { await work(); }
    catch (error) { caught = error; }
    expect(caught, 'stale cursor must be rejected, not served').toBeInstanceOf(Error);
    const error = caught as Error & { status?: number };
    expect(error.message).toMatch(/cursor is invalid or stale/);
    expect(error.status).toBe(400);
}

describe('night cursor pagination across rebuilds and membership changes', () => {
    it('walks every page with limit 1 exactly matching the single-search hit set (control)', async () => {
        const f = await retrievalFixture();
        try {
            await saveDoc(f, PRINTER, 'Night printer run log', printerBody(), 'USR-CONTRACT');
            await saveDoc(f, CAMERA, 'Night camera run log', cameraBody(), 'USR-CONTRACT');
            await f.refresh();
            const request: SearchRequest = { query: TOKEN, limit: 1 };
            const { pages, hits } = await walk(f, 'USR-CONTRACT', request);
            expect(pages).toHaveLength(8);
            expect(pages.every(p => p.hits.length === 1)).toBe(true);
            expect(hits).toHaveLength(8);
            expect(new Set(idsOf(hits)).size).toBe(8); // no duplicate hits across pages
            expect(recordIdsOf(hits).sort()).toEqual([CAMERA, CAMERA, CAMERA, CAMERA, PRINTER, PRINTER, PRINTER, PRINTER]);
            expect(hits.map(h => markerOf(h.citation)).sort()).toEqual(['', '', 'C1', 'C2', 'C3', 'P1', 'P2', 'P3']); // nothing missing
            const full = await as('USR-CONTRACT', () => f.service.search({ query: TOKEN }));
            expect(full.completeness).toBe('complete');
            expect(full.gaps).toEqual([]);
            expect(idsOf(full.hits)).toEqual(idsOf(hits)); // same order as the paged walk
            // Order stability across page sizes: a limit-2 walk concatenates to the same sequence.
            const two = await walk(f, 'USR-CONTRACT', { query: TOKEN, limit: 2 });
            expect(two.pages).toHaveLength(4);
            expect(idsOf(two.hits)).toEqual(idsOf(hits));
        }
        finally { await f.close(); }
    }, 120000);

    it('invalidates a minted cursor when a rebuild republishes changed content, then walks cleanly', async () => {
        const f = await retrievalFixture();
        try {
            const printer = await saveDoc(f, PRINTER, 'Night printer run log', printerBody(), 'USR-CONTRACT');
            await saveDoc(f, CAMERA, 'Night camera run log', cameraBody(), 'USR-CONTRACT');
            await f.refresh();
            const request: SearchRequest = { query: TOKEN, limit: 1 };
            const first = await as('USR-CONTRACT', () => f.service.search(request));
            expect(first.nextCursor).toBeTruthy();
            const genBefore = generation(f);
            // Content change: the printer run's P2 passage no longer carries the token.
            const edited = body('printer', [
                { id: 'p1', marker: 'P1' },
                { id: 'p2', marker: 'P2', text: 'Night printer section P2: calibration drift observed; token withheld.' },
                { id: 'p3', marker: 'P3' },
            ]);
            const updated = await f.ctx.store.update({ envelope: { ...printer, payload: document(PRINTER, 'Night printer run log', edited) }, expectedSha: token(printer)! });
            expect(updated.success).toBe(true);
            await f.refresh();
            expect(generation(f)).toBeGreaterThan(genBefore); // the rebuild republished current content
            // The minted cursor is stale: rejected with 400 and the contract message, no partial hits.
            await expectStaleCursor(() => as('USR-CONTRACT', () => f.service.search({ ...request, cursor: first.nextCursor! })));
            // No stale content leaks through the fresh index either. The edited P2
            // passage is still a graph candidate of the seed record (all passages of
            // a seed record are admitted), but it carries the NEW text only.
            const fresh = await as('USR-CONTRACT', () => f.service.search({ query: TOKEN }));
            expect(fresh.hits).toHaveLength(8);
            expect(fresh.hits.map(h => markerOf(h.citation)).sort()).toEqual(['', '', 'C1', 'C2', 'C3', 'P1', 'P2', 'P3']);
            const p2 = fresh.hits.find(h => markerOf(h.citation) === 'P2')!;
            expect(p2.citation.excerpt).toContain('calibration drift observed');
            expect(p2.citation.excerpt).not.toContain(TOKEN);
            // A fresh post-rebuild walk is complete and duplicate-free over the new hit set.
            const rewalk = await walk(f, 'USR-CONTRACT', request);
            expect(rewalk.hits).toHaveLength(8);
            expect(new Set(idsOf(rewalk.hits)).size).toBe(8);
            expect(idsOf(rewalk.hits)).toEqual(idsOf(fresh.hits));
            expect(fresh.completeness).toBe('complete');
        }
        finally { await f.close(); }
    }, 120000);

    it('tolerates a no-op rebuild: generation does not move and the minted cursor stays valid', async () => {
        const f = await retrievalFixture();
        try {
            await saveDoc(f, PRINTER, 'Night printer run log', printerBody(), 'USR-CONTRACT');
            await saveDoc(f, CAMERA, 'Night camera run log', cameraBody(), 'USR-CONTRACT');
            await f.refresh();
            const request: SearchRequest = { query: TOKEN, limit: 1 };
            const first = await as('USR-CONTRACT', () => f.service.search(request));
            expect(first.nextCursor).toBeTruthy();
            const genBefore = generation(f);
            await f.refresh(); // zero content changes
            expect(generation(f)).toBe(genBefore); // observed: generation moves only on visible current change
            // The cursor minted before the no-op rebuild is still accepted and walks on.
            const second = await as('USR-CONTRACT', () => f.service.search({ ...request, cursor: first.nextCursor! }));
            expect(second.hits).toHaveLength(1);
            expect(second.hits[0]!.citation.id).not.toBe(first.hits[0]!.citation.id);
            const rest = await walk(f, 'USR-CONTRACT', { ...request, cursor: second.nextCursor! });
            const all = [first.hits[0]!, ...second.hits, ...rest.hits];
            expect(all).toHaveLength(8);
            expect(new Set(idsOf(all)).size).toBe(8);
        }
        finally { await f.close(); }
    }, 120000);

    it('invalidates a minted cursor when a membership grant changes the authorized record set', async () => {
        const f = await retrievalFixture();
        try {
            await create(f.ctx, 'user', { kind: 'user', recordId: OWNER_A, username: 'night-a', displayName: 'Night A', email: 'a@example.test', status: 'active' });
            await create(f.ctx, 'user', { kind: 'user', recordId: OWNER_B, username: 'night-b', displayName: 'Night B', email: 'b@example.test', status: 'active' });
            await saveDoc(f, PRINTER, 'Night printer run log', printerBody(), OWNER_A);
            await saveDoc(f, CAMERA, 'Night camera run log', cameraBody(), OWNER_B);
            await f.refresh();
            const request: SearchRequest = { query: TOKEN, limit: 1 };
            // Baseline: OWNER_A sees only the printer run; OWNER_B only the camera run.
            const preA = await as(OWNER_A, () => f.reads.view());
            expect(preA.ids.has(PRINTER)).toBe(true);
            expect(preA.ids.has(CAMERA)).toBe(false);
            const preB = await as(OWNER_B, () => f.service.search({ query: TOKEN }));
            expect(preB.hits).toHaveLength(4); // camera sections + camera title graph candidate
            expect(JSON.stringify(preB)).not.toContain('Night printer');
            const first = await as(OWNER_A, () => f.service.search(request));
            expect(first.nextCursor).toBeTruthy();
            expect(first.hits).toHaveLength(1);
            // Membership change: grant OWNER_A viewer on the camera run (ACL-only edit).
            const policy = (await f.ctx.store.list({ kind: 'access-policy' })).find(r => (r.payload as { resourceRef?: { id?: string } }).resourceRef?.id === CAMERA);
            expect(policy).toBeTruthy();
            const granted = await f.ctx.store.update({
                envelope: { ...policy!, payload: { ...(policy!.payload as object), visibility: 'shared', grants: [{ principalType: 'user', principalId: OWNER_A, role: 'viewer' }] } },
                expectedSha: token(policy!)!,
            });
            expect(granted.success).toBe(true);
            await f.refresh();
            const postA = await as(OWNER_A, () => f.reads.view());
            expect(postA.ids.has(CAMERA)).toBe(true); // the authorized record set changed
            expect([...postA.ids].sort()).not.toEqual([...preA.ids].sort());
            expect(postA.commit).not.toBe(preA.commit); // the ACL write advanced the commit too
            // OWNER_A's own minted cursor is stale even for the minting actor.
            await expectStaleCursor(() => as(OWNER_A, () => f.service.search({ ...request, cursor: first.nextCursor! })));
            // The same cursor replayed by another actor is stale as well (actor + set binding).
            await expectStaleCursor(() => as(OWNER_B, () => f.service.search({ ...request, cursor: first.nextCursor! })));
            // Fresh post-grant walks are complete over each actor's own authorized set.
            const walkA = await walk(f, OWNER_A, request);
            expect(walkA.hits).toHaveLength(8);
            expect(new Set(idsOf(walkA.hits)).size).toBe(8);
            expect(recordIdsOf(walkA.hits).sort()).toEqual([CAMERA, CAMERA, CAMERA, CAMERA, PRINTER, PRINTER, PRINTER, PRINTER]);
            const walkB = await walk(f, OWNER_B, request);
            expect(walkB.hits).toHaveLength(4);
            expect(recordIdsOf(walkB.hits)).toEqual([CAMERA, CAMERA, CAMERA, CAMERA]);
            const jsonB = JSON.stringify(walkB);
            expect(jsonB).not.toContain('Night printer'); // no cross-actor leakage
            expect(jsonB).not.toContain(PRINTER);
        }
        finally { await f.close(); }
    }, 120000);

    it('rejects garbage, wrong-context and malformed offsets with 400 while accepting a legitimate far offset', async () => {
        const f = await retrievalFixture();
        try {
            await saveDoc(f, PRINTER, 'Night printer run log', printerBody(), 'USR-CONTRACT');
            await f.refresh();
            const request: SearchRequest = { query: TOKEN, limit: 1 };
            const first = await as('USR-CONTRACT', () => f.service.search(request));
            expect(first.nextCursor).toBeTruthy();
            const minted = JSON.parse(Buffer.from(first.nextCursor!, 'base64url').toString('utf8')) as { context: string; offset: number };
            expect(minted.offset).toBe(1);
            const encode = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
            // Garbage that is not decodable JSON.
            await expectStaleCursor(() => as('USR-CONTRACT', () => f.service.search({ ...request, cursor: 'not!!a!!cursor' })));
            // Decodable JSON but a foreign context.
            await expectStaleCursor(() => as('USR-CONTRACT', () => f.service.search({ ...request, cursor: encode({ context: '0'.repeat(64), offset: 0 }) })));
            // Non-negative-integer offset violations against the real context.
            await expectStaleCursor(() => as('USR-CONTRACT', () => f.service.search({ ...request, cursor: encode({ context: minted.context, offset: -1 }) })));
            await expectStaleCursor(() => as('USR-CONTRACT', () => f.service.search({ ...request, cursor: encode({ context: minted.context, offset: 1.5 }) })));
            // Legitimate acceptance is preserved: the original cursor still walks, and a
            // far-but-well-formed offset is an honest empty page, not an invalid cursor.
            const second = await as('USR-CONTRACT', () => f.service.search({ ...request, cursor: first.nextCursor! }));
            expect(second.hits).toHaveLength(1);
            const far = await as('USR-CONTRACT', () => f.service.search({ ...request, cursor: encode({ context: minted.context, offset: 999 }) }));
            expect(far.hits).toEqual([]);
            expect(far.nextCursor).toBeUndefined();
            expect(far.completeness).toBe('complete');
        }
        finally { await f.close(); }
    }, 120000);
});