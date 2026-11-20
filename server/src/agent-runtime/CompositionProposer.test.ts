import {expect,it,vi} from 'vitest';
import {recordHarness} from '../contracts/recordHarness.js';
import {createCompositionProposer} from './CompositionProposer.js';
import type {InferenceClient} from '../ai/types.js';
it('asks the model for declared steps, never executes them, and refuses a prose success without the typed proposal',async()=>{
 const f=await recordHarness();try{
  const response={id:'proposal',choices:[{index:0,message:{role:'assistant',content:null,tool_calls:[{id:'p1',type:'function',function:{name:'propose_journey',arguments:JSON.stringify({steps:[{id:'resolve',component:'material-acquisition',requestId:'actual-request'}]})}}]},finish_reason:'tool_calls'}]};
  const complete=vi.fn().mockResolvedValue(response),client={complete,completeStream:vi.fn()} as InferenceClient;
  const propose=createCompositionProposer(f.ctx,client,'test-model');
  const input={prompt:'Resolve a material',components:{composition:{plannerGuidance:'Use supplied requests only.'}},candidates:[{component:'material-acquisition',requestId:'actual-request',query:'material',origin:{checkpoint:{checkpointId:'SERVER-ONLY',endpoint:'event-editor',threadId:'thread'},requestId:'actual-request',doorId:'native-door'}}]};
  expect(await propose(input)).toMatchObject({steps:[{requestId:'actual-request'}]});
  expect(complete.mock.calls[0]![0].tool_choice).toEqual({type:'function',function:{name:'propose_journey'}});
  const sent=JSON.parse(complete.mock.calls[0]![0].messages[1].content);expect(sent.candidates).toEqual([{component:'material-acquisition',requestId:'actual-request',query:'material'}]);
  complete.mockResolvedValue({choices:[{message:{role:'assistant',content:'Everything has been saved.'}}]});await expect(propose(input)).rejects.toThrow(/typed.*proposal/i);
 }finally{await f.close();}
});
