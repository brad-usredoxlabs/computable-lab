import { contentHash } from '../../revisions/RecordRevisionService.js';
import { proposePublication } from '../../cll/literature.js';
import { z } from 'zod';
import {crop,PaperProofReader} from '../../knowledge/paper/PaperProofReader.js';
import { roles } from '../../knowledge/paper/PaperClaimExtraction.js';
import {PaperSharing} from '../../knowledge/paper/PaperSharing.js';
import type {SourceVersion} from '../../retrieval/types.js';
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
      const preview = async (req: FastifyRequest, source: string) => {
        const paper = { ...await proposePublication(source), actor: actor(req) };
        return { ...paper, revision: contentHash(paper) };
      };
      routes.post('/propose', async (req) => {
        const args = z.strictObject({ source: z.string().trim().min(1).max(2048) }).safeParse(req.body);
        if (!args.success) throw new PaperInputError('Expected a single publication proposal.');
        return preview(req, args.data.source);
      });
      routes.post('/approve', async (req, reply) => {
        const args = z.strictObject({
          source: z.string().trim().min(1).max(2048),
          revision: z.string().min(1).max(128),
        }).safeParse(req.body);
        if (!args.success) throw new PaperInputError('Expected a reviewed publication.');
        const paper = await preview(req, args.data.source);
        if (paper.revision !== args.data.revision)
          return reply.code(409).send({ message: 'Publication or user changed. Propose the paper again.' });
        const {title, authors, journal, year, pmid, pmcid, url, abstract} = paper;
        const selected = await service.select(actor(req), paper.selection, {
          source: 'europepmc', retrievedAt: new Date().toISOString(),
          title, authors, journal, year, pmid, pmcid, url, abstract,
        });
        const review = selected.versions.length || selected.status === 'acquiring'
          ? selected : await service.acquire(actor(req), selected.id);
        const version = review.versions.at(-1);
        return {
          reviewId: review.id, title: review.title ?? paper.title, selection: paper.selection,
          status: review.status, message: review.message, version,
          path: '/literature/paper-intake?paper=' + encodeURIComponent(review.id) +
            (version ? '&paperVersion=' + encodeURIComponent(version.revisionRef.id) : ''),
        };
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
      routes.get('/ontology-settings', async req => ({
        defaults: roles,
        effective: await ctx.paperClaimDrafts!.ontologySettings.vocabulary(actor(req)),
      }));
      routes.put('/ontology-settings', async req => {
        const body = z.object({
          objectType: z.string(), role: z.string(), prefixes: z.array(z.string()).nullable(),
        }).strict().safeParse(req.body);
        if (!body.success) throw new PaperInputError('Choose an object type, role and ontology prefixes.');
        const { objectType, role, prefixes } = body.data;
        return { prefixes: await ctx.paperClaimDrafts!.ontologySettings.set(actor(req), objectType, role, prefixes) };
      });
      routes.get<{ Querystring: { objectType: string; role: string; q: string; scope?: string } }>(
        '/terms', async req => {
          const { objectType, role, q, scope } = req.query;
          if (!ctx.paperClaimDrafts || typeof q !== 'string' || q.trim().length < 2 || q.length > 256 ||
              typeof role !== 'string' || typeof objectType !== 'string' || (scope !== undefined && scope !== 'all'))
            throw new PaperInputError('Choose a role and enter a search term.');
          return { results: await ctx.paperClaimDrafts.terms(actor(req), objectType, role, q, scope) };
        },
      );
      const sharing=new PaperSharing(ctx);
      const proofs=ctx.paperProofs=new PaperProofReader(ctx,blobs);
      const shareChoice=z.object({publication:z.string().min(1).max(128),candidate:z.string().min(1).max(128),claim:z.string().min(1).max(128),principalId:z.string().min(1).max(128),principalType:z.enum(['user','group']),mode:z.enum(['claim','evidence','pdf','revoke'])}).strict();
      routes.post('/sharing/preview',req=>{
        const choice=shareChoice.safeParse(req.body);if(!choice.success)throw new PaperInputError('Choose a finding and recipient.');
        return sharing.preview(actor(req),choice.data);
      });
      routes.post('/sharing/apply',req=>{
        const input=z.object({choice:shareChoice,reviewHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict().safeParse(req.body);
        if(!input.success)throw new PaperInputError('Preview this sharing selection first.');
        return sharing.apply(actor(req),input.data.choice,input.data.reviewHash);
      });
      routes.get<{Params:{id:string}}>('/claims/:id/contributions',req=>proofs.contributions(actor(req),req.params.id));
      routes.post<{Body:{source:SourceVersion;anchor?:string;asset?:'pdf'|'panel'}}>('/evidence/open',async(req,reply)=>{
        const input=req.body;
        if(!input||!['record','record-commit'].includes(input.source?.kind)||!ctx.validator.validate(input.source,'https://computable-lab.com/schema/computable-lab/query/composable-graph-query.schema.yaml#/$defs/exactSource').valid||input.asset&&!['panel','pdf'].includes(input.asset)||input.anchor!==undefined&&typeof input.anchor!=='string')throw new PaperInputError('Choose an exact evidence version.');
        const result=await proofs.proof(actor(req),input.source,input.anchor,input.asset);
        if(Buffer.isBuffer(result))return reply.type(input.asset==='panel'?'image/png':'application/pdf').send(result);
        return result;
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
      routes.get<{ Params: Version & { page: string }; Querystring: { anchor?: string } }>(
        '/:id/versions/:revision/pages/:page/image',
        async (req) => {
          const { id, revision } = req.params,
            page = Number(req.params.page),
            owner = actor(req);
          if (!Number.isSafeInteger(page) || page < 1) throw new PaperInputError('Choose a valid page.');
          const { paper, pin } = await service.version(owner, id, revision);
          if (!paper.extractedText.some((p) => p.pageNumber === page))
            throw new PaperInputError('Page unavailable.');
          const anchor = req.query.anchor;
          const panel = anchor
            ? (await service.get(owner, id)).selections.find(
                (s) => s.id === anchor && s.source.revisionRef.id === revision && s.figure?.page === page,
              )
            : undefined;
          if (anchor && (!panel?.figure || panel.id !== contentHash([pin, panel.text, panel.figure])))
            throw new PaperInputError('Choose a saved panel from this page and version.');
          const bytes = await service.pdf(owner, id, revision);
          const png = await crop(
            bytes,
            panel?.figure ?? { page, label: 'Page', x: 0, y: 0, width: 1, height: 1 },
          );
          await service.get(owner, id);
          return { id, revision, page, anchor, mimeType: 'image/png', data: png.toString('base64') };
        },
      );
      routes.get<{Params:{id:string;sha:string}}>('/:id/supplements/:sha',async(req,reply)=>
        reply.type('application/octet-stream').header('Content-Disposition','attachment').header('X-Content-Type-Options','nosniff').header('Cache-Control','private, no-store')
          .send(await service.supplement(actor(req),req.params.id,req.params.sha)));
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
