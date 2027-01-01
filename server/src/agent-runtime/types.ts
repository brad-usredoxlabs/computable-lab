import type {CompositionState,CompositionReturn} from './compositionTypes.js';
import type { ApplianceEndpoint } from '../ai-threads/types.js';
import type { CompiledDraft } from '../drafts/FormDraftService.js';
import type { AgentResult } from '../ai/types.js';

/** Transport shapes are defined by workflow/agent-task-runtime.schema.yaml. */
export interface ConversationBinding {
  endpoint: ApplianceEndpoint;
  threadId: string;
  scope?: string;
}
export type ReviewReference = Pick<CompiledDraft, 'draftId' | 'revision' | 'reviewHash'>;
export type ActionResult =
  | { kind: 'selection'; records: Array<{ recordId: string; revision: string }> }
  | { kind: 'accepted-draft'; review: ReviewReference }
  | { kind: 'failed'; message: string }
  | { kind: 'cancelled'; reason?: string };
export interface BoundResult {
  type: string;
  stage: 'selected' | 'saved';
  references: Record<string, {recordId:string; recordKind:string; revision:string}>;
}
export interface ParentBinding {actionId:string;slotId:string;bindingId:string}
export interface BoundTurn {conversationId:string;taskId:string;actionId?:string;expectedRevision:number;purpose:'continue'|'revise'|'new-task'}
export interface ChatTurn {
  capture?: {
    model?: string
    eventSchemaHash?: string
    workPlan?: string[]
    objectiveChecks?:Array<'answer'|'preview'|'navigation'>
    objectives?:import('./ObjectiveLoop.js').ObjectiveOutcome[]
    examples?:import('../corpus/ExampleRetrieval.js').ExampleRef[]
    plan?: import('./AgentPlan.js').AgentPlan
    tools: Array<{type:'tool_call'|'tool_result';toolName:string;intent?:string;success?:boolean;durationMs?:number}>
  }
  scientificIntent?: import('./ScientificIntent.js').ScientificIntent;
  answerBases?:import('./TaskFacts.js').AnswerBasis[];
  answers?:Array<{requestId:string;question:string;value:string}>;
  discoveryScope?:string;
  messageId:string;requestHash:string;phase:'compiling'|'responded'|'failed';
  sources:Array<{recordId:string;revision:string;placementSnapshot?:Record<string,unknown>}>;
  finishedAt?:string;
  requestId?:string;prompt?:string;purpose?:'continue'|'revise';mode?:'dialogue'|'preview';actionId?:string;
  delivery?:{deliveryId:string;prompt:string;result:AgentResult};
}
export interface RuntimeAction {
  workflow?: import("./WorkflowAdmission.js").WorkflowBinding;
  workspaceSourceActionId?:string;
  componentTransition?:{sourceActionId:string;transitionId:string;contractHash:string;evidenceHash:string;inputs:Record<string,unknown>;sources:Array<{recordId:string;revision:string}>;outputs:Record<string,import('./ComponentContinuation.js').ReusableOutput>};
  actionId: string;
  revision?: number;
  capabilityId: string;
  surfaceId: string;
  input: Record<string, unknown>;
  workingValues: Record<string, unknown>;
  review?: ReviewReference;
  status: 'pending' | 'saving' | 'result-ready' | 'consumed' | 'cancelled' | 'suspended';
  adapterId?: string;
  intakeDeferred?:boolean;
  compositionStep?:string;
  compositionId?:string;
  compositionReturn?:CompositionReturn;
  boundResult?: BoundResult;
  parent?: ParentBinding;
  /** Server-owned return point for revising a saved decision during later work. */
  revisionReturnTo?: string;
  boundInputs?: Record<string,BoundResult>;
  result?: ActionResult;
  resolvedResult?: Record<string, unknown>;
  continuation?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}
export interface RuntimeTask {
  agentPlan?: import('./AgentPlan.js').AgentPlan;
  composition?:CompositionState;
  compositionHistory?:CompositionState[];
  /** Durable journey compiled from an ordinary chat objective (server-owned). */
  promptJourney?:import('./PromptJourney.js').PromptJourneyPlan;
  taskId: string;
  requestId: string;
  prompt: string;
  context: Record<string, unknown>;
  intent?: Record<string, unknown>;
  chatTurn?: ChatTurn;
  turns?: ChatTurn[];
  status: 'active' | 'waiting' | 'ready' | 'completed' | 'cancelled';
  actions: RuntimeAction[];
  currentActionId?: string;
  createdAt: string;
  updatedAt: string;
  summary?: string;
  reason?: string;
}
export interface AgentTaskState {
  version: 1;
  conversationId: string;
  actor: string;
  binding: ConversationBinding;
  revision: number;
  activeTaskId: string | null;
  tasks: RuntimeTask[];
  createdAt: string;
  updatedAt: string;
}
export type RuntimeCommand =
  | { type: 'start-task'; requestId: string; prompt: string; context: Record<string, unknown>; intent?: Record<string, unknown> }
  | { type: 'set-intent'; taskId: string; intent: Record<string, unknown> }
  | { type: 'request-action'; taskId: string; actionId: string; capabilityId: string; surfaceId: string; input: Record<string, unknown>; parent?:ParentBinding }
  | { type: 'update-action'; taskId: string; actionId: string; workingValues: Record<string, unknown>; review?: ReviewReference }
  | { type: 'continue-review'; taskId: string; actionId: string; workingValues: Record<string, unknown> }
  | { type: 'record-result'; taskId: string; actionId: string; result: ActionResult }
  | { type: 'begin-save'; taskId: string; actionId: string }
  | { type: 'abort-save'; taskId: string; actionId: string }
  | { type: 'consume-result'; taskId: string; actionId: string }
  | { type: 'complete-task'; taskId: string; summary?: string }
  | { type: 'cancel-task'; taskId: string; reason?: string };
export interface RuntimeCommandRequest {
  commandId: string;
  expectedRevision: number;
  command: RuntimeCommand;
}
export interface RuntimeCommandResponse {
  state: AgentTaskState;
  replayed: boolean;
}
