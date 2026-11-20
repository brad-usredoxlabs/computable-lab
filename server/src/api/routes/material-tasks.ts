import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { AppContext } from '../../server.js';
import { AgentRuntimeError } from '../../agent-runtime/AgentTaskRuntime.js';
import { MaterialTaskService, type MaterialTaskCompile } from '../../agent-runtime/MaterialTaskService.js';
import { ChatTaskService } from '../../agent-runtime/ChatTaskService.js';
import type { ConversationBinding } from '../../agent-runtime/types.js';

export function registerMaterialTaskRoutes(app: FastifyInstance, ctx: AppContext, root: string, getCompile: () => MaterialTaskCompile | undefined) {
  const run = async (request: FastifyRequest, reply: FastifyReply, action: (service: MaterialTaskService) => Promise<unknown>) => {
    try {
      const actor = await ctx.localIdentityService.resolveRequestUser(request);
      if (!actor.userId) throw new AgentRuntimeError('Select or sign in as a lab user.', 401);
      return await action(new MaterialTaskService(ctx, root, actor.userId, getCompile()));
    } catch (error) {
      const status = error instanceof AgentRuntimeError ? error.status : 409;
      return reply.code(status).send({ error: 'MATERIAL_TASK', message: (error as Error).message });
    }
  };
  app.post('/agent/material-tasks/start', async (request, reply) => run(request, reply, service => service.start(request.body)));
  app.post<{Body:{binding:ConversationBinding}}>('/agent/chat-tasks/attach', async (request,reply) => {
    try{
      const actor=await ctx.localIdentityService.resolveRequestUser(request);
      if(!actor.userId)throw new AgentRuntimeError('Select or sign in as a lab user.',401);
      return {view:await new ChatTaskService(ctx,root).attach(actor.userId,request.body?.binding)};
    }catch(error){return reply.code(error instanceof AgentRuntimeError?error.status:409).send({error:'CHAT_TASK',message:(error as Error).message})}
  });
  app.get<{Params:{id:string}}>('/agent/material-tasks/:id', async (request, reply) => run(request, reply, service => service.get(request.params.id)));
  app.get<{Params:{id:string}}>('/agent/chat-tasks/:id', async (request, reply) => run(request, reply, service => service.get(request.params.id)));
  app.get<{Params:{id:string}}>('/agent/material-tasks/:id/review', async (request, reply) => run(request, reply, service => service.review(request.params.id)));
  for (const action of ['update','select','save','advance','settle'] as const) {
    app.post<{Params:{id:string}}>(`/agent/material-tasks/:id/${action}`, async (request, reply) => run(request, reply, service => service[action](request.params.id,request.body)));
  }
}
