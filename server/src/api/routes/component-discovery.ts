import { componentInventory, installedBundles } from '../../compiler/bundles.js';
import type {FastifyInstance} from 'fastify';
import type {AppContext} from '../../server.js';
import {AgentRuntimeError} from '../../agent-runtime/AgentTaskRuntime.js';
import {discoverComponents} from '../../agent-runtime/ComponentCatalogue.js';

export function registerComponentDiscoveryRoutes(app:FastifyInstance,ctx:AppContext){
  const bundles=installedBundles();
  componentInventory(); // Reject conflicting package identities before registering routes.
  app.get('/agent/component-bundles',async()=>bundles.list());
  app.post('/agent/component-bundles/preview',{bodyLimit:65536},async(request,reply)=>{
    const result=await bundles.request(request.body);
    if('diagnostics' in result && result.diagnostics)reply.code(422);
    return result;
  });
 app.get('/agent/components',async(request,reply)=>{
  reply.header('Cache-Control','no-store');
  const query=request.query as Record<string,unknown>;
  if(query.view==='inventory' && Object.keys(query).length===1)return componentInventory();
  try{return await discoverComponents(ctx,request.query);}
  catch(error){if(error instanceof AgentRuntimeError)return reply.code(error.status).send({error:error.message});throw error;}
 });
 app.get<{Params:{componentId:string}}>('/agent/components/:componentId',async(request,reply)=>{
  try{
   reply.header('Cache-Control','no-store');
   const result=await discoverComponents(ctx,{componentId:request.params.componentId});
   if(!result.components.length)return reply.code(404).send({error:'Component is not registered.'});
   return result;
  }catch(error){if(error instanceof AgentRuntimeError)return reply.code(error.status).send({error:error.message});throw error;}
 });
}
