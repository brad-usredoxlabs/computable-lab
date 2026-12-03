import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppContext } from '../server.js';
import { IndexManager } from '../index/IndexManager.js';
import { SourceReadService } from '../security/SourceReadService.js';
import { JsonLdIndex } from '../jsonld-index/index.js';
import { JsonLdProjector } from '../jsonld/JsonLdProjector.js';
import { createGraphQueryService } from '../graph-query/service.js';
import { createSourceRetrievalService } from '../retrieval/SourceRetrievalService.js';
import { retrievalPolicy } from '../security/SourceReadService.js';
/** Attach real derived retrieval to a disposable canonical-record fixture. */
export async function retrievalFixture(ctx: AppContext, root: string) {
    const empty = join(root, 'retrieval-empty');
    await mkdir(empty, { recursive: true });
    const metadata = new IndexManager(ctx.repoAdapter, { cachePath: join(root, 'retrieval-metadata.sqlite') });
    await metadata.rebuild(empty);
    const reads = new SourceReadService(ctx.store, metadata), jsonLd = new JsonLdIndex({ dbPath: join(root, 'retrieval-jsonld.sqlite') }), projector = new JsonLdProjector();
    const graph = await createGraphQueryService({ ...ctx, indexManager: metadata, sourceReads: reads, jsonLdIndex: jsonLd, graphIndexPath: join(root, 'retrieval-graph.sqlite') });
    Object.assign(ctx, { indexManager: metadata, sourceReads: reads, jsonLdIndex: jsonLd, jsonLdProjector: projector, graphQueryService: graph });
    const service = createSourceRetrievalService(ctx, join(root, 'retrieval-passages.sqlite'));
    ctx.sourceRetrieval = service;
    graph.attachSources({repoAdapter:ctx.repoAdapter,validator:ctx.validator,sourceRetrieval:service,...(ctx.actionProvenance?{actionProvenance:ctx.actionProvenance}:{})});
    const refresh = async () => {
        await metadata.rebuild(empty);
        for (const entry of await metadata.query({})) {
            const record = retrievalPolicy.query.excludedBodyKinds.includes(entry.kind ?? '') ? { recordId: entry.recordId, schemaId: entry.schemaId, payload: { kind: entry.kind, title: entry.title } } : await ctx.store.get(entry.recordId);
            if (record)
                jsonLd.upsert(projector.project(record));
        }
        await graph.rebuild();
        await service.rebuild();
    };
    return { service, metadata, refresh, async close() { await service.close(); await graph.close(); jsonLd.close(); metadata.close(); } };
}
