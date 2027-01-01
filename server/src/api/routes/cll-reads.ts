import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { chatRead, compactRead } from '../../cll/chatRead.js';
import { object, token } from '../../revisions/RecordRevisionService.js';
import type { SourceReadService, ReadView } from '../../security/SourceReadService.js';

const query = z.strictObject({
  query: z.string().trim().min(1).max(4096),
  format: z.literal('table').optional(),
  limit: z.number().int().min(1).max(100).default(30),
});
const source = z.strictObject({
  recordId: z.string().min(1).max(256),
  revision: z.string().min(1).max(256).optional(),
});

async function readable(view: ReadView, id: string) {
  if (!view.ids.has(id)) return;
  const [record] = await view.records([id]);
  if (record?.recordId === id && token(record)) return record;
  return undefined;
}

// Resolve both records in the same permission snapshot. Never follow an arbitrary path or URL.
async function plate(view: ReadView, id: string, revision?: string) {
  const record = await readable(view, id);
  if (!record || (revision && token(record) !== revision)) return;
  const linked = object(record.payload).methodEventGraphId;
  const graph =
    view.entries.get(id)?.kind === 'run' && typeof linked === 'string'
      ? await readable(view, linked)
      : record;
  if (!graph || view.entries.get(graph.recordId)?.kind !== 'event-graph') return;
  const { events, labwares } = object(graph.payload);
  if (!Array.isArray(events) || !Array.isArray(labwares)) return;
  return {
    recordId: id,
    revision: token(record),
    graphId: graph.recordId,
    graphRevision: token(graph),
    graph: { events, labwares },
  };
}

export function registerCllReads(
  app: FastifyInstance,
  identity: (req: FastifyRequest) => Promise<string | null | undefined>,
  reads: SourceReadService,
  host: import('../../server.js').AppContext,
) {
  for (const path of ['query', 'plate-source']) {
    app.post('/cll/' + path, { bodyLimit: 16384 }, async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const userId = await identity(req);
      if (!userId) return reply.code(401).send({ message: 'Sign in to read lab records.' });
      const args = (path === 'query' ? query : source).safeParse(req.body);
      if (!args.success) return reply.code(400).send({ message: 'Invalid read request.' });
      const open = () => reads.view({ userId });
      // chatRead includes each source revision in its result. Standalone reads have no browser task to update.
      const result =
        'query' in args.data
          ? await chatRead(args.data.query, args.data.limit, open, async () => {}, { host, actor: userId })
          : await plate(await open(), args.data.recordId, args.data.revision);
      if (userId !== (await identity(req)))
        return reply.code(403).send({ message: 'Read identity changed.' });
      if (!result) return reply.code(404).send({ message: 'Plate unavailable or revision changed.' });
      if ('error' in result && result.error) return reply.code(400).send({ message: result.error });
      if ('rows' in result && 'query' in args.data && args.data.format === 'table')
        return compactRead(result);
      return result;
    });
  }
}
