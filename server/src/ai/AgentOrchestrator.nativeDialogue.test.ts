import {afterEach,expect,it,vi} from 'vitest';
import {createAgentOrchestrator} from './AgentOrchestrator.js';
import type {AgentEvent,CompletionRequest,EditorContext,InferenceClient,StreamChunk} from './types.js';
import * as compiler from './runChatbotCompile.js';
import {gcReviewPolicy} from '../analysis/GcReview.js';
import Ajv2020 from 'ajv/dist/2020.js';

afterEach(()=>vi.restoreAllMocks());
const instruction='Continue the GC review. Answer observations using measured peaks; requested changes use gc_review. Never accept or execute.';
const context:EditorContext={labwares:[],availableVerbs:[],eventSummary:'',agentDiscussionInstruction:instruction,agentDiscussionTool:{intent:'gc_review',inputField:'gcReview'},nativeInteraction:{component:'gc-review',fields:{'gc.parameters':{peak_width_s:12}},measuredPeaks:{rows:Array.from({length:501},(_,index)=>({peak:index+1,rt_min:index===500?42.81:index/100})),total:501,truncated:false}}};
function setup(chunks:StreamChunk[],options:{limit?:number;configured?:number}={}){
 const requests:CompletionRequest[]=[],events:AgentEvent[]=[],write=vi.fn(()=>{throw new Error('No scientific writes in dialogue')}),execute=vi.fn(()=>{throw new Error('No native execution in dialogue')});
 const client:InferenceClient={getModelOutputLimit:vi.fn(async()=>options.limit),complete:vi.fn(()=>{throw new Error('No compiler coercion call in dialogue')}),completeStream:vi.fn(async function*(request){requests.push(request);yield* chunks;})};
 const preflight=vi.spyOn(compiler,'runChatbotCompile').mockRejectedValue(new Error('No event compiler in native dialogue'));
 const orchestrator=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool:execute},{model:'test',...(options.configured?{maxTokens:options.configured}:{})},{},{store:{get:vi.fn(async()=>null),list:vi.fn(async()=>[]),create:write,update:write,delete:write} as never,residentContext:'UNRELATED RESIDENT WORLD MAP',componentDiscovery:async()=>({version:1,title:'Components',components:[{id:'gc-review',availability:{installed:true,reasons:[]},contract:{purpose:'Current GC form'}},{id:'unrelated-component',availability:{installed:true,reasons:[]},contract:{purpose:'UNRELATED COMPONENT CONTRACT'}}],diagnostics:[]}) as any});
 return {orchestrator,client,preflight,write,execute,requests,events,run:(extra:Partial<Parameters<typeof orchestrator.run>[0]>={})=>orchestrator.run({surface:'analysis',prompt:'There is an unmatched peak at 42.81 minutes on the standard.',context,onEvent:event=>events.push(event),...extra})};
}
const prose:StreamChunk={id:'answer',choices:[{index:0,delta:{role:'assistant',content:'The measured peak at 42.81 min is unmatched. Retention time alone does not establish its identity.'},finish_reason:'stop'}]};

it('offers native mapping types and executable label formats from the owner schema to the model',async()=>{
 const mappingSchema=gcReviewPolicy().schema.$defs.peakMapping;
 const f=setup([prose]);
 await f.run({context:{...context,nativeInteraction:{...context.nativeInteraction,formProposal:{propertySchemas:{mapping:mappingSchema}}}}});
 const input=(f.requests[0]!.tools![0]!.function.parameters as any).properties.gcReview;
 expect(input.properties.mapping).toEqual(mappingSchema);
 const validate=new Ajv2020({strict:false,allErrors:true}).compile(input);
 const mapping={order:'declared-elution',firstPeak:1,firstComponent:2,count:36,libraryRevision:'library',peakArtifactId:'peaks',peakArtifactRevision:'revision',instruction:'Start with caproate',labelFormat:'structure-name-without-methyl',unavailableBeforeFirst:'Solvent front'};
 expect(validate({operation:'identify-gc-standard',mapping})).toBe(true);
 expect(validate({mapping:{...mapping,order:'rt',firstComponent:'FAME-LOCAL:caproate',unavailableBeforeFirst:true}})).toBe(false);
 expect(validate.errors?.map(error=>error.instancePath)).toEqual(expect.arrayContaining(['/mapping/order','/mapping/firstComponent','/mapping/unavailableBeforeFirst']));
 expect(validate({mapping:{...mapping,labelFormat:'unsupported'}})).toBe(false);
});
it('answers the reported observation under the shipped forced-tool default without drafting, coercion or writes',async()=>{
 const f=setup([prose,{id:'usage',choices:[],usage:{prompt_tokens:123,completion_tokens:20,total_tokens:143}}],{limit:131072});
 const prefix=await f.orchestrator.buildPrefixRequest!({surface:'analysis',context});const result=await f.run();
 expect(result).toMatchObject({success:true,proseDeliverable:true,usage:{promptTokens:123,completionTokens:20,totalTokens:143,toolCalls:0}});
 expect(result.notes?.join(' ')).toContain('42.81');expect(f.events).toContainEqual({type:'text_delta',delta:prose.choices[0]!.delta.content});
 expect(f.requests).toHaveLength(1);const request=f.requests[0]!;
 expect(request.tool_choice).toBe('auto');expect(request.max_tokens).toBe(131072);
 expect(request.messages[0]).toEqual(prefix.messages[0]);expect(request.tools).toEqual(prefix.tools);
 const all=request.messages.map(message=>message.content).join("\n");expect(all).toContain('"peak":501');expect(all).not.toContain('UNRELATED RESIDENT');expect(all).not.toContain('UNRELATED COMPONENT');expect(all).not.toContain('compile_event_graph_draft');
 const properties=request.tools![0]!.function.parameters as any;expect(properties.properties.intent.enum).toEqual(['answer','gc_review']);expect(Object.keys(properties.properties).sort()).toEqual(['gcReview','intent','text']);expect(properties.properties.text).not.toHaveProperty('maxLength');
 expect(f.preflight).not.toHaveBeenCalled();expect(f.client.complete).not.toHaveBeenCalled();expect(f.write).not.toHaveBeenCalled();expect(f.execute).not.toHaveBeenCalled();
});
it('still emits a native settings proposal for scientist review, with no execution',async()=>{
 const proposal={operation:'integrate-gc',measurementId:'MSR-1',parameterChanges:{peak_width_s:18}};
 const f=setup([{id:'proposal',choices:[{index:0,delta:{tool_calls:[{id:'call',type:'function',function:{name:'agent_intent',arguments:JSON.stringify({intent:'gc_review',gcReview:proposal})}}]},finish_reason:'tool_calls'}]}]);
 const result=await f.run({prompt:'Change the peak width to 18 seconds.'});expect(result).toMatchObject({success:true,gcReviewProposal:proposal});expect(f.events).toContainEqual({type:'gc_review_proposal',gcReview:proposal});expect(f.requests[0]).not.toHaveProperty('max_tokens');expect(f.execute).not.toHaveBeenCalled();expect(f.write).not.toHaveBeenCalled();
});

it('runs independent native evidence reads together and returns both results in their requested order',async()=>{
 const calls=[1,2].map(n=>({index:n-1,id:'read-'+n,type:'function' as const,function:{name:'inspect_native_evidence',arguments:JSON.stringify({index:n})}}));
 const f=setup([]);vi.mocked(f.client.completeStream).mockImplementation(async function*(request){f.requests.push(request);if(f.requests.length===1)yield {id:'reads',choices:[{index:0,delta:{tool_calls:calls},finish_reason:'tool_calls'}]};else yield prose;});
 let started=0,release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve});
 const result=await f.run({context:{...context,agentDiscussionReadTools:[{type:'function',function:{name:'inspect_native_evidence',description:'Read-only fixture',parameters:{type:'object'}}}]},nativeReadTool:async(_name,args)=>{if(++started===2)release();await gate;return {index:args.index}}});
 expect(result.success,JSON.stringify(result)).toBe(true);expect(started).toBe(2);expect(result.usage).toMatchObject({turns:2,toolCalls:2});
 expect(f.requests[1]!.messages.filter(m=>m.role==='tool').map(m=>m.tool_call_id)).toEqual(['read-1','read-2']);
});
it('retains the scientific explanation accompanying a native settings proposal',async()=>{
 const proposal={operation:'integrate-gc',measurementId:'MSR-1',parameterChanges:{}},text='The saved engine suppresses this maximum by spacing; the next integration uses resolved-valley detection with the same settings.';
 const f=setup([{id:'proposal',choices:[{index:0,delta:{tool_calls:[{id:'call',type:'function',function:{name:'agent_intent',arguments:JSON.stringify({intent:'gc_review',text,gcReview:proposal})}}]},finish_reason:'tool_calls'}]}]);
 expect(await f.run({prompt:'Prepare the corrected integration.'})).toMatchObject({success:true,gcReviewProposal:proposal,notes:[text]});expect(f.execute).not.toHaveBeenCalled();
});
it.each(['compile_event_graph_draft','delete_record'])('refuses an undeclared tool %s before dispatch',async name=>{
 const f=setup([{id:'bad',choices:[{index:0,delta:{tool_calls:[{id:'call',type:'function',function:{name,arguments:'{}'}}]},finish_reason:'tool_calls'}]}]);
 expect((await f.run()).success).toBe(false);expect(f.execute).not.toHaveBeenCalled();expect(f.write).not.toHaveBeenCalled();expect(f.client.complete).not.toHaveBeenCalled();
});
it('does not turn a truncated native response into an event-graph coercion or a partially accepted proposal',async()=>{
 const f=setup([{id:'cut',choices:[{index:0,delta:{content:''},finish_reason:'length'}]}],{configured:60000});
 const result=await f.run();expect(result.success).toBe(false);expect(result.error).toMatch(/cut off/);expect(result.error).not.toContain('compile_event_graph');expect(f.client.complete).not.toHaveBeenCalled();expect(f.requests[0]!.max_tokens).toBe(60000);
});
it('does not allow another intent through the native dialogue tool',async()=>{
 const f=setup([{id:'bad',choices:[{index:0,delta:{tool_calls:[{id:'call',type:'function',function:{name:'agent_intent',arguments:JSON.stringify({intent:'event_shorthand',shorthand:'actions: []'})}}]},finish_reason:'tool_calls'}]}]);
 expect((await f.run()).success).toBe(false);expect(f.write).not.toHaveBeenCalled();expect(f.preflight).not.toHaveBeenCalled();
});

it('persists a native answer-tool response as prose with usage, including answers longer than the legacy text hint',async()=>{
 const text='Scientist-facing explanation. '.repeat(40);
 const f=setup([{id:'answer',choices:[{index:0,delta:{tool_calls:[{id:'call',type:'function',function:{name:'agent_intent',arguments:JSON.stringify({intent:'answer',text})}}]},finish_reason:'tool_calls'}]}]);
 expect(await f.run()).toMatchObject({success:true,proseDeliverable:true,notes:[text],usage:{turns:1}});expect(f.events).toContainEqual({type:'text_delta',delta:text});expect(f.client.complete).not.toHaveBeenCalled();
});
it('uses a declared read capability before answering, without exposing the execution bridge',async()=>{
 const definition={type:'function' as const,function:{name:'inspect_native_evidence',description:'Read the selected saved evidence.',parameters:{type:'object',properties:{}}}},nativeContext={...context,agentDiscussionReadTools:[definition]},read=vi.fn(async()=>({selection:{artifactId:'CURRENT'},samples:[[42.8144,281,14]]}));
 const f=setup([]);vi.mocked(f.client.completeStream).mockImplementation(async function*(request){f.requests.push(request);if(f.requests.length===1)yield {id:'inspect',choices:[{index:0,delta:{tool_calls:[{id:'read',type:'function',function:{name:'inspect_native_evidence',arguments:'{}'}}]},finish_reason:'tool_calls'}]};else yield prose;});
 const prefix=await f.orchestrator.buildPrefixRequest!({surface:'analysis',context:nativeContext});const result=await f.run({context:nativeContext,nativeReadTool:read});
 expect(result).toMatchObject({success:true,proseDeliverable:true,usage:{turns:2,toolCalls:1}});expect(read).toHaveBeenCalledOnce();expect(f.requests[0]!.tools).toEqual(prefix.tools);expect(f.requests[1]!.messages.find(message=>message.role==='tool')?.content).toContain('CURRENT');expect(f.execute).not.toHaveBeenCalled();expect(f.write).not.toHaveBeenCalled();
});
it('refuses a client-only inspection declaration without a server executor',async()=>{
 const f=setup([{id:'bad',choices:[{index:0,delta:{tool_calls:[{id:'read',type:'function',function:{name:'inspect_native_evidence',arguments:'{}'}}]},finish_reason:'tool_calls'}]}]);
 const result=await f.run({context:{...context,agentDiscussionReadTools:[{type:'function',function:{name:'inspect_native_evidence',description:'Unbound read',parameters:{}}}]}});expect(result.success).toBe(false);expect(f.execute).not.toHaveBeenCalled();
});

const genericContext={...context,agentDiscussionTool:{intent:'native_proposal',inputField:'proposal',schema:{type:'object',additionalProperties:false,required:['operation','note'],properties:{operation:{const:'fixture-previously-unknown-operation'},note:{type:'string'}}}}};
const genericChunk=(args:unknown):StreamChunk=>({id:'generic',choices:[{index:0,delta:{tool_calls:[{id:'generic-call',type:'function',function:{name:'agent_intent',arguments:typeof args==='string'?args:JSON.stringify(args)}}]},finish_reason:'tool_calls'}]});
const continuationContext={...genericContext,nativeInteraction:{component:'fixture-producer',readOnly:true,lifecycle:{destinations:[{id:'prepare',status:'ready',transitionSupported:true}]}}};
it('offers and transports only the declared transition ID, with no general navigation or scientific tool dispatch',async()=>{
 const f=setup([genericChunk({intent:'component_transition',transition:{transitionId:'prepare'}})]);
 expect(await f.run({context:continuationContext})).toMatchObject({success:true,componentTransition:{transitionId:'prepare'}});
 const validate=new Ajv2020({strict:false,allErrors:true}).compile(f.requests[0]!.tools![0]!.function.parameters);
 expect(validate({intent:'component_transition',transition:{transitionId:'prepare'}})).toBe(true);
 expect(validate({intent:'component_transition',transition:{transitionId:'other'}})).toBe(false);
 expect(validate({intent:'native_proposal',proposal:{operation:'publish'}})).toBe(false);
 expect(f.execute).not.toHaveBeenCalled();expect(f.preflight).not.toHaveBeenCalled();expect(f.write).not.toHaveBeenCalled();
});
it.each([{intent:'component_transition',transition:{transitionId:'unknown'}},{intent:'component_transition',transition:{transitionId:'prepare',route:'/invented'}},{intent:'component_transition',transition:{transitionId:'prepare'},actor:'OTHER'},{intent:'native_proposal',proposal:{operation:'publish'}}])('refuses invalid transition authority or scientific changes from a completed producer: %j',async args=>{
 const f=setup([genericChunk(args)]);expect((await f.run({context:continuationContext})).success).toBe(false);expect(f.execute).not.toHaveBeenCalled();expect(f.write).not.toHaveBeenCalled();
});
it('returns a novel native proposal without an entry in the central intent enum or a domain dispatch branch',async()=>{
 const proposal={operation:'fixture-previously-unknown-operation',note:'Original note'},f=setup([genericChunk({intent:'native_proposal',proposal,text:'Review this note.'})]);
 expect(await f.run({context:genericContext})).toMatchObject({success:true,nativeProposal:proposal,notes:['Review this note.'],usage:{turns:1,toolCalls:0}});
 expect(f.execute).not.toHaveBeenCalled();expect(f.write).not.toHaveBeenCalled();expect(f.preflight).not.toHaveBeenCalled();
});
it.each(['{broken',null,[],{intent:'delete_record',proposal:{}},{intent:'native_proposal',proposal:[],text:'Wrong shape'},{intent:'native_proposal',proposal:{},actor:'OTHER'},{intent:'answer',text:'   '}])('refuses a malformed generic envelope without compilation or general tool execution: %j',async args=>{
 const f=setup([genericChunk(args)]);expect((await f.run({context:genericContext})).success).toBe(false);expect(f.execute).not.toHaveBeenCalled();expect(f.write).not.toHaveBeenCalled();expect(f.client.complete).not.toHaveBeenCalled();
});
it('answers a generic native question directly, without a proposal or write',async()=>{
 const f=setup([genericChunk({intent:'answer',text:'The selected evidence is saved.'})]);
 expect(await f.run({context:genericContext})).toMatchObject({success:true,proseDeliverable:true,notes:['The selected evidence is saved.']});expect(f.execute).not.toHaveBeenCalled();
});

it('offers one bounded schema correction for a malformed transition and still dispatches no scientific tool',async()=>{
 const f=setup([]);vi.mocked(f.client.completeStream).mockImplementation(async function*(request){f.requests.push(request);yield genericChunk(f.requests.length===1?{intent:'component_transition',transitionId:'prepare'}:{intent:'component_transition',transition:{transitionId:'prepare'}})});
 expect(await f.run({context:continuationContext})).toMatchObject({success:true,componentTransition:{transitionId:'prepare'},usage:{turns:2,toolCalls:1}});
 expect(f.requests[1]!.messages.map(m=>m.role)).toEqual(['system','user']);
 expect(f.requests[1]!.messages.at(-1)?.content).toContain('requiredEnvelope');expect(f.write).not.toHaveBeenCalled();expect(f.execute).not.toHaveBeenCalled();
})
