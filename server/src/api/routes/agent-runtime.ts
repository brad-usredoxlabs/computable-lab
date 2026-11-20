import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from '../../server.js';
import { AgentRuntimeError, AgentTaskRuntime } from '../../agent-runtime/AgentTaskRuntime.js';

/** Actor-owned task metadata. These routes never dispatch capabilities or
 * accept scientific proposals. The existing domain/compiler routes own that. */
export function registerAgentRuntimeRoutes(app: FastifyInstance, ctx: AppContext, options: { rootDir: string }): void {
  const runtime = async (request: FastifyRequest) => {
    const actor = await ctx.localIdentityService?.resolveRequestUser(request);
    if (!actor?.userId) throw new AgentRuntimeError('Select or sign in as a lab user to attach to a conversation task.', 401);
    return new AgentTaskRuntime(ctx, options.rootDir, actor.userId);
  };
  const respond = async (request: FastifyRequest, action: () => Promise<unknown>, reply: FastifyReply) => {
    try { return await action(); }
    catch (error) {
      if (error instanceof AgentRuntimeError) return reply.status(error.status).send({ error: 'AGENT_TASK_STATE', message: error.message });
      request.log.error({ err: error }, 'Agent task state unavailable');
      return reply.status(503).send({ error: 'AGENT_TASK_UNAVAILABLE', message: 'The conversation task state is unavailable. Retry without starting a new task.' });
    }
  };
  app.post('/agent/conversations', async (request, reply) => respond(request, async () => ({ state: await (await runtime(request)).attach(request.body) }), reply));
  app.get<{ Params: { conversationId: string } }>('/agent/conversations/:conversationId', async (request, reply) =>
    respond(request, async () => ({ state: await (await runtime(request)).get(request.params.conversationId) }), reply));
  app.post<{ Params: { conversationId: string } }>('/agent/conversations/:conversationId/commands', async (request, reply) =>
    respond(request, async () => (await runtime(request)).command(request.params.conversationId, request.body), reply));
}
