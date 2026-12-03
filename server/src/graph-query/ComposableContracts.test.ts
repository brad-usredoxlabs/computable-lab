import {beforeAll,describe,it,expect} from 'vitest';
import {readFile,access} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {parse} from 'yaml';
import {createSchemaRegistry} from '../schema/SchemaRegistry.js';
import {loadAllSchemas} from '../schema/SchemaLoader.js';
import {createValidator} from '../validation/AjvValidator.js';
import {portableSchema} from '../schema/portableSchema.js';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {RecordRevisionService,contentHash,object} from '../revisions/RecordRevisionService.js';
import {assertGraphQuery,assertGraphResult} from './GraphContracts.js';
import {retrievalFixture} from '../test-support/retrievalFixture.js';
import {withReadActor} from '../security/SourceReadService.js';
import type {ComposableGraphQuery,ComposableGraphResult} from './composableTypes.js';
import type {SourceVersion} from '../retrieval/types.js';
import {ActionProvenanceService} from '../provenance/ActionProvenanceService.js';
import type {PrivateJournalSource} from './composableTypes.js';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const base='https://computable-lab.com/schema/computable-lab/query/';
const queryId=base+'composable-graph-query.schema.yaml',resultId=base+'composable-graph-result.schema.yaml',catalogId=base+'composable-graph-catalog.schema.yaml';
let validator:ReturnType<typeof createValidator>,fixtures:any,catalog:any,schemas:ReturnType<typeof createSchemaRegistry>;
const yaml=async(path:string)=>parse(await readFile(join(root,path),'utf8'));
beforeAll(async()=>{
 fixtures=await yaml('test-prompts/composable-graph-query-contracts.yaml');catalog=await yaml('config/agent/composable-graph-query.yaml');
 const loaded=await loadAllSchemas({basePath:join(root,'schema'),recursive:true});expect(loaded.errors).toEqual([]);
 schemas=createSchemaRegistry();schemas.addSchemas(loaded.entries);validator=createValidator();
 for(const id of schemas.getTopologicalOrder())validator.addSchema(schemas.getById(id)!.schema,id);
},90000);
const valid=(value:unknown,id:string)=>{const result=validator.validate(value,id);expect(result.errors??[],id).toEqual([]);expect(result.valid).toBe(true);};
const invalid=(value:unknown,id:string)=>expect(validator.validate(value,id).valid).toBe(false);

describe('version-2 composable graph contracts',()=>{
 it('loads strict qualified read capabilities and the declared UI workflow',async()=>{
  valid(catalog,catalogId);
  expect(catalog.admission).toMatchObject({stage:'qualified-transports',execute:true,advertise:true});
  expect(catalog.experience).toMatchObject({purpose:'Find relevant lab information and understand why it matches',primaryAction:'Find',additionalConfirmation:false});
  expect(catalog.experience.optionalControls).toContain('structured-query');
  invalid({...catalog,admission:{...catalog.admission,stage:'engine-only',advertise:true}},catalogId);
  invalid({...catalog,experience:{...catalog.experience,additionalConfirmation:true}},catalogId);
  for(const kind of catalog.nodes)for(const field of kind.fields){
   if(field.schemaRef)expect(validator.getSchema(field.schemaRef),field.schemaRef).toBeDefined();
   if(field.valueSchemaRef)expect(validator.getSchema(field.valueSchemaRef),field.valueSchemaRef).toBeDefined();
   if(field.owner)await access(join(root,field.owner));
  }
  for(const relation of catalog.relations){
   for(const kind of [...relation.from,...relation.to])expect(kind==='*'||catalog.nodes.some((node:any)=>node.id===kind)).toBe(true);
   for(const source of relation.sources){
    if(source.schemaRef)expect(validator.getSchema(source.schemaRef),source.schemaRef).toBeDefined();
    await access(join(root,source.owner));
   }
   expect(relation.evidenceRule).toBeTruthy();
  }
 });
 it('accepts all five release questions, explicit coverage fixtures and legacy queries',()=>{
  expect(fixtures.cases).toHaveLength(5);
  for(const test of fixtures.cases){valid(test.query,queryId);expect(test.expectedTable.columns.length).toBeGreaterThan(0);expect(test.expectedTable.coverage).toBeTruthy();}
  const gc=fixtures.cases.find((test:any)=>test.id==='standard-samples').query;
  expect(gc.match.nodes.some((node:any)=>node.kind==='gc-sample-entry')).toBe(true);
  const knowledge=fixtures.cases.find((test:any)=>test.id==='contextual-evidence').query;
  expect(knowledge.match.edges.find((edge:any)=>edge.via==='has_role').qualifiers.context.node).toBe('context');
  for(const query of fixtures.validQueries)valid(query,queryId);
  for(const query of fixtures.legacyQueries){expect(()=>assertGraphQuery(query)).not.toThrow();invalid(query,queryId);}
  for(const result of fixtures.legacyResults)expect(()=>assertGraphResult(result)).not.toThrow();
  expect(()=>assertGraphQuery(fixtures.cases[0].query)).toThrow();
 });
 it('rejects unsupported versions, actor/SQL overrides, unbounded paths and malformed expressions',()=>{
  for(const test of fixtures.invalidQueries)invalid(test.query,queryId);
  const query=structuredClone(fixtures.cases[0].query);query.queryVersion=3;invalid(query,queryId);
  invalid({...fixtures.cases[0].query,actor:'USR-OTHER'},queryId);
  invalid({...fixtures.cases[0].query,sql:'SELECT * FROM private_records'},queryId);
 });
 it('publishes portable schemas and advertises only the qualified read transports',()=>{
  const portable=portableSchema({validator},[queryId]);
  expect(validator.validateWithSchema(fixtures.cases[0].query,{$schema:'https://json-schema.org/draft/2020-12/schema',...portable}).valid).toBe(true);
  expect(validator.validateWithSchema({...fixtures.cases[0].query,actor:'USR-OTHER'},{$schema:'https://json-schema.org/draft/2020-12/schema',...portable}).valid).toBe(false);
  for(const tool of catalog.transports)expect(tool.advertised).toBe(tool.id!=='ui');
 });
 it('uses actual record and private-journal source identities while preserving honest null and count states',async()=>{
  const h=await recordHarness(),r=await retrievalFixture(h.ctx,h.root);
  try{
   const doc=await create(h.ctx,'controlled-document',{kind:'controlled-document',id:'DOC-QUERY-CONTRACT',title:'Synthetic query source',state:'draft',lifecycleId:'document-controlled-signing',body:'Synthetic source for contract validation; no laboratory inference.'});
   const revision=await new RecordRevisionService(h.ctx.store).capture(doc,'USR-CONTRACT','research-use');
   await h.ctx.authorizationService.ensureOwnerPolicy(doc,'USR-CONTRACT');await r.refresh();
   const source={kind:'record',ref:{kind:'record',type:'controlled-document',id:doc.recordId,revisionRef:{kind:'record',type:'record-revision',id:revision.recordId},contentHash:contentHash(doc.payload)}} satisfies SourceVersion;
   const snapshot=await h.ctx.repoAdapter.captureSnapshot!();
   const view=await withReadActor({userId:'USR-CONTRACT'},()=>h.ctx.sourceReads!.view());
   const generation=h.ctx.graphQueryService!.projection.freshness(snapshot.commit).generation!;expect(generation).toBeTruthy();
   const proof={id:contentHash({source,fieldPath:'$.body'}),meaning:'recorded-reference',source,fieldPath:'$.body'} as const;
   const row={key:contentHash({source}),values:{document:{type:'reference',value:{id:doc.recordId,kind:'controlled-document',source}},request:{type:'null',reason:'unbound'}},proofIds:[proof.id]} satisfies ComposableGraphResult['rows'][number];
   const result={queryVersion:2,resultType:'bindings',queryId:'query-contract',columns:[{id:'document',label:'Document',type:'reference',nullable:false},{id:'request',label:'Request',type:'reference',nullable:true}],rows:[row],proofs:[proof],snapshot:{...snapshot,graphGeneration:generation,queryHash:contentHash(fixtures.cases[0].query),permissionScopeHash:contentHash({actor:view.actor.userId,ids:[...view.ids].sort()}),sourceSetHash:contentHash([source])},coverage:{state:'complete',scope:'authorized-only',evaluatedBindings:1,count:{kind:'exact',value:1},gaps:[]}} satisfies ComposableGraphResult;
   valid(result,resultId);
   const typedQuery={queryVersion:2,op:'match',parameters:{document:{type:'source',value:source}},match:{nodes:[{as:'document',kind:'controlled-document',selector:{mode:'exact',source:{kind:'param',name:'document'}}}],edges:[]},return:[{as:'document',expression:{kind:'reference',node:'document',equality:'version'}}]} satisfies ComposableGraphQuery;
   valid(typedQuery,queryId);
   const capture=new ActionProvenanceService(h.ctx,join(h.root,'private-journal'));
   await capture.withRequest('USR-CONTRACT',{key:'contract-request',origin:{kind:'chat',endpoint:'event-editor',threadId:'contract-thread',messageId:'contract-message'},text:'Inspect this synthetic source.'},()=>capture.bindCurrent('record/'+doc.recordId));
   const history=await capture.history('USR-CONTRACT',{target:{kind:'record',id:doc.recordId}}),request=history.actions[0]!.requests[0]!;
   const privateSource={kind:'private-journal',ownerId:request.actor.id,group:'requests',entryId:request.id,integrityHash:contentHash(request)} satisfies PrivateJournalSource;
   const envelope=JSON.parse(await readFile(capture.journal.path('USR-CONTRACT','requests',request.id),'utf8'));expect(envelope.integrityHash).toBe(privateSource.integrityHash);
   valid({...typedQuery,parameters:{document:{type:'source',value:privateSource}}},queryId);
   const privateProof={id:contentHash({source:privateSource,fieldPath:'$.content'}),meaning:'recorded-reference',source:privateSource,fieldPath:'$.content'} as const;
   const privateRow={...row,key:contentHash({source,privateSource}),values:{...row.values,request:{type:'reference',value:{id:request.id,kind:request.kind,source:privateSource}}},proofIds:[proof.id,privateProof.id]} satisfies ComposableGraphResult['rows'][number];
   valid({...result,rows:[privateRow],proofs:[proof,privateProof],snapshot:{...result.snapshot,sourceSetHash:contentHash([source,privateSource])}},resultId);
   invalid({...typedQuery,parameters:{document:{type:'source',value:{...privateSource,group:'actions'}}}},queryId);
   invalid({...typedQuery,parameters:{document:{type:'source',value:{...privateSource,path:'/other-user/requests'}}}},queryId);
   invalid({...result,proofs:[{...proof,fieldPath:'body'}]},resultId);
   invalid({...result,rows:[{...row,values:{document:{type:'reference',value:{...row.values.document.value,projectedPath:'body'}}}}]},resultId);
   invalid({...result,coverage:{...result.coverage,state:'partial'}},resultId);
   valid({...result,coverage:{...result.coverage,state:'partial',count:{kind:'lower-bound',value:1},gaps:[{code:'index-not-current',message:'Some authorized sources are still being indexed.'}]}},resultId);
   invalid({...result,rows:[{...row,values:{...row.values,request:{type:'number',value:null}}}]},resultId);
   const bad=structuredClone(result);delete (bad.proofs[0]!.source.ref as any).revisionRef;invalid(bad,resultId);
   const unavailable={queryVersion:2,resultType:'bindings',queryId:'unavailable',columns:[],rows:[],proofs:[],coverage:{state:'unavailable',scope:'authorized-only',evaluatedBindings:0,count:{kind:'unknown'},gaps:[{code:'source-unavailable',message:'Source unavailable.'}]}};
   valid(unavailable,resultId);invalid({...unavailable,snapshot},resultId);
   expect(object(revision.payload).contentHash).toBe(contentHash(doc.payload));
  }finally{await r.close();await h.close();}
 },90000);
 it('validates repairable errors and separates syntax validation from semantic validation',()=>{
  for(const error of fixtures.errors)valid(error,resultId+'#/$defs/error');
  for(const test of fixtures.semanticInvalidQueries){valid(test.query,queryId);expect(test.enforcement).toBe('phase-2');expect(test.expectedError).toBeTruthy();}
  expect(catalog.semanticValidation).toContain('bound-variables');
  expect(catalog.semanticValidation).toContain('connected-patterns');
  expect(catalog.semanticValidation).toContain('column-cell-compatibility');
  expect(catalog.semanticValidation).toContain('exact-count-requires-complete-scope');
  expect(catalog.relations.find((r:any)=>r.id==='inherits_settings').availability).toBe('native-capture-required');
  expect(catalog.relations.find((r:any)=>r.id==='request_context').meaning).not.toContain('initiated');
 });
});
