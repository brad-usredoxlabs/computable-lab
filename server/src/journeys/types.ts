/** Read models only. Native owners retain all save, execute and revision authority. */
export type Completion='absent'|'draft'|'saved';
export type Execution='idle'|'queued'|'running'|'succeeded'|'failed'|'uncertain'|'interrupted';
export type Freshness='current'|'needs-review'|'unresolved';
export interface Evidence {recordId:string;label:string;revision?:string}
export interface JourneyStep {
 id:string;label:string;description:string;status:'completed'|'current'|'waiting'|'attention'|'expected'|'cancelled';
 completion:Completion;execution:Execution;freshness:Freshness;pendingChanges:number|null;
 detail?:string;attention?:string;sources:Evidence[];canOpen:boolean;href?:string;board:string;
}
export interface JourneyView {
 id:string;definitionId:string;definitionVersion:number;title:string;status:'active'|'completed'|'cancelled';currentStepId?:string;
 lanes:Array<{id:string;label:string;parentStepId?:string;steps:JourneyStep[]}>;
}
export interface FactStep {
 id:string;component:string;verified:boolean;current:boolean;waiting:boolean;cancelled:boolean;
 execution:Execution;freshness:Freshness;pendingChanges:number|null;sources:Evidence[];canOpen:boolean;
 detail?:string;attention?:string;href?:string;
}
export interface FactSet {id:string;title:string;completed:boolean;cancelled:boolean;lanes:Array<{id:string;label:string;parentStepId?:string;steps:FactStep[]}>}
export interface JourneyContext {conversationId?:string;taskId?:string;actionId?:string;runId?:string;measurementId?:string;entryId?:string;selectedRunId?:string}
