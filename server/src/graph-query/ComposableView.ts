/** Trusted reader interface for relational mechanics. A fact is source-owned,
 * not an arbitrary payload supplied by a query. Phase 3 qualifies source adapters. */
import type {GraphEdgeIndex,TraversalEdge} from './GraphEdgeIndex.js';
import type {GraphNode} from './types.js';
import type {ComposableBudget} from './ComposableBudget.js';
import type {ReadView} from '../security/SourceReadService.js';
import {authorizedGraphView} from './AuthorizedGraphView.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {ComposableError} from './ComposableCatalog.js';
import type {BindingCell,BindingProof,QueryReadSnapshot,QueryGap,QuerySourceVersion} from './composableTypes.js';
export interface BindingNode {id:string;kind:string;source:QuerySourceVersion;projectedPath?:string;fields:Record<string,BindingCell>;proofs:BindingProof[];passages?:Extract<BindingCell,{type:'citations'}>}
export interface BindingEdge {from:BindingNode;to:BindingNode;relation:string;proofs:BindingProof[];qualifiers?:Record<string,BindingCell>}
export type BoundSelector={mode:'identity';value:string}|{mode:'exact';value:QuerySourceVersion}|{mode:'as-used';value:string};
export interface BindingView {
 consultedProofs?():BindingProof[];
 seedMatches?(alias:string,node:BindingNode):boolean;
 actorId:string;snapshot:Omit<QueryReadSnapshot,'queryHash'>;
 coverage():{complete:boolean;gaps:QueryGap[]};
 candidates(kind:string,selector?:BoundSelector):AsyncIterable<BindingNode>;
 estimate(kind:string,selector?:BoundSelector):number;
 adjacent(node:BindingNode,relation:string,direction:'out'|'in'):AsyncIterable<BindingEdge>;
 assertCurrent():Promise<void>;
}
export const bindingKey=(node:BindingNode)=>contentHash({id:node.id,kind:node.kind,source:node.source,...(node.projectedPath?{projectedPath:node.projectedPath}:{})});
export const referenceCell=(node:BindingNode):Extract<BindingCell,{type:'reference'}>=>({type:'reference',value:{id:node.id,kind:node.kind,source:node.source,...(node.projectedPath?{projectedPath:node.projectedPath}:{})}});
export interface IndexedBindingOptions {
 budget:ComposableBudget;index:GraphEdgeIndex;view:ReadView;snapshot:BindingView['snapshot'];
 /** Only installed readers can produce qualified fields/proofs. No query can
  * override these callbacks, source owners, permissions or completeness. */
 readNode(node:GraphNode):Promise<BindingNode|null>;
 readEdge(edge:TraversalEdge,from:BindingNode,to:BindingNode):Promise<Omit<BindingEdge,'from'|'to'|'relation'>|null>;
 assertCurrent():Promise<void>;
 coverage():ReturnType<BindingView['coverage']>;
 relations:ReadonlySet<string>;
}
/** Reuses SQLite adjacency and the existing authorization facade. Endpoint and
 * edge ownership checks happen before source materialization and expansion. */
export async function indexedBindingView(options:IndexedBindingOptions):Promise<BindingView>{
 const index=await authorizedGraphView(options.index,options.view),cache=new Map<string,Promise<BindingNode|null>>(),gaps:QueryGap[]=[];
 const gap=()=>{if(!gaps.length)gaps.push({code:'source-unavailable',message:'Some source facts are unavailable; no absence is established.'});};
 const allowedSource=(source:QuerySourceVersion)=>source.kind==='private-journal'?source.ownerId===options.view.actor.userId:source.kind==='record-commit'?options.view.ids.has(source.recordId):options.view.ids.has(source.ref.id)&&options.view.ids.has(source.ref.revisionRef.id);
 const proofAllowed=(proof:BindingProof)=>proof.source.kind!=='historical-capture'&&allowedSource(proof.source);
 const node=(id:string)=>{
  if(!cache.has(id))cache.set(id,(async()=>{
   options.budget.charge('record');const indexed=index.node(id);if(!indexed)return null;
   const fact=await options.readNode(indexed);
   if(!fact){gap();return null;}
   const owner=indexed.source?.recordId??id;
   const sourceId=fact.source.kind==='record-commit'?fact.source.recordId:fact.source.kind==='record'?fact.source.ref.id:undefined;
   if(fact.id!==id||fact.kind!==indexed.type||sourceId!==owner||!allowedSource(fact.source)||!fact.proofs.length||!fact.proofs.every(proofAllowed)){gap();return null;}
   return fact;
  })());
  return cache.get(id)!;
 };
 const ids=(kind:string,selector?:BoundSelector)=>{
  if(selector?.mode==='as-used')throw new ComposableError('version-unavailable','This reader has no qualified as-used selector.','none');
  if(selector?.mode==='identity')return [selector.value];
  if(selector?.mode==='exact'){
   const s=selector.value;if(s.kind==='private-journal')throw new ComposableError('source-unavailable','Source unavailable.','none');
   return [s.kind==='record'?s.ref.id:s.recordId];
  }
  return index.nodeIdsByType(kind);
 };
 return {
  actorId:options.view.actor.userId,snapshot:options.snapshot,
  coverage(){const c=options.coverage();return {complete:c.complete&&!gaps.length,gaps:[...c.gaps,...gaps]};},
  estimate:(kind,selector)=>ids(kind,selector).length,
  async *candidates(kind,selector){for(const id of ids(kind,selector)){
   options.budget.charge('candidate');const indexed=index.node(id);if(!indexed||indexed.type!==kind)continue;
   const n=await node(id);if(!n)continue;
   if(selector?.mode==='exact'&&contentHash(n.source)!==contentHash(selector.value)){gap();continue;}
   yield n;
  }},
  async *adjacent(n,relation,direction){
   if(!options.relations.has(relation)){gap();return;}
   for(const e of index[direction==='out'?'out':'in'](n.id,{verb:relation})){
    await options.budget.yield();
    const from=await node(e.source),to=await node(e.target);if(!from||!to)continue;
    if(bindingKey(direction==='out'?from:to)!==bindingKey(n)){gap();continue;}
    const qualified=await options.readEdge(e,from,to);
    if(!qualified||!qualified.proofs.length||!qualified.proofs.every(proofAllowed)){gap();continue;}
    const owner=e.provenance?.recordId??e.source;
    if(!qualified.proofs.some(p=>p.source.kind==='record-commit'?p.source.recordId===owner:p.source.kind==='record'?p.source.ref.id===owner:false)){gap();continue;}
    yield {from,to,relation,...qualified};
   }
  },
  assertCurrent:options.assertCurrent
 };
}
