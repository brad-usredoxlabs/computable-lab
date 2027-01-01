import type {AppContext} from '../server.js';
import {SourceReadService,currentReadActor,retrievalPolicy} from './SourceReadService.js';
/** Lazy facades: registration never freezes a user's permissions. */
export function authorizedToolContext(ctx:AppContext):AppContext {
 const reads=ctx.sourceReads??ctx.graphQueryService?.reads??new SourceReadService(ctx.store,ctx.indexManager);
 const view=()=>reads.view(currentReadActor()??(retrievalPolicy.serviceActor?{userId:retrievalPolicy.serviceActor}:undefined));
 const store=reads.contextualStore(retrievalPolicy.serviceActor);
 const indexManager=new Proxy(ctx.indexManager,{get(target,key){
  if(key==='query'||key==='getInbox'||key==='getByRunId'||key==='getByRecordId'||key==='search'||key==='getStudyTree')return async(...args:any[])=>{
   const access=await view();
   if(key==='getByRecordId')return access.ids.has(args[0])?target.getByRecordId(args[0]):null;
   if(key==='getStudyTree')return target.getStudyTree(access.ids);
   const query=key==='query'?args[0]??{}:key==='getInbox'?{status:'inbox'}:key==='getByRunId'?{runId:args[0]}:{};
   const entries=(await target.query(query)).filter(entry=>access.ids.has(entry.recordId));
   if(key==='search')return target.search(args[0],args[1]??50,typeof args[2]==='function' ? entry=>access.ids.has(entry.recordId) && args[2](entry) : access.ids);
   return entries;
  };
  const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
 }});
 const jsonLdIndex=new Proxy(ctx.jsonLdIndex,{get(target,key){
  // Synchronous raw-index reads must not be available to a tool; use the shared service.
  if(key==='query'||key==='getRefs'||key==='size')return()=>{throw new Error('Use the authorized graph query service.');};
  const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
 }});
 return {...ctx,store,indexManager,jsonLdIndex,sourceReads:reads} as AppContext;
}
