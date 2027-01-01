import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { retrievalFixture } from '../retrieval/retrievalFixture.js';
import { ProtocolSourceWorkbench } from '../ingestion/ProtocolSourceWorkbench.js';
import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { SourceUnavailable } from '../retrieval/types.js';
import { token } from '../revisions/RecordRevisionService.js';
import type { Row } from './contract.js';

export async function retention() {
  const rows: Row[] = [];
  async function check(id: string, test: () => Promise<boolean>) {
    const start = performance.now();
    const pass = await test();
    rows.push({ id, pass, ms: Math.round(performance.now() - start) });
  }
  const owner = 'USR-CONTRACT',
    reader = 'USR-READER',
    id = 'DOC-BENCH';
  const root = await mkdtemp(join(tmpdir(), 'cl-retention-'));
  let f: Awaited<ReturnType<typeof retrievalFixture>> | undefined;
  const search = (query: string, userId = owner) =>
    withReadActor({ userId }, () => f!.service.search({ query }));
  const payload = (value: string) => ({
    kind: 'controlled-document',
    id,
    title: 'Archive reference',
    state: 'draft',
    lifecycleId: 'document-controlled-signing',
    body: '<p>Reference number ' + value + '</p>',
  });
  try {
    f = await retrievalFixture(root);
    for (const user of [owner, reader]) {
      await create(f.ctx, 'user', {
        kind: 'user',
        recordId: user,
        username: user.toLowerCase(),
        displayName: user,
        email: user + '@example.test',
        status: 'active',
      });
    }
    const doc = await create(f.ctx, 'controlled-document', payload('AX4691'));
    await f.ctx.authorizationService.ensureOwnerPolicy(doc, owner);
    await f.refresh();
    const first = (await search('AX4691')).hits.find((h) => h.citation.excerpt.includes('AX4691'))?.citation;
    if (!first) throw Error('Initial citation missing');
    const read = (userId = owner) =>
      withReadActor({ userId }, () => f!.service.readSource({ locator: first.locator }));
    await check('immediate', async () => first.excerpt === (await read()).excerpt);
    await f.close();
    f = undefined;
    f = await retrievalFixture(root);
    await check('reopen-store-and-index', async () =>
      (await search('AX4691')).hits.some((h) => h.citation.id === first.id),
    );
    await check('independent-reader-context', async () => first.excerpt === (await read()).excerpt);
    const changed = await f.ctx.store.update({
      envelope: { ...doc, payload: payload('BX7724') },
      expectedSha: token(doc)!,
    });
    if (!changed.success) throw Error('Fixture edit failed');
    await f.refresh();
    await check('correction-visible', async () =>
      (await search('BX7724')).hits.some((h) => h.citation.excerpt.includes('BX7724')),
    );
    await check('superseded-text-absent', async () => {
      const result = await search('AX4691');
      return result.completeness === 'complete' && !result.hits.length;
    });
    await check('historical-citation', async () => {
      const previous = await read();
      return previous.sourceState === 'historical' && previous.excerpt === first.excerpt;
    });
    const grant = async (allow: boolean) => {
      const policy = await f!.ctx.authorizationService.findPolicyForRecord(id);
      if (!policy) throw Error('Missing fixture ACL');
      const result = await f!.ctx.store.update({
        envelope: {
          ...policy,
          payload: {
            ...(policy.payload as object),
            visibility: allow ? 'shared' : 'private',
            grants: allow ? [{ principalType: 'user', principalId: reader, role: 'viewer' }] : [],
          },
        },
        expectedSha: token(policy)!,
      });
      if (!result.success) throw Error('Fixture ACL edit failed');
      await f!.refresh();
    };
    await grant(true);
    await check('granted-history', async () => (await read(reader)).excerpt === first.excerpt);
    await grant(false);
    await check('revoked-history', async () => {
      try {
        await read(reader);
        return false;
      } catch (error) {
        return error instanceof SourceUnavailable && error.code === 'unavailable-source';
      }
    });
    await check('revoked-search', async () => {
      const result = await search('BX7724', reader);
      return !result.hits.length && !JSON.stringify(result).includes(id);
    });
    await f.refresh();
    await check(
      'repeat-index',
      async () =>
        (await search('BX7724')).hits.filter((h) => h.citation.excerpt.includes('BX7724')).length === 1,
    );
    const second = await create(f.ctx, 'controlled-document', { ...payload('CX8812'), id: 'DOC-CONFLICT' });
    await f.ctx.authorizationService.ensureOwnerPolicy(second, owner);
    await f.refresh();
    await check('both-conflicting-sources-findable', async () => {
      const result = await search('Reference number');
      return ['BX7724', 'CX8812'].every((value) =>
        result.hits.some((h) => h.citation.excerpt.includes(value)),
      );
    });
    await check('duplicate-acquisition', async () => {
      const { ctx } = f!;
      const url = 'https://fixture.invalid/reference.pdf';
      let downloads = 0;
      const acquire = async () => {
        downloads++;
        const source = await create(ctx, 'vendor-pdf', {
          recordId: 'VPDF-DEMO',
          kind: 'vendor-pdf',
          state: 'ingested',
          title: 'Archive',
          source: { engine: 'exa', url, ingestedAt: '2026-01-01T00:00:00Z' },
          extractedText: [{ pageNumber: 1, text: 'Archive' }],
        });
        await ctx.authorizationService.ensureOwnerPolicy(source, owner);
        return { recordedArtifact: { recordId: source.recordId } };
      };
      const select = () =>
        new ProtocolSourceWorkbench(ctx.store, (actor, record) =>
          ctx.authorizationService.canAccess(actor, 'read', record),
        ).acquire(owner, 'RUN-BENCH', { method: 'url', url }, acquire);
      const firstSave = await select(),
        again = await select();
      return (
        firstSave.status === 'ready' &&
        again.status === 'ready' &&
        again.sourceId === firstSave.sourceId &&
        downloads === 1
      );
    });
    return { rows };
  } finally {
    await f?.close();
    await rm(root, { recursive: true, force: true });
  }
}
