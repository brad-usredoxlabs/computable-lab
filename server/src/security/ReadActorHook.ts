import type {FastifyInstance} from 'fastify';
import type {LocalIdentityService} from './LocalIdentityService.js';
import {withReadActor} from './SourceReadService.js';
/** Callback-style continuation keeps Fastify's downstream async work in this
 * request's actor scope, including older in-process agent entry points. */
export function installReadActorHook(server:FastifyInstance,identity:Pick<LocalIdentityService,'resolveRequestUser'>):void{
 server.addHook('onRequest',(request,_reply,done)=>{
  void identity.resolveRequestUser(request,{requireExplicitIdentity:true}).then(actor=>{
   if(actor.userId)withReadActor({userId:actor.userId},done);else done();
  },done);
 });
}
