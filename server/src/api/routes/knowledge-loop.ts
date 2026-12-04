import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppContext } from '../../server.js';
import {
  RunKnowledge,
  predictionRequest,
  resultRequest,
  runKnowledgeView,
} from '../../knowledge/RunKnowledge.js';
import { KnowledgeDataset, datasetRequest } from '../../analysis/KnowledgeDataset.js';
import { SourceUnavailable } from '../../retrieval/types.js';
import { object } from '../../revisions/RecordRevisionService.js';

export function registerKnowledgeLoop(app: FastifyInstance, ctx: AppContext) {
  app.register(
    async (routes) => {
      const actors = new WeakMap<FastifyRequest, string>();
      const actor = (req: FastifyRequest) => actors.get(req)!;
      routes.addHook('onRequest', async (req, reply) => {
        reply.header('Cache-Control', 'private, no-store');
        const user = await ctx.localIdentityService.resolveRequestUser(req, {
          requireExplicitIdentity: true,
        });
        if (!user?.userId) return reply.code(401).send({ error: 'Choose a lab user.' });
        actors.set(req, user.userId);
      });
      routes.setErrorHandler((err, req, reply) => {
        const e = err as Error & { status?: number; statusCode?: number };
        const code = err instanceof z.ZodError ? 400 : (e.status ?? e.statusCode ?? 500);
        if (code >= 500) req.log.error(err);
        return reply.code(code).send({
          error:
            code === 404
              ? 'Knowledge source unavailable.'
              : code >= 500
                ? 'Knowledge operation unavailable.'
                : e.message,
        });
      });
      routes.get<{ Params: { id: string }; Querystring: { mechanism?: string } }>('/runs/:id', (req) =>
        runKnowledgeView(ctx, actor(req), req.params.id, req.query.mechanism),
      );
      routes.get<{ Params: { id: string } }>('/mechanisms/:id', (req) =>
        runKnowledgeView(ctx, actor(req), undefined, req.params.id),
      );
      routes.get('/options', async (req) => {
        const view = await ctx.sourceReads?.view({ userId: actor(req) });
        if (!view) throw new SourceUnavailable();
        const kinds = [
          'mechanism-model',
          'assertion',
          'source-experiment',
          'measurement-definition',
          'paper-observation',
          'analysis-output-artifact',
        ];
        const choices = [];
        const entries = [...view.entries.values()].filter(
          (e) =>
            kinds.includes(e.kind ?? '') &&
            view.ids.has(e.recordId) &&
            (e.kind !== 'analysis-output-artifact' || e.knowledgeSources?.length),
        );
        for (const r of await view.records(entries.map((e) => e.recordId))) {
          const entry = view.entries.get(r.recordId)!,
            p = object(r.payload);
          if (entry.kind === 'analysis-output-artifact' && !p.datasetDefinition) continue;
          const measure =
            entry.kind === 'paper-observation'
              ? view.entries.get(String(object(p.measurement).id))
              : undefined;
          choices.push({
            id: entry.recordId,
            kind: entry.kind,
            label: String(
              p.title ?? p.statement ?? (measure?.title ? measure.title + ' · ' + p.origin : entry.recordId),
            ),
            ...(entry.kind === 'mechanism-model'
              ? { edges: (p.edges as { id: string }[]).map((e) => e.id) }
              : {}),
          });
        }
        return choices;
      });
      routes.post('/predictions', (req) =>
        new RunKnowledge(ctx, actor(req)).freeze(predictionRequest.parse(req.body)),
      );
      routes.post('/results', (req) =>
        new RunKnowledge(ctx, actor(req)).recordResult(resultRequest.parse(req.body)),
      );
      routes.post('/datasets', (req) =>
        new KnowledgeDataset(ctx, actor(req)).build(datasetRequest.parse(req.body)),
      );
      routes.get<{ Params: { id: string } }>('/datasets/:id', (req) =>
        new KnowledgeDataset(ctx, actor(req)).load(req.params.id),
      );
      routes.post<{ Params: { id: string } }>('/datasets/:id/export', async (req, reply) => {
        const { requestId } = z
          .object({ requestId: z.string().min(1).max(128) })
          .strict()
          .parse(req.body);
        const result = await new KnowledgeDataset(ctx, actor(req)).export(req.params.id, requestId);
        return reply
          .header('Content-Disposition', 'attachment; filename="knowledge-dataset.json"')
          .header('X-Export-Receipt', result.receipt.id)
          .type('application/json')
          .send(result.bytes);
      });
    },
    { prefix: '/knowledge' },
  );
}
