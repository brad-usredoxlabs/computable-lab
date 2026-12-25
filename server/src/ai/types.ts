import type { projectUse } from '../agent-runtime/ScientificIntent.js';
import type { documentEvidence, DocumentEvidence } from './DocumentEvidence.js';
/**
 * Types for the AI agent orchestrator.
 *
 * These types define the inference protocol (OpenAI-compatible),
 * agent request/response shapes, and streaming event types.
 */

import type { committedChat, ChatScope } from './warm/ChatWarmup.js';
import type { decisionHistoryKey } from './surfaceDiscovery.js';
import type { ExecutionScalePlan, InstrumentApplianceJob } from '../compiler/pipeline/CompileContracts.js';
import type { AssuranceResult } from './assurance.js';
import type { DraftTermUse } from './draftTermManifest.js';

// ============================================================================
// OpenAI-compatible inference types
// ============================================================================

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  /**
   * Some OpenAI-compatible reasoning models return the assistant's usable
   * answer here when `content` is null.
   */
  reasoning?: string | null;
  reasoning_content?: string | null;
  /** Tool calls requested by the assistant. */
  tool_calls?: ToolCall[];
  /** ID of the tool call this message is responding to. */
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string; // JSON string
  };
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>; // JSON Schema
  };
}

export interface CompletionRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  tool_choice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };
  temperature?: number;
  max_tokens?: number;
  reasoning_budget_tokens?: number;
  response_format?:
    | { type: 'json_object' }
    | { type: 'json_schema'; json_schema: { name: string; schema: Record<string, unknown>; strict?: boolean } };
  /**
   * Forwarded verbatim to vLLM / OpenAI-compatible endpoints that support
   * chat-template kwargs (e.g. `{ enable_thinking: false }` on Qwen3).
   */
  chat_template_kwargs?: Record<string, unknown>;
  /**
   * Per-request override of construction-time enableThinking.
   * When set, wins over the client's construction config.
   * When undefined, construction config is used.
   */
  enableThinking?: boolean;
  /** OpenRouter unified reasoning controls; retained separately from local template options. */
  reasoning?: { enabled?: boolean; effort?: string; max_tokens?: number; exclude?: boolean };
  /**
   * llama.cpp extension: ask the server to keep this request's prompt in its
   * KV/prompt cache for prefix reuse. Ignored by other providers.
   */
  cache_prompt?: boolean;
  /**
   * llama.cpp extension: pin the request to a specific server slot. Used by
   * the prompt warmer so a warmed prefix can be slot-saved. Ignored by other
   * providers.
   */
  id_slot?: number;
  /**
   * llama.cpp (TurboQuant fork) extension: logical context identity. The
   * server binds the key to the slot that processed it and routes later
   * requests with the same key back to that slot, so a background-warmed
   * prefix is found deterministically instead of relying on LRU/similarity
   * slot selection. Ignored by other providers.
   */
  cache_key?: string;
}

/**
 * llama.cpp per-request timing block, returned on OpenAI-compatible
 * responses. `cache_n` is the number of prompt tokens served from the KV /
 * prompt cache — the observable signal that prefix warming worked.
 */
export interface LlamaTimings {
  prompt_n?: number;
  cache_n?: number;
  prompt_ms?: number;
  prompt_per_second?: number;
  predicted_n?: number;
  predicted_ms?: number;
  predicted_per_second?: number;
}

export interface CompletionResponse {
  id: string;
  choices: Array<{
    index: number;
    message: ChatMessage;
    finish_reason: 'stop' | 'tool_calls' | 'length';
  }>;
  usage?: {
    prompt_tokens: number;
    prompt_tokens_details?: {cached_tokens?:number};
    completion_tokens: number;
    total_tokens: number;
  };
  /** Present on llama.cpp servers; absent elsewhere. */
  timings?: LlamaTimings;
  /** Present when the inference client relaxed a forced tool_choice to 'auto' (Qwen thinking incompatibility or provider 400 rejection); absent otherwise. */
  toolChoiceDowngraded?: { reason: 'qwen-thinking' | 'provider-400-tool-choice'; model: string };
}

export interface StreamChunk {
  id: string;
  usage?: CompletionResponse['usage'];
  choices: Array<{
    index: number;
    delta: Partial<ChatMessage>;
    finish_reason: 'stop' | 'tool_calls' | 'length' | null;
  }>;
  /** llama.cpp attaches timings to the final stream chunk. */
  timings?: LlamaTimings;
}

// ============================================================================
// Tool execution
// ============================================================================

export interface ToolExecutionResult {
  success: boolean;
  /** JSON string of tool result. */
  content: string;
  durationMs: number;
}

// ============================================================================
// Mention resolution types
// ============================================================================

export interface ResolvedMention {
  raw: string;                              // the original [[...]] token
  kind: 'material-spec' | 'aliquot' | 'material' | 'material-instance' | 'vendor-product' | 'labware' | 'equipment' | 'selection';
  id: string;
  label: string;
  resolved?: Record<string, unknown>;       // entity data, if lookup succeeded
  error?: string;                            // if lookup failed
}

export interface ResolveMentionDeps {
  fetchMaterialSpec?: (id: string) => Promise<Record<string, unknown> | null>;
  fetchAliquot?: (id: string) => Promise<Record<string, unknown> | null>;
  fetchMaterial?: (id: string) => Promise<Record<string, unknown> | null>;
  fetchLabware?: (id: string) => Promise<Record<string, unknown> | null>;
  fetchEquipment?: (id: string) => Promise<Record<string, unknown> | null>;
  fetchProtocol?: (id: string) => Promise<Record<string, unknown> | null>;
  fetchGraphComponent?: (id: string) => Promise<Record<string, unknown> | null>;
  searchLabwareByHint?: (hint: string) => Promise<Array<{ recordId: string; title: string }>>;
  // L2-P1-ABSENCE-PROBE-TIERS-1 (u1probe): the DEFINITION tier of the two-tier
  // absence probe. The empty-turn absence probe (clarifications.ts
  // emptyTurnAbsenceRequests) must probe BOTH tiers before asserting absence:
  // the record tier (searchLabwareByHint, kind:'labware' = held stock) and the
  // definition tier (this, kind:'labware-definition' display names = what the
  // lab knows). Optional — callers without it keep the single-tier behavior.
  // Placed beside the record-tier slot on ResolveMentionDeps (the orchestrator
  // deps type AgentOrchestratorDeps extends this), the same seam the two
  // absence call sites already read searchLabwareByHint from.
  searchLabwareDefinitionsByHint?: (hint: string) => Promise<Array<{ recordId: string; title: string }>>;
}

// ============================================================================
// Agent request / response
// ============================================================================

export interface AgentRequest {
  chatThinkingLevel?: string;
  /** Direct SSE sink, deliberately separate from recorded agent events. */
  onPromptInspection?: import('./promptInspection.js').PromptSink;
  onLocalModelOutput?: (fragment: string) => void;
  /** A server-owned native owner's read capability; never taken from an HTTP body. */
  nativeReadTool?:import('./NativeReadTools.js').NativeReadTools['execute'];
  /** The user's natural-language instruction. */
  prompt: string;
  /** Recent conversational turns prior to the current prompt. */
  history?: ConversationHistoryMessage[];
  /** Current editor context (from browser). */
  context: EditorContext;
  /** Which UI surface is making the request (determines system prompt). */
  surface?: import('./systemPrompt.js').AiSurface;
  /** Optional tool name filter — when set, only these tools are offered to the LLM. */
  toolFilter?: readonly string[];
  /** Optional callback for streaming intermediate events. */
  onEvent?: (event: AgentEvent) => void;
  /** Optional file attachments to be processed by the pipeline. */
  attachments?: FileAttachment[];
  /** Per-request override to enable thinking mode on the inference client. */
  enableThinking?: boolean;
  /**
   * When true, force the LLM fallback to finish by calling
   * compile_event_graph_draft instead of allowing a plain-text stop.
   */
  forceDraftTool?: boolean;
  /**
   * When true, run only the deterministic portion of the chatbot-compile
   * pipeline: skip the LLM-backed `ai_precompile` pass and never fall through
   * to the LLM agent loop. Required when no LLM is configured.
   */
  deterministicOnly?: boolean;
  /**
   * Answers to structured clarification requests from a previous turn.
   * The orchestrator injects them as grounded context for the next compile.
   */
  clarificationAnswers?: AgentClarificationAnswer[];
  /**
   * PB-CH-8 — the RESOLVED request user for this turn (OQ1 ruling:
   * `LocalIdentityService.resolveRequestUser` — session token first, then
   * header; inactive users refused). The assist handler resolves it BEFORE
   * calling run(); a `query_workstate_history` turn with no resolved actor is
   * REFUSED by the ledger (never the raw-header 'default' fallback — the
   * session route's main.yaml path keeps that fallback, the ledger does not).
   */
  ledgerActor?: string | null;
}

/**
 * A file attachment to be processed by the extraction pipeline.
 */
export interface FileAttachment {
  name: string;
  mime_type: string;
  content: string | Buffer;
}

export interface ConversationHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ProtocolCandidateEvidenceAnchor {
  pageNumber?: number;
  snippet?: string;
  context?: string;
  sectionId?: string;
  stepNumber?: number;
}

export interface ProtocolCandidateItemSummary {
  label: string;
  role?: string;
  normalizedId?: string;
  notes?: string[];
  evidence?: ProtocolCandidateEvidenceAnchor[];
  confidence?: number;
}

export interface ProtocolCandidateStepSummary {
  stepNumber?: number;
  title?: string;
  text: string;
  materials?: string[];
  labware?: string[];
  equipment?: string[];
  notes?: string[];
  evidence?: ProtocolCandidateEvidenceAnchor[];
  confidence?: number;
  uncertainty?: 'ambiguous' | 'inferred' | 'unresolved' | 'table-derived';
}

export interface ProtocolCandidateSummary {
  kind: 'vendor-protocol-candidate';
  title: string;
  scope?: string;
  source?: {
    documentId?: string;
    vendor?: string;
    title?: string;
    url?: string;
    sha256?: string;
  };
  materials?: ProtocolCandidateItemSummary[];
  labware?: ProtocolCandidateItemSummary[];
  equipment?: ProtocolCandidateItemSummary[];
  steps?: ProtocolCandidateStepSummary[];
  diagnostics?: Array<{
    code: string;
    severity: 'info' | 'warning' | 'error';
    message: string;
    evidence?: ProtocolCandidateEvidenceAnchor[];
  }>;
}

export interface SourcePdfSummary {
  artifactPath?: string;
  url?: string;
  title?: string;
  vendor?: string;
  sha256?: string;
}

export interface CurrentPreviewDraft {
  events: Array<Record<string, unknown>>;
  labwareRequirements: AgentLabwareRequirement[];
  labwareAdditions: AgentLabwareAddition[];
  ontologyBindings?: DraftOntologyBinding[];
  sourcePrompt?: string;
  sourceSkips?: string[];
}

export interface DraftRevisionEntry {
  prompt: string;
  createdAt: string;
}

export interface DraftRevisionContext {
  currentPreviewDraft: CurrentPreviewDraft;
  revisionHistory?: DraftRevisionEntry[];
}

export type GraphLemurRevisionEntry = DraftRevisionEntry;

export interface GraphLemurContext {
  sourceProtocolCandidate?: ProtocolCandidateSummary;
  sourcePdf?: SourcePdfSummary;
  /** User's implementation notes for adapting the vendor protocol. */
  implementationContext?: string;
  currentPreviewDraft?: CurrentPreviewDraft;
  revisionHistory?: GraphLemurRevisionEntry[];
  revisionMode?: boolean;
}

/** One step of an attached protocol, condensed for the prompt (PROTO-AI-6). */
export interface AttachedProtocolStep {
  stepId: string;
  ordinal: number;
  label: string;
  /** Step kind (base ProtocolStep kinds); absent when the client could not resolve it. */
  kind?: string;
}

/** Declared labware role of an attached protocol (mirror of LabwareRole). */
export interface AttachedProtocolLabwareRole {
  roleId: string;
  description?: string;
  expectedLabwareKinds?: string[];
}

/** Declared instrument role of an attached protocol (mirror of InstrumentRole). */
export interface AttachedProtocolInstrumentRole {
  roleId: string;
  description?: string;
  allowedInstrumentIds?: string[];
}

/**
 * The protocol ATTACHED to the editor (run → plannedRunRef → protocolRef),
 * resolved app-side into a compact ground-truth payload (PROTO-AI-6). When
 * present, the system prompt carries the ATTACHED PROTOCOL context block AND
 * the protocol_edit instruction section; when absent, NEITHER renders.
 * `sha` is the record's current content sha — the staleness anchor for
 * expectedSha at proposal-apply time.
 */
export interface AttachedProtocolContext {
  recordId: string;
  readOnly?: boolean;
  revisionRef?: {id:string};
  sourceContext?: {recordId:string; revisionRef?:{id:string}; text:string};
  sha?: string;
  steps: AttachedProtocolStep[];
  procedures?: Array<{parentStepId:string; recordId:string; revisionRef:{id:string}; title:string; steps:AttachedProtocolStep[]}>;
  labwareRoles?: AttachedProtocolLabwareRole[];
  instrumentRoles?: AttachedProtocolInstrumentRole[];
}

export interface ActiveDeckScope {
  locked?: boolean;
  runId?: string;
  platformId: string;
  variantId: string;
  allowedSurfaces: Array<'slot' | 'lawn'>;
  allowedSlots: string[];
  existingLabwareIds?: string[]
  /** Legacy inventory snapshot, never a placement constraint. */
  allowedLabwareIds?: string[];
  focusedLabwareId?: string;
}

export interface MaterialJourneyReturn {
  checkpoint: JourneyCheckpointRef;
  materialId: string; materialRevision: string;
  productId?: string; productRevision?: string;
  formulation?: {specId:string;specRevision:string;recipeId:string;recipeRevision:string};
  preparation?: {specId: string; specRevision: string; recipeId: string; recipeRevision: string; instanceId: string; instanceRevision: string; derivationId: string; derivationRevision: string}
}

export interface EditorContext {
  activeTabKind?: string;
  draftDeck?: unknown;
  deckInspection?: unknown;
  intendedUse?: string;
  [projectUse]?: { onDeck?:boolean; graphFallback?:import('./graphFallback.js').GraphFallback; planning?:import('../agent-runtime/ObjectiveLoop.js').ObjectivePrompt; examples?:()=>Promise<string>; projectId?:string; preview?:true; inspection?:ReturnType<typeof import('../agent-runtime/editorInspection.js').draftInspection>; priorDesign?:import('../cll/chat.js').CllDesign; priorDraft?:string; draftObservation?:string; answerTurns?: import('./reconcileDraftQuantities.js').AnswerTurns; current?: import('../agent-runtime/ScientificIntent.js').ScientificIntent };
  [documentEvidence]?: DocumentEvidence;
  [committedChat]?: ChatScope;
  /** Registry decisions from prior delivered turns in this actor's conversation. */
  [decisionHistoryKey]?: import('./surfaceDiscovery.js').SurfaceDecision[];
  /** Server-resolved prior citations; browser-supplied values are replaced. */
  sourceCitations?:import('../retrieval/types.js').ResolvedCitationReference[];
  recordFacets?:Record<string,unknown>[];
  agentTaskTurn?: import('../agent-runtime/types.js').BoundTurn;
  agentDiscussionInstruction?:string;
  agentDiscussionTool?:{intent:string;inputField:string;schema?:Record<string,any>};
  agentDiscussionReadTools?:ToolDefinition[];
  nativeInteraction?:Record<string,unknown>
  runExecution?:Record<string,unknown>
  protocolLibrary?:Record<string,unknown>;
  materialReturn?: MaterialJourneyReturn;
  recordReturn?: {checkpoint:JourneyCheckpointRef;recordId:string;recordKind:string;revision:string};
  journeyThread?: { threadId: string; endpoint: string; scope?: string; messageId: string; originRoute: string; messageMetadata?: Record<string, unknown> };
  journeyReturn?: { checkpoint?: JourneyCheckpointRef; productId: string; productRevision: string; definitionId: string; definitionRevision: string; creationRequest?: string };
  /** Current labware definitions. */
  labwares: LabwareSummary[];
  /**
   * L2-FREEFORM-1 H4 (OQ4 ruling): the conversation's per-requestId ask
   * ledger from the PREVIOUS done result (result.loopAskCounts) — the
   * fold-free re-extraction seam. A non-1:1 clarification answer drop
   * consumes the held intent and re-extracts (zero model calls); without
   * this wire channel the occurrence count would reset there and a
   * paraphrase loop could never flip. Absent on every context that carries
   * no prior ledger (exactOptionalPropertyTypes: key ABSENT, never
   * undefined).
   */
  loopAskCounts?: Record<string, number>;
  /** Current event summary — string from frontend, or structured object. */
  eventSummary: string | {
    totalEvents: number;
    recentEvents: EventSummary[];
  };
  /** Currently selected wells — string[] from frontend, or structured object. */
  selectedWells?: string[] | { labwareId: string; wells: string[] };
  /** Explicit source-pane selection from the editor. */
  sourceSelection?: {
    labwareId: string;
    labwareName: string;
    wells: string[];
  };
  /** Explicit target-pane selection from the editor. */
  targetSelection?: {
    labwareId: string;
    labwareName: string;
    wells: string[];
  };
  /** Compact derived well-state snapshot for selected or recently referenced wells. */
  wellStateSnapshot?: Array<{
    labwareId: string;
    labwareName: string;
    wellId: string;
    totalVolume_uL: number;
    materials: Array<{
      label: string;
      volume_uL?: number;
      concentration?: {
        value: number;
        unit: string;
        basis?: string;
      };
      concentrationUnknown?: boolean;
      count?: number;
      materialSpecRefId?: string;
      aliquotRefId?: string;
      materialInstanceRefId?: string;
      vendorProductRefId?: string;
    }>;
    lastEventId?: string;
    eventCount: number;
    harvested: boolean;
  }>;
  /** Active vocabulary pack ID. */
  vocabPackId: string;
  /** Available verbs — string[] from frontend, or VerbSummary[]. */
  availableVerbs: (string | VerbSummary)[];
  /** Structured prompt mentions resolved client-side from slash commands. */
  mentions?: PromptMention[];
  /** Active deck/workflow platform. */
  deckPlatform?: string;
  /** Active deck variant. */
  deckVariant?: string;
  /** Current deck placements. */
  deckPlacements?: DeckPlacementSummary[];
  /** Hard scope for AI/compiler drafting on a run-locked deck layout. */
  activeDeckScope?: ActiveDeckScope;
  /** Whether the editor is in manual pipetting mode. */
  manualPipettingMode?: boolean;
  /** Lab-level material tracking behavior. */
  materialTracking?: {
    mode: 'relaxed' | 'tracked';
    allowAdHocEventInstances: boolean;
  };
  /** Active ghost-preview draft being revised by the current prompt. */
  draftRevision?: DraftRevisionContext;
  /** The run this event graph is attached to (if any). */
  runId?: string;
  /** The event graph record ID (if saved). */
  eventGraphId?: string;
  /** GraphLemur protocol-source and iterative-preview revision context. */
  graphLemur?: GraphLemurContext;
  /**
   * Protocol-planning step context: the current step + user-highlighted
   * subsection, so the AI adapts/ghosts THAT step (past steps dimmed).
   */
  protocolStepContext?: {
    stepId: string;
    stepLabel: string;
    highlightedSection: string;
    selectedText?: string;
  };
  /**
   * PB-CH-4 — the structured WORKING FOCUS: the step the ChatContextHeader
   * shows (ProtocolSelectionContext.focusedStep, display-only until now).
   * Rides the request TOP-LEVEL (like protocolStepContext, which it must NOT
   * be merged into — protocolStepContext ghosts the deck; workingFocus names
   * what the user means by "the step I'm looking at"). Rendered as the
   * WORKING FOCUS prompt block ONLY when present.
   */
  workingFocus?: {
    protocolId: string;
    stepId: string;
    label: string;
    ordinal?: number;
  };
  /**
   * The protocol ATTACHED to this editor chat (resolved app-side). Present →
   * the prompt carries a compact ground-truth context block (identity + steps
   * + declared roles) and the protocol_edit instruction section; absent →
   * neither renders (PROTO-AI-6).
   */
  attachedProtocol?: AttachedProtocolContext;
  /**
   * Plate-setting sections declared on the run's local protocol (labwares /
   * equipment / materials rows: { role, description?, ref? }). Read-only
   * context for step localization: the model binds step role references
   * against these already-declared bindings instead of inventing them.
   */
  localProtocolSetup?: {
    labwares?: Array<Record<string, unknown>>;
    equipment?: Array<Record<string, unknown>>;
    materials?: Array<Record<string, unknown>>;
  };
}

export interface LabwareSummary {
  labwareId: string;
  labwareType: string;
  name: string;
  /** Grid addressing — may be a structured object or flat rows/columns. */
  addressing?: {
    type?: 'grid' | 'linear' | 'single';
    linearLabels?: string[];
    rowLabels?: string[];
    columnLabels?: string[];
    rows?: string[] | number;
    columns?: string[] | number;
  };
  rows?: number;
  columns?: number;
  wellIds?: string[];
  definitionId?: string;
  maxVolumeUl?: number;
  layoutFamily?: string;
}

export interface DeckPlacementSummary {
  slotId: string;
  labwareId?: string;
  moduleId?: string;
}

export interface PromptMention {
  type: 'material' | 'labware' | 'selection';
  entityKind?: 'material' | 'material-spec' | 'aliquot';
  selectionKind?: 'source' | 'target';
  id?: string;
  label: string;
  labwareId?: string;
  wells?: string[];
}

export interface EventSummary {
  eventId: string;
  event_type: string;
  verb: string;
  targetWells?: string[];
  materialLabel?: string;
}

export interface VerbSummary {
  verb: string;
  eventKind: 'primitive' | 'macro';
  description?: string;
}

export interface AgentClarificationOption {
  id: string;
  label: string;
  snippet?: string;
  source?: string;
  score?: number;
  ref?: Record<string, unknown>;
}

export type AgentClarificationKind =
  | 'material'
  | 'aliquot'
  | 'labware'
  | 'equipment'
  | 'vendor-product'
  | 'ontology'
  | 'parameter'
  | 'well-selection'
  | 'sequence'
  | 'general';

export type AgentClarificationMenuProvider = '/m' | '/l' | '/e' | 'choice';

export interface AgentClarification {
  id?: string;
  prompt: string;
  entityType: string;
  options: AgentClarificationOption[];
  menuProvider?: AgentClarificationMenuProvider;
  query?: string;
  roleId?: string;
  slot?: string;
  snippet?: string;
  allowCreateLocal?: boolean;
}

export interface JourneyCheckpointRef {
  checkpointId: string;
  threadId: string;
  endpoint: string;
  scope?: string;
  originRecordRevisions?: Array<{ record_id: string; revision: string }>;
}

export interface AgentClarificationRequest {
  protocolFormulationName?: string
  inspectionChoice?: 'sourceMap' | 'plate'
  cllDecision?: {
    revision: string
    field: string
    role?: string
    expected?: string
    suggestions?: string[]
    existingTarget?: { slot: string; expected: 'text' | 'labware' }
    deckNames?: string[]
    labwareLabel?: boolean
    label?: string
    group?: 'cells' | 'requirements'
    error?: string
  }
  /** Issued by the controller to resolve a conflicting answer. */
  conflictWithTurn?: string;
  pendingCheckpoint?: JourneyCheckpointRef;
  id: string;
  kind: AgentClarificationKind;
  prompt: string;
  /**
   * WHO authored this question. `harness` = the system (the material gate, the
   * layer follow-up); `model` = the draft tool. The harness's own cards are
   * authoritative and must never be filtered out by a rule aimed at the model —
   * doing so held the draft AND deleted the question, leaving the biologist with
   * nothing (observed live 2026-09-20: "success=true events=0", no card, no ghost).
   */
  origin?: 'harness' | 'model';
  entityType?: string;
  menuProvider: AgentClarificationMenuProvider;
  query?: string;
  roleId?: string;
  slot?: string;
  snippet?: string;
  sourceSpan?: { start?: number; end?: number };
  options: AgentClarificationOption[];
  allowCreateLocal?: boolean;
  /**
   * L2-NOUN-CREATION-JOURNEY-1 (unit u1journey): the DECLARED creation journey
   * an unbound MATERIAL noun is created through. The door list is projected
   * from config/journey/declarations/noun-create.yaml by
   * compiler/journey/journeyDeclarationDoors.ts and rides the clarification
   * verbatim (the card renders these ids/surfaces — it coins none).
   */
  journey?: import('../compiler/resolution/types.js').ClarificationJourneyFact;
  /**
   * Which material LAYER this question is about. The answer's options must be
   * drawn from that layer only — offering a bare concept beside a formulation and
   * an instance (the old flat /m menu) left the biologist guessing which kind of
   * thing they were choosing. Set by the gate, consumed by the picker.
   */
  materialLayer?: 'material' | 'material-spec' | 'material-instance' | 'aliquot' | 'vendor-product';
  /**
   * SHORTHAND-CHAT: the VERBATIM ScientistIntentUnresolvedFact this card maps —
   * a PURE structural map (label/reason/candidates/actionLocation ride through
   * untouched; the server mints no labels, confidences, or ids beyond the join
   * id `unresolved-<index+1>`, mirroring the 422 verbatim rule at
   * IntentCompileFromPromptHandlers.ts:274-287). The 422 round-trip test and
   * the chat see the SAME facts; the answer-fold keys off this fact's
   * actionLocation.
   */
  unresolvedFact?: import('../compiler/scientistIntent/types.js').ScientistIntentUnresolvedFact;
  /**
   * L2-CLARIFY-TARGET-1 (Change 2): the ASSUMED-VALUE control the CARD renders
   * for a declared quantity/wells slot, sourced from the assumed-value DATA
   * (config/drafting/shorthand-drafting.yaml `assumedValues:`), never a
   * TypeScript literal. A `quantity` arm carries the declared number the
   * scientist approves or edits (`value` is the assumption's value; the
   * scientist's APPROVED number — never the assumed one — is what travels on
   * the answer's `ref`). A `wells` arm carries the declared target-slot
   * question. STAMPED only when the DATA declares the slot; a fact with no
   * declaration gets NO `clarifyControl` key (exactOptionalPropertyTypes: the
   * key is ABSENT via a conditional spread, never `undefined` — bait 5).
   */
  clarifyControl?:
    | { kind: 'quantity'; label: string; value: number; unit: string; source: string; question: string }
    | { kind: 'wells'; question: string };
  /**
   * L2-P1-CREATE-DOOR-1 (unit absdoor): a DECLARED ABSENCE — set (via
   * conditional spread, the key ABSENT and never `absence: undefined`) when a
   * binding blocker named a noun this lab's records do not hold and offered no
   * candidates: a NAMED unresolved slot (context §2.7), not an empty option
   * list. `reason` is ONE server-side phrase matching the shipped slash-menu
   * diagnostic (resolvers.ts:568, "Not in this lab's records") — the card
   * renders the server's words verbatim; it never composes a second one.
   */
  absence?: { mention: string; reason: string };
}

export interface AgentClarificationAnswer {
  /** Source message ID of a confirmed value explicitly being replaced. */
  supersedes?: string
  requestId: string;
  optionId?: string;
  label?: string;
  value?: string;
  mentionToken?: string;
  ref?: Record<string, unknown>;
}


export interface AgentLabwareRequirement {
  classCurie: string;
  handle?: string;
  reason?: string;
  deckSlot?: string;
  constraints?: string[];
  specificity?: 'generic' | 'constrained' | 'concrete';
  tubeVolumeClass?: '1.5ml' | '2ml' | '5ml' | '15ml' | '50ml';
  rows?: number;
  columns?: number;
}

export interface AgentLabwareAddition {
  recordId: string;
  reason?: string;
  deckSlot?: string;
}

/**
 * Bench equipment requested by the model (plan 2026-09-19_130430, Phase 4).
 * Equipment is NOT labware: no wells, no addressing, never a deck slot.
 * `recordId` (an `EQP-` id) is records-first; `classCurie` is `equipment:<kind>`
 * for a generic kind or an `EQC-` id for a specific evidenced model. `settings`
 * are keyed by the class's `settingsDefinition`.
 */
export type AgentRecordCreationKind = 'equipment' | 'material' | 'labware';

/**
 * A record the draft wants AUTHORED — the add, as opposed to placing something that
 * already exists. One shape for all three kinds: the ACT is the same (the lab does
 * not have this yet; author it, draft-first), only the kind-specific facts differ.
 *
 * Nothing is written on emission. The user reviews the proposal, and Accept is what
 * materializes it — with a records-first duplicate check, because "create" must never
 * quietly become "create a second copy".
 */
export interface AgentRecordCreation {
  kind: AgentRecordCreationKind;
  /** The name as the lab/user says it. */
  name: string;
  handle?: string;
  /** equipment: `equipment:<kind>` for a GENERIC kind — only when the user spoke generically. */
  classKind?: string;
  /** equipment: an `EQC-` class record that already exists locally (records-first). */
  classRecordId?: string;
  /** material: an ontology id when it IS a known chemical/cell line. */
  curie?: string;
  /** material: chemical | cell_line | organism | reagent | other. */
  domain?: string;
  /** labware: plate | deepwell | reservoir | tube | tiprack | rack. */
  labwareType?: string;
  /** labware: the well layout, when it is known. */
  format?: { rows?: number; cols?: number; wellCount?: number };
  /** equipment: values stated by the source, keyed by the class settingsDefinition. */
  settings?: Record<string, unknown>;
  /** Attribution: "user-description" | "exa:<url>" | "record:<id>". */
  source?: string;
  reason?: string;
}

/**
 * Put what was just created (or an existing record) on the bench, in the SAME turn.
 * Explicit on purpose: creating a record and placing it are two decisions, so the
 * placement is asked for by name rather than being a side effect of creating.
 */
export interface AgentAlsoPlace {
  surface?: 'lawn' | 'slot';
  slotId?: string;
}

export interface AgentEquipmentRequirement {
  recordId?: string;
  classCurie?: string;
  handle?: string;
  reason?: string;
  settings?: Record<string, unknown>;
  /** Attribution: user description, Exa search, existing record… */
  source?: string;
}

export interface AgentResult {
  procedureSource?: {sourceId:string; sourceToken:string; title:string}
  workingLink?: {role:'protocol'|'formulation';runId:string;sourceId:string;sourceToken:string}
  procedureDraft?: {runId:string; sourceId:string; sourceToken:string}
  cllDesign?: import('../cll/chat.js').CllDesign;
  /** Diagnostic evidence only. Never a compiled proposal. */
  derivations?: import('./compilerFeedback.js').Derivation[];
  shorthandRejections?: import('./shorthandRepair.js').RejectedDraft[];
  planTitles?: string[];
  requirementsReview?:import('../compiler/scientistIntent/previewRequirements.js').RequirementsReview;
  reasoningIntent?: { fields: unknown; model: string };
  inquiryProposal?: import('../knowledge/InquiryProposal.js').ChatProposal;
  surfaceDecisions?: import('./surfaceDiscovery.js').SurfaceDecision[];
  /** Exact actor-authorized references retained with this delivery, without source excerpts. */
  sourceCitations?:import('../retrieval/types.js').ChatCitation[];
  componentTransition?:{transitionId:string};
  /** Server-owned marker that the fast journey lookup resolved a declared route
   * for this ordinary chat objective. ChatTaskService persists the durable plan
   * from the registry; the marker itself authorizes no navigation or science.
   * `model` names the planner model identity when the route selection came from
   * a configured model; it is absent on seeded or stub paths, never fabricated. */
  promptJourney?:{routeId:string;mode:'start'|'describe';entry:string;destinations:string[];model?:string};
  /** Unaccepted proposal for the server-bound native component. The task
   * controller validates/compiles it; no client action is authorized by it. */
  nativeProposal?: Record<string,unknown>;
  workstateProposal?: Record<string,unknown>;
  gcReviewProposal?: Record<string,unknown>;
  runExecutionProposal?: Record<string,unknown>;
  protocolMethodProposal?: Record<string,unknown>;
  sequenceProposal?: Record<string, unknown>;
  /** Whether the agent completed successfully. */
  success: boolean;
  /** The proposed events to preview in the editor. */
  events?: PlateEventProposal[];
  /** Human-readable notes from the agent. */
  notes?: string[];
  /** Ontology terms resolved but not yet in the local library. */
  unresolvedRefs?: OntologyRefProposal[];
  /** Error message if the agent failed. */
  error?: string;
  /** If the agent needs more information from the user. */
  clarificationNeeded?: string;
  /**
   * L2-FREEFORM-1 H5 (OQ3 ruling): the STRUCTURAL deliverable marker for a
   * doc-discussion prose answer. A doc-discussion turn (an attached-file
   * question) answers in plain prose by design — zero events, zero cards —
   * and its ONLY deliverable channel is `clarificationNeeded` (the prose
   * body). Without a marker the result is indistinguishable from a silent
   * empty draft at the wire, and the client's draftEmptiness wall
   * FALSE-FIRES on a legitimate paragraph of answer. The marker rides ONLY
   * on a doc-discussion SUCCESS result with non-empty prose (the empty
   * answer keeps the honest error and never rides the marker) — a data-
   * shaped boolean, no surface/turn-kind branch in the wall (repo rule #1).
   * Absent (never undefined) on every other turn.
   */
  proseDeliverable?: boolean;
  /** Structured clarification request with options. */
  clarification?: AgentClarification;
  /** Structured clarification requests for menu-backed follow-up. */
  clarificationRequests?: AgentClarificationRequest[];
  /** Proposed concrete labware additions to apply before events. */
  labwareAdditions?: AgentLabwareAddition[];
  /** Proposed generic/constrained labware requirements to ghost before concrete binding. */
  labwareRequirements?: AgentLabwareRequirement[];
  /**
   * REVISE-GHOST-1 fix3 (gate Defect 1): the compile's resolved placement
   * offers — labware hints the frozen pipeline bound against REAL inventory
   * records (terminalArtifacts.resolvedLabwares, capped by
   * config/drafting/deck-review.yaml). The client ghosts a PLACEMENT of the
   * EXISTING record from this channel (draftPreview's resolved arm); without
   * it a resolved draft mounts events but zero placements. Absent-or-value
   * via conditional spread (exactOptionalPropertyTypes).
   */
  resolvedLabwares?: Array<{ hint?: string; recordId: string; title?: string }>;
  /** Bench equipment the draft wants on the bench (never a deck slot). */
  equipmentRequirements?: AgentEquipmentRequirement[];
  /**
   * L2-FREEFORM-1 H1: unbound labware refs — the events whose raw scientist
   * label the binder REFUSED (ambiguous deck name or unmatched), reported
   * LOUDLY. The binder DROPS these events from `events` (they never ride
   * through with a raw label); this channel + the clarification cards name
   * the label + candidate deck ids so the scientist can disambiguate. The
   * complete-path mapper ships it ONLY when something unbound (conditional
   * spread, exactOptionalPropertyTypes); a no-unbound result ships NO key.
   */
  unboundRefs?: Array<{
    eventId?: string;
    label: string;
    candidates: string[];
    reason: 'ambiguous' | 'unmatched';
  }>;
  /** Records the draft wants CREATED (the add; nothing is written until Accept). */
  recordCreations?: AgentRecordCreation[];
  /**
   * L2-FREEFORM-1 H4 (OQ4 ruling): the per-requestId clarification ask ledger
   * (the N=1 occurrence counter for the requestId-identity loop detector —
   * the `looped` flag flips on the SECOND occurrence of a content-keyed
   * factRequestId, paraphrase or not; clarificationLoopAsk.ts). Rides the
   * done result so the occurrence state SURVIVES a fold-free re-extraction
   * (a non-1:1 answer drop re-extracts and the model re-asks: the hold is
   * consumed, and without this the count would reset and the loop could
   * never flip). Plain Record (JSON-safe, wire-shaped); absent on every
   * turn that asked nothing (conditional spread, exactOptionalPropertyTypes).
   */
  loopAskCounts?: Record<string, number>;
  /** Place the created record on the bench in the same turn (explicit, never implied). */
  alsoPlace?: AgentAlsoPlace;
  /** Token usage for observability. */
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    turns: number;
    toolCalls: number;
  };
  /** Suggested follow-up compile jobs from the pipeline (spec-039). */
  downstreamQueue?: Array<{ kind: string; description?: string; params?: Record<string, unknown> }>;
  /** Deterministic execution scaling handoff for bench/robot lowering. */
  executionScalePlan?: ExecutionScalePlan;
  /** Appliance active-control jobs derived from instrument run files. */
  instrumentApplianceJobs?: InstrumentApplianceJob[];
  /** Ontology terms bound during draft compile; draftOnly entries materialize on human accept. */
  ontologyBindings?: DraftOntologyBinding[];
  /**
   * What each term in this draft matched, for the review dialogue's term panel:
   * a local record, an ontology term, a vendor item, or something the lab does not
   * have yet. Classified once, server-side (draftTermManifest) — the client never
   * re-derives it.
   */
  termManifest?: DraftTermUse[];
  /** Deck layout switch requested via agent_intent (intent: deck_layout). The
   *  client applies this to the live editor; nothing is drafted. */
  deckLayout?: { platformId: string; variantId: string };
  /**
   * SHORTHAND-CHAT (intent: event_shorthand): the scientist-intent shorthand
   * document the model emitted, carried VERBATIM — byte-identical to what the
   * deterministic compiler parsed. The AI panel renders it verbatim above the
   * proposal; a scientist edit re-compiles it server-side (POST /intent/compile).
   * exactOptionalPropertyTypes: every emission site uses the conditional-spread
   * idiom — key ABSENT when the turn carried no shorthand, never `undefined`.
   */
  shorthand?: string;
  /**
   * Protocol-edit proposal emitted via agent_intent (intent: protocol_edit,
   * PROTO-AI-7). `ops` is the model's envelope VALIDATED server-side against
   * the registered protocol-edit-op schema (schema/workflow/
   * protocol-edit-op.schema.yaml) and re-emitted VERBATIM. Nothing runs on
   * emission — the client renders the proposal (PROTO-AI-9) and Accept applies
   * it (PROTO-AI-8). `protocolId` is only the model's explicit override; when
   * absent, the attached-protocol scope of the conversation binds the target.
   * The op shape is schema-owned DATA, so `ops` stays an opaque validated
   * array here rather than a hand-rolled TypeScript mirror of the union.
   */
  savedEventEdit?: import('./savedEventEdit.js').SavedEventEdit
  protocolEdit?: { ops: unknown[]; protocolId?: string };
  /** Semantic interpretation of the parsed prompt — operations, materials, parameters. */
  interpretation?: {
    operations: Array<{
      type: string
      target?: string
      material?: string
      parameters?: Record<string, unknown>
      resolved: boolean
    }>
  };
  /** Proposed event-graph changes for the Changes panel review. */
  changes?: Array<{
    op: 'add' | 'modify' | 'remove'
    description: string
    eventId?: string
  }>;
  /** Prompt-level resolution assurance (RESOLVE/CONFIRM + structured blockers). */
  assurance?: AssuranceResult;
  /**
   * W2-89 g2b-1/2 — the DETERMINISTIC write-wall refusal (protocol-review
   * surface). When a turn's ask crosses a declared SAID/MEANT wall
   * (config/drafting/review-write-wall.yaml — the policy is DATA, the TS only
   * follows data) the turn returns this envelope INSTEAD of any proposal
   * payload: no protocolEdit, no events, zero model calls, zero writes. The
   * client renders `message` as the user-facing refusal bubble/banner.
   * exactOptionalPropertyTypes: key ABSENT on every non-refusal turn.
   */
  refusal?: { code: string; message: string };
}

/**
 * A grounded material reference on an agent suggestion. Either an existing
 * CURIE (ontology term or `local:` record, from the resolve() spine) or a
 * request to mint a new local term. There is no free-text option — the agent
 * cannot name a material without grounding it.
 */
export interface GroundedMaterial {
  /** Which slot this fills on the event (e.g. "source", "target", "reagent"). */
  slot?: string;
  /** Composition role for add-material mixtures, e.g. cells, buffer_component, additive. */
  role?: string;
  /** Optional component concentration/contribution, e.g. fetal bovine serum at 10%. */
  concentration?: { value: number; unit: string; basis?: string };
  /** Optional volume to add (media/reagent/solvent additions), e.g. 200 µL. */
  volume?: { value: number; unit: string };
  /** Optional absolute count for cell/material additions, e.g. 10,000 cells. */
  count?: number;
  ref: { curie: string } | { mint: { label: string; domain?: string } };
}

export interface PlateEventProposal {
  eventId: string;
  event_type: string;
  verb: string;
  vocabPackId: string;
  details: Record<string, unknown>;
  /**
   * CURIE-typed material references for this event (Phase 2 / #8). Populated
   * when the agent finalizes via the `submit_suggestion` tool. Additive: the
   * compiler still reads `details`; these are a validated grounding signal.
   */
  materials?: GroundedMaterial[];
  t_offset?: string;
  notes?: string;
  provenance: {
    actor: 'ai-agent';
    timestamp: string;
    method: 'automated';
    actionGroupId: string;
  };
}

export interface OntologyRefProposal {
  ref: {
    kind: 'ontology';
    id: string;
    namespace: string;
    label: string;
    uri?: string;
  };
  suggestedType?: string;
  usedInEvents: string[];
}

export interface DraftOntologyBinding {
  curie: string;
  recordId: string;
  minted: boolean;
  via: 'class-ref' | 'name';
  label: string;
  lifecycleId?: 'lab-vocabulary-control';
  state?: 'proposed' | 'in_review' | 'active' | 'rejected' | 'deprecated';
  requiresReview?: boolean;
  draftOnly?: boolean;
}

// ============================================================================
// Agent streaming events
// ============================================================================

export interface AgentProtocolExtractedEvent {
  type: 'protocol_extracted'
  candidate: {
    title: string
    scope?: string
    materials?: Array<{ label: string; role?: string; normalizedId?: string; notes?: string[]; confidence?: number }>
    labware?: Array<{ label: string; role?: string }>
    equipment?: Array<{ label: string }>
    steps?: Array<{ stepNumber?: number; title?: string; text: string; materials?: string[]; labware?: string[]; equipment?: string[]; notes?: string[]; uncertainty?: string; confidence?: number }>
    diagnostics?: Array<{ code: string; severity: string; message: string }>
  }
  sourcePdf?: { artifactPath?: string; url?: string; title?: string; vendor?: string; sha256?: string }
}

/**
 * PB-CH-1 — transport shape of the VALIDATED agent-action schema
 * (schema/workflow/agent-action.schema.yaml). THE SCHEMA IS THE AUTHORITY;
 * this interface is typing convenience for the stream event only. An
 * `agent_action` event exists ONLY as the output of the workspace-action
 * compiler (server/src/ai/compileWorkspaceAction.ts) — a raw model proposal
 * never rides this event. exactOptionalPropertyTypes discipline: optional
 * fields are OMITTED, never `undefined`.
 */
export interface AgentActionPayload {
  action: 'focus' | 'open-surface';
  target?: import('./compileWorkspaceAction.js').ResolvedActionTarget;
  surface?: string;
  contextNote?: string;
  supportedBy?: import('./compileWorkspaceAction.js').ResolvedActionTarget[];
}

export type AgentEvent =
  | { type: 'agent_task'; view: ReturnType<typeof import('../agent-runtime/TaskProjection.js').projectAgentTask> }
  | { type: 'status'; message: string; recoveredFrom?: import('./AgentOrchestrator.js').RecoveredDraft }
  | { type: 'tool_call'; toolName: string; args: Record<string, unknown> }
  | { type: 'tool_result'; toolName: string; success: boolean; durationMs: number }
  | { type: 'thinking'; content: string }
  | { type: 'text_delta'; delta: string }
  | { type: 'draft'; events: PlateEventProposal[] }
  | { type: 'done'; result: AgentResult }
  | { type: 'error'; message: string }
  | { type: 'pipeline_diagnostics'; outcome: import('../compiler/pipeline/CompileContracts.js').CompileOutcome; diagnostics: Array<{ pass_id: string; code: string; severity: 'info' | 'warning' | 'error'; message: string }> }
  | { type: 'agent_action'; action: AgentActionPayload }
  /**
   * PB-CH-4 — the model's workstate INTENT, retained verbatim (compose_workstate).
   * This is NOT a compiled draft and is NOT actionable alone: the drafts compile
   * endpoint (POST /api/drafts/compile — Ajv against the registered
   * workstate-intent $id + canAccept), NOT this stream, is the trust boundary.
   * The event stays thin because the draft service — not this event — is the
   * compilation trust boundary (OQ1 ruling, spec §4).
   */
  | { type: 'workstate_proposal'; workstate: Record<string, unknown> }
  | { type:'run_execution_proposal';runExecution:Record<string,unknown> }
  | {type:'gc_review_proposal';gcReview:Record<string,unknown>}
  | { type: 'protocol_method_proposal'; protocolMethod: Record<string, unknown> }
  /**
   * PB-CH-5 — the model's analysis INTENT, retained verbatim (compose_analysis).
   * This is NOT a compiled draft and is NOT actionable alone: the drafts compile
   * endpoint (POST /api/drafts/compile — Ajv against the registered
   * analysis-intent $id + canAccept), NOT this stream, is the trust boundary.
   * Accepting the compiled draft stages at most one QUEUED analysis-run create;
   * nothing here executes a run or promotes an artifact (OQ1 ruling, thin-event
   * design — same shape as workstate_proposal).
   */
  | { type: 'analysis_proposal'; analysis: Record<string, unknown> }
  /**
   * QMS7-7 (OQ1 ruling A) — the model's record-drafting INTENT, retained
   * verbatim (compose_record_draft). This is NOT a compiled draft and is NOT
   * actionable alone: the drafts compile endpoint (POST /api/drafts/compile —
   * the 'record-drafting' adapter: kind resolved through the schema corpus,
   * id derived from the schema's declared pattern, fields through the REAL
   * validate + lint, canAccept), NOT this stream, is the trust boundary.
   * Accepting the compiled draft stages at most ONE record create — a governed
   * DRAFT envelope; nothing here writes a record (thin-event design — same
   * shape as workstate_proposal / analysis_proposal).
   */
  | { type: 'record_draft_proposal'; recordDraft: Record<string, unknown>; target?: {recordId:string;expectedSha:string} }
  /**
   * MATRES-RECV (OQ-2 ratified) — the model's receiving-attestation INTENT,
   * retained verbatim (compose_receiving, case 4 retrospective chat). This is
   * NOT a compiled draft and is NOT actionable alone: the drafts compile
   * endpoint (POST /api/drafts/compile — the 'receiving' adapter: the
   * envelope compiles through receiving/MaterialReceivingDraft.ts, TWO staged
   * creates (the immutable material-receiving receipt + the material-instance
   * it brings into custody) through the REAL validate + lint, canAccept),
   * NOT this stream, is the trust boundary. Accept writes the receipt AND
   * the instance; nothing here writes a record, attests, or invents an
   * arrival date, a receiver, or a duplicate arrival (thin-event design —
   * same shape as workstate_proposal / analysis_proposal /
   * record_draft_proposal).
   */
  | { type: 'receiving_proposal'; receiving: Record<string, unknown> }
  /**
   * MATRES-CHAIN (OQ-3(a) ratified) — the ELICITED execute-chain attestation
   * intent (compose_execute_chain on the ONE forced tool). Carries the model's
   * chain envelope VERBATIM; the drafts compile endpoint (the 'chain' adapter),
   * NOT this event, is the trust boundary. The stream NEVER compiles, writes,
   * or attests here — the server never invents an occurrence time, an attestor,
   * or a storage condition, and cross-session consumption is refused by name at
   * compile (thin-event design — same shape as receiving_proposal).
   */
  | { type: 'chain_proposal'; chain: Record<string, unknown> }
  /**
   * PB-CH-8 — the ledger ANSWER (query_workstate_history). SERVER-BUILT from
   * fetched evidence, never model narration (OQ2 ruling): the envelope mirrors
   * ledgerQuery.ts LedgerAnswerEnvelope field-for-field (status, asOf,
   * capturedAt + disclosure for `found`, reason + lab-event lines for
   * `no-history`, optional fields OMITTED — exactOptionalPropertyTypes).
   * A `found` answer is followed by ONE server-built `workstate_proposal`
   * (built FROM THE SNAPSHOT, riding the existing compile→card→accept flow);
   * a `no-history` answer emits NO proposal — no card, zero session movement.
   */
  | { type: 'ledger_answer'; answer: import('../workspace-session/ledgerQuery.js').LedgerAnswerEnvelope }
  | AgentProtocolExtractedEvent;

// ============================================================================
// Inference client interface
// ============================================================================

export interface InferenceClient {
  /** Read-only model metadata; absent when the provider does not advertise it. */
  getModelOutputLimit?(model: string): Promise<number | undefined>;
  complete(request: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse>;
  completeStream(request: CompletionRequest): AsyncIterable<StreamChunk>;
}

// ============================================================================
// Agent orchestrator interface
// ============================================================================

export interface AgentOrchestrator {
  run(request: AgentRequest): Promise<AgentResult>;
  /**
   * Render the stable, cacheable request prefix ([system, ...history] plus
   * the template-rendered tool definitions) for a (surface, context) pair —
   * the same render path run() uses. Consumed by the background prompt
   * warmer; optional so test doubles stay minimal.
   *
   * PB-CH-10: ASYNC — the analysis reference grounding block is computed
   * inside this shared render path (a store scan), and WarmTarget.buildPrefix
   * already accepts a Promise prefix, so the warm and the real render stay
   * byte-identical by construction.
   */
  buildPrefixRequest?(args: {
    context: EditorContext;
    surface?: import('./systemPrompt.js').AiSurface;
    history?: ConversationHistoryMessage[];
    forceDraftTool?: boolean;
    toolFilter?: readonly string[];
  }): Promise<Pick<CompletionRequest, 'messages' | 'tools' | 'tool_choice'>>;
}

// ============================================================================
// Tool bridge interface
// ============================================================================

export interface ToolBridge {
  /** Get OpenAI-format tool definitions for the allowed tools. */
  getToolDefinitions(): ToolDefinition[];
  /** Execute a tool call by name. */
  executeTool(name: string, args: Record<string, unknown>): Promise<ToolExecutionResult>;
}

// ============================================================================
// Agent instrumentation / summary types
// ============================================================================

export interface TurnStats {
  turn: number;
  durationMs: number;
  finishReason: string;
  promptTokens: number;
  completionTokens: number;
  tools: Array<{ name: string; durationMs: number; success: boolean }>;
}

export interface AgentSummary {
  traceId: string;
  surface: string;
  model: string;
  success: boolean;
  error?: string;
  elapsedMs: number;
  turns: TurnStats[];
  totals: {
    turns: number;
    toolCalls: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  resolvedMentions: number;
  bypass?: 'compiler' | null;
}
