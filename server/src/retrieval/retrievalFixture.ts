import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { recordHarness } from '../contracts/recordHarness.js';
import { IndexManager } from '../index/IndexManager.js';
import { SourceReadService } from '../security/SourceReadService.js';
import { createSourceRetrievalService } from './SourceRetrievalService.js';
import { createGraphQueryService } from '../graph-query/service.js';
import { JsonLdIndex } from '../jsonld-index/index.js';
import { JsonLdProjector } from '../jsonld/JsonLdProjector.js';
export async function retrievalFixture(existingRoot?: string) {
  const h = await recordHarness(existingRoot);
  const empty = join(h.root, 'empty');
  await mkdir(empty, { recursive: true });
  const metadata = new IndexManager(h.ctx.repoAdapter, { cachePath: join(h.root, 'metadata.sqlite') });
  await metadata.rebuild(empty);
  const reads = new SourceReadService(h.ctx.store, metadata);
  const jsonLd = new JsonLdIndex({ dbPath: join(h.root, 'jsonld.sqlite') }),
    projector = new JsonLdProjector();
  const graph = await createGraphQueryService({
    ...h.ctx,
    indexManager: metadata,
    sourceReads: reads,
    jsonLdIndex: jsonLd,
  });
  const service = createSourceRetrievalService(
    { ...h.ctx, indexManager: metadata, sourceReads: reads, graphQueryService: graph },
    join(h.root, 'passages.sqlite'),
  );
  const refresh = async () => {
    await metadata.rebuild(empty);
    for (const entry of await metadata.query({})) {
      const record = !['analysis-output-artifact', 'sequence', 'sequence-record'].includes(entry.kind ?? '')
        ? await h.ctx.store.get(entry.recordId)
        : {
            recordId: entry.recordId,
            schemaId: entry.schemaId,
            payload: { kind: entry.kind, title: entry.title },
          };
      if (record) jsonLd.upsert(projector.project(record));
    }
    await graph.rebuild();
    await service.rebuild();
  };
  return {
    ...h,
    metadata,
    reads,
    service,
    refresh,
    async close() {
      await service.close();
      await graph.close();
      jsonLd.close();
      metadata.close();
      await h.close();
    },
  };
}
