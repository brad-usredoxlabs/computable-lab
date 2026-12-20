import { create } from '../contracts/recordHarness.js';
import { withReadActor } from '../security/SourceReadService.js';
import { retrievalFixture } from '../retrieval/retrievalFixture.js';
import { retrievalScore, type Row, type Suite } from './contract.js';
import { decode } from './documents.js';

export async function discovery(root: string, s: Suite) {
  const f = await retrievalFixture();
  const started = performance.now();
  const sources = new Map<string, string>();
  const rows: Row[] = [];
  const actor = 'USR-CONTRACT';
  try {
    for (const doc of s.documents) {
      const recordId = 'VPDF-' + doc.sha256.slice(0, 12).toUpperCase();
      if (sources.has(recordId)) throw Error('Duplicate source ID');
      const extractedText = await decode(root, f.root, doc);
      const record = await create(f.ctx, 'vendor-pdf', {
        kind: 'vendor-pdf',
        recordId,
        title: doc.path.split('/').pop(),
        state: 'ingested',
        source: {
          engine: 'exa',
          url: 'https://fixture.invalid/' + recordId + '.pdf',
          ingestedAt: '2026-01-01T00:00:00Z',
        },
        extractedText,
      });
      await f.ctx.authorizationService.ensureOwnerPolicy(record, actor);
      sources.set(recordId, doc.path);
      console.log('Indexed input', sources.size, '/', s.documents.length, extractedText.length, 'pages');
    }
    await f.refresh();
    const pointers = f.service.index.current();
    const coverage = [...sources].map(([id, path]) => {
      const pointer = pointers.find((p) => p.record_id === id);
      const manifest = pointer ? f.service.index.manifest(pointer.manifest_key) : undefined;
      return { path, state: manifest?.state ?? 'missing', diagnostic: manifest?.diagnostic?.code };
    });
    const setupMs = Math.round(performance.now() - started);
    for (const c of s.discovery) {
      const start = performance.now();
      try {
        const result = await withReadActor({ userId: actor }, () => f.service.search({ query: c.question }));
        const hits = result.hits.map(({ citation: { locator } }) => {
          if (locator.kind === 'historical-capture') throw Error('Unexpected capture');
          const id = locator.kind === 'record' ? locator.ref.id : locator.recordId;
          return { source: sources.get(id) ?? id, page: locator.anchor.pageNumber };
        });
        const score = retrievalScore(c, hits);
        rows.push({
          id: c.id,
          ms: Math.round(performance.now() - start),
          ...score,
          pass: score.pass && (c.source !== null || result.completeness === 'complete'),
          completeness: result.completeness,
          gaps: result.gaps.map((g) => g.diagnostic.code),
          hits,
        });
      } catch {
        rows.push({
          id: c.id,
          pass: false,
          error: 'search failed',
          ms: Math.round(performance.now() - start),
        });
      }
    }
    return { rows, setupMs, coverage };
  } finally {
    await f.close();
  }
}
