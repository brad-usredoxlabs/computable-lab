import type {FastifyInstance} from 'fastify';
import type {AppContext} from '../../server.js';
import {AgentRuntimeError} from '../../agent-runtime/AgentTaskRuntime.js';
import {readJourneyView} from '../../journeys/JourneyViewService.js';
export function registerJourneyViewRoutes(app:FastifyInstance,ctx:AppContext,root:string){
 app.get<{Params:{definition:string}}>('/journey/views/:definition',async(request,reply)=>{
  reply.header('Cache-Control','no-store');
  const identity=await ctx.localIdentityService.resolveRequestUser(request);if(!identity.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});
  try{return await readJourneyView(ctx,root,identity.userId,request.params.definition,request.query)}catch(error){return reply.code(error instanceof AgentRuntimeError?error.status:422).send({error:'JOURNEY_VIEW_UNAVAILABLE',message:(error as Error).message})}
 });
}
