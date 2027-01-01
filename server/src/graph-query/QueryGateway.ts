import {randomUUID} from 'node:crypto';
import {currentReadActor} from '../security/SourceReadService.js';
import {assertActionActor,currentAction} from '../provenance/ActionContext.js';
import {retrievalAdmission,type RetrievalScope} from '../retrieval/SourceRollout.js';
import type {GraphQueryEngine} from './GraphQueryEngine.js';
import {COMPOSABLE_BASE,ComposableError,type ComposableCatalog} from './ComposableCatalog.js';
import type {QualifiedReaders} from './VersionedGraphSources.js';
import type {ComposableGraphQuery,ComposableGraphResult,ComposableQueryError,QueryCapabilities} from './composableTypes.js';
import type {BindingProof} from './composableTypes.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {queryAdmission,assertQueryAdmission} from './QueryAdmission.js';
import {compileComposable} from './GraphValidation.js';

/** Shared transport boundary. Authority and readers are installed by the server;
 * submitted parameters cannot change either. Reads record private outcomes only. */
export class QueryGateway {
 private planning:(()=>import('./questionTypes.js').QuestionCapabilities)|undefined;
 constructor(private engine:GraphQueryEngine,private catalog:ComposableCatalog|undefined,private readers:()=>QualifiedReaders|undefined){}
 attachPlanning(read:()=>import('./questionTypes.js').QuestionCapabilities){this.planning=read;}
 admission(scope:RetrievalScope){return queryAdmission(this.readers()?.sourceRetrieval?.configuration(),scope);}
 admit(query:import('./composableTypes.js').ComposableGraphQuery,scope:RetrievalScope){this.require(scope);assertQueryAdmission(query,this.admission(scope),this.catalog!);}
 available(scope:RetrievalScope){
  const readers=this.readers(),catalog=this.catalog;
  return Boolean(readers?.actionProvenance?.policy.journal.enabled&&catalog?.admission.execute&&catalog.admission.advertise&&catalog.transports.some(t=>t.id===scope.transport&&t.advertised)&&retrievalAdmission({appConfig:readers.sourceRetrieval?.configuration()},scope).allowed&&this.admission(scope).allowed);
 }
 private require(scope:RetrievalScope){
  const actor=currentReadActor()?.userId;if(!actor)throw new ComposableError('unauthenticated','An authenticated read actor is required.','none');
  assertActionActor(actor);if(!this.available(scope))throw new ComposableError('version-not-admitted','This query reader or component version is unavailable.','none');return actor;
 }
 capabilities(args:unknown,scope:RetrievalScope):QueryCapabilities|ComposableQueryError{
  try{
   this.require(scope);const readers=this.readers()!;
   if(!readers.validator.validate(args,COMPOSABLE_BASE+'composable-query-service.schema.yaml#/$defs/capabilitiesRequest').valid)throw new ComposableError('invalid-query','Capability discovery accepts an empty object.','repair-query');
   return {queryVersions:[1,2],readOnly:true,catalog:this.catalog!,admission:this.admission(scope),...(this.planning?{planning:this.planning()}:{})};
  }catch(error){if(error instanceof ComposableError)return error.result();if((error as {status?:number}).status===403)return new ComposableError('unauthenticated','The query actor cannot change within an action.','none').result();throw error;}
 }
 async execute(input:unknown,scope:RetrievalScope,signal?:AbortSignal):Promise<ComposableGraphResult|ComposableQueryError>{
  try{
   const actor=this.require(scope),readers=this.readers()!,provenance=readers.actionProvenance!;
   return await provenance.withOperation(actor,{component:'graph-query',operation:'query',key:randomUUID(),origin:'api',values:{query:input}},async()=>{
    let consulted:BindingProof[]=[],admitted:ComposableGraphQuery|undefined,result:ComposableGraphResult|ComposableQueryError;
    // Admission precedes execution, while invalid/withdrawn plans retain the
    // same actor-private outcome history as other deterministic query errors.
    try{admitted=compileComposable(input,this.catalog!,readers.validator).query;this.admit(admitted,scope);result=await this.engine.executeComposable(input,signal,proofs=>{consulted=proofs;});}
    catch(error){if(!(error instanceof ComposableError))throw error;result=error.result();}
    // The actual private read action is the reopening handle for this query's
    // history through the existing authorized action-history reader.
    if(!('error' in result))result.queryId=currentAction()!.actionId;
    await provenance.recordQuery(input,result,consulted);
    try{if(!('error' in result)){
     const citations=result.rows.flatMap(row=>Object.values(row.values).flatMap(cell=>cell.type==='citations'?cell.value:[]));
     if(citations.length)await provenance.recordRetrieved([...new Map(citations.map(c=>[c.id,c])).values()]);
     if(result.snapshot){
      const fresh=await readers.sourceRetrieval?.reads.view(),head=await readers.repoAdapter.captureSnapshot?.();
      if(!fresh||head?.commit!==result.snapshot.commit||contentHash({actor:fresh.actor,ids:[...fresh.ids].sort()})!==result.snapshot.permissionScopeHash)throw new ComposableError('index-not-current','Source access or generation changed while retaining this query. Refresh it.','refresh');
     }
    }
    if(admitted&&!('error' in result))this.admit(admitted,scope);else this.require(scope);if(signal?.aborted)throw new ComposableError('cancelled','The query was cancelled.','none');
    }catch(error){if(error instanceof ComposableError)await provenance.recordQuery(input,error.result(),consulted);throw error;}
    return result;
   });
  }catch(error){
   if(error instanceof ComposableError)return error.result();
   if((error as {status?:number}).status===403)return new ComposableError('unauthenticated','The query actor cannot change within an action.','none').result();
   if((error as {status?:number}).status===422)return new ComposableError('budget-exceeded','The private read history budget was exceeded. Narrow the query or begin a new question.','narrow-scope').result();
   return new ComposableError('source-unavailable','The query or its private history is unavailable. Retry after refreshing.','refresh').result();
  }
 }
}
