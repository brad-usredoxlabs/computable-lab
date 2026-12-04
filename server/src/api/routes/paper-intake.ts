import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppContext } from '../../server.js';
import type { ArtifactBlobStore } from '../../ingestion/ArtifactBlobStore.js';
import {
  paperPolicy,
  PaperInputError,
  type PaperFetch,
  type SourceChoice,
} from '../../knowledge/paper/PaperAcquisition.js';
import {
  PaperSourceWorkbench,
  reviewSchema,
  type SelectionInput,
} from '../../knowledge/paper/PaperSourceWorkbench.js';

export function registerPaperIntakeRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  blobs: ArtifactBlobStore,
  fetcher?: PaperFetch,
) {
  const service = new PaperSourceWorkbench(ctx, blobs, fetcher);
  app.register(
    async (routes) => {
      routes.addContentTypeParser(
        'application/pdf',
        { parseAs: 'buffer', bodyLimit: paperPolicy.maxPdfBytes },
        (_req, body, done) => done(null, body),
      );
      routes.addHook('onRequest', async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        const identity = await ctx.localIdentityService.resolveRequestUser(req, {
          requireExplicitIdentity: true,
        });
        if (!identity.userId) return reply.code(401).send({ error: 'Select or sign in as a lab user.' });
        actors.set(req, identity.userId);
      });
      const actors = new WeakMap<FastifyRequest, string>();
      const actor = (req: FastifyRequest) => actors.get(req)!;
      const validate = (value: unknown, name: string) => {
        if (!ctx.validator.validate(value, reviewSchema + '#/$defs/' + name).valid)
          throw new PaperInputError('Invalid paper ' + name + '.');
      };
      routes.setErrorHandler((err, _req, reply) => {
        const e = err as Error & { status?: number; statusCode?: number };
        const code = e.status ?? e.statusCode ?? 500;
        return reply
          .code(code)
          .send({
            error:
              code === 404
                ? 'Paper source unavailable.'
                : code >= 500
                  ? 'Paper acquisition unavailable. Retry or upload a PDF.'
                  : e.message,
          });
      });
      routes.post<{ Body: SourceChoice }>('/', (req) => {
        validate(req.body, 'source');
        return service.select(actor(req), req.body);
      });
      routes.post<{ Querystring: { fileName?: string } }>(
        '/upload',
        { bodyLimit: paperPolicy.maxPdfBytes },
        async (req) => {
          if (!Buffer.isBuffer(req.body)) throw new PaperInputError('Choose a PDF to upload.');
          const review = await service.select(actor(req), {
            method: 'upload',
            value: createHash('sha256').update(req.body).digest('hex'),
          });
          return service.acquire(actor(req), review.id, req.body, req.query.fileName?.slice(0, 256));
        },
      );
      routes.get<{Querystring:{objectType:string;role:string;q:string}}>('/terms',async req=>{
        const {objectType,role,q}=req.query;
        if(!ctx.paperClaimDrafts||typeof q!=='string'||q.length<2||q.length>256||typeof role!=='string'||typeof objectType!=='string')throw new PaperInputError('Choose a role and enter a search term.');
        return {results:await ctx.paperClaimDrafts.terms(actor(req),objectType,role,q)};
      });
      type Id = { id: string };
      type Version = Id & { revision: string };
      routes.get<{ Params: Id }>('/:id', (req) => service.get(actor(req), req.params.id));
      routes.post<{ Params: Id; Querystring: { fileName?: string } }>(
        '/:id/acquire',
        { bodyLimit: paperPolicy.maxPdfBytes },
        (req) => {
          if (req.body != null && !Buffer.isBuffer(req.body))
            throw new PaperInputError('Send PDF bytes or an empty download request.');
          return service.acquire(
            actor(req),
            req.params.id,
            Buffer.isBuffer(req.body) ? req.body : undefined,
            req.query.fileName?.slice(0, 256),
          );
        },
      );
      routes.get<{ Params: Version }>('/:id/versions/:revision', (req) =>
        service.metadata(actor(req), req.params.id, req.params.revision),
      );
      routes.get<{ Params: Version }>('/:id/versions/:revision/pdf', async (req, reply) =>
        reply
          .type('application/pdf')
          .header('Content-Disposition', 'inline; filename="paper.pdf"')
          .send(await service.pdf(actor(req), req.params.id, req.params.revision)),
      );
      routes.post<{ Params: Version; Body: SelectionInput }>('/:id/versions/:revision/selections', (req) => {
        validate(req.body, 'selectionInput');
        return service.saveSelection(actor(req), req.params.id, req.params.revision, req.body);
      });
    },
    { prefix: '/paper-intake/reviews' },
  );
}
