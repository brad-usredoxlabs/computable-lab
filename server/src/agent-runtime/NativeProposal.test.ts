import {afterEach,expect,it} from 'vitest';
import {readFile} from 'node:fs/promises';
import {parse} from 'yaml';
import {recordHarness,BASE} from '../contracts/recordHarness.js';
import {nativeProposalContract,nativeProfileReasons,validateNativeProposal,validateNativeProposalRequest,NATIVE_AI_PROFILE} from './NativeProposal.js';
import {interactionInstallation,type InteractionRegistry} from './InteractionAdapters.js';
import {GcTaskService} from './GcTaskService.js';
import {nativeDialogueTool} from '../ai/nativeDialogue.js';
import {fixtureSchema,fixtureOperation,enrollFixture,fixturePayloadSchema} from '../contracts/nativeProposalFixture.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{await Promise.all(fixtures.splice(0).map(f=>f.close()))});
it('builds an executable tool from a novel registered operation, and refuses wrong scope, run acts and invalid payloads',async()=>{
 const f=await recordHarness();fixtures.push(f);const registry=parse(await readFile(new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url),'utf8'));
 f.ctx.validator.addSchema(fixturePayloadSchema,fixtureSchema);
 try{
  const spec=enrollFixture(registry.adapters['gc-review']),contract=nativeProposalContract(f.ctx,'fixture-new-component',spec)!;
  const tool=nativeDialogueTool({type:'function',function:{name:'agent_intent',parameters:{}}} as any,{agentDiscussionTool:{intent:'native_proposal',inputField:'proposal',schema:contract.schema}} as any);
  const proposal={operation:fixtureOperation,note:'Original scientist note'};
  expect(f.ctx.validator.validateWithSchema({intent:'native_proposal',proposal},tool.function.parameters).valid).toBe(true);
  expect(f.ctx.validator.validateWithSchema({intent:'answer',text:'A direct answer'},tool.function.parameters).valid).toBe(true);
  expect(f.ctx.validator.validateWithSchema({intent:'native_proposal',proposal,component:'OTHER'},tool.function.parameters).valid).toBe(false);
  expect(()=>validateNativeProposal(f.ctx,spec,proposal)).not.toThrow();
  expect(()=>validateNativeProposal(f.ctx,spec,{...proposal,actor:'OTHER'})).toThrow(/Invalid native/);
  expect(()=>validateNativeProposal(f.ctx,spec,{operation:'execute-integration'})).toThrow(/not declared/);
  expect(()=>validateNativeProposal(f.ctx,spec,{operation:fixtureOperation,note:3})).toThrow(/Expected type/);
  const state={revision:3,activeTaskId:'TASK-fixture'},task={taskId:'TASK-fixture',currentActionId:'action-fixture'},action={actionId:'action-fixture',status:'pending'},request={taskId:task.taskId,actionId:action.actionId,expectedRevision:3,intent:proposal};
  expect(()=>validateNativeProposalRequest(f.ctx,spec,state,task,action,request)).not.toThrow();
  for(const patch of [{taskId:'TASK-other'},{actionId:'action-other'},{expectedRevision:2}])expect(()=>validateNativeProposalRequest(f.ctx,spec,state,task,action,{...request,...patch})).toThrow(/bound to the current/);
  expect(()=>validateNativeProposalRequest(f.ctx,spec,state,task,action,{...request,actor:'OTHER'})).toThrow(/Invalid native review/);
  expect(nativeProfileReasons(f.ctx,spec.discovery,GcTaskService.prototype as any)).toEqual([]);
  expect(nativeProfileReasons(f.ctx,spec.discovery,{})).toContain('Native AI profile method is not installed: compileReview');
  const installed=await interactionInstallation(f.ctx,registry);expect(installed.components.find(c=>c.id==='gc-review')!.reasons).toEqual([]);
  const unavailable=structuredClone(spec);unavailable.discovery.nativeProposal.operations=['execute-undeclared'];expect(()=>nativeProposalContract(f.ctx,'fixture',unavailable)).toThrow(/reviewable save/);
  spec.discovery.operations.at(-1).acceptance='native-run';expect(()=>nativeProposalContract(f.ctx,'fixture',spec)).toThrow(/consent\/dispatch boundary/);
 }finally{f.ctx.validator.removeSchema(fixtureSchema)}
});
it('distinguishes allowed operations even when their registered payload schemas overlap',async()=>{
 const f=await recordHarness();fixtures.push(f);const registry=parse(await readFile(new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url),'utf8'));
 const id=BASE+'fixture-overlapping-proposals.schema.yaml';f.ctx.validator.addSchema({$id:id,type:'object',additionalProperties:false,required:['operation','note'],properties:{operation:{enum:['fixture-first','fixture-second','fixture-not-offered']},note:{type:'string'}}},id);
 try{
  const spec=enrollFixture(registry.adapters['gc-review']);spec.discovery.nativeProposal.operations=['fixture-first','fixture-second'];
  for(const operation of spec.discovery.nativeProposal.operations)spec.discovery.operations.push({...spec.discovery.operations.at(-1),id:operation,payloadSchema:id});
  const contract=nativeProposalContract(f.ctx,'fixture',spec)!;
  for(const operation of spec.discovery.nativeProposal.operations)expect(f.ctx.validator.validateWithSchema({operation,note:'Original note'},contract.schema).valid).toBe(true);
  expect(f.ctx.validator.validateWithSchema({operation:'fixture-not-offered',note:'Original note'},contract.schema).valid).toBe(false);
 }finally{f.ctx.validator.removeSchema(id)}
});
it('does not admit new owners through the legacy compatibility path, and requires profile declarations structurally',async()=>{
 const f=await recordHarness();fixtures.push(f);const registry:InteractionRegistry=parse(await readFile(new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url),'utf8'));
 registry.adapters['new-legacy-imposter']=structuredClone(registry.adapters['gc-review']!);delete registry.adapters['new-legacy-imposter']!.discovery!.conformanceProfile;
 expect((await interactionInstallation(f.ctx,registry)).components.find(c=>c.id==='new-legacy-imposter')!.reasons).toContain('New components must enroll in native-ai-v1.');
 registry.adapters['gc-review']!.discovery!.conformanceProfile=NATIVE_AI_PROFILE;delete registry.adapters['gc-review']!.discovery!.nativeProposal;
 const result=f.ctx.validator.validate(registry,BASE+'workflow/agent-interaction-adapters.schema.yaml');expect(result.valid).toBe(false);expect(JSON.stringify(result.errors)).toContain('nativeProposal');
});
