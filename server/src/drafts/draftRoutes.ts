import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../server.js';
import { FormDraftService, DraftError } from './FormDraftService.js';
import {withUserDecision} from '../provenance/ActionContext.js';

export function registerDraftRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get<{Params:{id:string}}>('/drafts/:id',async(request,reply)=>{
    try{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)throw new DraftError('Select or sign in as a user.',401);return await new FormDraftService(ctx,actor.userId).get(request.params.id)}catch(error){return reply.code(error instanceof DraftError?error.status:422).send({error:'DRAFT_FAILED',message:(error as Error).message,...(error instanceof DraftError&&error.transaction?{transaction:error.transaction}:{})})}
  });
  for (const action of ['compile','accept','reject'] as const) {
    app.post(`/drafts/${action}`, async (request, reply) => {
      try {
        const actor = await ctx.localIdentityService.resolveRequestUser(request);
        if (!actor.userId) throw new DraftError('Select or sign in as a user.',401);
        const work=async()=>new FormDraftService(ctx,actor.userId!)[action](request.body);
        return action==='accept'?await withUserDecision(actor.userId,request.body,work):await work();
      } catch(error) {
        return reply.code(error instanceof DraftError ? error.status : 422).send({error:'DRAFT_FAILED',message:(error as Error).message,...(error instanceof DraftError&&error.transaction?{transaction:error.transaction}:{})});
      }
    });
  }
}
