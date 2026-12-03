import type {FastifyInstance} from 'fastify';
import type {AppContext} from '../../server.js';
import {withReadActor} from '../../security/SourceReadService.js';
import {executeSourceTool,sourceToolsEnabled} from '../../retrieval/SourceTools.js';
import type {WorkingHistoryRequest} from '../../provenance/WorkingHistory.js';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {SourcePin} from '../../provenance/ActionContext.js';

/** Browser projections use the same canonical source readers as MCP/native discussions. */
export function registerSourceRetrievalRoutes(app:FastifyInstance,ctx:AppContext){
 const presentation=parse(readFileSync(new URL('../../../../config/agent/provenance-experience.yaml',import.meta.url),'utf8'));
 if(!ctx.validator.validate(presentation,'https://computable-lab.com/schema/computable-lab/query/provenance-experience.schema.yaml').valid)throw new Error('History presentation is unavailable.');
 const operations={'/sources/search':'lab.search','/sources/read':'lab.read_source','/sources/resolve':'resolve-pin','/sources/history':'lab.action_history','/sources/working-history':'working-history'};
 for(const [path,name]of Object.entries(operations))app.post(path,async(request,reply)=>{
  reply.header('Cache-Control','no-store');
  const actor=await ctx.localIdentityService?.resolveRequestUser(request,{requireExplicitIdentity:true});
  if(!actor?.userId)return reply.code(401).send({error:'SOURCE_IDENTITY_REQUIRED',message:'Select or sign in as a lab user to inspect history.'});
  if(!sourceToolsEnabled)return reply.code(503).send({error:'SOURCE_UNAVAILABLE',message:'History and sources are unavailable.'});
  try{return await withReadActor({userId:actor.userId},async()=>{
   if(name==='resolve-pin'){
    if(!ctx.sourceRetrieval)throw new Error('Source reader unavailable.');
    return ctx.sourceRetrieval.readPin(request.body as {pin:SourcePin});
   }
   if(name!=='working-history')return executeSourceTool(ctx,name,request.body as Record<string,unknown>);
   const query=request.body as WorkingHistoryRequest;
   if(!ctx.validator.validate(query,'https://computable-lab.com/schema/computable-lab/query/working-history.schema.yaml#/$defs/request').valid)throw Object.assign(new Error('Invalid history request.'),{status:400});
   if(query.target.kind==='record'){
    const view=await ctx.sourceReads?.view();
    if(!view?.ids.has(query.target.id))throw Object.assign(new Error('Source unavailable.'),{status:404});
   }
   if(!ctx.actionProvenance)throw Object.assign(new Error('Working history unavailable.'),{status:503});
   return ctx.actionProvenance.history(actor.userId!,query);
  });}catch(error){
   const status=(error as {status?:number}).status??503;
   return reply.code([400,404,422].includes(status)?status:503).send({error:'SOURCE_UNAVAILABLE',message:status===400?'Invalid or stale source request. Reopen history.':'Source unavailable. No current version was substituted.'});
  }
 });
 app.get('/sources/presentation',async(_request,reply)=>{reply.header('Cache-Control','no-store');return presentation;});
}
