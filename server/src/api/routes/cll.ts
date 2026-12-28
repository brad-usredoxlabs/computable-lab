import { registerCllReads } from './cll-reads.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { InquiryModel } from '../../knowledge/InquiryRead.js';
import { author, AuthorError, catalog, creationCatalog, installedContext } from '../../cll/author.js';
import { ResolutionError } from '../../cll/resolve.js';
import { CllSyntaxError } from '../../cll/index.js';

import type { AppContext } from '../../server.js';
import { InsertReviewService } from '../../agent-runtime/InsertReviewService.js';

export function registerCllRoutes(
  app: FastifyInstance,
  identity: (request: FastifyRequest) => Promise<string | null | undefined>,
  getModel: () => InquiryModel | undefined,
  host?: AppContext,
) {
  if (host?.sourceReads) registerCllReads(app, identity, host.sourceReads, host);
  if (host)
    for (const action of ['prepare', 'decide', 'history'] as const) {
      app.post('/cll/review/' + action, { bodyLimit: 256 * 1024 }, async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        const actor = await identity(req);
        if (!actor) return reply.code(401).send({ message: 'Choose an authenticated lab user.' });
        try {
          const service = new InsertReviewService(host, actor, () => identity(req));
          const result = await service[action](req.body);
          if (actor !== (await identity(req)))
            return reply.code(403).send({ message: 'Review identity changed.' });
          return result;
        } catch {
          return reply.code(409).send({
            message:
              action === 'prepare'
                ? 'Review unavailable. Check the proposal, access and attestation.'
                : 'Unable to confirm this decision. Retry the same review to recover a saved result, or inspect the current proposal.',
          });
        }
      });
    }
  const contexts = new Map<boolean, ReturnType<typeof installedContext>>();
  function publication(fixture: boolean) {
    if (!contexts.has(fixture)) contexts.set(fixture, installedContext(fixture));
    return contexts.get(fixture)!;
  }
  app.get('/cll/creation-catalog', async () => creationCatalog(publication(false)));
  app.get('/cll/catalog', async () => catalog(publication(false)));
  app.post('/cll/author', { bodyLimit: 256 * 1024 }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const actor = await identity(req);
    if (!actor) return reply.code(401).send({ message: 'Select a lab user to author CLL.' });
    const body = req.body as { profile?: unknown; kind?: unknown; source?: unknown } | null;
    if (body?.profile !== 'offline' && body?.profile !== 'fixture')
      return reply.code(400).send({ message: 'Choose an installed CLL profile.' });
    try {
      if (
        body.kind === 'review-sources' &&
        (!host ||
          body.profile !== 'offline' ||
          Object.keys(body).some((key) => !['kind', 'profile', 'source'].includes(key)))
      )
        throw new AuthorError('Use a connected lab and supply CLL source.');
      const result =
        body.kind === 'review-sources' && host
          ? await new InsertReviewService(host, actor, () => identity(req)).reviewSources(
              body.source,
              publication(false),
            )
          : await author(body, publication(body.profile === 'fixture'), getModel);
      if (actor !== (await identity(req)))
        return reply.code(403).send({ message: 'Authoring identity changed.' });
      return result;
    } catch (e) {
      if (e instanceof AuthorError) return reply.code(e.status).send({ message: e.message });
      if (e instanceof CllSyntaxError)
        return reply.code(400).send({
          ...e.diagnostic,
          message: e.diagnostic.line + ':' + e.diagnostic.column + ' ' + e.message,
        });
      if (e instanceof ResolutionError)
        return reply
          .code(e.code === 'CLL_UNAVAILABLE' ? 403 : e.code === 'CLL_STALE' ? 409 : 400)
          .send({ code: e.code, message: e.message, span: e.span });
      throw e;
    }
  });
}
