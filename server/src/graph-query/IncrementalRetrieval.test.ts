import {GraphEdgeIndex} from './GraphEdgeIndex.js';
import {installReadActorHook} from '../security/ReadActorHook.js';
import {createHash} from 'node:crypto';
import Fastify from 'fastify';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {mcpPlugin} from '../mcp/fastifyPlugin.js';
import {createRecordHandlers} from '../api/handlers/RecordHandlers.js';
import {describe,it,expect,vi} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createGraphQueryService} from './service.js';
import {SourceReadService,withReadActor} from '../security/SourceReadService.js';
import {JsonLdIndex} from '../jsonld-index/JsonLdIndex.js';
import {JsonLdProjector} from '../jsonld/JsonLdProjector.js';
import {createGraphSearchHandlers} from '../api/handlers/GraphSearchHandlers.js';
import {createJsonLdSearchHandlers} from '../api/handlers/JsonLdSearchHandlers.js';
import {ToolRegistry} from '../ai/ToolRegistry.js';
import {registerGraphTools} from '../mcp/tools/graphTools.js';
import {registerRecordTools} from '../mcp/tools/recordTools.js';
import {authorizedToolContext} from '../security/AuthorizedToolContext.js';

async function fixture(legacy=false){
 const dir=await mkdtemp(join(tmpdir(),'graph-phase3-'));
 const records=new Map<string,any>();const entries=new Map<string,any>();
 const jsonLd=new JsonLdIndex({dbPath:join(dir,'jsonld.sqlite')}),projector=new JsonLdProjector();
 const put=(id:string,kind:string,owner:string,payload:any={})=>{
  const record={recordId:id,schemaId:'x',payload:{kind,name:id,...payload},meta:{kind,createdBy:owner}};
  records.set(id,record);entries.set(id,{recordId:id,kind,schemaId:'x',title:id,status:'filed',path:id,hash:createHash('sha256').update(JSON.stringify(payload)).digest('hex'),createdBy:owner,...(payload.sourceRecordId?{sourceRecordId:payload.sourceRecordId}:{})});
  jsonLd.upsert(projector.project(record));
 };
 put('A','material','alice');put('B','material','bob');put('C','material','alice');
 put('REL','relationship','bob',{sourceId:'A',targetId:'C',verb:'uses'});Object.assign(entries.get('REL'),{sourceId:'A',targetId:'C',verb:'uses'});
 put('REQUEST','action-request','bob',{text:'secret prompt'});put('REV','record-revision','alice',{sourceRecordId:'REQUEST',snapshot:{text:'secret prompt'}});
 put('BIG','analysis-output-artifact','alice',{signal:new Array(1000000).fill(0)});const largeSignal=records.get('BIG').payload;Object.defineProperty(records.get('BIG'),'payload',{get(){if(largeSignal.signal.length)throw new Error('Full signal payload was read');return largeSignal;}});
 const policies=()=>[...records.keys()].filter(id=>!['REQUEST','REV'].includes(id)).map(id=>({recordId:'ACL-'+id,schemaId:'x',payload:{kind:'access-policy',recordId:'ACL-'+id,resourceRef:{id},ownerUserId:entries.get(id).createdBy,visibility:'private',grants:[]}}));
 const store:any={get:vi.fn(async(id:string)=>records.get(id)??null),list:vi.fn(async(q:any)=>{if(!q?.kind)throw new Error('Unbounded record scan');return q.kind==='access-policy'?policies():[];}),exists:async(id:string)=>records.has(id)};
 const metadata:any={query:async(q:any={})=>[...entries.values()].filter(e=>!q.kind||e.kind===q.kind),getByRecordId:async(id:string)=>entries.get(id)??null};
 const reads=new SourceReadService(store,metadata);const identity:any={resolveRequestUser:async(req:any,opts:any)=>({userId:opts?.requireExplicitIdentity?req.headers?.actor??null:null,isSystem:false})};
 const context:any={store,indexManager:metadata,jsonLdIndex:jsonLd,sourceReads:reads,localIdentityService:identity,graphIndexPath:join(dir,'graph.sqlite')};
 let release=()=>{};
 if(legacy){
  const old=GraphEdgeIndex.open(context.graphIndexPath);for(const id of ['A','C'])old.addNode({id,type:'material',label:id});old.addEdge({source:'A',verb:'uses',target:'C'});old.close();
  const pending=new Promise<void>(resolve=>{release=resolve;});store.get.mockImplementation(async(id:string)=>{if(id==='REQUEST')await pending;return records.get(id)??null;});
 }
 let svc=await createGraphQueryService(context);context.graphQueryService=svc;
 return {dir,records,entries,store,reads,jsonLd,projector,put,context,release,get svc(){return svc;},async restart(){await svc.close();store.get.mockClear();svc=await createGraphQueryService(context);context.graphQueryService=svc;await svc.rebuild();},async close(){await svc.close();jsonLd.close();await rm(dir,{recursive:true,force:true});}};
}
const reply=()=>({header:vi.fn(function(this:any){return this;}),status:vi.fn(function(this:any){return this;}),send:vi.fn((x:any)=>x)});
const req=(actor:string,body:any)=>({headers:{actor},body,log:{error:vi.fn()}} as any);
describe('incremental authorized retrieval boundary',()=>{
 it('never serves unversioned relationship ownership while a replacement generation is building',async()=>{
  const f=await fixture(true);try{
   await withReadActor({userId:'alice'},async()=>{expect((await f.svc.engine.execute({op:'get',objectId:'A'})).relationships).toEqual([]);});
  }finally{f.release();await f.close();}
 });
 it('starts and restarts without scanning record payloads; publishes a durable generation',async()=>{
  const f=await fixture();try{
   await f.svc.rebuild();const before=f.svc.projection.freshness();expect(before.complete).toBe(true);
   expect(f.store.get.mock.calls.some(([id]:any)=>id==='BIG')).toBe(false);
   await f.restart();expect(f.store.get).not.toHaveBeenCalled();
   expect(f.svc.projection.freshness().generation).toBeDefined();
   await withReadActor({userId:'alice'},async()=>{const r=await f.svc.engine.execute({op:'find',type:'material'});expect(r.objects.map(n=>n.id)).toEqual(['A','C']);expect(r.freshness?.complete).toBe(true);});
  }finally{await f.close();}
 });
 it('has the same access boundary via HTTP, tool registry and native actor scope',async()=>{
  const f=await fixture();try{await f.svc.rebuild();
   const graph=createGraphSearchHandlers(f.svc),json=createJsonLdSearchHandlers(f.jsonLd,f.projector,f.store,{reads:f.reads,identity:f.context.localIdentityService});
   const registry=new ToolRegistry(),server:any={tool:vi.fn()};
   const context=authorizedToolContext(f.context);registerGraphTools(server,context,registry);registerRecordTools(server,context,registry);
   for(const actor of ['alice','bob']){
    const r=reply();await graph.search(req(actor,{op:'find',type:'material'}),r as any);const http=r.send.mock.calls[0]![0];
    const call=await registry.get('lab.find')!.handler({type:'material'},{userId:actor});const mcp=JSON.parse((call.content[0] as any).text);
    const native=await withReadActor({userId:actor},()=>f.svc.engine.execute({op:'find',type:'material'}));
    expect(mcp.objects).toEqual(http.objects);expect(native.objects).toEqual(http.objects);
    const result=reply();await json.search(req(actor,{q:'secret'}),result as any);expect(result.send.mock.calls[0]![0].total).toBe(actor==='alice'?0:2);
   }
   const privateResult=await registry.get('record_get')!.handler({recordId:'REQUEST'},{userId:'alice'});expect(JSON.stringify(privateResult)).not.toContain('secret prompt');
   await expect(f.svc.engine.execute({op:'find',type:'material'})).rejects.toThrow(/actor/);
   const noActor=reply();await graph.search(req('',{op:'find',type:'material'}),noActor as any);expect(noActor.status).toHaveBeenCalledWith(401);
   const invalid=reply();await graph.search(req('alice',{op:'find',type:'material',actor:'bob'}),invalid as any);expect(invalid.status).toHaveBeenCalledWith(400);
  }finally{await f.close();}
 });
 it('binds two concurrent external MCP requests to their authenticated actors',async()=>{
  const f=await fixture(),app=Fastify();const servers:McpServer[]=[];
  try{await f.svc.rebuild();
   const createServer=async(registry?:ToolRegistry)=>{const server=new McpServer({name:'qualified-graph',version:'1.0.0'});servers.push(server);const context=authorizedToolContext(f.context);registerGraphTools(server,context,registry);registerRecordTools(server,context,registry);return server;};
   const registry=new ToolRegistry();installReadActorHook(app,f.context.localIdentityService);
   app.post('/native',()=>registry.get('record_get')!.handler({recordId:'REQUEST'}));
   await app.register(mcpPlugin,{prefix:'/mcp',mcpServer:await createServer(registry),createServer,identity:f.context.localIdentityService});await app.ready();
   const nativeAlice=await app.inject({method:'POST',url:'/native',headers:{actor:'alice'}}),nativeBob=await app.inject({method:'POST',url:'/native',headers:{actor:'bob'}});
   expect(nativeAlice.body).not.toContain('secret prompt');expect(nativeBob.body).toContain('secret prompt');
   const call=async(actor:string)=>{
    const response=await app.inject({method:'POST',url:'/mcp/',headers:{actor,accept:'application/json, text/event-stream'},payload:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'lab.find',arguments:{type:'material',actor:'bob'}}}});
    expect(response.statusCode).toBe(200);
    const payload=response.body.startsWith('event:')?JSON.parse(response.body.split('data: ')[1]!.split('\n')[0]!):response.json();
    return JSON.parse(payload.result.content[0].text).objects.map((node:any)=>node.id);
   };
   expect(await Promise.all([call('alice'),call('bob')])).toEqual([['A','C'],['B']]);
   const denied=await app.inject({method:'POST',url:'/mcp/',headers:{accept:'application/json, text/event-stream'},payload:{jsonrpc:'2.0',id:2,method:'tools/list'}});expect(denied.statusCode).toBe(401);
  }finally{await app.close();for(const server of servers)await server.close();await f.close();}
 },30000);
 it('keeps the previous completed generation on failed backfill and resumes on restart',async()=>{
  const f=await fixture();try{await f.svc.rebuild();const generation=f.svc.projection.freshness().generation;
   f.put('EVG','event-graph','alice',{events:[]});
   f.store.get.mockImplementation(async(id:string)=>{if(id==='EVG')throw new Error('Adapter temporarily unavailable');return f.records.get(id)??null;});
   await expect(f.svc.rebuild()).rejects.toThrow(/unavailable/);
   expect(f.svc.projection.freshness()).toMatchObject({state:'unavailable',complete:false,generation});
   await expect(withReadActor({userId:'alice'},()=>f.svc.engine.execute({op:'exists',query:{op:'find',type:'unindexed-kind'}}))).rejects.toThrow(/no absence/);
   f.store.get.mockImplementation(async(id:string)=>f.records.get(id)??null);
   await f.restart();expect(f.svc.projection.freshness().complete).toBe(true);expect(f.store.get.mock.calls.map(([id]:any)=>id)).toEqual(['EVG']);
  }finally{await f.close();}
 });
 it('protects generic records and revision snapshots before pagination and counts',async()=>{
  const f=await fixture();try{await f.svc.rebuild();
   const handlers=createRecordHandlers(f.store,undefined,undefined,undefined,undefined,undefined,{identityService:f.context.localIdentityService,sourceReads:f.reads});
   const page=await handlers.listRecords({...req('alice',{}),query:{kind:'material',limit:'1',offset:'1'}} as any,reply() as any);
   expect(page).toMatchObject({records:[{recordId:'C'}],total:2});
   for(const id of ['REQUEST','REV']){
    const denied=reply();const hidden=await handlers.getRecord({...req('alice',{}),params:{id},query:{}} as any,denied as any);
    expect(denied.status).toHaveBeenCalledWith(404);expect(JSON.stringify(hidden)).not.toContain('secret prompt');
    expect(await handlers.getRecord({...req('bob',{}),params:{id},query:{}} as any,reply() as any)).toMatchObject({record:{recordId:id}});
   }
  }finally{await f.close();}
 });
 it('binds selections to their actor and rechecks revocation and subset membership',async()=>{
  const f=await fixture();try{await f.svc.rebuild();
   const handle=await withReadActor({userId:'alice'},()=>f.svc.collections.createCollection(['A','B','C']));
   expect(await withReadActor({userId:'bob'},()=>f.svc.collections.getCollection(handle))).toBeUndefined();
   await withReadActor({userId:'alice'},async()=>{
    expect(await f.svc.collections.getCollection(handle)).toEqual(['A','C']);
    expect((await f.svc.engine.execute({op:'find',type:'material',scope:{type:'Collection',id:handle}})).objects.map(node=>node.id)).toEqual(['A','C']);
    await expect(f.svc.collections.createSelection(handle,['B'])).rejects.toThrow(/unavailable/);
   });
   f.entries.get('A').createdBy='bob';
   expect(await withReadActor({userId:'alice'},()=>f.svc.collections.getCollection(handle))).toEqual(['C']);
  }finally{await f.close();}
 });
 it('updates committed sources and removes deleted source edges without a rebuild',async()=>{
  const f=await fixture();try{await f.svc.rebuild();
   f.put('NEW','action-request','alice',{resultRefs:[{id:'A'}]});
   await f.svc.projection.applyBatch({upserts:[f.records.get('NEW')],deletes:[],projectionCommit:'commit-2'} as any);
   await withReadActor({userId:'alice'},async()=>{expect((await f.svc.engine.execute({op:'get',objectId:'NEW'})).relationships).toEqual(expect.arrayContaining([expect.objectContaining({verb:'produced',target:'A'})]));});
   f.entries.delete('NEW');f.records.delete('NEW');
   await f.svc.projection.applyBatch({upserts:[],deletes:['NEW'],projectionCommit:'commit-3'} as any);
   await withReadActor({userId:'alice'},async()=>{expect((await f.svc.engine.execute({op:'get',objectId:'NEW'})).summary.count).toBe(0);});
   expect(f.svc.projection.freshness().watermark).toBe('commit-3');
  }finally{await f.close();}
 });
});
