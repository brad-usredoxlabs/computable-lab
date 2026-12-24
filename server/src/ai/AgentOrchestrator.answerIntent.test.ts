import { describe, expect, it, vi } from 'vitest';
import { createAgentOrchestrator } from './AgentOrchestrator.js';
import { AGENT_INTENT_TOOL_NAME } from './submitSuggestionTool.js';
import type { AgentEvent, CompletionRequest, InferenceClient } from './types.js';

function mutationTripwire() {
  return {
    get: vi.fn(async () => null),
    list: vi.fn(async () => []),
    exists: vi.fn(async () => false),
    create: vi.fn(async () => { throw new Error('answer intent must NEVER reach store.create'); }),
    update: vi.fn(async () => { throw new Error('answer intent must NEVER reach store.update'); }),
    delete: vi.fn(async () => { throw new Error('answer intent must NEVER reach store.delete'); }),
    validate: vi.fn(), lint: vi.fn(), getByPath: vi.fn(), getWithValidation: vi.fn(),
  };
}

function intentClient(args: unknown): { client: InferenceClient } {
  const completeStream = vi.fn(async function* (_request: CompletionRequest) {
    yield {
      id: 'resp-answer',
      choices: [{
        index: 0,
        delta: {
          role: 'assistant',
          tool_calls: [{
            index: 0, id: 'call-ans', type: 'function',
            function: { name: AGENT_INTENT_TOOL_NAME, arguments: JSON.stringify(args) },
          }],
        },
        finish_reason: 'tool_calls',
      }],
    };
  });
  return { client: { complete: vi.fn(), completeStream } };
}

describe('answer intent — orchestrator-level behaviour (SEQ-ANSWER-CONTRACT-1)', () => {
  it('emits exactly one text_delta with the answer payload, no writes, one inference, no agent_action', async () => {
    const store = mutationTripwire();
    const answerPayload = 'This sequences workspace tracks sequence records and their runs.';
    const { client } = intentClient({ intent: 'answer', text: answerPayload });
    const executeTool = vi.fn(async () => { throw new Error('answer intent must NEVER execute a tool'); });
    const events: AgentEvent[] = [];
    const orchestrator = createAgentOrchestrator(
      client,
      { getToolDefinitions: () => [], executeTool },
      { model: 'test-model', temperature: 0.1, maxTokens: 512 },
      { maxTurns: 2, draftFlowMode: 'preflight-llm' },
      { store: store as never },
    );
    const result = await orchestrator.run({
      prompt: 'What does sequences workspace do?',
      forceDraftTool: true,
      onEvent: (event) => events.push(event),
      context: { labwares: [], eventSummary: 'No events yet.', vocabPackId: 'liquid-handling/v1', availableVerbs: ['transfer'] },
    });
    const textDeltas = events.filter((e) => e.type === 'text_delta');
    expect(textDeltas).toHaveLength(1);
    expect(textDeltas[0].delta).toBe(answerPayload);
    expect(store.create).not.toHaveBeenCalled();
    expect(store.update).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
    expect(client.completeStream).toHaveBeenCalledTimes(1);
    const agentActions = events.filter((e) => e.type === 'agent_action' || e.type === 'agent_action_proposal');
    expect(agentActions).toHaveLength(0);
    const toolResultIdx = events.findIndex((e) => e.type === 'tool_result');
    const textDeltaIdx = events.findIndex((e) => e.type === 'text_delta');
    expect(toolResultIdx).toBeGreaterThan(-1);
    expect(textDeltaIdx).toBeGreaterThan(-1);
    expect(toolResultIdx).toBeLessThan(textDeltaIdx);
    expect(result.success).toBe(true);
  });

  it('emits text_delta for non-empty text and no text_delta for empty text (parser fail-closed contract)', async () => {
    const store = mutationTripwire();

    // Non-empty text: single-char proves no trim/transform
    {
      const { client } = intentClient({ intent: 'answer', text: 'x' });
      const events: AgentEvent[] = [];
      const orchestrator = createAgentOrchestrator(
        client,
        { getToolDefinitions: () => [], executeTool: vi.fn() },
        { model: 'test-model', temperature: 0.1, maxTokens: 512 },
        { maxTurns: 2, draftFlowMode: 'preflight-llm' },
        { store: store as never },
      );
      await orchestrator.run({
        prompt: 'Q?',
        forceDraftTool: true,
        onEvent: (event) => events.push(event),
        context: { labwares: [], eventSummary: '', vocabPackId: 'v1', availableVerbs: [] },
      });
      const textDeltas = events.filter((e) => e.type === 'text_delta');
      expect(textDeltas).toHaveLength(1);
      expect(textDeltas[0].delta).toBe('x');
    }

    // Empty text: parser fail-closed -> unknown -> no text_delta
    {
      const { client } = intentClient({ intent: 'answer', text: '' });
      const events: AgentEvent[] = [];
      const orchestrator = createAgentOrchestrator(
        client,
        { getToolDefinitions: () => [], executeTool: vi.fn() },
        { model: 'test-model', temperature: 0.1, maxTokens: 512 },
        { maxTurns: 2, draftFlowMode: 'preflight-llm' },
        { store: store as never },
      );
      await orchestrator.run({
        prompt: 'Q?',
        forceDraftTool: true,
        onEvent: (event) => events.push(event),
        context: { labwares: [], eventSummary: '', vocabPackId: 'v1', availableVerbs: [] },
      });
      const textDeltas = events.filter((e) => e.type === 'text_delta');
      expect(textDeltas).toHaveLength(0);
    }
  });
});

it('keeps speculation conversational and previews explicit CLL registration without issuing tools', async () => {
  const store = mutationTripwire();
  const { client } = intentClient({ intent: 'answer', text: 'A hypothetical material.' });
  const executeTool = vi.fn();
  const agent = createAgentOrchestrator(client, { getToolDefinitions: () => [], executeTool },
    { model: 'test-model', temperature: 0, maxTokens: 512 },
    { maxTurns: 2, draftFlowMode: 'preflight-llm' }, { store: store as never });
  const context = { labwares: [], eventSummary: '', vocabPackId: 'general', availableVerbs: [] };
  await agent.run({ context, prompt: 'What if we studied a new conditioned medium?', forceDraftTool: true });
  const result = await agent.run({ context, prompt: '/cll source INSERT INTO material(name,domain) VALUES ("Candidate","media");' });
  expect(result.notes?.join(' ')).toContain('biologist-approval');
  expect(client.completeStream).toHaveBeenCalledTimes(1);
  for (const call of [client.complete, executeTool, store.create, store.update, store.delete])
    expect(call).not.toHaveBeenCalled();
});

it('offers CLL in ordinary editor chat and surfaces missing decisions without a second model or writes',async()=>{
  const store=mutationTripwire();
  const {client}=intentClient({intent:'cll_proposal',cll:'DESIGN inspect USING read WITH mode = ?mode;'});
  const executeTool=vi.fn();
  const agent=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool},
    {model:'qwen-test',temperature:0,maxTokens:512},
    {maxTurns:2,draftFlowMode:'preflight-llm'},{store:store as never});
  const context={labwares:[],eventSummary:'',vocabPackId:'general',availableVerbs:['read']};
  const result=await agent.run({context,surface:'event-editor',prompt:'Plan a read of the plate.',forceDraftTool:true});
  const tool=vi.mocked(client.completeStream).mock.calls[0]?.[0].tools?.[0];
  expect(tool?.function.parameters.properties).toMatchObject({cll:{type:'string'}});
  expect(result.notes?.join(' ')).toContain('inspect.mode');
  expect(client.completeStream).toHaveBeenCalledTimes(1);
  for(const call of [client.complete,executeTool,store.create,store.update,store.delete])expect(call).not.toHaveBeenCalled();
});

it.each(['analysis','event-editor'] as const)('isolates project design on %s and retries a stale YAML reply in CLL only',async(surface)=>{
 const {projectUse}=await import('../agent-runtime/ScientificIntent.js');
 const {readFileSync}=await import('node:fs');
 const source=readFileSync(new URL('../../../examples/cll/screening.cll',import.meta.url),'utf8').split('EXPLAIN')[0]!.split('OPEN plate_layout;')[1]!.trim();
 const store=mutationTripwire();
 const requests:CompletionRequest[]=[];
 const client:InferenceClient={complete:vi.fn(),completeStream:async function*(request){
   requests.push(structuredClone(request));
   const args=requests.length===1?{intent:'event_shorthand',shorthand:'intentId: stale'}:{intent:'cll_proposal',cll:source};
   yield* intentClient(args).client.completeStream(request);
 }};
 const executeTool=vi.fn();
 const agent=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool},
   {model:'qwen-test',temperature:0,maxTokens:2048},{maxTurns:2,draftFlowMode:'preflight-llm'},{store:store as never});
 const examples=vi.fn(async()=> 'Submit event_shorthand YAML.');
 const result=await agent.run({context:{labwares:[],eventSummary:'',vocabPackId:'general',availableVerbs:surface==='analysis'?[]:['serial_dilution'],
   activeTabKind:surface==='analysis'?'project-details':'deck',[projectUse]:{projectId:'STU-DEMO',preview:true,onDeck:surface==='event-editor',examples}},
   surface,prompt:'Do a serial dilution left to right on the manual bench with an 8-channel pipette, RPMI and 30,000 HepG2 cells per well.',forceDraftTool:true});
 expect(requests).toHaveLength(2);
 for(const req of requests){
  expect(JSON.stringify([req.messages,req.tools])).not.toMatch(/event_shorthand|intentId|scientist-intent YAML/);
  expect(req.messages.at(-1)?.content).toContain('cell_count');
  expect(req.messages.at(-1)?.content).toContain(surface==='analysis'?'project workspace':'deck is already open');
  expect(req.messages.at(-1)?.content).toContain('30,000');
  expect(req.tools?.[0]?.function.parameters.properties).toMatchObject({cll:{type:'string'}});
 }
 expect(requests[1]?.tools?.[0]?.function.parameters.properties).toMatchObject({intent:{enum:['cll_proposal']}});
 expect(result.success,result.error).toBe(true);
 expect(result.notes?.join(' ')).toContain('screening.source_column');
 expect(result.notes?.join(' ')).toContain('30000');
 for(const call of [examples,executeTool,store.create,store.update,store.delete])expect(call).not.toHaveBeenCalled();
});

it('includes the task design source on revision without copying the compiler report', async () => {
  const {projectUse}=await import('../agent-runtime/ScientificIntent.js');
  const {modelProposal}=await import('../cll/chat.js');
  const source='DESIGN prior_read USING read WITH mode = ?mode;';
  const prior=await modelProposal({cll:source});
  if(!prior.cllDesign) throw Error(prior.error);
  const {client}=intentClient({intent:'cll_proposal',cll:source.replace('prior_read','renamed')});
  const agent=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool:vi.fn()},
    {model:'qwen-test',temperature:0,maxTokens:512},{maxTurns:2,draftFlowMode:'preflight-llm'});
  const result=await agent.run({context:{labwares:[],eventSummary:'',vocabPackId:'general',availableVerbs:['read'],
    [projectUse]:{projectId:'STU-DEMO',preview:true,onDeck:true,priorDesign:prior.cllDesign}},
    surface:'event-editor',prompt:'Rename it to renamed',forceDraftTool:true});
  const message=vi.mocked(client.completeStream).mock.calls[0]?.[0].messages.at(-1)?.content;
  expect(message).toContain(source);
  expect(message).not.toContain('Permanent use blocked');
  expect(result.cllDesign?.statement.name).toBe('renamed');
});

it.each(['project-details','ingestion','unbound'])('keeps design decisions across browser turns from %s', async (page) => {
  const {recordHarness,create}=await import('../contracts/recordHarness.js');
  const {ChatTaskService}=await import('../agent-runtime/ChatTaskService.js');
  const {join}=await import('node:path');
  const f=await recordHarness();
  try {
    const actor='USR-CONTRACT', id='STU-DETAILS';
    const study=await create(f.ctx,'study',{kind:'study',recordId:id,shortSlug:'details',title:'Details'});
    await f.ctx.authorizationService.ensureOwnerPolicy(study,actor);
    const chat=new ChatTaskService(f.ctx,join(f.root,'var','ai-threads'));
    const binding={endpoint:'browser' as const,...(page==='unbound'?{}:{scope:id}),threadId:'details-design'};
    const {client}=intentClient({intent:'cll_proposal',cll:'DESIGN draft USING serial_dilution FROM column_of(library("Collection"), ?source_column) ON ?plate WITH direction=left_to_right, instrument=pipette(channels=8), factor=?factor, points=?points, volumeUl=?volumeUl, targetFormat=?targetFormat;'});
    const agent=createAgentOrchestrator(client,{getToolDefinitions:()=>[],executeTool:vi.fn()},{model:'test-model'},{maxTurns:1});
    const prompt='do a serial dilution ?  \nThe compounds come from a column of the Collection library.';
    const originRoute=page==='ingestion'?'/ingestion':'/project/'+id;
    const context={
      labwares:[],availableVerbs:[],eventSummary:'',vocabPackId:'general',
      ...(page!=='project-details'?{route:originRoute,candidate:''}:{studyId:id,recordId:id,activeTabKind:page}),
      journeyThread:{...binding,messageId:'first',originRoute}
    };
    const surface=page==='project-details'?'analysis':'ingestion';
    const result=await chat.run(actor,prompt,surface,context,async(forward,_,context)=>agent.run({prompt,context:context!,surface,...(forward?{onEvent:forward}:{})}),vi.fn());
    expect(result.cllDesign?.applied,result.error).toBe(false);
    expect(result.clarificationRequests?.map(q=>q.cllDecision?.role)).toEqual(expect.arrayContaining(['source_column','factor','points','targetFormat']));
    expect(result.shorthand).toBeUndefined();
    const view=await chat.attach(actor,binding);
    expect(view.projection.delivery?.payload.result.cllDesign).toEqual(result.cllDesign);
    const answers=['factor','points'].map((role,i)=>({
      requestId:result.clarificationRequests!.find(q=>q.cllDecision?.role===role)!.id,value:i?'8':'10'
    }));
    const execute=vi.fn();
    const revised=await chat.run(actor,'Use 10 for factor. Use 8 for points.','analysis',{
      ...context,journeyThread:{...context.journeyThread,messageId:'second'},
      agentTaskTurn:{conversationId:view.state.conversationId,taskId:view.state.activeTaskId!,purpose:'revise',expectedRevision:view.state.revision}
    },execute,vi.fn(),answers);
    expect(execute).not.toHaveBeenCalled();
    expect(revised.cllDesign?.source).toContain('BIND draft.factor = 10;');
    expect(revised.cllDesign?.source).toContain('BIND draft.points = 8;');
    const roles=revised.clarificationRequests?.map(q=>q.cllDecision?.role);
    expect(roles).toEqual(expect.arrayContaining(['source_column','targetFormat']));
    expect(roles).not.toContain('factor');
    expect(roles).not.toContain('points');
    expect(revised.clarificationRequests?.some(q=>q.journey || q.allowCreateLocal)).toBe(false);
    if(page==='ingestion')return;
    const next=async(messageId:string)=>{
      const attached=await chat.attach(actor,binding);
      return {...context,journeyThread:{...context.journeyThread,messageId},
        agentTaskTurn:{conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!,
          purpose:'revise' as const,expectedRevision:attached.state.revision}};
    };
    const remaining={source_column:'2',targetFormat:'96-well',finalWellVolumeUl:'100'};
    const ready=await chat.run(actor,'Complete the layout','analysis',await next('third'),execute,vi.fn(),
      revised.clarificationRequests!.map(q=>({requestId:q.id,value:remaining[q.cllDecision!.role as keyof typeof remaining]})));
    expect(ready.cllDesign?.review.readiness.layout,JSON.stringify(ready.cllDesign?.review.stageBlockers.layout)).toBe(true);
    const requests:CompletionRequest[]=[];
    const reader:InferenceClient={complete:vi.fn(),completeStream:async function*(req){
      requests.push(structuredClone(req));
      if(requests.length===1){
        yield {id:'inspection',choices:[{index:0,delta:{role:'assistant',tool_calls:[{
          index:0,id:'read',type:'function',function:{name:'inspect_well',arguments:'{"well":"C3"}'}
        }]},finish_reason:'tool_calls'}]};
      } else yield* intentClient({intent:'answer',text:'C3 contains Example C.'}).client.completeStream(req);
    }};
    const inspect=createAgentOrchestrator(reader,{getToolDefinitions:()=>[],executeTool:execute},{model:'test-model'},{maxTurns:1});
    const question='What is the composition of C3?';
    const draftDeck={messageId:'third',inspection:{sourceDigest:ready.cllDesign!.sourceDigest,
      library:{name:'Collection',selectedId:'map',column:'2',maps:[{id:'map',title:'Library plate 1',
        entries:[{well:'C2',name:'Example C'}]}]},
      plates:[{id:'draft',name:'Sample',rows:8,columns:12,assignments:[{well:'C3',point:3,sourceWell:'C2'},{well:'C2'}],
        wells:[{well:'C3',volume_uL:100,materials:[{name:'Example C',concentration:null}]}]}]}};
    const answer=await chat.run(actor,question,'analysis',{...await next('fourth'),draftDeck},
      async(forward,_,ctx)=>inspect.run({prompt:question,context:ctx!,surface:'analysis',...(forward?{onEvent:forward}:{})}),vi.fn());
    expect(answer.success,answer.error).toBe(true);
    expect(requests[0]?.tool_choice).toBe('required');
    expect(requests[0]?.tools?.map(t=>t.function.name)).toEqual(['agent_intent','list_plates','inspect_plate','inspect_well','inspect_library']);
    expect(requests[0]?.messages.at(-1)?.content).toContain('Library plate 1');
    expect(requests[0]?.messages.at(-1)?.content).toContain('Example C');
    expect(requests[1]?.messages.at(-1)).toMatchObject({role:'tool',tool_call_id:'read'});
    expect(JSON.parse(requests[1]!.messages.at(-1)!.content!)).toMatchObject({
      status:'calculated_draft',well:'C3',point:3,volume_uL:100,materials:[{name:'Example C',concentration:null}]
    });
    expect(execute).not.toHaveBeenCalled();
    const {draftInspection}=await import('../agent-runtime/editorInspection.js');
    const inspectDraft=draftInspection(draftDeck,'third',ready.cllDesign!)!;
    expect(inspectDraft.read('inspect_plate',{})).toMatchObject({items:[{well:'C3',source:{name:'Example C'}},{well:'C2'}]});
    expect(inspectDraft.read('inspect_library',{column:2})).toMatchObject({items:[{well:'C2',name:'Example C'}]});
    expect(draftInspection(draftDeck,'other',ready.cllDesign!)).toBeUndefined();
    expect(draftInspection({...draftDeck,inspection:{...draftDeck.inspection,sourceDigest:'stale'}},'third',ready.cllDesign!)).toBeUndefined();

    const maps=[...draftDeck.inspection.library.maps,{id:'second',title:'Another plate',entries:[]}];
    const ambiguous={...draftDeck,inspection:{...draftDeck.inspection,
      library:{...draftDeck.inspection.library,maps,selectedId:null}}};
    const ask='Which map should supply the names?';
    async function inspectMaps(turn:string, reads:[string,string][], answer:Record<string,string>) {
      const lookup:InferenceClient={complete:vi.fn(),completeStream:async function*(req){
        const call=reads.shift();
        if(call) yield {id:'inspection',choices:[{index:0,delta:{role:'assistant',tool_calls:[{
          index:0,id:'read'+reads.length,type:'function',function:{name:call[0],arguments:call[1]}
        }]},finish_reason:'tool_calls'}]};
        else yield* intentClient({intent:'answer',...answer}).client.completeStream(req);
      }};
      const resolve=createAgentOrchestrator(lookup,{getToolDefinitions:()=>[],executeTool:execute},{model:'test-model'},{maxTurns:1});
      const names='Review sources';
      return chat.run(actor,names,'analysis',{...await next(turn),draftDeck:ambiguous},
        async(forward,_,ctx)=>resolve.run({prompt:names,context:ctx!,surface:'analysis',...(forward?{onEvent:forward}:{})}),vi.fn());
    }
    const ordinary=await inspectMaps('catalogue',[['inspect_library','{}']],{text:'There are two maps.'});
    expect(ordinary.clarificationRequests).toBeUndefined();
    const expected=[{prompt:ask,inspectionChoice:'sourceMap',
      options:[{id:'map',label:'Library plate 1'},{id:'second',label:'Another plate'}]}];
    const explicit=await inspectMaps('explicit',[['inspect_library','{}']],{text:ask,inspectionChoice:'sourceMap'});
    expect(explicit.clarificationRequests).toMatchObject(expected);
    const direct=await inspectMaps('direct',[
      ['inspect_library','{"column":2}'],['inspect_library','{}'],['inspect_library','{"mapId":"map"}']
    ],{text:ask});
    expect(direct.clarificationRequests).toMatchObject(expected);
    // Browsing a candidate and paging through the plate never binds the draft.
    const pending=await inspectMaps('fifth',[
      ['inspect_library','{}'],['inspect_library','{"mapId":"map","column":2}'],
      ['inspect_plate','{"plateId":"draft"}'],['inspect_plate','{"plateId":"draft","offset":32}']
    ],{text:ask});
    expect(pending.clarificationRequests,pending.error).toMatchObject(expected);
    const choose='Use Library plate 1';
    const emit=vi.fn();
    const selected=await chat.run(actor,choose,'analysis',{...await next('sixth'),draftDeck},execute,emit,
      [{requestId:pending.clarificationRequests![0]!.id,optionId:'map',label:'Library plate 1'}]);
    expect(selected.success,selected.error).toBe(true);
    expect(selected.notes).toEqual(['Draft source map · Library plate 1\nC2 · Example C']);
    expect(emit).toHaveBeenCalledWith({type:'text_delta',delta:selected.notes![0]});
    expect(selected.cllDesign).toBeUndefined();
    expect(inspectDraft.selectionSummary('second')).toBeUndefined();
    expect(execute).not.toHaveBeenCalled();
  } finally { await f.close(); }
},30000);
