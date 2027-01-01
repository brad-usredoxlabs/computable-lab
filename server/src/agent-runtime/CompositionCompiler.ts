import {projectJourneyScope} from './JourneyDestination.js';
import {factRequestId} from '../ai/clarificationIdentity.js';
import {compositionResumeOwners} from './CompositionResumeOwners.js';
import type {AppContext} from '../server.js';
import {CompilerKernel} from '../compiler/CompilerKernel.js';
import type {CompilationResult,CompilerDiagnostic} from '../compiler/types.js';
import {PassRegistry} from '../compiler/pipeline/PassRegistry.js';
import {runPipeline} from '../compiler/pipeline/PipelineRunner.js';
import {loadPipeline} from '../compiler/pipeline/PipelineLoader.js';
import {fileURLToPath} from 'node:url';
import {DEFAULT_CONFIG} from '../config/types.js';
import {PendingIntentStore} from '../ai-threads/PendingIntentStore.js';
import {restoreCheckpoint} from '../compiler/journey/checkpointRestoreCheck.js';
import {loadJourneyDeclaration} from '../compiler/journey/journeyDeclarationDoors.js';
import {contentHash,object,token} from '../revisions/RecordRevisionService.js';
import {discoverComponents,type ComponentCatalogue} from './ComponentCatalogue.js';
import {COMPOSITION_SCHEMA,type CompositionCandidate,type CompositionProposal,type CompositionState,type CompositionStep} from './compositionTypes.js';
import type {AgentTaskState,RuntimeTask} from './types.js';
import {AgentRuntimeError} from './AgentTaskRuntime.js';
import type {AgentResult} from '../ai/types.js';

export function componentContractHash(ctx:Pick<AppContext,'validator'>,catalogue:ComponentCatalogue,component:ComponentCatalogue['components'][number],origin?:string){
 const refs=[component.startInputSchema,component.nativeInputSchema,...Object.values(component.contract?.inputs??{}).map(p=>p.schema),...Object.values(component.outputs??{}).map(p=>p.schema),...(component.contract?.operations??[]).flatMap(p=>[p.requestSchema,p.payloadSchema])].filter((id):id is string=>typeof id==='string');
 // Read-only AI inspection is a separately versioned facet. Adding it does not
 // change an existing scientific write/review contract or invalidate its plan.
 const {aiContext:_inspection,nativeProposal:_proposal,conformanceProfile:_profile,qualification:_qualification,continuation:_continuation,...writeContract}=component.contract??{};
 const {conformance:_admission,...identity}=component;
 // Keep existing editor and run reviews valid when installing project chat.
 // The actual origin owner is also checked on each transition.
 // Version 1 hashes included the retired automatic planner threshold.
 // Preserve its serialized value only for review identity.
 const composition={...catalogue.composition,minAutoPlanRequests:2};
 if(origin && origin!=='project-details' && composition.origins){
   composition.origins={...composition.origins};
   delete composition.origins['project-details'];
 }
 return contentHash({component:{...identity,contract:component.contract?writeContract:null},composition,schemas:Object.fromEntries([...new Set(refs)].sort().map(id=>[id,ctx.validator.getSchema(id)?.schema]))});
}
/** Only server-owned clarifications/checkpoints enter the model's candidate set.
 * No client-provided task context, checkpoint, route or result is trusted. */
export async function compositionCandidates(ctx:AppContext,root:string,actor:string,state:AgentTaskState,task:RuntimeTask,catalogue:ComponentCatalogue):Promise<CompositionCandidate[]>{
 const delivery=[...(task.chatTurn?[task.chatTurn]:[]),...(task.turns??[])].filter(turn=>turn.mode!=='dialogue'&&turn.delivery).at(-1)?.delivery;
 const requests=(delivery?.result as AgentResult|undefined)?.clarificationRequests??[];
 const candidates:CompositionCandidate[]=[];
 for(const request of requests){
  const ref=request.pendingCheckpoint;if(!ref)continue;
  const choices=catalogue.components.filter(c=>c.availability.installed&&c.contract?.composition?.requestKind===request.kind);
  if(!choices.length)continue;
  if(ref.endpoint!==state.binding.endpoint||ref.threadId!==state.binding.threadId||(ref.scope??'')!==(state.binding.scope??''))throw new AgentRuntimeError('The composition request belongs to another conversation.');
  const parked=await new PendingIntentStore({rootDir:root,userId:actor,endpoint:ref.endpoint,threadId:ref.threadId,...(ref.scope?{scope:ref.scope}:{})}).load(ref.checkpointId);
  if(!parked||parked.origin.surface!==task.context.surface||parked.request_anchor.verbatim_text!==(task.context.intentPrompt??task.prompt)||!(parked.restoration_state.request_ids as string[]).includes(request.id))throw new AgentRuntimeError('The composition request has no matching original checkpoint.');
  const restore=await restoreCheckpoint(parked,ctx.store);if(!restore.restorable)throw new AgentRuntimeError(restore.message);
  for(const source of parked.origin.record_revisions){const record=await ctx.store.get(source.record_id);if(!record||!await ctx.authorizationService.canAccess(actor,'read',record))throw new AgentRuntimeError('Composition source access denied.',403);}
  for(const component of choices){
  const door=loadJourneyDeclaration(parked.journey_ref)?.doors.find(d=>d.id===component.contract!.composition!.doorId);
  if(!door)continue;
  if(!door||door.capabilityRef!==component.capability?.id||door.surface!==component.surface?.id)throw new AgentRuntimeError('The component entry does not match the native journey declaration.',422);
  const facts=(parked.restoration_state.held_intent as {clarifications:import('../ai/shorthandChat.js').HeldShorthandIntent['clarifications']}).clarifications;
  const own=facts.find(fact=>factRequestId(fact)===request.id),args=component.contract!.composition!.coverageArguments;
  // Older checkpoints can ask to create a vessel the editor already placed.
  // Require both the held hint and the revision-checked source graph to agree.
  if(request.kind === 'labware' && own?.actionLocation?.argument === 'labware' &&
      own.actionLocation.action !== 'create_container' && own.label === request.query) {
    const editor = object(parked.restoration_state.context)
    const graph = parked.origin.record_revisions.find(r => r.record_id === editor.eventGraphId)
    const contains = (rows:unknown) => Array.isArray(rows) && rows.some(row => object(row).labwareId === own.label)
    if(graph && contains(editor.labwares)) {
      const saved = await ctx.store.get(graph.record_id)
      const payload = object(saved?.payload)
      if(saved && token(saved) === graph.revision && payload.kind === 'event-graph' && contains(payload.labwares)) continue
    }
  }
  const coversRequestIds=args?requests.filter(other=>facts.some(fact=>factRequestId(fact)===other.id&&fact.actionLocation?.actionIndex===own?.actionLocation?.actionIndex&&args.includes(String(fact.actionLocation?.argument)))).map(r=>r.id):undefined;
  candidates.push({component:component.id,requestId:request.id,query:request.query??request.absence?.mention??request.prompt,origin:{checkpoint:ref,requestId:request.id,doorId:door.id},...(coversRequestIds?{coversRequestIds}:{})});
  }
 }
 return candidates;
}

// Analysis also hosts unrelated tools. Admit only a pinned project home
// whose record, route and server-owned conversation binding agree.
export function compositionOrigin(state:AgentTaskState,task:RuntimeTask){
 const surface=String(task.context.surface??'');
 if(surface!=='analysis')return surface==='project-details'?'':surface;
 return projectJourneyScope(state,task)?'project-details':'';
}

export async function compileComposition(ctx:AppContext,root:string,actor:string,state:AgentTaskState,task:RuntimeTask,raw:unknown,preflightDiagnostics:CompilerDiagnostic[]=[]):Promise<CompositionState>{
 const catalogue=await discoverComponents(ctx),candidates=await compositionCandidates(ctx,root,actor,state,task,catalogue);
 const diagnostics:CompilerDiagnostic[]=[...preflightDiagnostics],steps:CompositionStep[]=[],sources:Array<{recordId:string;revision:string}>=[];
 const origins=catalogue.composition.origins??{},surface=compositionOrigin(state,task),resumeOwner=Object.hasOwn(origins,surface)?origins[surface]:undefined;
 const normalized=structuredClone(raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{}) as CompositionProposal;
 const fail=(code:string,message:string)=>diagnostics.push({code,stage:'bind',severity:'error',outcome:'needs-missing-fact',message});
 const registry=new PassRegistry();
 registry.register({id:'bind_components',family:'normalize',run:async()=>{
  if(diagnostics.some(d=>d.severity==='error'))return {ok:true,output:{}};
  const valid=ctx.validator.validate(raw,COMPOSITION_SCHEMA);
  if(!valid.valid){fail('COMPOSITION_INVALID','Invalid composition proposal: '+valid.errors.map(e=>`${e.path}: ${e.message}`).join('; '));return {ok:true,output:{}};}
  if(!resumeOwner||!Object.hasOwn(compositionResumeOwners,resumeOwner))fail('COMPOSITION_ORIGIN_UNAVAILABLE','The original surface has no installed native composition resume owner.');
  if(surface==='project-details' && task.turns?.some(turn=>turn.mode!=='dialogue' && !turn.sources.some(s=>s.recordId===state.binding.scope))){
    fail('COMPOSITION_ORIGIN_INVALID','A clarification belongs to a different project. Return to the original project.');
  }
  const proposal=raw as CompositionProposal;
  if(proposal.steps.length>catalogue.composition.maxSteps)fail('COMPOSITION_LIMIT','The declared composition step limit was exceeded.');
  const prior=new Map<string,CompositionStep>();const used=new Set<string>();
  for(const step of proposal.steps){
   if(prior.has(step.id))fail('COMPOSITION_DUPLICATE','Step identities must be unique.');
   if(used.has(step.requestId))fail('COMPOSITION_DUPLICATE','A clarification request may appear only once.');used.add(step.requestId);
   const component=catalogue.components.find(c=>c.id===step.component);
   if(!component?.availability.installed||!component.contract?.composition){fail('COMPONENT_UNAVAILABLE',`${step.component} is not an installed composition component.`);continue;}
   const candidate=candidates.find(c=>c.requestId===step.requestId&&c.component===step.component);
   if(!candidate){fail('COMPOSITION_INPUT_MISSING','The step does not bind a request in the original instruction.');continue;}
   for(const covered of candidate.coversRequestIds??[]){if(covered!==step.requestId&&used.has(covered))fail('COMPOSITION_DUPLICATE','A whole-source review overlaps an already assigned request.');used.add(covered)}
   for(const dependency of step.after??[])if(!prior.has(dependency))fail('COMPOSITION_ORDER','Dependencies must name earlier steps; cycles and forward references are not executable.');
   for(const [port,binding] of Object.entries(step.inputs??{})){
    if(port==='origin'){
     if('value' in binding&&contentHash(binding.value)===contentHash(candidate.origin)){
      const target=normalized.steps.find(s=>s.id===step.id);if(target?.inputs){delete target.inputs.origin;if(!Object.keys(target.inputs).length)delete target.inputs;}
     }else fail('COMPOSITION_ORIGIN_INVALID','The proposed origin does not exactly match the server-owned checkpoint.');
     continue;
    }
    const input=component.contract.inputs?.[port];
    if(!input||input.phase!=='start'){fail('COMPOSITION_INPUT_INVALID',`Input ${port} is not an independently bindable start port.`);continue;}
    if('value' in binding){if(!ctx.validator.validate(binding.value,input.schema).valid)fail('COMPOSITION_INPUT_TYPE',`Input ${port} does not satisfy its registered schema.`);}
    else{
     const source=prior.get(binding.step),definition=catalogue.components.find(c=>c.id===source?.component)?.outputs?.[binding.output];
     if(!source||!definition||definition.schema!==input.schema)fail('COMPOSITION_INPUT_TYPE',`Input ${port} cannot bind that output semantic layer/schema.`);
     if(!(step.after??[]).includes(binding.step))fail('COMPOSITION_ORDER','A bound output must declare its earlier producer as a dependency.');
    }
   }
   for(const [port,input] of Object.entries(component.contract.inputs??{}))if(input.phase==='start'&&input.required&&port!=='origin'&&!Object.hasOwn(step.inputs??{},port))fail('COMPOSITION_INPUT_MISSING',`Missing required start input: ${port}.`);
   if(!ctx.validator.validate(candidate.origin,component.startInputSchema!).valid)fail('COMPOSITION_INPUT_TYPE','The origin does not satisfy the native start schema.');
   const resolved:CompositionStep={id:step.id,component:step.component,requestId:step.requestId,title:component.contract.title,query:candidate.query,origin:candidate.origin,contractHash:componentContractHash(ctx,catalogue,component,surface),status:'pending',...(candidate.coversRequestIds?{coversRequestIds:candidate.coversRequestIds}:{})};
   prior.set(step.id,resolved);steps.push(resolved);
  }
  for(const candidate of candidates)if(!used.has(candidate.requestId))fail('COMPOSITION_INCOMPLETE','The composition omitted an unresolved installed-component request.');
  const expected=new Map([...(task.chatTurn?.sources??[]).map(s=>[s.recordId,s.revision] as const),...steps.flatMap(s=>(s.origin.checkpoint.originRecordRevisions??[]).map(r=>[r.record_id,r.revision] as const))]);
  if(surface==='project-details'){
   const project=await ctx.store.get(state.binding.scope!);
   if(!project||object(project.payload).kind!=='study')fail('COMPOSITION_ORIGIN_INVALID','The project is unavailable.');
  }
  const original=object(task.context.editorContext);
  for(const link of catalogue.composition.sourceLinks??[]){
   const id=original[link.contextField];if(typeof id!=='string')continue;
   const record=await ctx.store.get(id);
   if(!record||!await ctx.authorizationService.canAccess(actor,'read',record)){fail('COMPOSITION_SOURCE_DENIED','An original composition source is unavailable.');continue;}
   let value:unknown=record.payload;for(const key of link.recordPath.split('.'))value=Object.hasOwn(object(value),key)?object(value)[key]:undefined;
   if(typeof value==='string'&&!expected.has(value)){
    const target=await ctx.store.get(value),revision=target&&token(target);
    if(!target||!revision||!await ctx.authorizationService.canAccess(actor,'read',target))fail('COMPOSITION_SOURCE_DENIED','A declared linked source is unavailable.');
    else expected.set(value,revision);
   }
  }
  for(const [recordId,revision] of [...expected].sort(([a],[b])=>a.localeCompare(b))){
   const record=await ctx.store.get(recordId);
   if(!record||token(record)!==revision||!await ctx.authorizationService.canAccess(actor,'read',record))fail('COMPOSITION_SOURCE_CHANGED','An original composition source changed or is no longer readable.');
   sources.push({recordId,revision});
  }
  return {ok:true,output:{steps}};
 }});
 let compilation:CompilationResult|undefined;
 registry.register({id:'evaluate_composition',family:'validate',run:()=>{
  const bundleId=ctx.appConfig?.lab?.policyBundleId??DEFAULT_CONFIG.lab?.policyBundleId??'POL-SANDBOX',bundle=ctx.policyBundleService?.getBundle(bundleId);
  if(!bundle)diagnostics.push({code:'COMPOSITION_POLICY_MISSING',stage:'policy',severity:'error',outcome:'policy-blocked',message:'The native policy bundle is unavailable.'});
  compilation=new CompilerKernel().evaluateRequest({normalizedIntent:{domain:'conversation-composition',intentId:task.taskId,version:'1',summary:'Resolve the original instruction through native component reviews',payload:raw,requiredFacts:[]},candidateBindings:[],plan:{planId:'composition-'+task.taskId,steps,requiresOperator:true},policyProfiles:bundle?[{id:bundle.id,scope:'organization',scopeId:bundleId,settings:bundle.settings}]:[],activeScope:{organizationId:bundleId},requestedActions:[],diagnostics,provenance:{actor,sources:steps.map(step=>({kind:'system',id:step.component,detail:step.contractHash}))}});
  return {ok:true,output:compilation};
 }});
 const pipeline=await runPipeline(loadPipeline(fileURLToPath(new URL('../../../schema/registry/compile-pipelines/component-composition.yaml',import.meta.url))),registry,{});
 if(!pipeline.ok||!compilation)throw new AgentRuntimeError('The composition compiler pipeline is unavailable.',503);
 const proposed=normalized;
 return {id:task.composition?.id??'CMP-'+contentHash({taskId:task.taskId,anchor:task.turns?.filter(t=>t.mode!=='dialogue').at(-1)?.messageId??task.chatTurn?.messageId??task.requestId}),revision:(task.composition?.revision??0)+1,proposal:proposed,reviewHash:contentHash({proposal:proposed,steps,sources,policy:compilation.policy,diagnostics:compilation.diagnostics}),status:diagnostics.length?'blocked':'proposed',steps,sources,compilation,...(resumeOwner?{resumeOwner}:{})};
}

export async function verifyComposition(ctx:AppContext,state:AgentTaskState,task:RuntimeTask,options:{completed?:boolean;checkSources?:boolean}={}){
 const plan=task.composition;if(!plan||!['proposed','running',...(options.completed?['completed']:[])].includes(plan.status))throw new AgentRuntimeError('This composition is not ready for native invocation.');
 const catalogue=await discoverComponents(ctx);
 if(!plan.resumeOwner||catalogue.composition.origins?.[compositionOrigin(state,task)]!==plan.resumeOwner||!Object.hasOwn(compositionResumeOwners,plan.resumeOwner))throw new AgentRuntimeError('The original native resume owner is unavailable.',503);
 for(const step of plan.steps){
  const component=catalogue.components.find(c=>c.id===step.component);
  if(!component?.availability.installed||componentContractHash(ctx,catalogue,component,compositionOrigin(state,task))!==step.contractHash)throw new AgentRuntimeError('A component contract changed. Explicitly revise and review this journey.');
  for(const [port,ref] of Object.entries(step.result?.references??{})){
   const record=await ctx.store.get(ref.recordId),output=component.outputs?.[port],schema=output?.schema;
   if(!record||token(record)!==ref.revision||!schema||output?.recordKind!==ref.recordKind||!ctx.validator.validate(record.payload,schema).valid)throw new AgentRuntimeError('A completed composition result changed. Review its saved sources again.');
   if(!await ctx.authorizationService.canAccess(state.actor,'read',record))throw new AgentRuntimeError('Composition result access denied.',403);
  }
 }
 for(const source of options.checkSources===false?[]:plan.sources??task.chatTurn?.sources??[]){const record=await ctx.store.get(source.recordId);if(!record||token(record)!==source.revision)throw new AgentRuntimeError('The original composition sources changed.');if(!await ctx.authorizationService.canAccess(state.actor,'read',record))throw new AgentRuntimeError('Composition source access denied.',403);}
 return catalogue;
}
