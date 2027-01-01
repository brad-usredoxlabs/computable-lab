import type { Argument, Expression, Requirement } from '../../../server/src/cll/ast'
/**
 * AI domain types for chat, streaming, and agent results.
 */

import type { PlateEvent } from './events'
import type { OntologyRef } from './ref'

export interface PromptMention {
  type: 'material' | 'labware' | 'selection' | 'protocol'
  entityKind?: 'material' | 'material-spec' | 'material-instance' | 'aliquot' | 'vendor-product' | 'protocol' | 'graph-component'
  selectionKind?: 'source' | 'target'
  id?: string
  label: string
  labwareId?: string
  wells?: string[]
}

export interface AiActiveDeckScope {
  locked: boolean
  runId?: string
  platformId: string
  variantId: string
  allowedSurfaces: Array<'slot' | 'lawn'>
  allowedSlots: string[]
  existingLabwareIds?: string[]
  /** Legacy inventory snapshot, never a placement constraint. */
  allowedLabwareIds?: string[]
  focusedLabwareId?: string
}

// =============================================================================
// SSE Stream Events (from POST /api/ai/draft-events/stream)
// =============================================================================

export interface AiStatusEvent {
  type: 'status'
  message: string
  /**
   * L2-PROSE-SHORTHAND-SALVAGE-1 (browser-gate D2, surface half): the server
   * names the driver that salvaged a draft from the model's text
   * (server/src/ai/types.ts status frame). The CLIENT relays it OPAQUELY as
   * a `string` — deliberately NOT a union of known drivers, so the next
   * server driver needs no client edit. Absent on a clean turn (an absent
   * key, never `undefined`).
   */
  recoveredFrom?: { driver: string }
}

export interface AiToolCallEvent {
  type: 'tool_call'
  toolName: string
  args?: Record<string, unknown>
}

export interface AiToolResultEvent {
  type: 'tool_result'
  toolName: string
  result?: unknown
}

export type PromptCapture = {
  accounting?: {version:string; digest:string; model:string; requestBytes:number; systemBytes:number; toolsBytes:number; messagesBytes:number}
  id: string
  stage: string
  body: string
  sections: {source:string; path:string; start:number; end:number}[]
  promptTokens?: number
}
export type PromptFrame = PromptCapture | {id:string; promptTokens:number}

export interface AiThinkingEvent {
  type: 'thinking'
  text: string
}

export interface AiTextDeltaEvent {
  type: 'text_delta'
  delta: string
}

export interface AiDraftEvent {
  type: 'draft'
  events: PlateEvent[]
  notes?: string[]
}

export interface AiDoneEvent {
  type: 'done'
  result: AiAgentResult
}

export interface AiErrorEvent {
  type: 'error'
  message: string
  code?: string
}

export interface AiPipelineDiagnostic {
  pass_id: string
  code: string
  severity: 'info' | 'warning' | 'error'
  message: string
}

export interface AiPipelineDiagnosticsEvent {
  type: 'pipeline_diagnostics'
  outcome: 'complete' | 'gap' | 'error'
  diagnostics: AiPipelineDiagnostic[]
}

export interface AiProtocolExtractedEvent {
  type: 'protocol_extracted'
  candidate: AiProtocolCandidateSummary
  sourcePdf?: AiSourcePdfSummary
}

/**
 * PB-CH-6 — the wave-1 channel envelopes, mirrored into the generic stack's
 * union. Both unions are fed by the SAME server handler (POST
 * /ai/assist/stream — AgentOrchestrator emits {type:'workstate_proposal',
 * workstate} / {type:'agent_action', action}); the shapes here match
 * `event-editor/right-pane/ai/assistStream.ts` (:204-210) member-for-member,
 * and `types/aiStreamTypes.pin.test.ts` asserts the pin so the two hand-
 * maintained unions cannot drift. Before this member existed, useAiChat
 * silently DROPPED such frames — the defect class PB-CH-6 closes.
 * exactOptionalPropertyTypes convention: optional fields are ABSENT, never
 * `undefined`. The payload is forwarded verbatim — the trust boundary is
 * POST /api/drafts/compile (Ajv + canAccept), not this stream.
 */
export type AiAgentActionTargetEnvelope =
  | { kind: 'protocol-step'; protocolId: string; stepId: string; label?: string }
  | { kind: 'record'; id: string; type?: string; label?: string }
  | { kind: 'ontology'; id: string; namespace?: string; label?: string; uri?: string }

export interface AiAgentActionEnvelope {
  action: 'focus' | 'open-surface'
  view?: string
  target?: AiAgentActionTargetEnvelope
  surface?: string
  contextNote?: string
  supportedBy?: AiAgentActionTargetEnvelope[]
}

export interface AiAgentActionEvent {
  type: 'agent_action'
  action: AiAgentActionEnvelope
}

export interface AiWorkstateProposalEvent {
  type: 'workstate_proposal'
  workstate: Record<string, unknown>
}

/**
 * PB-CH-5 repair — the analysis INTENT frame, mirrored into the generic
 * stack's union the same way as the two members above. The SAME server
 * handler emits it (POST /ai/assist/stream — AgentOrchestrator.ts:2337 emits
 * {type:'analysis_proposal', analysis}); the shape matches
 * `event-editor/right-pane/ai/assistStream.ts` (:259 — the wire-shape
 * authority, `| { type: 'analysis_proposal'; analysis: Record<string,
 * unknown> }`) member-for-member, and the pin test keeps the unions from
 * drifting. Before this member existed, useAiChat silently DROPPED such
 * frames on the /analysis mount — the defect class PB-CH-6 closes on the
 * channel PB-CH-5 introduced. exactOptionalPropertyTypes convention: the
 * payload is forwarded verbatim — the trust boundary is POST
 * /api/drafts/compile (Ajv + canAccept), not this stream.
 */
export interface AiAnalysisProposalEvent {
  type: 'analysis_proposal'
  analysis: Record<string, unknown>
}

/**
 * QMS7-7 (OQ1 ruling A) — the record-drafting INTENT frame, mirrored into the
 * generic stack's union the same way as the members above. The SAME server
 * handler emits it (POST /ai/assist/stream — AgentOrchestrator emits
 * {type:'record_draft_proposal', recordDraft}); the shape matches
 * `event-editor/right-pane/ai/assistStream.ts` (the wire-shape authority,
 * `| { type: 'record_draft_proposal'; recordDraft: Record<string, unknown> }`)
 * member-for-member, and aiStreamTypes.pin.test.ts keeps the unions from
 * drifting. exactOptionalPropertyTypes convention: the payload is forwarded
 * verbatim — the trust boundary is POST /api/drafts/compile (adapter
 * 'record-drafting': Ajv + canAccept), not this stream.
 */
export interface AiRecordDraftProposalEvent {
  type: 'record_draft_proposal'
  target?: {recordId:string;expectedSha:string}
  recordDraft: Record<string, unknown>
}

/**
 * MATRES-CHAIN (OQ-3(a) ratified) — the execute-chain INTENT frame, mirrored
 * into the generic stack's union the same way as the members above. The SAME
 * server handler emits it (POST /ai/assist/stream and the event-editor
 * draft-events stream — AgentOrchestrator emits {type:'chain_proposal',
 * chain}); the shape matches `event-editor/right-pane/ai/assistStream.ts`
 * (the wire-shape authority, `| { type: 'chain_proposal'; chain:
 * Record<string, unknown> }`) member-for-member, and
 * aiStreamTypes.pin.test.ts keeps the unions from drifting.
 * exactOptionalPropertyTypes convention: the payload is forwarded verbatim —
 * the trust boundary is POST /api/drafts/compile (adapter 'chain': Ajv +
 * lint + DATA arithmetic + canAccept), not this stream.
 */
export interface AiChainProposalEvent {
  type: 'chain_proposal'
  chain: Record<string, unknown>
}

export type AiStreamEvent =
  | {type:'run_execution_proposal';runExecution:Record<string,unknown>}
  | {type:'gc_review_proposal';gcReview:Record<string,unknown>}
  | {type:'protocol_method_proposal';protocolMethod:Record<string,unknown>}
  | { type: 'agent_task'; view: import('./agentTask').AgentTaskView }
  | AiStatusEvent
  | AiToolCallEvent
  | AiToolResultEvent
  | {type:'prompt_inspection'; frame:PromptFrame}
  | AiThinkingEvent
  | AiTextDeltaEvent
  | AiDraftEvent
  | AiPipelineDiagnosticsEvent
  | AiDoneEvent
  | AiErrorEvent
  | AiProtocolExtractedEvent
  | AiAgentActionEvent
  | AiWorkstateProposalEvent
  | AiAnalysisProposalEvent
  | AiRecordDraftProposalEvent
  | AiChainProposalEvent

// =============================================================================
// Agent Result (final output from AI)
// =============================================================================

export interface OntologyRefProposal {
  ref: OntologyRef
  suggestedType?: string
  usedInEvents: string[]
}

export interface AiClarificationOption {
  id: string
  label: string
  snippet?: string
  source?: string
  score?: number
  ref?: Record<string, unknown>
  /**
   * MATRES-PANEL §8 (additive, conditional-spread discipline): the engine's
   * own candidate disclosure, read off the schema-free 422 body's widened
   * candidateFact (server/src/compiler/resolution/resolutionEngine.ts:127-146
   * — `referentLevel`/`tier`/`eligibility` via conditional spread; the drop
   * was client-side at clarificationAdapter.ts:190-209, widening it HERE is
   * PANEL's own work). Absent-or-value, never :undefined
   * (exactOptionalPropertyTypes). A candidate with no eligibility run (tier-5
   * mint offer, near-miss suggestion, model-side fact) keeps the pre-PANEL
   * option shape byte-unchanged.
   */
  level?: string
  tier?: number
  eligibility?: {
    display: 'pass' | 'fail' | 'incomplete'
    suppress: 'pass' | 'fail' | 'incomplete'
    bind: 'pass' | 'fail' | 'incomplete'
    policyIds?: { display: string; suppress: string; bind: string }
    bindRole?: string
    displayRole?: string
  }
}

export type AiClarificationKind =
  | 'material'
  | 'aliquot'
  | 'labware'
  | 'equipment'
  | 'vendor-product'
  | 'ontology'
  | 'parameter'
  | 'well-selection'
  | 'sequence'
  | 'general'

export type AiClarificationMenuProvider = '/m' | '/l' | '/e' | 'choice'

export interface AiClarification {
  id?: string
  prompt: string
  entityType: string
  options: AiClarificationOption[]
  menuProvider?: AiClarificationMenuProvider
  query?: string
  roleId?: string
  slot?: string
  snippet?: string
  allowCreateLocal?: boolean
}

export interface MaterialJourneyReturn {
  checkpoint: JourneyCheckpointRef
  materialId: string
  materialRevision: string
  productId?: string
  productRevision?: string
  formulation?: {specId:string;specRevision:string;recipeId:string;recipeRevision:string}
  preparation?: {specId: string; specRevision: string; recipeId: string; recipeRevision: string; instanceId: string; instanceRevision: string; derivationId: string; derivationRevision: string}
}

export interface JourneyCheckpointRef {
  checkpointId: string
  threadId: string
  endpoint: string
  scope?: string
  originRecordRevisions?: Array<{ record_id: string; revision: string }>
}

export interface AiClarificationRequest {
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
  pendingCheckpoint?: JourneyCheckpointRef
  id: string
  kind: AiClarificationKind
  prompt: string
  entityType?: string
  menuProvider: AiClarificationMenuProvider
  query?: string
  roleId?: string
  slot?: string
  snippet?: string
  sourceSpan?: { start?: number; end?: number }
  options: AiClarificationOption[]
  allowCreateLocal?: boolean
  /**
   * Which material LAYER this question is about — the picker scopes its options
   * to it (see SlashResolverContext.materialLayer). Set by the server's gate.
   */
  materialLayer?: 'material' | 'material-spec' | 'material-instance' | 'aliquot' | 'vendor-product'
  /**
   * L2-CLARIFY-TARGET-1 (Change 2) — the assumed-value control the CARD /
   * preview bar renders for a declared quantity/wells slot, mirrored from the
   * server's AgentClarificationRequest. The app holds NO policy: it renders
   * the DATA-sourced value and the approved number the scientist enters.
   * Absent when the server stamps none (no declaration).
   */
  clarifyControl?:
    | { kind: 'quantity'; label: string; value?: number; unit: string; source: string; question: string; calculation?: { run: string; step: { protocolId: string; revisionId: string; stepId: string }; target: string; proposal?: import('../knowledge/FormulaPanel').FormulaProposal } }
    | { kind: 'wells'; question: string }
  /**
   * L2-CLARIFY-CARD-1 (defect 5, ruling l2t1951 Q1) — the VERBATIM
   * ScientistIntentUnresolvedFact this card maps, mirrored from the server's
   * AgentClarificationRequest.unresolvedFact (set unconditionally on the
   * shorthand path, shorthandChat.ts:1013). `label` is REQUIRED on the server
   * type (scientistIntent/types.ts:117), so whenever the fact is present its
   * label is present. This is the RAW provenance label (human case) — the
   * mint input seeds from it, NOT from `query` (the canonical DISPLAY form the
   * D3 fold produced; feeding the fold back as the durable title is what
   * ruling §2 rule 3 forbids). Optional: absent when the server stamps no
   * fact (non-shorthand requests) — key ABSENT via a conditional spread, never
   * `undefined` (eopt discipline). A PURE structural mirror (label/reason/
   * candidates/actionLocation ride through untouched); the client SELECTS the
   * raw field, it never transforms case.
   */
  unresolvedFact?: {
    label: string
    reason: string
    candidates?: Array<{ label: string; confidence?: number; ref?: string }>
    actionLocation?: { actionIndex?: number; action?: string; argument?: string }
  }
  /**
   * L2-P1-CREATE-DOOR-1 (unit absdoor) — a DECLARED ABSENCE, mirrored from the
   * server's AgentClarificationRequest.absence (clarificationRequestsFromAssurance):
   * a binding blocker named a noun this lab's records do not hold, with no
   * candidates — a NAMED unresolved slot (context §2.7), not an empty option
   * list. The card renders `absence.reason` VERBATIM (the server owns the one
   * sentence, shaped on resolvers.ts:568). Absent-or-value, never :undefined
   * (exactOptionalPropertyTypes — the key rides a conditional spread server-side).
   */
  absence?: { mention: string; reason: string }
  /**
   * L2-NOUN-CREATION-JOURNEY-1 (unit u1journey) — the DECLARED creation journey
   * an unbound MATERIAL noun is created through, mirrored verbatim from the
   * server's AgentClarificationRequest.journey (projected from
   * config/journey/declarations/noun-create.yaml). The card renders ONE door
   * per `doors[]` entry; it holds no door list of its own. `candidateLabel` is
   * the person's own noun — a CANDIDATE, never a minted identity.
   */
  journey?: {
    journeyId: string
    revision: number
    checkpointRef: string
    /**
     * `steps[].human_task.output_port.record_type` — the record type a committed
     * completion CREATES (server projection of the declaration). The ONLY source
     * a door fills a surface's `:token` from; absent when the declaration names
     * none, in which case a token surface gets NO door route (fail closed).
     */
    createdType?: string
    candidateLabel: string
    doors: Array<{
      id: string
      summary: string
      surface: string
      capabilityRef: string
      candidateLabel: string
    }>
  }
}

export interface AiClarificationAnswer {
  /** Source message ID of a confirmed value explicitly being replaced. */
  supersedes?: string
  requestId: string
  optionId?: string
  label?: string
  value?: string
  mentionToken?: string
  ref?: Record<string, unknown>
}


export interface AiLabwareRequirement {
  classCurie: string
  handle?: string
  reason?: string
  deckSlot?: string
  constraints?: string[]
  specificity?: 'generic' | 'constrained' | 'concrete'
  tubeVolumeClass?: '1.5ml' | '2ml' | '5ml' | '15ml' | '50ml'
  rows?: number
  columns?: number
}

export interface AiLabwareAddition {
  recordId: string
  reason?: string
  deckSlot?: string
}

/**
 * A labware hint the compile resolved against a REAL inventory record — the
 * existing record itself, offered as a PLACEMENT (never a re-creation: a
 * resolved offer must not reach the recordCreations/proposedRecord path,
 * submitSuggestionTool.ts:311). Mirrors the server's ResolvedLabware.
 */
export interface AiResolvedLabware {
  recordId: string
  title?: string
  deckSlot?: string
}

/**
 * A request for BENCH EQUIPMENT (water bath, heat block, shaker, vortex, qPCR
 * machine…). Equipment is NOT labware: it has no wells and no addressing, and it
 * lives at its own bench position — never in a deck slot.
 *
 * Naming rules (mirrored in the server tool description):
 *   - `recordId` — an `EQP-` id for real lab-owned equipment (records-first).
 *   - `classCurie` — `equipment:<kind>` for a generic kind (`equipment:water_bath`)
 *     or an `EQC-` id for a specific evidenced model. A minted `CL:` class CURIE
 *     is DERIVED from `equipment:<kind>` on the client — the model never invents one.
 *   - `settings` — keyed by the class's `settingsDefinition`
 *     (e.g. `{ temperature_c: 55 }`), the value the equipment is set to.
 */
export type AiRecordCreationKind = 'equipment' | 'material' | 'labware'

/**
 * A record the draft wants AUTHORED — the add, as opposed to placing something that
 * already exists. One shape for three kinds (the act is the same; the kind-specific
 * facts differ). Nothing is written on emission: the user reviews the proposal and
 * Accept materializes it, records-first (an existing match is reused with a warning).
 */
export interface AiRecordCreation {
  kind: AiRecordCreationKind
  name: string
  handle?: string
  /** equipment: `equipment:<kind>` for a GENERIC kind (user spoke generically). */
  classKind?: string
  /** equipment: an `EQC-` class record that already exists locally. */
  classRecordId?: string
  /** material: an ontology id when it IS that known entity. */
  curie?: string
  /** material: chemical | cell_line | organism | reagent | other. */
  domain?: string
  /** labware: plate | deepwell | reservoir | tube | tiprack | rack. */
  labwareType?: string
  /** labware: the well layout, when known. */
  format?: { rows?: number; cols?: number; wellCount?: number }
  /** equipment: values stated by the source, keyed by the settingsDefinition. */
  settings?: Record<string, unknown>
  /** Attribution: `user-description` | `exa:<url>` | `record:<id>`. */
  source?: string
  reason?: string
}

/**
 * Put what was just created on the bench, in the same turn. Explicit: creating a
 * record and placing it are two decisions, so a placement is asked for by name and is
 * never a side effect of creating. Only equipment/labware can be placed — a material
 * has no bench position.
 */
export interface AiAlsoPlace {
  surface?: 'lawn' | 'slot'
  slotId?: string
}

export interface AiEquipmentRequirement {
  recordId?: string
  classCurie?: string
  handle?: string
  reason?: string
  /** Concrete settings for this instance, keyed by the class settingsDefinition. */
  settings?: Record<string, unknown>
  /** Attribution: where this model came from (user description, Exa, record…). */
  source?: string
}

export type ExecutionScaleLevel =
  | 'manual_tubes'
  | 'bench_plate_multichannel'
  | 'robot_deck'

export type ExecutionScalePlanStatus = 'ready' | 'blocked'

export type ExecutionScaleLabwareKind =
  | 'tube'
  | 'tube_rack'
  | '2_well_reservoir'
  | '8_well_reservoir'
  | '12_well_reservoir'
  | '96_well_plate'
  | '384_well_plate'

export interface ExecutionScalePlan {
  kind: 'execution-scale-plan'
  recordId: string
  sourceRef?: Record<string, unknown>
  profileRef?: string
  sourceLevel: ExecutionScaleLevel
  targetLevel: ExecutionScaleLevel
  status: ExecutionScalePlanStatus
  sampleLayout?: {
    labwareRole: string
    labwareKind: Extract<ExecutionScaleLabwareKind, 'tube_rack' | '96_well_plate' | '384_well_plate'>
    labwareDefinition?: string
    sampleCount?: number
    wellGroups: Array<{ groupId: string; wells: string[] }>
  }
  reagentLayout: Array<{
    materialRole: string
    sourceLabwareRole: string
    sourceLabwareKind: Extract<ExecutionScaleLabwareKind, 'tube' | '2_well_reservoir' | '8_well_reservoir' | '12_well_reservoir'>
    sourceLabwareDefinition?: string
    sourceWells: string[]
    reason: string
  }>
  pipettingStrategy?: {
    pipetteMode: 'single_channel' | 'multi_channel_parallel'
    channels: 1 | 8 | 12
    laneStrategy: 'sequential_lanes' | 'parallel_lanes'
    channelization: 'single_channel' | 'multi_channel_prefer' | 'multi_channel_force'
    batching: 'none' | 'group_by_source' | 'group_by_destination' | 'multi_dispense_prefer'
  }
  deckBinding?: {
    platform: 'manual' | 'integra_assist' | 'opentrons_ot2' | 'opentrons_flex'
    requiredLabwareDefinitions: string[]
    requiredTools: string[]
  }
  assumptions: string[]
  blockers: Array<{ code: string; message: string; requiredInput?: string }>
}

export interface InstrumentRunFileWell {
  well: string
  channelMap?: Record<string, string>
  sample?: string
  target?: string
}

export interface InstrumentRunFile {
  instrument: string
  wells: InstrumentRunFileWell[]
  runParameters?: Record<string, unknown>
  analysisRules?: unknown[]
}

export interface InstrumentApplianceJob {
  kind: 'instrument-appliance-job'
  jobId: string
  adapterId: 'molecular_devices_gemini'
  operation: 'active_read'
  instrument: string
  request: {
    adapterId: 'molecular_devices_gemini'
    instrumentRef?: Record<string, unknown>
    outputPath?: string
    parameters: {
      simulate?: boolean
      mode?: 'fluorescence' | 'absorbance' | 'luminescence'
      wavelengthNm?: number
      integrationMs?: number
    }
    // INSTR-READCHAIN-1 (a)-exception, app-side mirror of the server's
    // GeminiEmActiveReadRequest: declares in types what the runtime handler
    // already accepts (ActiveReadRequestBody carries these and
    // validateGeminiApplianceJob passes unknown request fields through), so
    // the chatbot executor attaches the read-event chain without a cast.
    // No schema YAML, route, or gate change.
    eventGraphRef?: Record<string, unknown>
    readEventRef?: string
  }
  sourceRunFile: InstrumentRunFile
  executionReadiness?: InstrumentExecutionReadiness
}

export interface InstrumentExecutionReadinessBlocker {
  code: string
  message: string
  details?: Record<string, unknown>
}

export interface InstrumentExecutionReadiness {
  jobId: string
  status: 'ready' | 'blocked'
  executionMode?: 'simulate' | 'live'
  requiresConfirmation: boolean
  blockers: InstrumentExecutionReadinessBlocker[]
}

export interface InstrumentApplianceJobExecutionResult {
  success: boolean
  jobId?: string
  measurementId?: string
  logId?: string
  rawDataPath?: string
  applianceExecutionRecordPath?: string
}

export interface DraftOntologyBinding {
  curie: string
  recordId: string
  minted: boolean
  via: 'class-ref' | 'name'
  label: string
  lifecycleId?: 'lab-vocabulary-control'
  state?: 'proposed' | 'in_review' | 'active' | 'rejected' | 'deprecated'
  requiresReview?: boolean
  draftOnly?: boolean
}

export interface AiAgentResult {
  workingLink?: {role:'protocol'|'formulation';runId:string;sourceId:string;sourceToken:string}
  procedureDraft?: {runId:string; sourceId:string; sourceToken:string}
  /** Diagnostic evidence only. Never a compiled proposal. */
  derivations?: Array<{path:string; rule:string; input:string; value:number}>
  shorthandRejections?: Array<{draft:string; diagnostics:string[]; model:string}>
  requirementsReview?: {
    graphDraft?:import('../../../server/src/ai/graphDraft').GraphDraft
    operation:'project-preview'
    containers?: import('../../../server/src/compiler/scientistIntent/draftLayout').DraftContainer[]
    intendedUse:keyof typeof import('../../../server/src/agent-runtime/scientificUses.json')
    requirements:Array<{
      label:string
      domain:'material'|'labware'|'other'
      reason:string
      location?:{actionIndex?:number;action?:string;argument?:string}
      rule:'unresolved-inventory-identity'|'compiler'|'layout-only'
      requiredFor:'inventory-binding'|'current-request'|'event-generation'
    }>
  }
  inquiryProposal?: import('../knowledge/inquiry/history').Proposal & { studyId: string }
  sourceCitations?: import('../../../server/src/retrieval/types').ChatCitation[]
  componentTransition?:{transitionId:string}
  workstateProposal?:Record<string,unknown>
  savedEventEdit?: import('../../../server/src/ai/savedEventEdit').SavedEventEdit
  protocolEdit?: {protocolId?:string;ops:unknown[]}
  gcReviewProposal?:Record<string,unknown>
  runExecutionProposal?:Record<string,unknown>
  protocolMethodProposal?:Record<string,unknown>
  sequenceProposal?: Record<string, unknown>;
  success: boolean
  events: PlateEvent[]
  notes: string[]
  unresolvedRefs?: OntologyRefProposal[]
  clarificationNeeded?: string
  clarification?: AiClarification
  clarificationRequests?: AiClarificationRequest[]
  error?: string
  labwareAdditions?: AiLabwareAddition[]
  labwareRequirements?: AiLabwareRequirement[]
  /** Bench equipment the draft wants on the deck (never labware, never a slot). */
  equipmentRequirements?: AiEquipmentRequirement[]
  /** Records the draft wants CREATED (the add; written only on Accept). */
  recordCreations?: AiRecordCreation[]
  /** Place the created record on the bench in the same turn (explicit, never implied). */
  alsoPlace?: AiAlsoPlace
  /**
   * L2-CHAT-1: resolved placement offers — labware hints the deterministic
   * pipeline bound against REAL inventory records (REVISE-GHOST-1 fix3,
   * AssistDraftResult's resolved arm). The universal ghost mount ghosts a
   * PLACEMENT of the existing record (keyed by recordId, never a
   * re-creation). Absent on payloads that carried no offers (key ABSENT,
   * never undefined).
   */
  resolvedLabwares?: Array<{ hint?: string; recordId: string; title?: string }>
  executionScalePlan?: ExecutionScalePlan
  instrumentApplianceJobs?: InstrumentApplianceJob[]
  ontologyBindings?: DraftOntologyBinding[]
  /** Prompt-level resolution assurance (RESOLVE/CONFIRM + structured blockers). */
  assurance?: AiAssuranceResult
  usage?: {
    inputTokens?: number
    outputTokens?: number
    totalTokens?: number
    turns?: number
    toolCalls?: number
  }
  /**
   * SHORTHAND-CHAT (intent: event_shorthand): the scientist-intent shorthand
   * document the model emitted, carried VERBATIM — byte-identical to what the
   * deterministic compiler parsed. The universal chat pane renders it
   * verbatim in the assistant turn's intent card (L2-CHAT-UI-1 LEG A).
   * Mirror of server/src/ai/types.ts AgentResult.shorthand (the same POST
   * /ai/assist/stream done payload). exactOptionalPropertyTypes: every
   * emission/ride site uses the conditional-spread idiom — key ABSENT when
   * the turn carried no shorthand, never `undefined`.
   */
  shorthand?: string
  cllDesign?: CllDesign
}

export interface AiAssuranceFinding {
  code:
    | 'UNRESOLVED_REFERENCE'
    | 'LOW_BINDING_CONFIDENCE'
    | 'AMBIGUOUS_BINDING'
    | 'NEW_LOCAL_ENTITY'
    | 'MISSING_REQUIRED_QUANTITY'
    | 'VALIDATION_ERROR'
  disposition: 'BLOCK' | 'REDUCE_ASSURANCE' | 'INFORMATIONAL'
  path?: string
  mention?: string
  score?: number
  candidateIds?: string[]
  message: string
}

export interface AiAssuranceResult {
  score: number
  threshold: number
  decision: 'RESOLVE' | 'CONFIRM'
  blockers: AiAssuranceFinding[]
  degraders: AiAssuranceFinding[]
  criticalSlotMinimum?: number
}

// =============================================================================
// Chat Messages
// =============================================================================

export interface ChatMessageAttachment {
  name: string
  size: number
  type: string
  previewUrl?: string
}

export interface ChatMessage {
  sourceCitations?: import('../../../server/src/retrieval/types').ChatCitation[]
  /** Verified material choice attached to the answer, retained through thread reload. */
  materialSelectionLabel?: string
  sequenceProposal?: Record<string, unknown>
  sequenceProposalRequest?: string
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  timestamp: number
  /** Accumulated stream events for assistant messages */
  streamEvents?: AiStreamEvent[]
  /** Proposed events from the AI (on done) */
  events?: PlateEvent[]
  /** Token usage info */
  usage?: AiAgentResult['usage']
  /** Whether this message is still streaming */
  isStreaming?: boolean
  /** File attachments on user messages */
  attachments?: ChatMessageAttachment[]
  /** Structured clarification (numbered options) from the AI */
  clarification?: AiClarification
  /** Typed clarification cards that can be answered with menu-backed refs. */
  clarificationRequests?: AiClarificationRequest[]
  /**
   * L2-SUITE-A-uifix3 [D3-CHROME] (regate-5 defect 3, chrome slice): set ONLY
   * by the thread hydrate (useAiChat's getThread restore) on a message that
   * came back from a RELOAD, not produced live in this session. ChatLog uses
   * it to render NEITHER the picker NOR the option buttons for a historical
   * card turn — the answer inputs belong to live staged cards only. A restored
   * menu-backed clarifier (options: [], menuProvider '/l'/'/m') otherwise
   * falls into ChatLog's legacy block arm and mounts the real
   * ClarificationPicker, whose search input ALWAYS renders (only the popover
   * is open-gated) — the gate's 8 bare <input placeholder="Search labware…">
   * boxes with no question. Live turns carry no `restored` flag and render
   * byte-unchanged. Keying on this explicit marker (not `streamEvents`
   * presence, not an id prefix) suppresses ONLY thread-restored turns: a live
   * legacy-only turn that never populates `clarificationRequests` still
   * renders its answerable inputs.
   */
  restored?: boolean
  /** Proposed concrete labware additions from the AI */
  labwareAdditions?: AiLabwareAddition[]
  /** Proposed generic/constrained labware requirements from the AI */
  labwareRequirements?: AiLabwareRequirement[]
  /** Deterministic execution scaling handoff from the compiler */
  executionScalePlan?: ExecutionScalePlan
  /** Appliance active-control jobs emitted by the compiler */
  instrumentApplianceJobs?: InstrumentApplianceJob[]
  /** True when this assistant message is a doc-discussion answer (prose only, no events) eligible for "Apply to graph". */
  docDiscussion?: boolean
  /**
   * The resolved request context consumed to produce this turn (surface
   * context + mentions + editor mode), captured on user messages so the
   * thread self-contains the protocol step / surface state the draft was
   * derived from — not just the typed prompt. Persisted as
   * `metadata.consumedContext` for the training-pair exporter. A thread
   * without this field is an incomplete (prompt, step, graph) training pair.
   */
  consumedContext?: Record<string, unknown>
  /**
   * L2-CHAT-UI-1 LEG A (A2/A3): the scientist-intent shorthand document the
   * done payload carried for this assistant turn (server AgentResult.shorthand,
   * the same POST /ai/assist/stream), ridden verbatim — key ABSENT when the
   * turn carried no shorthand, never `undefined` (the conditional-spread
   * idiom the server uses at every emission site). The universal chat pane
   * renders it in the intent card; the thread persist/hydrate pair forwards
   * it through `metadata.shorthand` so the card survives a reload.
   */
  shorthand?: string
  cllDesign?: CllDesign
  /**
   * L2-CLARIFY-CARD-1 (defect 6, ruling l2t1951 Q2): the requestId-keyed
   * structured answers this USER message recorded — the SAME
   * `AiClarificationAnswer[]` shape that rides the wire (`aiClient.ts:45`,
   * `:142`). Persisted as `metadata.clarificationAnswers` so a cold reload can
   * (a) render the compact Answered row and (b) RE-SEND the answered requestIds
   * on subsequent sends of the same thread, letting the shipped server drop
   * (`AgentOrchestrator.ts:3085-3098`, P9a-pinned) close the re-open leg with
   * ZERO server change. Keyed on requestId ONLY — never prose, never a regex
   * over the question. Conditional-spread idiom: key ABSENT when the turn
   * carried no structured answers, never `undefined`.
   */
  clarificationAnswers?: AiClarificationAnswer[]
}

export interface AiConversationMessage {
  role: 'user' | 'assistant'
  content: string
}

// =============================================================================
// Request Context (sent to the AI)
// =============================================================================

export interface AiLabwareSummary {
  labwareId: string
  labwareType: string
  name: string
  rows?: number
  columns?: number
  addressing?: {type:'grid'|'linear'|'single'}
  wellIds?: string[]
  definitionId?: string
  maxVolumeUl?: number
  layoutFamily?: string
}

export interface AiWellSelection {
  labwareId: string
  labwareName: string
  wells: string[]
}

export interface AiWellMaterialSummary {
  label: string
  volume_uL?: number
  concentration?: {
    value: number
    unit: string
    basis?: string
  }
  concentrationUnknown?: boolean
  count?: number
  materialSpecRefId?: string
  aliquotRefId?: string
  materialInstanceRefId?: string
  vendorProductRefId?: string
}

export interface AiWellStateSummary {
  labwareId: string
  labwareName: string
  wellId: string
  totalVolume_uL: number
  materials: AiWellMaterialSummary[]
  lastEventId?: string
  eventCount: number
  harvested: boolean
}

export interface AiProtocolCandidateEvidenceAnchor {
  pageNumber?: number
  snippet?: string
  context?: string
  sectionId?: string
  stepNumber?: number
}

export interface AiProtocolCandidateItemSummary {
  label: string
  role?: string
  normalizedId?: string
  notes?: string[]
  evidence?: AiProtocolCandidateEvidenceAnchor[]
  confidence?: number
}

export interface AiProtocolCandidateStepSummary {
  stepNumber?: number
  title?: string
  text: string
  materials?: string[]
  labware?: string[]
  equipment?: string[]
  notes?: string[]
  evidence?: AiProtocolCandidateEvidenceAnchor[]
  confidence?: number
  uncertainty?: 'ambiguous' | 'inferred' | 'unresolved' | 'table-derived'
}

export interface AiProtocolCandidateSummary {
  kind: 'vendor-protocol-candidate'
  title: string
  scope?: string
  source?: {
    documentId?: string
    vendor?: string
    title?: string
    url?: string
    sha256?: string
  }
  materials?: AiProtocolCandidateItemSummary[]
  labware?: AiProtocolCandidateItemSummary[]
  equipment?: AiProtocolCandidateItemSummary[]
  steps?: AiProtocolCandidateStepSummary[]
  diagnostics?: Array<{
    code: string
    severity: 'info' | 'warning' | 'error'
    message: string
    evidence?: AiProtocolCandidateEvidenceAnchor[]
  }>
}

export interface AiSourcePdfSummary {
  artifactPath?: string
  url?: string
  title?: string
  vendor?: string
  sha256?: string
}

export interface AiCurrentPreviewDraft {
  events: PlateEvent[]
  labwareRequirements: AiLabwareRequirement[]
  labwareAdditions: AiLabwareAddition[]
  ontologyBindings?: DraftOntologyBinding[]
  sourcePrompt?: string
  sourceSkips?: string[]
}

export interface AiDraftRevisionEntry {
  prompt: string
  createdAt: string
}

export interface AiDraftRevisionContext {
  currentPreviewDraft: AiCurrentPreviewDraft
  revisionHistory?: AiDraftRevisionEntry[]
}

export type AiGraphLemurRevisionEntry = AiDraftRevisionEntry

export interface AiGraphLemurContext {
  sourceProtocolCandidate?: AiProtocolCandidateSummary
  sourcePdf?: AiSourcePdfSummary
  implementationContext?: string
  revisionMode?: boolean
  currentPreviewDraft?: AiCurrentPreviewDraft
  revisionHistory?: AiGraphLemurRevisionEntry[]
}

export interface AiRequestContext {
  labwares: AiLabwareSummary[]
  eventSummary: string
  vocabPackId: string
  availableVerbs: string[]
  selectedWells?: string[]
  sourceSelection?: AiWellSelection
  targetSelection?: AiWellSelection
  wellStateSnapshot?: AiWellStateSummary[]
  mentions?: PromptMention[]
  deckPlatform?: string
  deckVariant?: string
  deckPlacements?: Array<{
    slotId: string
    labwareId?: string
    moduleId?: string
  }>
  activeDeckScope?: AiActiveDeckScope
  manualPipettingMode?: boolean
  materialTracking?: {
    mode: 'relaxed' | 'tracked'
    allowAdHocEventInstances: boolean
  }
  /** Active ghost-preview draft being revised by the current prompt. */
  draftRevision?: AiDraftRevisionContext
  /** GraphLemur protocol-source and iterative-preview revision context. */
  graphLemur?: AiGraphLemurContext
}

// =============================================================================
// Health Status (from GET /api/health)
// =============================================================================

export interface AiHealthStatus {
  chatThinkingBudgets?: Record<string, number>
  available: boolean
  inferenceUrl?: string
  model?: string
  provider?: string
  error?: string
}

// =============================================================================
// Knowledge Extraction Result (from POST /api/ai/extract-knowledge)
// =============================================================================

export interface KnowledgeExtractionResult {
  success: boolean
  claims: Array<Record<string, unknown>>
  assertions: Array<Record<string, unknown>>
  evidence: Array<Record<string, unknown>>
  unresolvedRefs?: OntologyRefProposal[]
  notes: string[]
  error?: string
  clarificationNeeded?: string
  usage?: AiAgentResult['usage']
}

/** Read-only compiler snapshot. Revisions are based on the server's turn log. */
export interface CllDesign {
  inventory?: { resourceId: string; requestId: string; unavailable?: boolean; plates: Array<{ recordId: string; label: string }> }
  review?: {
    layoutProjection?: 'plate' | 'series' | null
    layout?: import('../../../server/src/cll/resolve').DraftLayout | null
    readiness?: { planning: boolean; layout?: boolean; simulation: boolean; execution: boolean }
    stageBlockers?: { layout: string[]; simulation: string[]; execution: string[] }
    resources?: import('../../../server/src/cll/resolve').DesignResource[]
    derivations?: Array<{ field: string; formula: string; unit: string; result: { display: string } }>
  }
  form?: { title: string; details: string[] }
  version: 1
  applied: false
  source: string
  sourceDigest: string
  statement: {
    kind: 'design'
    name: string
    operation: { name: string; args?: Argument[] }
    from?: Expression | null
    on?: Expression | null
    options?: Argument[]
    requirements?: Requirement[]
  }
  bindings?: Array<{ slot: string; value?: Expression }>
  decisions: Array<{ objective: string; field: string; reason: string }>
  diagnostics: Array<{ code: string; slot: string; reason: string }>
}
