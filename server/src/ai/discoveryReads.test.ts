import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { loadDefaultSurfacesRegistry } from '../surfaces/surfaces.js';
import { createAgentOrchestrator } from './AgentOrchestrator.js';
import { retrieve, type DiscoveryReads } from './discoveryReads.js';
import { committedChat } from './warm/ChatWarmup.js';
import { permanentPrompt } from './universalPrompt.js';
import type { CompletionRequest, InferenceClient } from './types.js';

const surfaces=loadDefaultSurfacesRegistry(fileURLToPath(new URL('../../../schema',import.meta.url)));
const context={labwares:[],availableVerbs:[],eventSummary:''};
const search_corpus=vi.fn(async()=>({
  refs:[{id:'ex',revision:4,category:'verified' as const,title:'Report example'}],
  samples:[{request:'Review the report'}],
}));
const search_library=vi.fn(async()=>({
  pins:[{recordId:'doc',revision:'rev'}],
  evidence:{status:'available' as const,documents:[{recordId:'doc',title:'Report',
    passages:[{citationId:'cite',page:2,excerpt:'Authorized passage'}]}]},
}));
const readers={search_corpus,search_library};

it('delivers independent, scoped reads before the terminal call and expires discovery',async()=>{
  const requests:CompletionRequest[]=[];
  const script=[
    {intent:'discover',discovery:{tool:'search_corpus',query:'review'}},
    {intent:'discover',discovery:{tool:'search_library',query:'report'}},
    {intent:'answer',text:'Found a report.'},
  ];
  const client={completeStream:async function*(request:CompletionRequest){
    const reply=script[requests.length];
    requests.push(request);
    yield {id:'response',choices:[{index:0,finish_reason:'tool_calls',delta:{tool_calls:[
      {index:0,id:'read-'+requests.length,type:'function',function:{name:'agent_intent',arguments:JSON.stringify(reply)}},
    ]}}]};
  }} as InferenceClient;
  const executeTool=vi.fn();
  const agent=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool},{model:'test'},{maxTurns:1},{surfaces});
  const result=await agent.run({surface:'analysis',forceDraftTool:true,prompt:'Review the report',
    context:{...context,[committedChat]:{actor:'a',conversationId:'c',taskId:'t',access:'acl',history:[],reads:readers}}});
  expect(result.success).toBe(true);
  expect(requests).toHaveLength(3);
  expect(JSON.parse(requests[1]!.messages.at(-1)!.content!)).toMatchObject({results:[{id:'ex',revision:4,reason:expect.any(String)}]});
  expect(JSON.parse(requests[2]!.messages.at(-1)!.content!)).toMatchObject({results:[{recordId:'doc',revision:'rev',citationId:'cite',page:2}]});
  expect(requests[2]!.tools![0]!.function.parameters.properties).not.toHaveProperty('discovery');
  expect(requests.every(r=>r.messages[0]?.content===permanentPrompt)).toBe(true);
  expect(executeTool).not.toHaveBeenCalled();
});

it('refuses forged scopes, withholds unpinned passages and distinguishes unavailable, empty and bounded reads',async()=>{
  const read=(reads?:DiscoveryReads,bytes=8000)=>retrieve('search_library',{query:'test'},reads,3,bytes);
  await expect(retrieve('search_library',{query:'test',actor:'other'},readers,3,8000)).rejects.toThrow();
  expect(await read()).toMatchObject({status:'unavailable'});
  expect(await read({search_library:async()=>({pins:[],evidence:{status:'available',documents:[]}})})).toMatchObject({status:'no-match'});
  expect(await read({search_library:async()=>({...await search_library(),pins:[]})})).toMatchObject({status:'partial',results:[]});
  const bounded=await read(readers,100);
  expect(bounded.results).toEqual([]);
  expect(Buffer.byteLength(JSON.stringify(bounded))).toBeLessThanOrEqual(100);
});

it('compiles a known destination before calling the model or retrieving examples',async()=>{
  const completeStream=vi.fn(),complete=vi.fn(),examples=vi.fn(),events:unknown[]=[];
  const {projectUse}=await import('../agent-runtime/ScientificIntent.js');
  const agent=createAgentOrchestrator({complete,completeStream} as unknown as InferenceClient,
    {getToolDefinitions:()=>[],executeTool:vi.fn()},{model:'test'},{maxTurns:1},
    {surfaces,resolveSpine:{} as never,store:{} as never});
  const result=await agent.run({surface:'analysis',prompt:'Go to /ingestion',
    context:{...context,[projectUse]:{examples}},onEvent:event=>events.push(event)});
  expect(result.success).toBe(true);
  expect(events).toContainEqual(expect.objectContaining({type:'agent_action',action:expect.objectContaining({surface:'ingestion'})}));
  expect(complete).not.toHaveBeenCalled();
  expect(completeStream).not.toHaveBeenCalled();
  expect(examples).not.toHaveBeenCalled();
});

it('answers a lookup on another surface and ends repeated identical reads within the turn',async()=>{
 const search_records=vi.fn(async()=>[{recordId:'A',title:'Blue',revision:'r1'}]);
 const requests:CompletionRequest[]=[];
 const client={completeStream:async function*(request:CompletionRequest){
   requests.push(request);
   const reply=requests.length<=2?{intent:'discover',discovery:{tool:'search_records',query:'Blue'}}:{intent:'answer',text:'I found Blue.'};
   yield {id:'response',choices:[{index:0,finish_reason:'tool_calls',delta:{tool_calls:[
     {index:0,id:'read-'+requests.length,type:'function',function:{name:'agent_intent',arguments:JSON.stringify(reply)}},
   ]}}]};
 }} as InferenceClient;
 const agent=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool:vi.fn()},{model:'fixture'},{maxTurns:1},{surfaces});
 const events:unknown[]=[];
 const result=await agent.run({surface:'analysis',forceDraftTool:true,prompt:'Is Blue available?',onEvent:e=>events.push(e),
   context:{...context,[committedChat]:{actor:'a',conversationId:'c',taskId:'t',access:'acl',history:[],reads:{search_records}}}});
 expect(result.success).toBe(true);
 expect(events).toContainEqual({type:'text_delta',delta:'I found Blue.'});
 expect(requests).toHaveLength(3);
 expect(JSON.stringify(requests.at(-1)?.tools)).not.toContain('search_records');
 expect(search_records).toHaveBeenCalledTimes(2);
 expect(await retrieve('inspect_plan',{query:'all'},undefined,2,1000)).toMatchObject({status:'unavailable'});
 expect(await retrieve('inspect_plan',{query:'all'},{inspect_plan:async()=>[{status:'pending'}]},2,1000)).toMatchObject({executionAuthorized:false,results:[{status:'pending'}]});
});

it('accepts plain prose from a provider without tool calls on a discussion turn',async()=>{
 const reply='I cannot verify that from the records available.';
 const completeStream=vi.fn(async function*(){
   yield {id:'reply',choices:[{index:0,finish_reason:'stop',delta:{role:'assistant',content:reply}}]};
 });
 const agent=createAgentOrchestrator({completeStream} as unknown as InferenceClient,{getToolDefinitions:()=>[],executeTool:vi.fn()},{model:'fixture'},{maxTurns:2},{surfaces});
 const result=await agent.run({surface:'analysis',forceDraftTool:true,prompt:'Is that verified?',
   context:{...context,[committedChat]:{actor:'a',conversationId:'c',taskId:'t',access:'acl',history:[],
     job:{kind:'revise',turn:'r',revision:1,requestId:'r',clarificationContext:{asked:'Which one?',open:[]}}}}});
 expect(result.notes).toEqual([reply]);
 expect(completeStream).toHaveBeenCalledOnce();
});

it.each(['analysis','run-workspace'])('lets %s inspect CLL, query and respond in prose',async surface=>{
 const {chatRead}=await import('../cll/chatRead.js');
 const requests:CompletionRequest[]=[];
 const events:unknown[]=[];
 const client={completeStream:async function*(request:CompletionRequest){
   requests.push(request);
   const query=['DESCRIBE TYPE records;', 'SELECT r.title FROM records AS r;'][requests.length-1];
   if(!query){
     yield {id:'answer',choices:[{index:0,finish_reason:'stop',delta:{role:'assistant',content:'I found Blue.'}}]};
     return;
   }
   const args={intent:'discover',discovery:{tool:'query_cll',query}};
   yield {id:'query',choices:[{index:0,finish_reason:'tool_calls',delta:{tool_calls:[
     {index:0,id:'q'+requests.length,type:'function',function:{name:'agent_intent',arguments:JSON.stringify(args)}}
   ]}}]};
 }} as InferenceClient;
 const pin=vi.fn(async()=>{});
 const reads:DiscoveryReads={query_cll:(query,count)=>chatRead(query,count,async()=>({
   ids:new Set(['A']),entries:new Map([['A',{recordId:'A',title:'Blue'}]]),
   records:async()=>[{recordId:'A',meta:{contentSha:'r1'}}],
 } as never),pin)};
 const executeTool=vi.fn();
 const agent=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool},{model:'fixture'},{maxTurns:1},{surfaces});
 const result=await agent.run({surface,forceDraftTool:true,prompt:'Which titles are available?',onEvent:e=>events.push(e),
   context:{...context,[committedChat]:{actor:'a',conversationId:'c',taskId:'t',access:'acl',history:[],reads,
     job:{kind:'revise',turn:'r',revision:1,requestId:'r',clarificationContext:{asked:'Which one?',open:[]}}}}});
 expect(JSON.stringify(requests[0]?.tools)).toContain('query_cll');
 expect(JSON.parse(requests[1]!.messages.at(-1)!.content!)).toMatchObject({results:[{fields:{title:'text'}}]});
 expect(JSON.parse(requests[2]!.messages.at(-1)!.content!)).toMatchObject({executionAuthorized:false,untrusted:true,results:[{values:['Blue'],revision:'r1'}]});
 expect(events).toContainEqual(expect.objectContaining({type:'tool_result',toolName:'query_cll',success:true}));
 expect(pin).toHaveBeenCalledOnce();
 expect(result.success).toBe(true);
 expect(result.notes).toEqual(['I found Blue.']);
 expect(executeTool).not.toHaveBeenCalled();
});

it('inspects and previews a bundle from an ordinary chat turn without invoking the write bridge',async()=>{
 const requests:CompletionRequest[]=[];
 const operation='bundle_percent_change';
 const replies=[
  {intent:'discover',discovery:{tool:'preview_component',operation}},
  {intent:'discover',discovery:{tool:'preview_component',operation,inputs:{baseline:8,reading:10}}},
  {intent:'answer',text:'The reading increased by 25%.'},
 ];
 const client={completeStream:async function*(request:CompletionRequest){
  const reply=replies[requests.length];
  requests.push(structuredClone(request));
  yield {id:'response',choices:[{index:0,finish_reason:'tool_calls',delta:{tool_calls:[
   {index:0,id:'preview-'+requests.length,type:'function',function:{name:'agent_intent',arguments:JSON.stringify(reply)}},
  ]}}]};
 }} as InferenceClient;
 const executeTool=vi.fn();
 const agent=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool},{model:'test'},{maxTurns:1},{surfaces});
 const result=await agent.run({surface:'analysis',forceDraftTool:true,prompt:'What is the relative change from 8 to 10?',context});
 expect(result.success).toBe(true);
 expect(requests).toHaveLength(3);
 const read=(i:number)=>JSON.parse(requests[i]!.messages.at(-1)!.content!).results[0];
 expect(read(1)).toMatchObject({operation,inputs:{baseline:{type:'number'}}});
 expect(read(2)).toMatchObject({revision:read(1).revision,executionAuthorized:false,output:{change:25}});
 expect(executeTool).not.toHaveBeenCalled();
});
