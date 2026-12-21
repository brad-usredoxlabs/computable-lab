import type {CompilationResult} from '../compiler/types.js';
import type {JourneyCheckpointRef,AgentClarificationAnswer,EditorContext} from '../ai/types.js';
import type {BoundResult,RuntimeAction} from './types.js';
export const COMPOSITION_SCHEMA='https://computable-lab.com/schema/computable-lab/workflow/component-composition.schema.yaml';
export interface CompositionProposal {steps:Array<{id:string;component:string;requestId:string;after?:string[];inputs?:Record<string,{value:unknown}|{step:string;output:string}>}>}
export interface CompositionOrigin {checkpoint:JourneyCheckpointRef;requestId:string;doorId:string}
export interface CompositionStep {coversRequestIds?:string[];id:string;component:string;requestId:string;title:string;query:string;origin:CompositionOrigin;contractHash:string;status:'pending'|'completed';result?:BoundResult;inputRevisions?:Record<string,string>}
export interface CompositionState {id:string;revision:number;proposal:unknown;reviewHash:string;status:'proposed'|'blocked'|'running'|'completed'|'rejected'|'cancelled';currentStep?:string;steps:CompositionStep[];compilation:CompilationResult;instruction?:string;resumeOwner?:string;sources?:Array<{recordId:string;revision:string}>}
export interface CompositionRequest {actionId?:string;taskId:string;expectedRevision:number;commandId:string;proposal?:unknown;instruction?:string;reviewHash?:string}
export interface CompositionReturn {answer:AgentClarificationAnswer;context:EditorContext;delivery?:Record<string,unknown>}
export interface CompositionCandidate {coversRequestIds?:string[];component:string;requestId:string;query:string;origin:CompositionOrigin}
export type CompositionProposer=(input:{prompt:string;instruction?:string;components:unknown;candidates:CompositionCandidate[];previous?:unknown})=>Promise<unknown>;

export function actionInComposition(action:RuntimeAction,plan:CompositionState){
 if(action.compositionId)return action.compositionId===plan.id;
 const step=plan.steps.find(s=>s.id===action.compositionStep);
 return Boolean(step&&action.input.requestId===step.requestId&&(action.input.checkpoint as CompositionOrigin['checkpoint']|undefined)?.checkpointId===step.origin.checkpoint.checkpointId);
}

// A deferred review is never evidence. Both explicit ordering and typed
// inputs require actual completed predecessors, even when a step is parked.
export function readyForReview(plan:CompositionState,id:string){
 const step=(plan.proposal as CompositionProposal).steps.find(item=>item.id===id);
 if(!step)return false;
 const dependencies=[...(step.after??[]),...Object.values(step.inputs??{}).flatMap(input=>'step' in input?[input.step]:[])];
 return dependencies.every(dep=>plan.steps.some(s=>s.id===dep&&s.status==='completed'&&s.result));
}

export function independentAfterIntake(plan:CompositionState|undefined,actions:RuntimeAction[],action?:RuntimeAction){
 if(!plan||plan.status!=='running'||action?.status!=='pending'||action.parent||action.intakeDeferred||
    action.compositionStep!==plan.currentStep||!actionInComposition(action,plan)||
    !plan.steps.some(s=>s.id===plan.currentStep&&s.component==='material-acquisition'&&s.status==='pending'))return;
 return plan.steps.find(s=>s.status==='pending'&&s.id!==plan.currentStep&&readyForReview(plan,s.id)&&
    !actions.some(a=>a.compositionStep===s.id&&actionInComposition(a,plan)));
}
