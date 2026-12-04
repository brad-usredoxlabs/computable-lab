import {KnowledgeDataset} from '../../analysis/KnowledgeDataset.js';
/**
 * AnalysisHandlers — HTTP bridge for analysis record CRUD + run execution.
 */
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { AppContext } from '../../server.js';
import {
  AnalysisService,
  AnalysisServiceError,
  type CreateRevisionInput,
  type CreateRunInput,
} from '../../analysis/analysisService.js';
import { AnalysisRunner } from '../../analysis/analysisRunner.js';
import type { RecordEnvelope } from '../../types/RecordEnvelope.js';
import { AnalysisAuthoringService, AnalysisAuthoringError } from '../../analysis/analysisAuthoring.js';
import { promoteArtifact } from '../../analysis/artifactPromotion.js';
import { getAnalysisArtifactContent } from '../../analysis/analysisArtifactContent.js';
import { createInferenceClient } from '../../ai/InferenceClient.js';
import { resolveAiProfile } from '../../config/types.js';

export function createAnalysisHandlers(ctx: AppContext) {
  const service = new AnalysisService(ctx);

  async function datasetReader(request:FastifyRequest){
    return (await ctx.localIdentityService?.resolveRequestUser(request,{requireExplicitIdentity:true}))?.userId;
  }
  async function readableDataset(request:FastifyRequest,id:string){
    const actor=await datasetReader(request);
    return !!actor&&!!(await ctx.sourceReads?.view({userId:actor}))?.ids.has(id);
  }
  function error(reply: FastifyReply, err: unknown, defaultStatus = 500) {
    if (err instanceof AnalysisServiceError) {
      reply.status(err.statusCode);
      return { error: err.code, message: err.message };
    }
    reply.status(defaultStatus);
    return { error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) };
  }

  return {
    async createRevision(
      request: FastifyRequest<{ Body: CreateRevisionInput }>,
      reply: FastifyReply,
    ) {
      try {
        const { recordId, payload } = await service.createRevision(request.body);
        reply.status(201);
        return { success: true, recordId, revision: payload };
      } catch (err) {
        return error(reply, err);
      }
    },

    async getRevision(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      const env = await service.getRevision(request.params.id);
      if (!env || (env.payload as {kind?:string}).kind!=='analysis-revision') {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `revision not found: ${request.params.id}` };
      }
      return { record: env };
    },

    async listRevisions(_req: FastifyRequest): Promise<{ revisions: import('../../types/RecordEnvelope.js').RecordEnvelope[]; total: number }> {
      const revisions = await service.list('analysis-revision');
      return { revisions, total: revisions.length };
    },

    async createRun(
      request: FastifyRequest<{ Body: CreateRunInput }>,
      reply: FastifyReply,
    ) {
      try {
        const { recordId, payload } = await service.createRun(request.body);
        reply.status(201);
        return { success: true, recordId, run: payload };
      } catch (err) {
        return error(reply, err);
      }
    },

    async getRun(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      const env = await service.getRun(request.params.id);
      if (!env || (env.payload as {kind?:string}).kind!=='analysis-run'||(env.payload as {datasetDefinition?:unknown}).datasetDefinition&&!await readableDataset(request,env.recordId)) {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `run not found: ${request.params.id}` };
      }
      return { record: env };
    },

    async listRuns(
      request: FastifyRequest<{ Querystring: { limit?: string; offset?: string } }>,
    ): Promise<{ runs: RecordEnvelope[]; total: number }> {
      // The run list is reachable and honest: limit/offset parse per the
      // TreeHandlers.listRuns pattern (default page 50); the service does the
      // fetch-all + newest-first sort + true total (the store truncates in
      // scan order when a limit is set, so the honesty lives there).
      const { limit, offset } = request.query;
      const limitNum = limit ? parseInt(limit, 10) : 50;
      const offsetNum = offset ? parseInt(offset, 10) : 0;
      return service.listRuns(limitNum,offsetNum,async runs=>{
        if(!runs.some(r=>(r.payload as {datasetDefinition?:unknown}).datasetDefinition))return runs;
        const actor=await datasetReader(request),view=actor&&await ctx.sourceReads?.view({userId:actor});
        return runs.filter(r=>!(r.payload as {datasetDefinition?:unknown}).datasetDefinition||view&&view.ids.has(r.recordId));
      });
    },

    async draftRevision(
      request: FastifyRequest<{
        Body: {
          prompt: string;
          inputs?: Array<{ name: string; dataKind: string; label?: string }>;
          createRevision?: boolean;
        };
      }>,
      reply: FastifyReply,
    ) {
      const body = request.body;
      const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'prompt is required' };
      }
      // Build the inference client from the active AI config (reuse the
      // ProtocolHandlers pattern). No AI configured → 409.
      const ai = ctx.appConfig?.ai;
      if (!ai) {
        reply.status(409);
        return { error: 'AI_UNCONFIGURED', message: 'No AI config available for method authoring.' };
      }
      const profile = resolveAiProfile(ai);
      if (!profile?.inference?.baseUrl || !profile?.inference?.model) {
        reply.status(409);
        return { error: 'AI_UNCONFIGURED', message: 'AI inference baseUrl/model not configured.' };
      }
      const authoring = new AnalysisAuthoringService({
        inferenceClient: createInferenceClient(profile.inference),
        inferenceConfig: profile.inference,
      });
      try {
        const result = await authoring.draftMethod({
          prompt,
          inputs: body?.inputs ?? [],
        });
        if (!result.ok || !result.draft) {
          reply.status(422);
          return {
            error: 'DRAFT_FAILED',
            message: `Could not produce a valid method after ${result.attempts} attempts.`,
            details: result.errors,
          };
        }
        // Optionally persist the draft as a real revision.
        let revision: { recordId: string; payload: Record<string, unknown> } | undefined;
        if (body?.createRevision === true) {
          revision = await service.createRevision({
            title: result.draft.title,
            entryScript: result.draft.entryScript,
            sdkVersion: '0.1.0',
            ...(result.draft.methodNotes ? { methodNotes: result.draft.methodNotes } : {}),
            ...(result.draft.inputs.length > 0 ? { inputs: result.draft.inputs } : {}),
            ...(result.draft.parameterSchema ? { parameterSchema: result.draft.parameterSchema } : {}),
          });
        }
        reply.status(revision ? 201 : 200);
        return {
          success: true,
          attempts: result.attempts,
          draft: result.draft,
          ...(revision ? { recordId: revision.recordId, revision: revision.payload } : {}),
        };
      } catch (err) {
        if (err instanceof AnalysisServiceError) {
          reply.status(err.statusCode);
          return { error: err.code, message: err.message };
        }
        if (err instanceof AnalysisAuthoringError) {
          reply.status(err.statusCode);
          return { error: err.code, message: err.message };
        }
        reply.status(500);
        return { error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) };
      }
    },

    async executeRun(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      const runner = new AnalysisRunner(ctx);
      try {
        const run=await service.getRun(request.params.id);
        if((run?.payload as {datasetDefinition?:unknown}|undefined)?.datasetDefinition&&!await readableDataset(request,request.params.id))throw new AnalysisServiceError('NOT_FOUND','Dataset unavailable.',404);
        const result = await runner.executeRun(request.params.id);
        return { success: true, ...result };
      } catch (err) {
        if (err instanceof AnalysisServiceError) {
          reply.status(err.statusCode);
          return { error: err.code, message: err.message };
        }
        reply.status(500);
        return { error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) };
      }
    },

    async promoteArtifactHandler(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const source = await ctx.store.get(request.params.id);
        if((source?.payload as {datasetDefinition?:unknown}|undefined)?.datasetDefinition && !await readableDataset(request,request.params.id))throw new AnalysisServiceError('NOT_FOUND','Dataset unavailable.',404);
        const result = await promoteArtifact(ctx, request.params.id);
        return { success: true, ...result };
      } catch (err) {
        if (err instanceof AnalysisServiceError) {
          reply.status(err.statusCode);
          return { error: err.code, message: err.message };
        }
        reply.status(500);
        return { error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) };
      }
    },

    /** GC-10 OQ-1(a): read-only content route — GET only (a POST must not
     *  resolve: it is not registered). Streams the DREF-pinned JSON bytes of
     *  a data-reference-backed analysis artifact. */
    async getArtifactContent(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const a=await ctx.store.get(request.params.id);
        if((a?.payload as {datasetDefinition?:unknown}|undefined)?.datasetDefinition){
          const actor=await datasetReader(request);
          if(!actor||!await readableDataset(request,request.params.id))throw new AnalysisServiceError('NOT_FOUND','Dataset unavailable.',404);
          reply.header('Cache-Control','private, no-store');
          return {artifactId:request.params.id,content:await new KnowledgeDataset(ctx,actor).load(request.params.id)};
        }
        const result = await getAnalysisArtifactContent(ctx, request.params.id);
        return result;
      } catch (err) {
        if (err instanceof AnalysisServiceError) {
          reply.status(err.statusCode);
          return { error: err.code, message: err.message };
        }
        reply.status(500);
        return { error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) };
      }
    },
  };
}

export type AnalysisHandlers = ReturnType<typeof createAnalysisHandlers>;