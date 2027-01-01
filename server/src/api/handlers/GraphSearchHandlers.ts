/**
 * GraphSearchHandlers — HTTP surface for the graph query engine.
 *
 * Endpoint:
 *   POST /api/search/graph   → run a GraphQuery, return a GraphResult envelope
 *   POST /api/search/graph/collections  → tag a query result set as a collection
 *   POST /api/search/graph/selections   → create a selection from a collection
 *
 * Mirrors JsonLdSearchHandlers conventions (envelope {..} / {error} reply,
 * request.log on failure). The body is validated through the canonical Ajv
 * GraphQuery contract at the boundary; semantic checks via GraphValidation;
 * execution via GraphQueryEngine.
 */
import type { FastifyRequest, FastifyReply } from 'fastify';
import {assertGraphQuery} from '../../graph-query/GraphContracts.js';
import {withReadActor} from '../../security/SourceReadService.js';
import type { GraphQueryService } from '../../graph-query/service.js';
import type {ComposableQueryError} from '../../graph-query/composableTypes.js';

const versioned=(value:unknown)=>Boolean(value&&typeof value==='object'&&('queryVersion' in value||'op' in value&&value.op==='match'));
function queryStatus(result:unknown){
  if(!result||typeof result!=='object'||!('error' in result))return 200;
  const code=(result as ComposableQueryError).error.code;
  return code==='unauthenticated'?401:['version-not-admitted','source-unavailable','version-unavailable','index-not-current','extraction-unavailable'].includes(code)?503:['budget-exceeded','cancelled'].includes(code)?422:400;
}

export class GraphSearchHandlers {
  constructor(private readonly svc: GraphQueryService) {}

  async search(request: FastifyRequest, reply: FastifyReply) {
    const body = request.body as unknown;
    reply.header('Cache-Control','no-store');
    if(versioned(body)){
      const controller=new AbortController(),aborted=()=>controller.abort();request.raw?.once('aborted',aborted);
      try{const result=await this.svc.queries.execute(body,{transport:'http'},controller.signal);return reply.code(queryStatus(result)).send(result);}
      finally{request.raw?.removeListener('aborted',aborted);}
    }
    if (body === null || typeof body !== 'object') {
      return reply.status(400).send({ error: 'Body must be a JSON object containing a GraphQuery' });
    }
    try{assertGraphQuery(body);}catch(error){return reply.status(400).send({error:'invalid_query',issues:(error as {issues?:unknown}).issues});}
    // Semantic validation (§17).
    const query = body as import('../../graph-query/types.js').GraphQuery;
    const semantic = await this.svc.validation.validate(query);
    if (!semantic.valid) {
      return reply.status(400).send({ error: 'invalid_query', issues: semantic.issues });
    }
    try {
      const result = await this.svc.engine.execute(query);
      return reply.send(result);
    } catch (err) {
      request.log.error({ err, body }, 'Graph query failed');
      return reply.status((err as {status?:number}).status??500).send({ error: 'Graph query unavailable',freshness:{state:'unavailable',complete:false} });
    }
  }

  async capabilities(request:FastifyRequest,reply:FastifyReply){
    reply.header('Cache-Control','no-store');const result=this.svc.queries.capabilities(request.query??{},{transport:'http'});
    return reply.code(queryStatus(result)).send(result);
  }

  async createCollection(request: FastifyRequest, reply: FastifyReply) {
    const body = request.body as { nodeIds?: string[] } | null;
    if (!body || !Array.isArray(body.nodeIds)) {
      return reply.status(400).send({ error: 'Body must be { nodeIds: string[] }' });
    }
    const handle = await this.svc.collections.createCollection(body.nodeIds);
    return reply.send({ ok: true, handle });
  }

  async createSelection(request: FastifyRequest, reply: FastifyReply) {
    const body = request.body as { collection?: string; nodeIds?: string[] } | null;
    if (!body || typeof body.collection !== 'string' || !Array.isArray(body.nodeIds)) {
      return reply.status(400).send({ error: 'Body must be { collection: string, nodeIds: string[] }' });
    }
    try {
      const handle = await this.svc.collections.createSelection(body.collection, body.nodeIds);
      return reply.send({ ok: true, handle });
    } catch (err) {
      return reply.status(400).send({ error: err instanceof Error ? err.message : 'Selection failed' });
    }
  }

  async plan(request: FastifyRequest, reply: FastifyReply) {
    const body=request.body;const isV2=body&&typeof body==='object'&&('queryVersion' in body||'query' in body);
    const controller=new AbortController(),aborted=()=>controller.abort();request.raw?.once('aborted',aborted);
    try {
      if(isV2)return reply.send(await this.svc.planner.run(body,controller.signal));
      const planned=await this.svc.planner.legacy(body),checked=await this.svc.validation.validate(planned.query);
      if(!checked.valid)return reply.status(422).send({error:'unsupported_question',message:'The question cannot be represented by this reader. No partial query was executed.'});return reply.send(planned);
    } catch (err) {
      const status=(err as {status?:number}).status??503;
      return reply.status(status).send(isV2?{queryVersion:2,error:{code:status===400?'invalid-query':'source-unavailable',message:status===400?'Invalid question planning request.':'Question planning is unavailable.',recovery:status===400?'repair-query':'refresh'}}:{error:'unsupported_question',message:err instanceof Error?err.message:'Question planning unavailable.'});
    }finally{request.raw?.removeListener('aborted',aborted);}
  }

  async context(request: FastifyRequest, reply: FastifyReply) {
    const body = request.body as { material?: string } | null;
    const materialId = body?.material?.trim();
    if (!materialId) {
      return reply.status(400).send({ error: 'Body must be { material: string }' });
    }
    try {
      const result = await this.svc.vessels.resolveVesselContexts(materialId);
      return reply.send(result);
    } catch (err) {
      request.log.error({ err, materialId }, 'Vessel context resolution failed');
      return reply.status(500).send({ error: 'Vessel context resolution failed' });
    }
  }

  async aiContext(request: FastifyRequest, reply: FastifyReply) {
    const body = request.body as { selection?: string; prompt?: string } | null;
    if (!body || typeof body.selection !== 'string') {
      return reply.status(400).send({ error: 'Body must be { selection: string, prompt?: string }' });
    }
    const ctx = await this.svc.collections.toAiContext(body.selection, body.prompt ?? '');
    if (ctx.nodeIds.length === 0) {
      return reply.status(404).send({ error: 'Selection unavailable.' });
    }
    return reply.send(ctx);
  }
}

export function createGraphSearchHandlers(svc: GraphQueryService): GraphSearchHandlers {
  const handlers=new GraphSearchHandlers(svc);
  for(const name of ['search','capabilities','createCollection','createSelection','plan','context','aiContext'] as const){
    const handler=handlers[name].bind(handlers);
    handlers[name]=(async(request:FastifyRequest,reply:FastifyReply)=>{
      reply.header('Cache-Control','no-store');
      const user=await svc.identity?.resolveRequestUser(request,{requireExplicitIdentity:true});
      if(!user?.userId)return reply.status(401).send(versioned(request.body)||name==='capabilities'?{queryVersion:2,error:{code:'unauthenticated',message:'An authenticated read actor is required.',recovery:'none'}}:{error:'An authenticated read actor is required.'});
      try{return await withReadActor({userId:user.userId},()=>handler(request as never,reply));}
      catch(error){return reply.status((error as {status?:number}).status??500).send({error:'Read unavailable.'});}
    }) as typeof handlers[typeof name];
  }
  return handlers;
}
