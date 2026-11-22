import {expect,it,vi} from 'vitest';
import {recordHarness} from '../contracts/recordHarness.js';
import {createCompositionProposer} from './CompositionProposer.js';
import type {InferenceClient} from '../ai/types.js';
it('asks the model for declared steps, never executes them, and refuses a prose success without the typed proposal',async()=>{
 const f=await recordHarness();try{
  const response={id:'proposal',choices:[{index:0,message:{role:'assistant',content:null,tool_calls:[{id:'p1',type:'function',function:{name:'propose_journey',arguments:JSON.stringify({steps:[{id:'resolve',component:'material-acquisition',requestId:'actual-request'}]})}}]},finish_reason:'tool_calls'}]};
  const complete=vi.fn().mockResolvedValue(response),client={complete,completeStream:vi.fn()} as InferenceClient;
  const propose=createCompositionProposer(f.ctx,client,'test-model');
  const input={prompt:'Resolve a material',components:{composition:{maxOutputTokens:16384,plannerGuidance:'Use supplied requests only.'}},candidates:[{component:'material-acquisition',requestId:'actual-request',query:'material',origin:{checkpoint:{checkpointId:'SERVER-ONLY',endpoint:'event-editor',threadId:'thread'},requestId:'actual-request',doorId:'native-door'}}]};
  expect(await propose(input)).toMatchObject({steps:[{requestId:'actual-request'}]});
  expect(complete.mock.calls[0]![0].tool_choice).toEqual({type:'function',function:{name:'propose_journey'}});
  const sent=JSON.parse(complete.mock.calls[0]![0].messages[1].content);expect(sent.candidates).toEqual([{component:'material-acquisition',requestId:'actual-request',query:'material'}]);
  complete.mockResolvedValue({choices:[{message:{role:'assistant',content:'Everything has been saved.'}}]});await expect(propose(input)).rejects.toThrow(/typed.*proposal/i);
 }finally{await f.close();}
});
it('uses the declared planner output budget rather than a fixed small cap',async()=>{
 const f=await recordHarness();try{
  const response={choices:[{message:{tool_calls:[{function:{name:'propose_journey',arguments:'{"steps":[{"id":"one","component":"material-acquisition","requestId":"request"}]}'}}]},finish_reason:'tool_calls'}]};
  const complete=vi.fn().mockResolvedValue(response),propose=createCompositionProposer(f.ctx,{complete,completeStream:vi.fn()} as InferenceClient,'test-model');
  for(const maxOutputTokens of [8192,24576]){
   await propose({prompt:'Resolve materials',components:{composition:{maxOutputTokens}},candidates:[]});
   expect(complete.mock.calls.at(-1)![0].max_tokens).toBe(maxOutputTokens);
  }
 }finally{await f.close();}
});
it.each([
 ['truncated',{choices:[{message:{role:'assistant',content:null},finish_reason:'length'}]},/cut off/],
 ['malformed',{choices:[{message:{tool_calls:[{function:{name:'propose_journey',arguments:'{"steps":['}}]}}]},/malformed.*JSON/],
 ['invalid',{choices:[{message:{tool_calls:[{function:{name:'propose_journey',arguments:'{"steps":[]}'}}]}}]},/registered schema/],
] as const)('reports a safe actionable reason for a %s response',async(_name,response,expected)=>{
 const f=await recordHarness();try{
  const complete=vi.fn().mockResolvedValue(response),client={complete,completeStream:vi.fn()} as InferenceClient;
  const propose=createCompositionProposer(f.ctx,client,'test-model');
  await expect(propose({prompt:'Resolve materials',components:{composition:{maxOutputTokens:16384}},candidates:[]})).rejects.toThrow(expected);
 }finally{await f.close();}
});
it('does not put private upstream errors into exported diagnostics',async()=>{
 const f=await recordHarness();try{
  const client={complete:vi.fn().mockRejectedValue(new Error('token=private-provider-secret')),completeStream:vi.fn()} as InferenceClient;
  const propose=createCompositionProposer(f.ctx,client,'test-model');
  await expect(propose({prompt:'Resolve materials',components:{composition:{maxOutputTokens:16384}},candidates:[]})).rejects.toThrow('The journey planner could not complete its inference request.');
 }finally{await f.close();}
});
