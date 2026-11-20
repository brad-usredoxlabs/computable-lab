import {expect,it,vi} from 'vitest';
import {createAgentOrchestrator} from './AgentOrchestrator.js';
import type {CompletionRequest,InferenceClient} from './types.js';
import {recordHarness} from '../contracts/recordHarness.js';
import {discoverComponents} from '../agent-runtime/ComponentCatalogue.js';

const context={labwares:[],eventSummary:'No events.',availableVerbs:[]};
it('gives forced-intent chat the real contracts with byte-identical warm/real grounding and no execution tools',async()=>{
 const f=await recordHarness();
 try{
  const requests:CompletionRequest[]=[];
  const client={complete:vi.fn(),completeStream:vi.fn(async function*(request:CompletionRequest){requests.push(request);yield {id:'answer',choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'answer-call',type:'function',function:{name:'agent_intent',arguments:JSON.stringify({intent:'answer',text:'The installed component contracts are available in context.'})}}]},finish_reason:'tool_calls'}]};})} as InferenceClient;
  const executeTool=vi.fn(),orchestrator=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool},{baseUrl:'http://fake',model:'test',temperature:0,maxTokens:512},{maxTurns:1,draftFlowMode:'forced-tool'},{componentDiscovery:()=>discoverComponents(f.ctx)});
  const prefix=await orchestrator.buildPrefixRequest!({context,surface:'event-editor',forceDraftTool:true});
  const result=await orchestrator.run({context,surface:'event-editor',prompt:'Which components can help me?',forceDraftTool:true});
  expect(result.success).toBe(true);expect(result.events??[]).toEqual([]);
  const system=requests[0]?.messages.find(m=>m.role==='system')?.content;
  expect(system).toEqual(prefix.messages.find(m=>m.role==='system')?.content);
  expect(system).toContain('Conversation Controller components');expect(system).toContain('MaterialReference');expect(system).toContain('CC-05b');expect(system).toContain('not-evaluated');
  expect(requests[0]?.tool_choice).toEqual({type:'function',function:{name:'agent_intent'}});
  expect(executeTool).not.toHaveBeenCalled();
 }finally{await f.close();}
});
it('keeps chat available while explicitly refusing to invent availability after discovery failure',async()=>{
 const client={complete:vi.fn(),completeStream:vi.fn()} as InferenceClient;
 const orchestrator=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool:vi.fn()},{baseUrl:'http://fake',model:'test',temperature:0,maxTokens:512},{},{componentDiscovery:async()=>{throw new Error('registry broken');}});
 const prefix=await orchestrator.buildPrefixRequest!({context,surface:'event-editor'});
 expect(prefix.messages[0]?.content).toContain('Component discovery is unavailable.');
 expect(prefix.messages[0]?.content).not.toContain('"installed":true');
});
