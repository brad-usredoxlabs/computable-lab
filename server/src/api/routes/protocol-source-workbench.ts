import { reviewedFamily } from '../../ingestion/resolveRunProcedure.js';
import {readRunProtocolInspection} from '../../protocol/ProtocolInspection.js';
import {protocolLibraryContext,listPublishedMethods,readPublishedMethod,libraryPolicy} from '../../protocol/ProtocolLibrary.js';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { AppContext } from '../../server.js';
import type { VendorSearchHandlers } from '../handlers/VendorSearchHandlers.js';
import { ProtocolSourceWorkbench, WORKBENCH_SCHEMA, type SourceRequest } from '../../ingestion/ProtocolSourceWorkbench.js';
import { loadWorkstateTabKindMapping } from '../../drafts/workstateCompile.js';
import { ProtocolWorkbenchDrafting, type AuthoringRequest } from '../../ingestion/ProtocolWorkbenchDrafting.js';
import type { SourceDocument } from '../../ingestion/SourceFamilyExtractor.js';
import type { ProtocolCandidate } from '../../ingestion/vendor-protocol/types.js';
import { ProtocolWorkbenchAcceptance } from '../../ingestion/ProtocolWorkbenchAcceptance.js';
import { DraftError } from '../../drafts/FormDraftService.js';
import { readRunProtocolView,readProtocolMethod } from '../../protocol/RunProtocolView.js';
import {ProtocolTaskService} from '../../agent-runtime/ProtocolTaskService.js';
import {taskRoot} from '../../agent-runtime/WorkspaceTaskEntry.js';

export function registerProtocolSourceWorkbenchRoutes(fastify: FastifyInstance, ctx: AppContext, documents: VendorSearchHandlers, drafting?: {
  extractionVersion: string;
  extract: (source: SourceDocument, actor:string, revision:string) => Promise<ProtocolCandidate>;
  semantic: (candidateId: string, draftId: string) => Promise<string>;
}) {
  fastify.get('/protocol-library',async(request,reply)=>{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});return {methods:await listPublishedMethods(ctx,actor.userId)}});
  fastify.get<{Params:{id:string};Querystring:{revisionId:string}}>('/protocol-library/:id',async(request,reply)=>{try{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});const valid=ctx.validator.validate(request.query,libraryPolicy().schema+'#/$defs/publishedQuery');if(!valid.valid)return reply.code(400).send({error:'INVALID_LIBRARY_REQUEST',message:valid.errors});return await readPublishedMethod(ctx,actor.userId,request.params.id,{kind:'record',type:'record-revision',id:request.query.revisionId})}catch(error){return reply.code(409).send({error:'METHOD_UNAVAILABLE',message:(error as Error).message})}});
  fastify.get<{Params:{runId:string};Querystring:{protocolId?:string;sourceRevisionId?:string}}>('/runs/:runId/protocol-library',async(request,reply)=>{try{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});const valid=ctx.validator.validate(request.query,libraryPolicy().schema+'#/$defs/libraryQuery');if(!valid.valid)return reply.code(400).send({error:'INVALID_LIBRARY_REQUEST',message:valid.errors});return await protocolLibraryContext(ctx,actor.userId,request.params.runId,request.query.protocolId,request.query.sourceRevisionId)}catch(error){return reply.code(409).send({error:'METHOD_UNAVAILABLE',message:(error as Error).message})}});
  const workbench = new ProtocolSourceWorkbench(ctx.store,
    (actor, record) => ctx.authorizationService.canAccess(actor, 'read', record));
  const engine = drafting ? new ProtocolWorkbenchDrafting({
    store: ctx.store, sourceWorkbench: workbench, validate: ctx.validator.validate.bind(ctx.validator), ...drafting,
    visible: (actor, record) => ctx.authorizationService.canAccess(actor, 'read', record),
    reviewedFamily: (actor, runId, id, revision) => reviewedFamily(ctx, actor, runId, id, revision),
    onCreated: async (actor, record) => { await ctx.authorizationService.ensureOwnerPolicy(record, actor); },
  }) : null;
  if (engine) ctx.protocolAuthoring = { workbench, engine };
  async function authorize(request: FastifyRequest<{ Params: { runId: string } }>, reply: FastifyReply) {
    const actor = await ctx.localIdentityService.resolveRequestUser(request);
    if (!actor.userId) { reply.code(401).send({ error: 'UNAUTHENTICATED' }); return null; }
    const run = await ctx.store.get(request.params.runId);
    const kind = (run?.payload as { kind?: string } | undefined)?.kind;
    if (!run || !kind || !loadWorkstateTabKindMapping('protocol-workbench')[kind]
      || !(await ctx.authorizationService.canAccess(actor.userId, 'read', run))) {
      reply.code(404).send({ error: 'NOT_FOUND', message: 'Run is unavailable' }); return null;
    }
    return actor.userId;
  }
  fastify.post<{ Params: { runId: string; familyId: string } }>('/runs/:runId/protocol-family/:familyId/review', async (request, reply) => {
    const actor = await authorize(request, reply);
    if (!actor) return;
    const { runId, familyId } = request.params;
    if (!/^PRT-family-[a-zA-Z0-9_-]{1,140}$/.test(familyId)) return reply.code(400).send({ error: 'INVALID_FAMILY' });
    try {
      return { workbench: await new ProtocolWorkbenchAcceptance(ctx, actor, runId).prepareFamily(familyId) };
    } catch (error) {
      return reply.code(error instanceof DraftError ? error.status : 409).send({ error: 'FAMILY_UNAVAILABLE', message: (error as Error).message });
    }
  });
  fastify.get<{Params:{protocolId:string};Querystring:{revisionId:string}}>('/protocols/:protocolId/effective',async(request,reply)=>{
    const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});
    const valid=ctx.validator.validate(request.query,`${WORKBENCH_SCHEMA}#/$defs/methodViewRequest`);if(!valid.valid)return reply.code(400).send({error:'INVALID_METHOD_VIEW',message:valid.errors});
    try{return await readProtocolMethod(ctx,actor.userId,request.params.protocolId,{kind:'record',type:'record-revision',id:request.query.revisionId})}catch(error){return reply.code(409).send({error:'METHOD_UNAVAILABLE',message:error instanceof Error?error.message:'The reviewed method is unavailable.'})}
  });
  fastify.get<{ Params: { runId: string }; Querystring: { protocolId: string } }>('/runs/:runId/protocol-view', async (request, reply) => {
    const actor = await authorize(request, reply);
    if (!actor) return;
    const validation = ctx.validator.validate(request.query, `${WORKBENCH_SCHEMA}#/$defs/protocolViewRequest`);
    if (!validation.valid) return reply.code(400).send({ error: 'PROTOCOL_REQUIRED', message: validation.errors });
    try { const view=await readRunProtocolView(ctx, actor, request.params.runId, request.query.protocolId);return {...view,inspection:await readRunProtocolInspection(ctx,actor,request.params.runId,request.query.protocolId,view)}; }
    catch (error) { return reply.code(409).send({ error: 'PROTOCOL_VIEW_UNAVAILABLE', message: error instanceof Error ? error.message : 'Protocol view unavailable' }); }
  });
  fastify.get<{ Params: { runId: string } }>('/runs/:runId/protocol-authoring', async (request, reply) => {
    const actor = await authorize(request, reply);
    if (!actor) return;
    if (!engine) return reply.code(503).send({ error: 'DRAFTING_UNAVAILABLE' });
    try { return await engine.get(actor, request.params.runId, true); }
    catch (error) { return reply.code(409).send({ error: 'PROTOCOL_SOURCE_UNAVAILABLE', message: error instanceof Error ? error.message : 'Source is unavailable' }); }
  });
  fastify.get<{ Params: { runId: string } }>('/runs/:runId/protocol-acceptance', async (request, reply) => {
    const actor = await authorize(request, reply);
    if (!actor) return;
    try { return await new ProtocolWorkbenchAcceptance(ctx, actor, request.params.runId).get(); }
    catch (error) { return reply.code(error instanceof DraftError ? error.status : 409).send({ error: 'PROTOCOL_REVIEW_BLOCKED', message: error instanceof Error ? error.message : 'Save review unavailable' }); }
  });
  fastify.post<{ Params: { runId: string }; Body: { operation: 'compile' | 'accept' | 'reject' | 'attach'; workbenchToken: string; reviewedSourceContext: boolean; draftId: string; revision: number; reviewHash: string; expectedRunToken: string; localMethod?:Record<string,unknown> } }>('/runs/:runId/protocol-acceptance', async (request, reply) => {
    const actor = await authorize(request, reply);
    if (!actor) return;
    const validation = ctx.validator.validate(request.body, `${WORKBENCH_SCHEMA}#/$defs/acceptanceRequest`);
    if (!validation.valid) return reply.code(400).send({ error: 'INVALID_SAVE_REQUEST', message: validation.errors });
    const service = new ProtocolWorkbenchAcceptance(ctx, actor, request.params.runId), body = request.body;
    try {
      if (body.operation === 'compile') await service.compile(body.workbenchToken, body.reviewedSourceContext, body.localMethod);
      else {
        const review = { draftId: body.draftId, revision: body.revision, reviewHash: body.reviewHash };
        if (body.operation === 'attach') return await service.attach(review, body.expectedRunToken);
        if (body.operation === 'accept') await service.accept(review);
        else await service.reject(review);
      }
      return await service.get();
    } catch (error) { return reply.code(error instanceof DraftError ? error.status : 409).send({ error: 'PROTOCOL_SAVE_BLOCKED', message: error instanceof Error ? error.message : 'Save operation failed' }); }
  });
  fastify.post<{ Params: { runId: string }; Body: AuthoringRequest }>('/runs/:runId/protocol-authoring', async (request, reply) => {
    const actor = await authorize(request, reply);
    if (!actor) return;
    if (!engine) return reply.code(503).send({ error: 'DRAFTING_UNAVAILABLE' });
    if (await new ProtocolWorkbenchAcceptance(ctx, actor, request.params.runId).hasIncompleteSave()) return reply.code(409).send({ error: 'SAVE_INCOMPLETE', message: 'Finish the incomplete save before changing this draft.' });
    const valid = ctx.validator.validate(request.body, `${WORKBENCH_SCHEMA}#/$defs/authoringRequest`);
    if (!valid.valid) return reply.code(400).send({ error: 'INVALID_DRAFT_REQUEST', message: valid.errors });
    try {
      const {task,...input}=request.body;
      const work=()=>engine.run(actor,request.params.runId,input);
      return task ? await new ProtocolTaskService(ctx,taskRoot(ctx),actor).native(request.params.runId,task,input.operation,input,work) : await work();
    }
    catch (error) { return reply.code(409).send({ error: 'PROTOCOL_DRAFT_BLOCKED', message: error instanceof Error ? error.message : 'Draft operation failed' }); }
  });
  fastify.get<{ Params: { runId: string } }>('/runs/:runId/protocol-source', async (request, reply) => {
    const actor = await authorize(request, reply);
    if (!actor) return;
    try { return { workbench: await workbench.get(actor, request.params.runId) }; }
    catch { return reply.code(409).send({ error: 'SOURCE_UNAVAILABLE', message: 'The selected source is unavailable. Choose another source.' }); }
  });
  fastify.post<{ Params: { runId: string }; Body: SourceRequest }>('/runs/:runId/protocol-source', async (request, reply) => {
    const actor = await authorize(request, reply);
    if (!actor) return;
    if (await new ProtocolWorkbenchAcceptance(ctx, actor, request.params.runId).hasIncompleteSave()) return reply.code(409).send({ error: 'SAVE_INCOMPLETE', message: 'Finish the incomplete save before changing the source.' });
    const valid = ctx.validator.validate(request.body, `${WORKBENCH_SCHEMA}#/$defs/request`);
    if (!valid.valid) return reply.code(400).send({ error: 'INVALID_SOURCE_REQUEST', message: valid.errors });
    try {
      const {task,...input}=request.body;
      const work=()=>workbench.acquire(actor, request.params.runId, input, async () => {
        const { method, ...body } = input;
        if (method === 'existing') throw new Error('Cannot download an existing record.');
        const sourceRequest = Object.assign(Object.create(request), { body });
        const response = method === 'upload'
          ? await documents.ingestGraphLemurPdfUpload(sourceRequest, reply)
          : await documents.acquireGraphLemurPdfSource(sourceRequest, reply);
        if ('error' in response) throw new Error(String(response.message ?? response.error));
        if (response.recordedArtifact) {
          const source = await ctx.store.get(response.recordedArtifact.recordId);
          if (source) await ctx.authorizationService.ensureOwnerPolicy(source, actor);
        }
        return response;
      });
      const saved=task?await new ProtocolTaskService(ctx,taskRoot(ctx),actor).native(request.params.runId,task,'acquire',input,work):await work();
      const checkpoint = await ctx.store.get(saved.recordId);
      if (checkpoint) await ctx.authorizationService.ensureOwnerPolicy(checkpoint, actor);
      return reply.code(200).send({ workbench: saved });
    } catch (error) {
      return reply.code(409).send({ error: 'ACQUISITION_CONFLICT', message: error instanceof Error ? error.message : 'Source acquisition failed' });
    }
  });
}
