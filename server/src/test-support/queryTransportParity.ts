/** Actual transports over a disposable repository; no alternative query executor. */
import {expect} from 'vitest';
import Fastify from 'fastify';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {createGraphSearchHandlers} from '../api/handlers/GraphSearchHandlers.js';
import {registerSourceTools} from '../mcp/tools/sourceTools.js';
import {nativeSourceTools} from '../retrieval/SourceTools.js';
import {withReadActor} from '../security/SourceReadService.js';
import type {AppContext} from '../server.js';
import type {ComposableGraphQuery,ComposableGraphResult} from '../graph-query/composableTypes.js';

export async function queryTransportParity(ctx:AppContext,query:ComposableGraphQuery,actor:string,components:string[]){
 const before=await ctx.repoAdapter.captureSnapshot!(),original=ctx.graphQueryService!.identity;
 const app=Fastify(),server=new McpServer({name:'release-parity',version:'1'}),client=new Client({name:'release-reader',version:'1'});
 try{
  ctx.graphQueryService!.identity={resolveRequestUser:async(req:any)=>req.headers['x-user-id']===actor?{userId:actor}:null} as any;
  const handlers=createGraphSearchHandlers(ctx.graphQueryService!);app.post('/api/search/graph',handlers.search);
  registerSourceTools(server,ctx);const [ct,st]=InMemoryTransport.createLinkedPair();await server.connect(st);
  const receive=st.onmessage;st.onmessage=(message,extra)=>withReadActor({userId:actor},()=>receive?.(message,extra));await client.connect(ct);
  const response=await app.inject({method:'POST',url:'/api/search/graph',headers:{'x-user-id':actor},payload:query});expect(response.statusCode,response.body).toBe(200);
  const http=response.json() as ComposableGraphResult;expect(http).not.toHaveProperty('error');
  const semantic=(r:ComposableGraphResult)=>({rows:r.rows,proofs:r.proofs,coverage:r.coverage,interpretation:r.interpretation});
  const wire=await client.callTool({name:'lab.query',arguments:query as unknown as Record<string,unknown>});expect(wire.isError,JSON.stringify(wire.content)).not.toBe(true);
  expect(semantic(JSON.parse((wire.content as any[])[0].text))).toEqual(semantic(http));
  for(const component of components){
   const tools=nativeSourceTools(ctx,actor,['lab.query'],async()=>{},{transport:'native',component,componentVersion:'1.1.0'});expect(tools).toBeTruthy();
   expect(semantic(await tools!.execute('lab_query',query as unknown as Record<string,unknown>) as ComposableGraphResult)).toEqual(semantic(http));
  }
  expect(await ctx.repoAdapter.captureSnapshot!()).toEqual(before);return http;
 }finally{if(original)ctx.graphQueryService!.identity=original;else delete ctx.graphQueryService!.identity;await client.close();await server.close();await app.close()}
}
