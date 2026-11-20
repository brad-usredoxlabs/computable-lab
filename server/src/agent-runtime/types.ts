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
export interface RuntimeAction {
  actionId: string;
  capabilityId: string;
  surfaceId: string;
  input: Record<string, unknown>;
  workingValues: Record<string, unknown>;
  review?: ReviewReference;
  status: 'pending' | 'saving' | 'result-ready' | 'consumed' | 'cancelled';
  result?: ActionResult;
  resolvedResult?: Record<string, unknown>;
  continuation?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}
export interface RuntimeTask {
  taskId: string;
  requestId: string;
  prompt: string;
  context: Record<string, unknown>;
  intent?: Record<string, unknown>;
  chatTurn?: {
    messageId: string;
    requestHash: string;
    phase: 'compiling' | 'responded' | 'failed';
    sources: Array<{recordId: string; revision: string}>;
    delivery?: {deliveryId: string; prompt: string; result: AgentResult};
  };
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
  | { type: 'request-action'; taskId: string; actionId: string; capabilityId: string; surfaceId: string; input: Record<string, unknown> }
  | { type: 'update-action'; taskId: string; actionId: string; workingValues: Record<string, unknown>; review?: ReviewReference }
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
