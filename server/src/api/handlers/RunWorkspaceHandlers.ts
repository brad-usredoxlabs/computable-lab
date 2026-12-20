import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError } from '../types.js';
import type { AppContext } from '../../server.js';
import { RunWorkspaceService, type AiContextTab } from '../../run-workspace/RunWorkspaceService.js';
import { AuditorPacketService, type AuditorPacketFormat } from '../../provenance/AuditorPacketService.js';

const VALID_TABS = new Set<AiContextTab>(['overview', 'plan', 'biology', 'readouts', 'results', 'claims']);
/** Auditor Packet formats (Controls & QMS Plan 5, M2). Read-only export. */
const VALID_PACKET_FORMATS = new Set<AuditorPacketFormat>(['yaml', 'markdown']);

export interface RunWorkspaceHandlers {
  getRunWorkspace(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
  ): Promise<unknown | ApiError>;
  getRunAnalysisBundle(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
  ): Promise<unknown | ApiError>;
  getRunAiContext(
    request: FastifyRequest<{ Params: { id: string }; Querystring: { tab?: string } }>,
    reply: FastifyReply,
  ): Promise<unknown | ApiError>;
  /** Controls & QMS Plan 5 (M2): read-only auditor packet export. Strictly a
   *  read path — no lifecycle write, no revision capture, no store mutation. */
  getAuditorPacket(
    request: FastifyRequest<{ Params: { id: string }; Querystring: { format?: string } }>,
    reply: FastifyReply,
  ): Promise<unknown | ApiError>;
}

export function createRunWorkspaceHandlers(ctx: AppContext): RunWorkspaceHandlers {
  async function serviceFor(request: FastifyRequest) {
    const actor = await ctx.localIdentityService.resolveRequestUser(request, {
      requireExplicitIdentity: true,
    });
    if (!actor.userId || !ctx.sourceReads) return undefined;
    const view = await ctx.sourceReads.view({ userId: actor.userId });
    return new RunWorkspaceService(view.store, view);
  }

  return {
    async getRunWorkspace(request, reply) {
      const workspace = await (await serviceFor(request))?.getRunWorkspace(request.params.id);
      if (!workspace) {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `Run not found: ${request.params.id}` };
      }
      return workspace;
    },
    async getRunAnalysisBundle(request, reply) {
      const bundle = await (await serviceFor(request))?.getRunAnalysisBundle(request.params.id);
      if (!bundle) {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `Run not found: ${request.params.id}` };
      }
      return bundle;
    },
    async getRunAiContext(request, reply) {
      const tab = (request.query.tab || 'overview') as AiContextTab;
      if (!VALID_TABS.has(tab)) {
        reply.status(400);
        return { error: 'INVALID_REQUEST', message: `Invalid tab: ${tab}. Must be one of: ${Array.from(VALID_TABS).join(', ')}` };
      }
      const context = await (await serviceFor(request))?.getRunAiContext(request.params.id, tab);
      if (!context) {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `Run not found: ${request.params.id}` };
      }
      return context;
    },
    async getAuditorPacket(request, reply) {
      const format = (request.query.format || 'yaml') as AuditorPacketFormat;
      if (!VALID_PACKET_FORMATS.has(format)) {
        reply.status(400);
        return { error: 'INVALID_REQUEST', message: `Invalid format: ${String(request.query.format)}. Must be one of: ${Array.from(VALID_PACKET_FORMATS).join(', ')}` };
      }
      const actor = await ctx.localIdentityService.resolveRequestUser(request, {
        requireExplicitIdentity: true,
      });
      if (!actor.userId) {
        reply.status(401);
        return { error: 'UNAUTHENTICATED', message: 'Sign in to export the auditor packet.' };
      }
      // ACL surface: the source-read view when wired, else the authorization
      // service. The packet service fails closed when NEITHER is available.
      const view = ctx.sourceReads ? await ctx.sourceReads.view({ userId: actor.userId }) : undefined;
      const packet = await new AuditorPacketService({
        store: ctx.store,
        ...(view ? { view } : {}),
        ...(view ? {} : { authorizationService: ctx.authorizationService, actor: actor.userId }),
      }).build(request.params.id);
      if (!packet) {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `Run not found or not readable: ${request.params.id}` };
      }
      const rendered = format === 'markdown' ? AuditorPacketService.toMarkdown(packet) : AuditorPacketService.toYaml(packet);
      const extension = format === 'markdown' ? 'md' : 'yaml';
      reply
        .header('content-type', format === 'markdown' ? 'text/markdown; charset=utf-8' : 'application/yaml; charset=utf-8')
        .header('content-disposition', `attachment; filename="auditor-packet-${request.params.id}.${extension}"`);
      return reply.send(rendered);
    },
  };
}
