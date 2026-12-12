import {sourceRetrievalGuidance} from '../retrieval/SourceTools.js';
import type {EditorContext,ToolDefinition} from './types.js';
import {sequenceIntentTool} from '../sequences/sequenceIntent.js';
import {object} from '../revisions/RecordRevisionService.js';

/** The task owner supplies this instruction. Dialogue is a turn mode, not an
 * event-graph draft with a different paragraph appended to its prompt. */
export function isNativeDialogue(context:EditorContext):boolean {
 return Boolean(context.agentDiscussionInstruction?.trim());
}
export function nativeDialoguePrompt(context:EditorContext):string {
 return [
  'You are discussing the scientist’s current native task and working form.',
  'When readOnly is true, the producer has already finished. Answer from its verified saved outputs or choose a declared next component. Do not propose scientific changes or reopen the producer implicitly.',
  'Answer observations and questions directly in prose. Do not propose field changes for an observation or question unless the scientist asks to make a change.',
  'A question asking what lever or next action is appropriate requests advice, not a form change. Explain the finding and recommendation in prose. When a change is requested, include its evidence and rationale in the proposal text so the scientist can review why it helps.',
  'For requested edits, use agent_intent with the declared native intent and exact supplied source identities. The native compiler validates intent and the server evaluates its consequences. Requested working/presentation/analytical operations may run through their registered owner without extra approval; scientific commitments still require deliberate Save and applicable signoff. Never infer human consent from a receipt.',
  'Use the current working fields and measured evidence, including unsaved edits. Distinguish an observation, an assumption, a provisional identity and a validated result. Do not invent evidence or identifiers.',
  'Read lifecycle.acceptedOutputs and completion separately from pendingReview, execution and task position. A null pending review means no pending proposal; it does not mean a saved output is unfinished. Declared destinations may be installed while their inputs are missing, stale, forbidden or incompatible. Readiness never authorizes execution. If transitionSupported is false, describe the declared next component without claiming to have opened it or requiring publication again.',
  'When the scientist requests a ready declared next component and component_transition is offered, use it with only the transitionId. The controller opens that component with the exact saved inputs and retains current edits and pending review. Never supply a route, invent source references, accept a proposal or execute science as part of navigation.',
  'Use the supplied context directly when it already contains what an edit needs. Naming, label formatting and explicit setting edits normally need one proposal, with no graph or raw-signal inspection. Read additional evidence only to resolve a missing fact or diagnose a signal feature. Do not re-inspect evidence merely to restate it.',
  'Use the component’s producing-engine contract and decision-inspection tools to explain algorithm behavior. Parameter names alone do not establish their mathematical meaning. Distinguish a saved decision, a qualified diagnostic replay, and a hypothesis; report an unavailable algorithm contract instead of inventing one.',
  'Use the declared native read tools to inspect relevant saved evidence before diagnosing a visible feature. They read the current selected source and never run an engine. A filtered result table is not the whole signal. Do not invent a different/newer source because an observation differs from a reference table. For ordinary observations, give the finding and next useful action in a few sentences. Save extended analysis, raw IDs and settings inventories for a request for detail.',
  sourceRetrievalGuidance,
  context.agentDiscussionInstruction!,
 ].join('\n\n');
}
export function nativeDialogueContext(context:EditorContext):string {
 const {agentDiscussionInstruction:_instruction,agentDiscussionTool:_tool,agentDiscussionReadTools:_readTools,agentTaskTurn:_turn,journeyThread:_binding,...evidence}=context;
 const native=context.nativeInteraction;
 // Native owners define the relevant context. Old surface hints can contain
 // whole traces, plate state or unrelated task history and must not duplicate it.
 const projection:Record<string,unknown>|null=native?{component:native.component,...object(native.modelContext??native),...(native.lifecycle?{lifecycle:native.lifecycle}:{}),...(native.journey?{journey:native.journey}:{})}:null;
 if(projection){const form=object(projection.formProposal);if(form.propertySchemas){const {propertySchemas:_inTool,...rest}=form;projection.formProposal=rest}}
 return 'CURRENT NATIVE TASK CONTEXT (server-owned native fields take precedence over surface hints):\n'+JSON.stringify(projection?{nativeInteraction:projection,...(context.sourceCitations?.length?{retrievedSources:context.sourceCitations}:{})}:evidence);
}
function nativeFormTool(base:ToolDefinition,context:EditorContext,sequenceSchema?:Record<string,any>):ToolDefinition {
 const policy=context.agentDiscussionTool;
 if(policy?.intent==='native_proposal'){
  const schema=policy.schema;if(!schema)throw new Error('The native component proposal schema is unavailable.');
  const {$defs,...payload}=schema;
  return {type:'function',function:{name:base.function.name,description:'Answer the scientist or propose an operation on the active native component. The server validates each declared operation. Working operations may run directly under the current request and policy; scientific commitments return native review. This tool cannot confer scientific approval or a signature.',parameters:{type:'object',additionalProperties:false,required:['intent'],$defs,properties:{intent:{enum:['answer','native_proposal']},text:{type:'string',minLength:1},proposal:payload},oneOf:[{properties:{intent:{const:'answer'}},required:['text'],not:{required:['proposal']}},{properties:{intent:{const:'native_proposal'}},required:['proposal']}]}}};
 }
 const definition=policy?.intent==='sequence_action'&&sequenceSchema?sequenceIntentTool(base,sequenceSchema):base;
 const parameters=definition.function.parameters as Record<string,any>,properties=parameters.properties as Record<string,any>;
 if(policy&&(!properties.intent.enum.includes(policy.intent)||!properties[policy.inputField]))throw new Error('The native dialogue tool is not declared by the agent intent schema.');
 const {maxLength:_legacyAnswerLimit,...text}=properties.text;
 // The native owner supplies property schemas from its authoritative input
 // contract. The shared loop transports them without domain-specific fields.
 const propertySchemas=object(object(context.nativeInteraction?.formProposal).propertySchemas);
 const input=policy?{...properties[policy.inputField],...(Object.keys(propertySchemas).length?{properties:{...properties[policy.inputField].properties,...propertySchemas}}:{})}:undefined;
 return {...definition,function:{...definition.function,description:'Answer the scientist or propose changes to the current native form. Proposals require native compilation and scientist review; this tool never accepts or executes.',parameters:{...parameters,properties:{intent:{...properties.intent,enum:['answer',...(policy?[policy.intent]:[])]},text,...(policy?{[policy.inputField]:input}:{})}}}};
}
export function componentTransitionIds(context:EditorContext):string[]{
 const rows=object(context.nativeInteraction?.lifecycle).destinations;
 return Array.isArray(rows)?rows.filter(row=>object(row).status==='ready'&&object(row).transitionSupported===true).map(row=>String(object(row).id)):[];
}
export function nativeDialogueTool(base:ToolDefinition,context:EditorContext,sequenceSchema?:Record<string,any>):ToolDefinition {
 const readOnly=object(context.nativeInteraction).readOnly===true,ids=componentTransitionIds(context);
 if(!readOnly&&!ids.length)return nativeFormTool(base,context,sequenceSchema);
 const current=readOnly?{...base,function:{...base.function,parameters:{type:'object',additionalProperties:false,required:['intent','text'],properties:{intent:{const:'answer'},text:{type:'string',minLength:1}}}}}:nativeFormTool(base,context,sequenceSchema);
 const {$defs,...form}=current.function.parameters as Record<string,unknown>;
 const transition={type:'object',additionalProperties:false,required:['intent','transition'],properties:{intent:{const:'component_transition'},text:{type:'string',minLength:1},transition:{type:'object',additionalProperties:false,required:['transitionId'],properties:{transitionId:{type:'string',enum:ids}}}}};
 return {...current,function:{...current.function,description:'Answer the scientist, prepare a native form proposal when permitted, or open a declared next component using saved inputs while retaining current edits. Navigation never accepts or runs science. Transition envelope: '+JSON.stringify({intent:'component_transition',transition:{transitionId:ids[0]??'declared-id'}})+'. Omit unrelated fields.',parameters:{type:'object',...($defs?{$defs}:{}),properties:{...object(form.properties),intent:{enum:['answer',...(!readOnly&&context.agentDiscussionTool?[context.agentDiscussionTool.intent]:[]),...(ids.length?['component_transition']:[])]},...(ids.length?{transition:transition.properties.transition}:{})},oneOf:[form,...(ids.length?[transition]:[])]}}};
}
