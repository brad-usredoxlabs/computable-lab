import {VersionedGraphSources,type QualifiedReaders} from './VersionedGraphSources.js';
import {QueryGateway} from './QueryGateway.js';
import {loadComposableCatalog} from './ComposableCatalog.js';
import type {RepoAdapter} from '../repo/types.js';
import type {Validator} from '../validation/types.js';
/** One authorized read boundary shared by HTTP, MCP and native task tools. */
import {resolve} from 'node:path';
import {GraphEdgeIndex} from './GraphEdgeIndex.js';
import {GraphProjectionService} from './GraphProjectionService.js';
import {GraphQueryEngine} from './GraphQueryEngine.js';
import {AuthorizedCollections} from './AuthorizedCollections.js';
import {GraphValidation} from './GraphValidation.js';
import {NLPlanner} from './NLPlanner.js';
import {VesselContextResolver} from './VesselContextResolver.js';
import {authorizedGraphView} from './AuthorizedGraphView.js';
import {createResolveSpineFromContext} from '../resolve/index.js';
import {SourceReadService,retrievalPolicy,ReadAccessError} from '../security/SourceReadService.js';
import type {JsonLdIndex} from '../jsonld-index/index.js';
import type {RecordStore} from '../store/index.js';
import type {IndexManager} from '../index/IndexManager.js';
import type {AppConfig} from '../config/types.js';
import type {GraphQuery} from './types.js';
import type {LocalIdentityService} from '../security/LocalIdentityService.js';

export interface GraphQueryContext {
 store:RecordStore;jsonLdIndex:Pick<JsonLdIndex,'getRefs'>;appConfig?:AppConfig|undefined;
 indexManager:Pick<IndexManager,'query'>;workspaceRoot?:string;graphIndexPath?:string;
 localIdentityService?:Pick<LocalIdentityService,'resolveRequestUser'>;
 sourceReads?:SourceReadService;repoAdapter?:RepoAdapter;validator?:Validator;
}
export interface GraphQueryService {
 attachSources(readers:QualifiedReaders):void;
 queries:QueryGateway;
 engine:GraphQueryEngine;collections:AuthorizedCollections;validation:GraphValidation;planner:NLPlanner;
 vessels:{resolveVesselContexts(id:string):Promise<ReturnType<VesselContextResolver['resolveVesselContexts']>>};
 reads:SourceReadService;identity?:Pick<LocalIdentityService,'resolveRequestUser'>;
 projection:GraphProjectionService;
 rebuild():Promise<void>;close():Promise<void>;stats():{nodes:number;edges:number};
}
export async function createGraphQueryService(ctx:GraphQueryContext):Promise<GraphQueryService>{
 const path=ctx.graphIndexPath??resolve(ctx.workspaceRoot??process.cwd(),'var','graph-query.sqlite');
 const index=GraphEdgeIndex.open(path);
 // Unversioned adjacency rows have no qualified source ownership.
 if(index.state('version')!==String(retrievalPolicy.projection.version))index.clear();
 const reads=ctx.sourceReads??new SourceReadService(ctx.store,ctx.indexManager);
 const projection=new GraphProjectionService(index,path,ctx.indexManager,ctx.store,ctx.jsonLdIndex);
 const authorize=async(query:GraphQuery)=>{
   const view=await reads.view();
   const find=query.op==='aggregate'||query.op==='exists'?query.query:query;
   const scope='scope' in find?find.scope:undefined;
   const scopeMembers=new Map<string,Set<string>>();
   if(scope){
    if(scope.type==='Collection'||scope.type==='Selection'){
     const members=await collections.getCollection(scope.id);
     if(!members)throw new ReadAccessError('Scope unavailable.',400);
     scopeMembers.set(scope.id,new Set(members));
    }else if(!view.ids.has(index.node(scope.id)?.source?.recordId??scope.id))throw new ReadAccessError('Scope unavailable.',400);
   }
   const boundedStore=new Proxy(view.store,{get(target,key){
     if(key==='get')return async(id:string)=>{
       if(retrievalPolicy.query.excludedBodyKinds.includes(view.entries.get(id)?.kind??''))throw Object.assign(new Error('This source requires a bounded document adapter; the graph index cannot establish this field.'),{status:422});
       return target.get(id);
     };
     const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
   }});
   return {index:await authorizedGraphView(index,view),store:boundedStore,scopeMembers,freshness:()=>projection.freshness(view.commit),...(scope||query.op!=='resolve'?{}:{resolveSpine:createResolveSpineFromContext({...ctx,store:view.store})})};
 };
 let qualifiedReaders:QualifiedReaders|undefined=ctx.repoAdapter&&ctx.validator?{repoAdapter:ctx.repoAdapter,validator:ctx.validator}:undefined;
 const catalog=ctx.validator&&ctx.repoAdapter?loadComposableCatalog(ctx.validator):undefined;
 const versioned=catalog?new VersionedGraphSources(reads,index,catalog,()=>qualifiedReaders,id=>collections.getCollection(id)):undefined;
 const engine=new GraphQueryEngine({...(catalog&&versioned&&ctx.validator?{composable:{catalog,validator:ctx.validator,open:(plan:import('./ComposablePlan.js').ComposablePlan,budget:import('./ComposableBudget.js').ComposableBudget)=>versioned.open(plan,budget)}}:{}),index,store:ctx.store,authorize,validate:query=>validation.validate(query),freshness:()=>projection.freshness()});
 const collections=new AuthorizedCollections(reads,index);
 const validation=new GraphValidation({knownVerbs:()=>[...retrievalPolicy.knownVerbs,retrievalPolicy.provenance.receiptVerb,...retrievalPolicy.relations.map(r=>r.verb),...retrievalPolicy.provenance.actionEdges.map(r=>r.verb)],fieldResolvable:()=>true,scopeExists:async scope=>scope.type==='Collection'||scope.type==='Selection'?Boolean(await collections.getCollection(scope.id)):(await reads.view()).ids.has(index.node(scope.id)?.source?.recordId??scope.id)});
 const vessels={resolveVesselContexts:async(id:string)=>new VesselContextResolver(await authorizedGraphView(index,await reads.view())).resolveVesselContexts(id)};
 const queries=new QueryGateway(engine,catalog,()=>qualifiedReaders);
 const planner=new NLPlanner({...ctx.validator?{validator:ctx.validator}:{},...catalog?{catalog}:{},reads,queries,provenance:()=>qualifiedReaders?.actionProvenance,collection:id=>collections.getCollection(id)});
 queries.attachPlanning(()=>planner.capabilities());
 projection.start();
 return {queries,attachSources:readers=>{qualifiedReaders=readers;},engine,collections,validation,planner,vessels,reads,projection,...(ctx.localIdentityService?{identity:ctx.localIdentityService}:{}),rebuild:()=>projection.ready(),close:()=>projection.close(),stats:()=>index.stats()};
}
