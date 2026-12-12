import type { FastifyInstance } from 'fastify';
import { isNativeDialogue, nativeDialogueContext } from '../nativeDialogue.js';
import { z } from 'zod';
import type { AppContext } from '../../server.js';
import { ChatTaskService } from '../../agent-runtime/ChatTaskService.js';
import { AgentRuntimeError } from '../../agent-runtime/AgentTaskRuntime.js';
import type { AgentOrchestrator } from '../types.js';
import type { ChatWarmup } from './ChatWarmup.js';

const reference = z.strictObject({
  conversationId: z.string().regex(/^CNV-[a-f0-9]{64}$/),
  revision: z.number().int().nonnegative(),
  thinking: z.boolean().optional(),
});

export function registerChatWarmRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  root: string,
  runtime: () => { manager: ChatWarmup; orchestrator: AgentOrchestrator } | undefined,
) {
  const tasks = new ChatTaskService(ctx, root);
  for (const operation of ['', '/status', '/cancel'])
    app.post('/api/ai/chat/warm' + operation, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const parsed = reference.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Expected a conversation revision.' });
      const { conversationId, revision, thinking } = parsed.data;
      const ref = { conversationId, revision, ...(thinking ? { thinking } : {}) };
      const currentActor = async () =>
        (await ctx.localIdentityService.resolveRequestUser(request, { requireExplicitIdentity: true }))
          .userId;
      const actor = await currentActor();
      if (!actor) return reply.code(401).send({ error: 'Select a lab user.' });
      const active = runtime();
      if (!active?.orchestrator.buildPrefixRequest) return { state: 'disabled' };
      const { manager, orchestrator } = active;
      const prepare = async () => {
        if (!(await manager.backendCurrent()))
          throw new AgentRuntimeError('The inference profile changed.', 409);
        if ((await currentActor()) !== actor)
          throw new AgentRuntimeError('The conversation session changed.', 403);
        const { scope, surface, context, history } = await tasks.nextChatPrefix(actor, ref);
        const prefix = await orchestrator.buildPrefixRequest!({
          context,
          surface,
          history,
          ...(surface === 'event-editor' ? { forceDraftTool: true } : {}),
        });
        await tasks.checkWarmReference(actor, ref);
        if ((await currentActor()) !== actor)
          throw new AgentRuntimeError('The conversation session changed.', 403);
        return {
          scope,
          prefix,
          ...(isNativeDialogue(context) ? { userPrefix: nativeDialogueContext(context) } : {}),
        };
      };
      try {
        if (operation === '/cancel') {
          manager.cancel(actor, ref);
          return { state: 'idle' };
        }
        if (operation === '/status') return manager.status(actor, ref, await prepare());
        // Verify ownership and the revision before accepting. Materialize and recheck lazily after debounce.
        await tasks.checkWarmReference(actor, ref);
        manager.schedule(actor, ref, prepare);
        return reply.code(202).send({ state: 'scheduled' });
      } catch (error) {
        return reply
          .code(error instanceof AgentRuntimeError ? error.status : 409)
          .send({ error: 'Conversation unavailable at this revision.' });
      }
    });
}
