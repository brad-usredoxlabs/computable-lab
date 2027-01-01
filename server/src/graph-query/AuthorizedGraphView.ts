import {GraphEdgeIndex,type TraversalEdge,type EdgeQueryOptions} from './GraphEdgeIndex.js';
import {retrievalPolicy} from '../security/SourceReadService.js';
import type {ReadView} from '../security/SourceReadService.js';
/** Prune before any algorithm, sorting, limit, negative predicate or count. */
export async function authorizedGraphView(index:GraphEdgeIndex,view:ReadView):Promise<GraphEdgeIndex>{
 const start=performance.now();let visited=0;
 const budget=()=>{if(++visited>retrievalPolicy.query.maxVisited||performance.now()-start>retrievalPolicy.query.timeoutMs)throw Object.assign(new Error('The authorized graph query exceeded its read budget; no absence is established.'),{status:422});};
 const current=(id:string)=>{const hash=index.sourceHash(id),expected=view.entries.get(id)?.hash;return !hash||!expected||hash===expected;};
 const node=(id:string)=>{budget();const indexed=index.node(id);if(indexed&&current(indexed.source?.recordId??id))return indexed;const entry=view.entries.get(id);return entry?{id,type:entry.kind??'record',label:entry.title??id,source:{recordId:id},properties:{...entry.links}}:null;};
 const allowed=(id:string)=>{const value=node(id);return value?view.ids.has(value.source?.recordId??id):view.ids.has(id);};
 const edges=(hops:TraversalEdge[])=>{const seen=new Set<string>();return hops.filter(e=>{const key=JSON.stringify([e.source,e.verb,e.target]);if(seen.has(key)||!allowed(e.source)||!allowed(e.target)||!view.ids.has(e.provenance?.recordId??e.source)||!current(e.provenance?.recordId??e.source))return false;seen.add(key);return true;});};
 return new Proxy(index,{get(target,key){
  if(key==='node')return(id:string)=>allowed(id)?node(id):null;
  if(key==='nodeIdsByType')return(type:string)=>[...new Set([...target.nodeIdsByType(type),...[...view.entries.values()].filter(e=>e.kind===type||type==='*').map(e=>e.recordId)])].filter(allowed);
  if(key==='nodesByType')return(type:string)=>[...new Set([...target.nodeIdsByType(type),...[...view.entries.values()].filter(e=>e.kind===type||type==='*').map(e=>e.recordId)])].filter(allowed).map(id=>node(id));
  if(key==='out'||key==='in')return(id:string,opts?:EdgeQueryOptions)=>allowed(id)?edges(target[key](id,opts)):[];
  // path() calls this.out(), therefore it must execute with the filtered receiver.
  if(key==='path')return target.path;
  const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
 }});
}
