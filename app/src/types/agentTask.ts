import type { AiAgentResult, AiClarificationAnswer } from './ai'
import type { ProductCompiled } from './vendorProductIntake'
import type { ApplianceEndpoint } from '../shared/api/aiThreadClient'
export type TaskReview = Pick<ProductCompiled,'draftId'|'revision'|'reviewHash'>
export type PlanCommand = 'recover'|'pause'|'resume'|'edit'|'confirm'|'cancel'
export interface AgentPlan {
  status:'active'|'paused'|'completed'|'cancelled'
  steps:Array<{title:string;status:'pending'|'running'|'waiting'|'blocked'|'failed'|'review'|'completed';messageId?:string;reason?:string}>
}
export interface TaskOwner {conversationId:string;taskId:string}
export interface TaskInteraction extends TaskOwner {actionId:string}
export interface TaskTurn extends TaskOwner {actionId?:string;expectedRevision:number;purpose:'continue'|'revise'|'new-task'}
export interface TaskChatTurn {
  capture?:{tools?:Array<{type:string;toolName:string;intent?:string}>;workPlan?:string[];examples?:Array<{id:string;title:string;revision:number;category:string}>}
  scientificIntent?: {intendedUse:keyof typeof import('../../../server/src/agent-runtime/scientificUses.json');source:'model'|'scientist';originMessageId:string}
  answers?:Array<{requestId:string;question:string;value:string}>;messageId:string;phase:'compiling'|'responded'|'failed';mode?:'dialogue'|'preview';actionId?:string;sources?:Array<{recordId:string;revision:string;placementSnapshot?:Record<string,unknown>}>;delivery?:TaskDelivery}
export interface DnaAlignmentSelection {studyId:string;alignmentRunId:string;alignmentArtifactId:string;collection:{recordId:string;label:string;revisionRef:{id:string}};url:string}
export interface SpecificitySelection {studyId:string;designId:string;decisionId:string;url:string}
export interface PrimerDesignSelection {studyId:string;regionSetId:string;decisionId:string;assayId:string;url:string}
export interface ConservationRegionsSelection {studyId:string;alignmentRunId:string;regionSetId:string;url:string}
export interface OligoComparisonSelection {studyId:string;alignmentRunId:string;comparisonRunId:string;comparisonArtifactId:string;url:string}
export interface TaskDelivery {deliveryId:string;prompt:string;answer?:AiClarificationAnswer;result:AiAgentResult;nativeSelection?:{runId:string;protocolId:string;revisionRef:{id:string}}|DnaAlignmentSelection|OligoComparisonSelection|ConservationRegionsSelection|PrimerDesignSelection|SpecificitySelection;labwareBinding?:import('./labware').LabwareProductBinding;originRecordRevisions?:Array<{record_id:string;revision:string;placementSnapshot?:Record<string,unknown>}>}
export interface WorkingAnalysisView {
 id:string;owner:string;version:number;checkpoint:number;state:'unreleased';dirty:boolean;
 configuration:Record<string,unknown>;sources:Array<{recordId:string;revision:string;fingerprint:string}>;
 jobs:Record<string,{id:string;sampleId:string;fingerprint:string;version:number;status:'queued'|'running'|'succeeded'|'failed'|'cancelled'|'interrupted';analysisRunId?:string;result?:Record<string,unknown>;error?:string}>;
 sourceFingerprints:Record<string,string>;selectedResults:Record<string,Record<string,unknown>>;desiredJobs:Record<string,string>;
}
export interface TaskAction {
  workflow?:import("../../../server/src/agent-runtime/WorkflowAdmissionTypes").WorkflowBinding
  workspaceSourceActionId?:string
  componentTransition?:{sourceActionId:string;transitionId:string;inputs:Record<string,unknown>}
  surfaceId?:string;intakeDeferred?:boolean;compositionStep?:string;compositionId?:string
  boundResult?:{type:string;references:Record<string,{recordId:string;recordKind:string;revision:string}>}
  parent?:{actionId:string;slotId:string;bindingId:string}
  revisionReturnTo?:string
  actionId:string;updatedAt?:string;revision?:number;adapterId?:string;status:'pending'|'saving'|'result-ready'|'consumed'|'cancelled'|'suspended'
  input:Record<string,unknown>;workingValues:Record<string,unknown>;review?:TaskReview;continuation?:TaskDelivery
  resolvedResult?:Record<string,unknown>
  boundInputs?:Record<string,{type:string;stage:'selected'|'saved';references:Record<string,{recordId:string;recordKind:string;revision:string}>}>
}
export interface ComponentSource {taskId:string;actionId:string;consumerActionId?:string}
export interface ComponentContext {
 source:ComponentSource&{component:string;title:string;status:TaskAction['status']}
 lifecycle:{contractHash:string|null;pendingReview:TaskReview|null;acceptedOutputs:Record<string,{status:string;value?:unknown;diagnostic?:string}>;destinations:Array<{id:string;title:string;component:string;status:string;diagnostic?:string;transitionSupported:boolean;evidenceHash:string}>}
 outputLabels:Record<string,string>;currentRoute:string;inspectionRoute:string;resumeAvailable:boolean
}
export interface AgentTaskView {
  state:{conversationId:string;revision:number;activeTaskId:string|null;binding:{endpoint:ApplianceEndpoint;threadId:string;scope?:string};tasks:Array<{taskId:string;prompt?:string;status:string;context:Record<string,unknown>;currentActionId?:string;actions:TaskAction[];agentPlan?:AgentPlan;composition?:TaskComposition;promptJourney?:TaskPromptJourney;chatTurn?:TaskChatTurn;turns?:TaskChatTurn[]}>}
  projection:{nextAfterIntake?:string;workspaceProjection?:{key:string;sessionDocument:import('../shared/session/sessionYaml').SessionDocument};componentSourceActionId?:string;journeyDefinition?:string;journey?:import('../../../server/src/journeys/types').JourneyView;creationRequests?:Array<{adapterId:string;creationIndex:number;name:string}>;route:string;originRoute:string;binding:AgentTaskView['state']['binding'];taskId:string;turnPurpose?:TaskTurn['purpose'];delivery?:{payload:TaskDelivery;mode:'dialogue'|'preview'};proposal?:TaskDelivery}
}

/** Durable multi-step plan compiled from an ordinary chat objective. Step
 * positions are derived server-side from verified native receipts only.
 * Mirrors the server agent-task-runtime $defs/promptJourney declaration. */
export interface TaskPromptJourney {
 id:string;revision:number;status:'planned'|'started'|'waiting'|'completed'|'partial'
 origin:{kind:'chatObjective';requestId:string;routeId:string;edges:Array<{id:string;from:string;to:string;title:string;bindings:Record<string,string>}>;binding:{endpoint:string;threadId:string;scope?:string};messageId:string}
 prompt:string
 steps:Array<{id:string;component:string;title:string;purpose:string;status:'expected'|'current'|'waiting'|'ready'|'completed'|'blocked';bindings?:Record<string,{step:string;output:string}>;needs?:{output:string;label:string};receipt?:{recordId:string;revision:string;recordKind:string;output:string;draftId:string};reason?:string}>
 currentStep?:string
 partial?:{requestedStep:string;reachable:string[];reason:string}
}
export interface TaskComposition {
 id:string;revision:number;reviewHash:string;status:'proposed'|'blocked'|'running'|'completed'|'rejected'|'cancelled';currentStep?:string;instruction?:string;
 steps:Array<{coversRequestIds?:string[];id:string;component?:string;requestId?:string;title:string;query:string;status:'pending'|'completed'}>;
 compilation:{diagnostics:Array<{code?:string;severity?:string;message:string}>};
}
