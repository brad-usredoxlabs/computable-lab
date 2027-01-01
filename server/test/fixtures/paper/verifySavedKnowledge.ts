import { expect } from 'vitest';
import { object, token } from '../../../src/revisions/RecordRevisionService.js';
import { create } from '../../../src/contracts/recordHarness.js';
import type { AppContext } from '../../../src/server.js';
import type { ArtifactBlobStore } from '../../../src/ingestion/ArtifactBlobStore.js';
import { retrievalFixture } from '../../../src/test-support/retrievalFixture.js';
import { PaperSharing, type ShareMode } from '../../../src/knowledge/paper/PaperSharing.js';
import { PaperProofReader } from '../../../src/knowledge/paper/PaperProofReader.js';
import type { PublicationReceipt } from '../../../src/knowledge/paper/PaperPublication.js';
import { nativeSourceTools } from '../../../src/retrieval/SourceTools.js';
import type { BindingRow } from '../../../src/graph-query/composableTypes.js';

export async function paperKnowledgeAcceptance(
  ctx: AppContext,
  root: string,
  blobs: ArtifactBlobStore,
  p: PublicationReceipt,
  bytes: Buffer,
  second: PublicationReceipt,
) {
  const actor = p.ownerUserId,
    other = 'USR-COLLIN',
    group = 'GRP-COLLIN';
  await create(ctx, 'group', {
    kind: 'group',
    recordId: group,
    name: 'collin',
    displayName: 'Collin group',
    status: 'active',
    memberUserIds: [other],
  });
  const ret = await retrievalFixture(ctx, root);
  try {
    const proof = new PaperProofReader(ctx, blobs),
      sharing = new PaperSharing(ctx);
    ctx.paperProofs = proof;
    const f = p.findings[0]!,
      claim = f.broaderClaim!.id;
    const question = async (user: string, text: string) => {
      const native = nativeSourceTools(ctx, user, ['lab.query'], async () => {});
      const out = (await native!.execute('lab_query', { queryVersion: 2, text, execute: true })) as {
        status: string;
        explain: string;
        result: { rows: BindingRow[] };
      };
      expect(out.status, JSON.stringify(out)).toBe('ready');
      expect(out.result, JSON.stringify(out)).toHaveProperty('rows');
      return out;
    };
    const ids = (rows: BindingRow[]) =>
      rows.flatMap((r) => (r.values.claim?.type === 'reference' ? [r.values.claim.value.id] : []));
    const support = 'What supports the claim that clofibrate can increase MUFA share?';
    await ret.refresh();
    for (const text of [
      'My knowledge',
      'monounsaturated fatty acid',
      'unsaturated fatty acids',
      'MUFA in any phospholipid fraction',
    ]) {
      expect(ids((await question(actor, text)).result.rows), text).toContain(f.claim.id);
    }
    for (const text of ['Did nervonic acid increase?', 'Did the share rise in PS alone?']) {
      const out = await question(actor, text);
      expect(out.explain).toMatch(/class|pooled|combined/i);
    }
    expect(
      (await question(actor, 'effects of PPARα agonists on lipid composition')).result.rows,
    ).toHaveLength(0);
    expect((await question(actor, support)).result.rows).toHaveLength(2);
    expect((await question(other, 'My knowledge')).result.rows).toHaveLength(0);
    const exact = { kind: 'record' as const, ref: f.evidence };
    const denied = () => expect(proof.proof(other, exact)).rejects.toMatchObject({ status: 404 });
    await denied();
    const update = async (mode: ShareMode, publication = p) => {
      const choice = {
        publication: publication.id,
        candidate: publication.findings[0]!.candidateId,
        claim,
        principalType: 'group' as const,
        principalId: group,
        mode,
      };
      const review = await sharing.preview(actor, choice);
      expect(review.records.map((r) => r.id)).not.toContain(f.claim.id);
      await sharing.apply(actor, choice, review.reviewHash);
      await ret.refresh();
    };
    await update('claim');
    expect(ids((await question(other, 'My knowledge')).result.rows)).toEqual([claim]);
    expect(await proof.contributions(other, claim)).toEqual({ contributions: [], shares: [] });
    await denied();
    await update('evidence');
    const read = await proof.contributions(other, claim);
    expect(read.shares).toEqual([]);
    expect(read.contributions.map((c) => c.assertion)).toEqual([f.assertion.id]);
    expect(ids((await question(other, support)).result.rows)).toEqual([claim]);
    const opened = await proof.proof(other, exact);
    if (Buffer.isBuffer(opened)) throw Error('Expected saved paper passages');
    expect(opened.entries.map((e) => e.quote)).not.toContain('');
    expect(opened.entries.every((e) => !e.originalPdf)).toBe(true);
    const panel = opened.entries.find((e) => e.figure)!;
    const crop = await proof.proof(other, exact, panel.id, 'panel');
    expect(Buffer.isBuffer(crop) && crop.toString('ascii', 12, 16)).toBe('IHDR');
    await expect(proof.proof(other, exact, panel.id, 'pdf')).rejects.toMatchObject({ status: 404 });
    const native = nativeSourceTools(ctx, other, ['lab.read_source'], async () => {})!;
    const args = { paperEvidence: { source: exact, anchor: panel.id } };
    expect(await native.execute('lab_read_source', args)).toMatchObject({
      entries: [{ quote: panel.quote }],
    });
    const citations = opened.entries.flatMap((e) => e.citations);
    expect(citations.length).toBeGreaterThan(0);
    const locator = citations[0]!.locator;
    expect(await native.execute('lab_read_source', { locator })).toMatchObject({
      excerpt: citations[0]!.excerpt,
    });
    await update('pdf');
    expect(await proof.proof(other, exact, panel.id, 'pdf')).toEqual(bytes);
    const view = await ctx.sourceReads!.view({ userId: other });
    expect(view.ids.has(p.draftId)).toBe(false);
    expect(view.ids.has(f.claim.id)).toBe(false);
    // Removing only paper access must also invalidate a warm evidence citation.
    const paperAcl = (await ctx.authorizationService.findPolicyForRecord(p.source.id))!;
    const policy = object(paperAcl.payload);
    const changed = await ctx.store.update({
      envelope: { ...paperAcl, payload: { ...policy, grants: [] } },
      expectedSha: token(paperAcl)!,
    });
    expect(changed.success).toBe(true);
    await ret.refresh();
    expect((await ctx.sourceReads!.view({ userId: other })).ids.has(f.evidence.id)).toBe(false);
    await expect(native.execute('lab_read_source', { locator })).rejects.toMatchObject({ status: 404 });
    await denied();
    await update('revoke');
    expect((await question(other, 'My knowledge')).result.rows).toHaveLength(0);
    await denied();
    await expect(native.execute('lab_read_source', { locator })).rejects.toMatchObject({ status: 404 });
    await expect(native.execute('lab_read_source', args)).rejects.toMatchObject({ status: 404 });
    for (const asset of ['panel', 'pdf'] as const)
      await expect(proof.proof(other, exact, panel.id, asset)).rejects.toMatchObject({ status: 404 });
    // Independent contributions to one broader proposition retain independent grants.
    await update('evidence');
    await update('evidence', second);
    expect((await proof.contributions(other, claim)).contributions).toHaveLength(2);
    await update('revoke');
    expect((await proof.contributions(other, claim)).contributions.map((c) => c.assertion)).toEqual([
      second.findings[0]!.assertion.id,
    ]);
    await denied();
    await update('revoke', second);
    // Synthetic, explicitly identified propositions qualify the positive agonist join.
    const subject = { kind: 'ontology', namespace: 'TEST', id: 'TEST:compound', label: 'Fixture compound' };
    const quantity = object((await ctx.store.get(f.claim.id))!.payload).object;
    const phenotype = await create(ctx, 'claim', {
      kind: 'claim',
      id: 'CLM-TEST-PHENOTYPE',
      paperStatement: true,
      statement: 'Fixture compound changes MUFA share.',
      subject,
      predicate: {
        kind: 'ontology',
        namespace: 'CL',
        id: 'CL:increases_relative_to_comparator',
        label: 'increases',
      },
      object: quantity,
    });
    await ctx.authorizationService.ensureOwnerPolicy(phenotype, actor, undefined, 'creator-private');
    const agonism = await create(ctx, 'claim', {
      kind: 'claim',
      id: 'CLM-TEST-AGONISM',
      statement: 'Fixture compound acts as a PPARα agonist.',
      subject,
      predicate: { kind: 'ontology', namespace: 'CL', id: 'CL:agonist_of', label: 'agonist of' },
      object: { kind: 'ontology', namespace: 'TEST', id: 'TEST:receptor', label: 'PPARα' },
    });
    await ctx.authorizationService.ensureOwnerPolicy(agonism, actor, undefined, 'creator-private');
    await ret.refresh();
    const agonists = 'effects of PPARα agonists on lipid composition';
    expect(ids((await question(actor, agonists)).result.rows)).toEqual([phenotype.recordId]);
    expect((await question(other, agonists)).result.rows).toHaveLength(0);
  } finally {
    await ret.close();
  }
}
