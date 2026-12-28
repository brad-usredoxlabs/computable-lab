import {afterEach,expect,it,vi} from 'vitest';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parse,stringify} from 'yaml';
import Fastify from 'fastify';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {recordHarness} from '../contracts/recordHarness.js';
import {discoverComponents} from './ComponentCatalogue.js';
import {loadInteractionAdapters} from './InteractionAdapters.js';
import {projectCatalogueForPlanning,discoveryPolicy} from '../ai/surfaceDiscovery.js';
import {createSurfaceDiscovery} from '../ai/surfaceDiscovery.js';
import {componentCatalogueGrounding} from '../ai/componentCatalogueGrounding.js';
import {loadDefaultSurfacesRegistry} from '../surfaces/surfaces.js';
import {createAgentOrchestrator} from '../ai/AgentOrchestrator.js';
import {createToolBridge} from '../ai/ToolBridge.js';
import {ToolRegistry} from '../ai/ToolRegistry.js';
import {registerComponentCatalogueTool} from '../mcp/tools/componentCatalogueTool.js';
import type {CompletionRequest,InferenceClient} from '../ai/types.js';

const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()));});
async function setup(){const f=await recordHarness();fixtures.push(f);return f;}
const schemaDir=()=>new URL('../../../schema',import.meta.url).pathname;
/** Purpose text that only a full contract carries. Its absence proves no model
 * request received a contract it did not ask for. */
const CONTRACT_MARKERS={
 'gc-analysis':'Collect GC samples against an exact annotated-standard version',
 'paper-intake':'Download a scientific paper, summarize its scoped findings',
 'material-acquisition':'missing or ambiguous material by selecting an existing',
 'unrelated-probe':'must never reach a model request',
} as const;
/** The probe's title is a declared index field, so its contract body carries the
 * marker instead: a contract must not arrive through any channel. */
const PROBE={implemented:false,owner:'test',discovery:{version:'0.1',title:'Synthetic unrelated probe',purpose:'Synthetic probe contract body that '+CONTRACT_MARKERS['unrelated-probe'],useWhen:['Never selected for planning.'],limitations:['Probe only.']}};

it('resolves the acceptance phrases through the one ranked matcher',()=>{
 const resolver=createSurfaceDiscovery(loadDefaultSurfacesRegistry(schemaDir()));
 expect(resolver.resolve({query:'download sequences'}).candidates[0]).toMatchObject({id:'sequence-library',component:'sequence-library'});
 expect(resolver.resolve({query:'multiple sequence alignment'}).candidates[0]).toMatchObject({id:'sequence-alignment',component:'dna-alignment'});
 // Every surface still resolves through the same index, so the aliases did not fork search.
 for(const query of ['ingestion','paper','sequences','protocol'])expect(resolver.resolve({query}).candidates.length).toBeGreaterThan(0);
});

it('returns identical IDs, selected fields, revisions and missing results over MCP and the in-process chat lookup',async()=>{
 const {ctx}=await setup(),app=Fastify(),registry=new ToolRegistry(),mcp=new McpServer({name:'parity',version:'1'});
 registerComponentCatalogueTool(mcp,ctx,registry);
 try{
  const bridge=createToolBridge(registry,['component_catalogue','lookup_surfaces']);
  const resolver=createSurfaceDiscovery(loadDefaultSurfacesRegistry(ctx.schemaDir),()=>discoverComponents(ctx,{view:'contracts'}));
  for(const [ids,section] of [
   [['sequence-library','dna-alignment'],'transitions'],
   [['sequence-library','dna-alignment'],'inputs'],
   [['sequence-library','dna-alignment','sequence-regions'],'operations'],
   [['sequence-library','invented-component'],'overview'],
  ] as const){
   const chat=await resolver.read('component_catalogue',{ids:[...ids],section});
   const reply=await bridge.executeTool('component_catalogue',{ids:[...ids],section});
   expect(reply.success,reply.content).toBe(true);
   expect(JSON.parse(reply.content)).toEqual(chat);
   expect(Buffer.byteLength(reply.content)).toBeLessThanOrEqual(discoveryPolicy.resultBytes);
  }
  // The MCP surface exposes the same lookup tool with the same request semantics.
  const lookup=await bridge.executeTool('lookup_surfaces',{query:'download sequences'});
  expect(lookup.success).toBe(true);
  expect(JSON.parse(lookup.content)).toEqual(resolver.resolve({query:'download sequences'}));
  expect((await bridge.executeTool('component_catalogue',{execute:true})).success).toBe(false);
  expect((await bridge.executeTool('lookup_surfaces',{actor:'USR-SPOOF'})).success).toBe(false);
 }finally{await app.close();await mcp.close();}
});

it('keeps every full contract out of the sequence acceptance model request and answers it from the declared binding',async()=>{
 const {ctx}=await setup();
 const requests:CompletionRequest[]=[];
 // Two bounded reads fill the whole inspection budget: the declared transition
  // binding, then the receiving input on the far side of it.
 const replies=[
  {intent:'discover',discovery:{tool:'component_catalogue',ids:['sequence-library','dna-alignment'],section:'transitions'}},
  {intent:'discover',discovery:{tool:'component_catalogue',ids:['dna-alignment'],section:'inputs'}},
  {intent:'answer',text:'Sequence Library saves a versioned collection revision, which binds directly to the collectionRef input that DNA ingestion and alignment accepts.'},
 ];
 const client={
  complete:vi.fn(),
  completeStream:vi.fn(async function*(request:CompletionRequest){
   const i=requests.length;requests.push(structuredClone(request));
   yield {id:'result',choices:[{index:0,delta:{tool_calls:[{index:0,id:'call'+i,type:'function',function:{name:'agent_intent',arguments:JSON.stringify(replies[i])}}]},finish_reason:'tool_calls'}]};
  }),
 } as InferenceClient;
 const writes=(['create','update','delete'] as const).map(method=>vi.spyOn(ctx.store,method));
 const orchestrator=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool:vi.fn()},{model:'test'},{maxTurns:1},{surfaces:loadDefaultSurfacesRegistry(ctx.schemaDir),componentDiscovery:()=>discoverComponents(ctx,{view:'contracts'})});
 const result=await orchestrator.run({context:{labwares:[],eventSummary:'',availableVerbs:[]},prompt:'What does Sequence Library produce that Multiple Sequence Alignment can accept?',forceDraftTool:true});
 expect(result.success,JSON.stringify(result)).toBe(true);
 expect(requests).toHaveLength(3);
 // The acceptance answer is carried by the declared transition binding and the
 // receiving input, each replayed as the bounded tool result of its own read.
 const reads=[...new Set(requests.flatMap(request=>request.messages.filter(message=>message.role==='tool').map(message=>String(message.content))))];
 expect(reads).toHaveLength(2);
 const binding=JSON.parse(reads[0]!);
 expect(binding.components.find((c:{id:string})=>c.id==='sequence-library')['contract.continuation.destinations']).toEqual([expect.objectContaining({component:'dna-alignment',bindings:{collectionRef:'collectionRevision'}})]);
 const receiving=JSON.parse(reads[1]!);
 expect(receiving.components.find((c:{id:string})=>c.id==='dna-alignment')['contract.continuation.entry']).toMatchObject({requiredInputs:['collectionRef']});
 // The receiving input is the declared revision-ref port bound by that transition.
 expect(receiving.components.find((c:{id:string})=>c.id==='dna-alignment')['contract.inputs'].collectionRef).toMatchObject({schema:'https://computable-lab.com/schema/computable-lab/datatypes/revision-ref.schema.yaml',phase:'review'});
 for(const request of requests){
  const wire=JSON.stringify(request);
  for(const marker of Object.values(CONTRACT_MARKERS))expect(wire).not.toContain(marker);
  expect(wire).not.toContain('"nativeReview"');
  expect(wire).not.toContain('"aiContext"');
  expect(wire).not.toContain('"contract.operations"');
 }
 // Answering the question performs no scientific action.
 for(const write of writes)expect(write).not.toHaveBeenCalled();
 // Replay carries only the newest compact decision: the later read supersedes the
 // earlier overlapping one, and no contract body is ever retained.
 const decisions=result.surfaceDecisions??[];
 expect(decisions).toHaveLength(1);
 expect(decisions[0]).toMatchObject({ids:['dna-alignment'],unresolved:false,contracts:[{id:'dna-alignment',section:'inputs'}]});
 for(const decision of decisions)expect(JSON.stringify(decision)).not.toContain(CONTRACT_MARKERS['gc-analysis']);
});

it('projects only the declared planning sections and leaves unrelated components as a compact index entry',async()=>{
 const {ctx,root}=await setup(),path=join(root,'adapters.yaml'),doc=await loadInteractionAdapters(ctx);
 doc.adapters['unrelated-probe']=structuredClone(PROBE);
 await writeFile(path,stringify(doc));
 const catalogue=await discoverComponents(ctx,{},{registryPath:path});
 const projected=projectCatalogueForPlanning(catalogue,['material-acquisition','formulation-preparation']);
 const wire=JSON.stringify(projected);
 // Selected candidates carry the declared planning sections; nothing else does.
 expect(projected.components.find(c=>c.id==='material-acquisition')['contract.inputs']).toBeDefined();
 expect(projected.components.find(c=>c.id==='material-acquisition')).not.toHaveProperty('contract.purpose');
 expect(projected.components.find(c=>c.id==='material-acquisition')).not.toHaveProperty('contract.useWhen');
 // The unselected probe contributes only its compact index entry.
 expect(projected.components.find(c=>c.id==='unrelated-probe')).toEqual(expect.objectContaining({id:'unrelated-probe',availability:expect.objectContaining({installed:false,executionAuthorized:false})}));
 expect(Object.keys(projected.components.find(c=>c.id==='unrelated-probe')!).sort()).toEqual(['availability','contract.title','contract.version','id']);
 for(const marker of Object.values(CONTRACT_MARKERS))expect(wire).not.toContain(marker);
 expect(Buffer.byteLength(wire)).toBeLessThan(Buffer.byteLength(JSON.stringify(catalogue)));
 // The authoritative catalogue is untouched, so compiler validation still sees everything.
 expect(JSON.stringify(catalogue)).toContain(CONTRACT_MARKERS['unrelated-probe']);
});

it('grounds the active component from declared fields only and keeps neighbours compact',async()=>{
 const {ctx}=await setup(),catalogue=await discoverComponents(ctx);
 for(const id of ['gc-review','sequence-library','material-acquisition']){
  const grounded=JSON.parse(await componentCatalogueGrounding(async()=>catalogue,id));
  const current=grounded.components.find((c:{id:string})=>c.id===id)!;
  expect(Object.keys(current)).not.toContain('contract');
  expect(Object.keys(current)).not.toContain('nativeReview');
  expect(Object.keys(current)).not.toContain('journeys');
  expect(current['contract.title']).toBeTruthy();
  for(const neighbour of grounded.components.filter((c:{id:string})=>c.id!==id))expect(Object.keys(neighbour)).not.toContain('contract');
 }
 // The legacy installation-wide grounding is bounded the same way.
 expect(Buffer.byteLength(await componentCatalogueGrounding(async()=>catalogue))).toBeLessThan(Buffer.byteLength(JSON.stringify(catalogue)));
});