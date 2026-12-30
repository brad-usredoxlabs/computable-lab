import { it, expect, vi } from 'vitest';
import Fastify from 'fastify';
import { recordHarness } from '../../contracts/recordHarness.js';
import { registerCllRoutes } from './cll.js';
import * as spine from '../../resolve/index.js';
import * as vendor from '../handlers/VendorExaHandlers.js';
import type { SourceReadService } from '../../security/SourceReadService.js';
import { anchorFields } from '../../cll/materialSearch.js';
// @ts-expect-error Pi package is standalone JavaScript
import { client } from '../../../../pi-lab/client.js';

it('pins ontology and catalog hits to reviewed records and supports local reuse', async () => {
  const f = await recordHarness(),
    app = Fastify(),
    actor = 'USR-CONTRACT';
  const ids = new Set<string>();
  const entries = new Map<string, { kind: string }>();
  const reads = {
    view: async () => ({
      ids,
      entries,
      store: f.ctx.store,
      records: async (keys: string[]) => Promise.all(keys.map((id) => f.ctx.store.get(id))),
    }),
  } as unknown as SourceReadService;
  registerCllRoutes(
    app,
    async () => actor,
    () => undefined,
    { ...f.ctx, sourceReads: reads },
  );
  try {
    const lab = client({ api: await app.listen({ host: '127.0.0.1', port: 0 }), session: 'fixture' });
    const query = (query: string) => lab.query({ query });
    const resolve = vi.spyOn(spine, 'createResolveSpineFromContext').mockReturnValue({
      resolve: async (term, options) => {
        options?.onProvider?.({ source: 'oak', status: 'unavailable' });
        options?.onProvider?.({ source: 'ols4', status: term === 'Offline' ? 'timeout' : 'ok' });
        if (term !== 'Example') return [];
        return [
          {
            source: 'ols4',
            namespace: 'TEST',
            curie: 'TEST:1',
            label: 'Example',
            tier: 3,
            level: 'concept',
            score: 1,
          },
          {
            source: 'local-record',
            namespace: 'local',
            curie: 'local:ignore',
            label: 'Example',
            tier: 1,
            level: 'concept',
            score: 1,
          },
        ];
      },
    });
    const exa = vi.spyOn(vendor, 'searchVendorProducts').mockResolvedValue({
      configured: true,
      query: 'Example',
      items: [
        {
          id: 'abc',
          url: 'https://example.org/test',
          title: 'Example product',
          source: 'exa',
          category: 'catalog',
        },
      ],
    });
    const local = 'SEARCH materials FOR "Example";';
    expect((await query(local)).rows).toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
    const material = (await query('DESCRIBE KIND material;')).rows[0];
    expect(material.fieldMeanings.ontology_links).toContain('role identity');
    expect(material.fieldMeanings.class).toContain('broader');
    expect((await query('DESCRIBE KIND vendor_product;')).rows[0].fieldMeanings.material_ref).toContain(
      'shared material',
    );
    const unavailable = await query('SEARCH ontology FOR "Offline";');
    expect(unavailable).toMatchObject({ rows: [], partial: true, truncated: false });
    expect(unavailable.providers).toContainEqual({ source: 'ols4', status: 'timeout' });
    expect(unavailable.hint).toContain('incomplete');
    expect(await query('SEARCH ontology FOR "Absent";')).toMatchObject({ rows: [], partial: false });
    const found = await query('SEARCH ontology FOR "Example" LIMIT 5;');
    expect(found.rows).toHaveLength(1);
    expect(exa).not.toHaveBeenCalled();
    const anchor = found.rows[0].anchor;
    expect(() => anchorFields(f.ctx, 'USR-OTHER', { anchor, target: 'material', supplied: {} })).toThrow(
      /Unknown search/,
    );
    const hit = (await query('SEARCH vendors FOR "Example";')).rows[0];
    const insert = (a: string) =>
      'INSERT INTO material(name,domain) VALUES ("Example","chemical") ANCHOR "' + a + '";';
    await expect(lab.propose({ source: insert(hit.anchor) })).rejects.toThrow(/ontology anchor/);
    await expect(lab.propose({ source: insert('hit-' + '0'.repeat(32)) })).rejects.toThrow(/Unknown search/);
    const prepare = async (source: string) => lab.prepare((await lab.propose({ source })).proposal);
    const draft = await prepare(insert(anchor));
    expect(draft.writes[0].payload.class[0].id).toBe('TEST:1');
    expect(draft.writes[0].payload.ontology_links).toMatchObject([
      { role: 'identity', ref: { id: 'TEST:1', namespace: 'TEST', label: 'Example' } },
    ]);
    expect(await f.ctx.store.list({ kind: 'material' })).toHaveLength(0);
    const saved = await lab.decide(draft.review, 'approve');
    ids.add(saved.recordId);
    entries.set(saved.recordId, { kind: 'material' });
    expect((await query(local)).rows[0]).toMatchObject({
      recordId: saved.recordId,
      identity: { id: 'TEST:1' },
    });
    expect((await query('SEARCH materials FOR "TEST:1";')).rows[0].recordId).toBe(saved.recordId);
    exa.mockResolvedValue({ configured: false, reason: 'not_configured', items: [], query: 'Example' });
    await expect(query('SEARCH vendors FOR "Example";')).rejects.toThrow(/not_configured/);
    const product = await prepare(
      'INSERT INTO vendor_product(name,vendor,catalog_number,material_ref) VALUES ("Example product","Seller","X-1","' +
        saved.recordId +
        '") ANCHOR "' +
        hit.anchor +
        '";',
    );
    expect(product.writes[0].payload).toMatchObject({
      material_ref: { id: saved.recordId },
      product_url: hit.url,
      provenance: { source: 'exa', sourceId: 'abc' },
    });
    const receipt = await lab.decide(product.review, 'approve');
    expect(receipt.status).toBe('committed');
    ids.add(receipt.recordId);
    entries.set(receipt.recordId, { kind: 'vendor-product' });
    expect((await query('SEARCH concepts FOR "Example";')).rows).toMatchObject([
      { id: 'TEST:1', products: 1 },
    ]);
    expect((await query('DESCRIBE CONCEPT @"TEST:1";')).rows[0].records).toMatchObject([
      { recordId: saved.recordId },
      { recordId: receipt.recordId, catalogNumber: 'X-1' },
    ]);
    const bare = await prepare('INSERT INTO material(name,domain) VALUES ("Other","chemical");');
    const other = await lab.decide(bare.review, 'approve');
    const edit = await prepare(
      'UPDATE material @"' +
        other.recordId +
        '" EXPECT REVISION "' +
        other.revision +
        '" ANCHOR "' +
        anchor +
        '";',
    );
    expect(edit.writes[0].payload.ontology_links[0].ref.id).toBe('TEST:1');
    expect((await lab.decide(edit.review, 'approve')).status).toBe('committed');
  } finally {
    vi.restoreAllMocks();
    await app.close();
    await f.close();
  }
}, 60000);
