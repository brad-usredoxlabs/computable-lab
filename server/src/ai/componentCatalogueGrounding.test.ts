import {expect,it,vi} from 'vitest';
import {createAgentOrchestrator} from './AgentOrchestrator.js';
import type {CompletionRequest,InferenceClient} from './types.js';
import {recordHarness} from '../contracts/recordHarness.js';
import {discoverComponents} from '../agent-runtime/ComponentCatalogue.js';
import { loadDefaultSurfacesRegistry } from '../surfaces/surfaces.js';
import {componentCatalogueGrounding} from './componentCatalogueGrounding.js';
import type {ComponentLifecycle} from '../agent-runtime/ComponentContinuation.js';

const context={labwares:[],eventSummary:'No events.',availableVerbs:[]};
it('offers registry discovery without preloading the catalogue or execution tools',async()=>{
 const f=await recordHarness();
 try{
  const requests:CompletionRequest[]=[];
  const client={complete:vi.fn(),completeStream:vi.fn(async function*(request:CompletionRequest){requests.push(request);yield {id:'answer',choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'answer-call',type:'function',function:{name:'agent_intent',arguments:JSON.stringify({intent:'answer',text:'The installed component contracts are available in context.'})}}]},finish_reason:'tool_calls'}]};})} as InferenceClient;
  const executeTool=vi.fn(),orchestrator=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool},{baseUrl:'http://fake',model:'test',temperature:0,maxTokens:512},{maxTurns:1,draftFlowMode:'forced-tool'},{surfaces:loadDefaultSurfacesRegistry(f.ctx.schemaDir),componentDiscovery:()=>discoverComponents(f.ctx)});
  const prefix=await orchestrator.buildPrefixRequest!({context,surface:'event-editor',forceDraftTool:true});
  const result=await orchestrator.run({context,surface:'event-editor',prompt:'Which components can help me?',forceDraftTool:true});
  expect(result.success).toBe(true);expect(result.events??[]).toEqual([]);
  const system=requests[0]?.messages.find(m=>m.role==='system')?.content;
  expect(system).toEqual(prefix.messages.find(m=>m.role==='system')?.content);
  expect(system).not.toContain('paper-intake | Paper Intake | /literature/paper-intake');
  expect(system).not.toContain('Conversation Controller components');
  expect(JSON.stringify(prefix.tools)).toContain('discover');
  expect(requests[0]?.tool_choice).toEqual({type:'function',function:{name:'agent_intent'}});
  expect(executeTool).not.toHaveBeenCalled();
 }finally{await f.close();}
});
it('keeps chat available while explicitly refusing to invent availability after discovery failure',async()=>{
 const requests:CompletionRequest[]=[];
 const client={complete:vi.fn(),completeStream:vi.fn(async function*(request:CompletionRequest){
   requests.push(request);
   yield {id:'answer',choices:[{index:0,delta:{content:'Unavailable'},finish_reason:'stop'}]};
 })} as InferenceClient;
 const orchestrator=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool:vi.fn()},{baseUrl:'http://fake',model:'test',temperature:0,maxTokens:512},{},{componentDiscovery:async()=>{throw new Error('registry broken');}});
 const prefix=await orchestrator.buildPrefixRequest!({context,surface:'event-editor'});
 await orchestrator.run({context,surface:'event-editor',prompt:'Which components can help me?',forceDraftTool:true});
 expect(requests[0]?.messages.find(m=>m.role==='user')?.content).toContain('Component discovery is unavailable.');
 expect(prefix.messages[0]?.content).not.toContain('Component discovery is unavailable.');
 expect(prefix.messages[0]?.content).not.toContain('"installed":true');
});
it('grounds active dialogue with bounded adjacent metadata and identical warm/ordinary context, retaining completion outside the owner projection',async()=>{
 const f=await recordHarness();try{
  const lifecycle={version:1,pendingReview:null,acceptedOutputs:{annotatedStandard:{schema:'reference',status:'ready',value:{id:'SAVED-STANDARD',revisionRef:{id:'FROZEN-REVISION'}}}},completion:{status:'available'},destinations:[{id:'compare-multiple-samples',component:'gc-analysis',status:'ready',executionAuthorized:false,transitionSupported:false}]} as ComponentLifecycle;
  const native={...context,agentDiscussionInstruction:'Discuss the current standard.',agentDiscussionTool:{intent:'gc_review' as const,inputField:'gcReview'},nativeInteraction:{component:'gc-review',lifecycle,modelContext:{fields:{},review:null}}};
  const requests:CompletionRequest[]=[],client={complete:vi.fn(),completeStream:vi.fn(async function*(request:CompletionRequest){requests.push(request);yield {id:'answer',choices:[{index:0,delta:{role:'assistant',content:'The saved standard is available for the declared multi-sample component.'},finish_reason:'stop'}]};})} as InferenceClient;
  const writes=(['create','update','delete'] as const).map(method=>vi.spyOn(f.ctx.store,method)),executeTool=vi.fn();
  const orchestrator=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool},{model:'test'},{},{componentDiscovery:()=>discoverComponents(f.ctx)});
  const prefix=await orchestrator.buildPrefixRequest!({context:native,surface:'analysis'});
  expect((await orchestrator.run({context:native,surface:'analysis',prompt:'I saved the standard. Now I want to compare multiple samples!'})).success).toBe(true);
  expect(requests[0]!.messages[0]).toEqual(prefix.messages[0]);
  const system=String(requests[0]!.messages[0]!.content),all=requests[0]!.messages.map(m=>m.content).join('\n');
  expect(all).toContain('"id":"gc-analysis"');expect(all).toContain('compare-multiple-samples');expect(all).toContain('"status":"ready"');
  const grounded=JSON.parse(await componentCatalogueGrounding(()=>discoverComponents(f.ctx),'gc-review',lifecycle)),adjacent=grounded.components.find((c:any)=>c.id==='gc-analysis');
  expect(adjacent).not.toHaveProperty('contract');expect(adjacent).not.toHaveProperty('nativeReview');expect(adjacent).not.toHaveProperty('outputs');
  expect(system).not.toContain('"id":"material-acquisition"');expect(all).toContain('FROZEN-REVISION');expect(all).toContain('"pendingReview":null');
  expect(executeTool).not.toHaveBeenCalled();for(const write of writes)expect(write).not.toHaveBeenCalled();
 }finally{vi.restoreAllMocks();await f.close()}
});
it('keeps declared unavailable destinations visible without claiming input readiness',async()=>{
 const f=await recordHarness();try{
  const catalogue=await discoverComponents(f.ctx),consumer=catalogue.components.find(c=>c.id==='gc-analysis')!;consumer.availability.installed=false;consumer.availability.reasons=['Native consumer unavailable.'];
  const text=await componentCatalogueGrounding(async()=>catalogue,'gc-review'),grounding=JSON.parse(text),adjacent=grounding.components.find((c:any)=>c.id==='gc-analysis');
  expect(grounding.components.map((c:any)=>c.id)).toEqual(['gc-analysis','gc-review']);
  expect(adjacent.availability).toMatchObject({installed:false,executionAuthorized:false});expect(adjacent.transitions[0].readiness).toMatchObject({status:'not-evaluated'});expect(grounding.diagnostics).toContain('Native consumer unavailable.');expect(adjacent).not.toHaveProperty('nativeReview');
 }finally{await f.close()}
});
